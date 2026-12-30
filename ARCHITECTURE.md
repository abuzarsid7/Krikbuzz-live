# Krikbuzz Live — System Architecture

This document describes the implemented architecture of **Krikbuzz Live**, covering system components, PostgreSQL data model, REST & WebSocket API contracts, atomic ball sequencing, race-free reconnect replay, AI safety guardrails, design trade-offs, and scaling analysis at 100,000 concurrent fans.

---

## 1. System Overview & Component Diagram

Krikbuzz Live separates authoritative live match state from AI enrichment so that AI latency or outages never delay or block score delivery.

```mermaid
flowchart TD
    Client["Next.js Web App (Mobile-First UI)"]
    API["Express REST API (/api/*)"]
    WSHub["Realtime Hub (/ws + /socket.io)"]
    Sim["Ball Simulator (demo 3s loop)"]
    Score["Score & Prediction Services"]
    AI["AI Adapter (Gemini / OpenAI + Fallback)"]
    DB[("PostgreSQL (Source of Truth)")]

    Client -->|"REST (JWT Bearer)"| API
    Client <-->|"WebSocket /ws?matchId&since"| WSHub

    API --> Score
    API --> AI
    API --> DB

    Sim -->|"1. Atomic TX: seq + INSERT ball"| DB
    Sim -->|"2. Lock / score over predictions"| DB
    Sim -->|"3. Broadcast after commit"| WSHub
    Sim -.->|"4. Async fire-and-forget"| AI

    AI -->|"Read-only match facts"| DB
    AI -->|"Store commentary"| DB
    AI -.->|"Broadcast commentary event"| WSHub
    WSHub -->|"Replay seq > since"| DB
```

### Component Responsibilities

| Component | Location | Responsibility |
| --- | --- | --- |
| **Frontend** | `frontend/src/` | Next.js App Router UI: auth flows, match list, match centre, live scoreboard, ball feed, predictions, leaderboard, fan chat, Ask-the-match, connection badge, and sequence-aware WebSocket reconnect recovery (`useMatchFeed`). |
| **REST API** | `backend/src/routes/` | Express 5 routes with Zod validation, bcrypt + JWT Bearer authentication, server-side `fan`/`admin` RBAC, sliding-window chat rate limiting, and centralized error handling. |
| **Score & Match Services** | `backend/src/services/scoreService.ts`, `matchService.ts` | Pure deterministic cricket rules (legal balls, base-6 overs, extras, wickets, run rate, innings isolation) and transactional ball persistence. |
| **Prediction & Leaderboard** | `backend/src/services/predictionService.ts` | Enforces 1 prediction per user per over, locks open predictions when an over starts, scores completed overs (`10` exact / `3` adjacent / `0` otherwise), and serves stable rankings. |
| **Ball Simulator** | `backend/src/simulator/ballSimulator.ts` | Runs the always-live `demo` match (1 ball every 3 seconds, looping across innings). Persists each ball atomically before broadcasting and triggers AI commentary asynchronously. |
| **Realtime Hub** | `backend/src/sockets/matchSocket.ts` | Native WebSocket server at `/ws?matchId=<id>&since=<seq>` (plus Socket.IO server) managing per-match rooms, race-free reconnect replay, and sub-second fan-out. |
| **AI Adapter** | `backend/src/services/aiService.ts` | Grounded one-line ball commentary, read-only "Ask the match" Q&A, and hybrid deterministic + LLM chat moderation with strict 5-second timeouts and offline-safe fallbacks. |

---

## 2. Core Engineering Principle: Persist Before Broadcast

The PostgreSQL `balls` table is the single source of truth. Every delivery follows this strict sequence in `persistBall()`:

1. Open a PostgreSQL transaction (`BEGIN`).
2. Lock the match row and atomically increment `matches.last_seq` (`UPDATE matches SET last_seq = last_seq + 1 ... RETURNING last_seq`).
3. Insert the delivery into `balls` with `(match_id, seq)` and server-computed `is_legal`.
4. Commit the transaction (`COMMIT`).
5. **Only after commit**, broadcast `{ type: "ball", seq, ... }` through `matchHub.broadcastBall(ball)`.
6. Trigger `generateAndStoreCommentary(ball)` asynchronously (detached from the live scoring path).

If persistence fails, the transaction rolls back and **nothing is broadcast**.

---

## 3. PostgreSQL Data Model

Defined idempotently in `backend/src/db/schema.sql`:

| Table | Key Columns | Constraints & Indexes |
| --- | --- | --- |
| `users` | `id` (UUID PK), `name`, `email`, `password_hash`, `role` (`fan` \| `admin`), `created_at` | `UNIQUE (email)`, `CHECK (role IN ('fan', 'admin'))` |
| `matches` | `id` (TEXT PK, seeded with `demo`), `title`, `status`, `current_innings`, `last_seq`, `created_at`, `updated_at` | `CHECK (status IN ('upcoming', 'live', 'completed'))`, `CHECK (last_seq >= 0)` |
| `balls` | `id` (BIGSERIAL PK), `match_id`, `seq`, `innings`, `over_number`, `ball_in_over`, `batter`, `bowler`, `batter_runs`, `extras`, `extra_type`, `is_wicket`, `is_legal`, `created_at` | `UNIQUE (match_id, seq)`, `INDEX (match_id, seq)`, `INDEX (match_id, innings, over_number)` |
| `predictions` | `id` (UUID PK), `match_id`, `user_id`, `innings`, `over_number`, `bucket` (`0-5` \| `6-10` \| `11+`), `status` (`open` \| `locked` \| `scored`), `points`, `created_at` | `UNIQUE (match_id, user_id, innings, over_number)`, `INDEX (match_id, user_id, points)`, `INDEX (match_id, innings, over_number, status)` |
| `chat_messages` | `id` (UUID PK), `match_id`, `user_id`, `text`, `moderation_status` (`approved` \| `rejected` \| `pending`), `created_at` | `INDEX (match_id, created_at DESC)` |
| `commentary` | `id` (BIGSERIAL PK), `match_id`, `ball_seq`, `text`, `created_at` | `UNIQUE (match_id, ball_seq)`, `FOREIGN KEY (match_id, ball_seq) REFERENCES balls(match_id, seq)` |
| `push_subscriptions` | `id` (UUID PK), `match_id`, `user_id` (nullable), `endpoint`, `p256dh`, `auth`, `created_at` | `UNIQUE (match_id, endpoint)`, `INDEX (match_id)` |

---

## 4. API Contract

### REST Endpoints

| Method | Endpoint | Auth / Role | Request | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | — | `200 { "status": "ok" }` |
| `POST` | `/api/auth/signup` | Public | `{ name, email, password }` | `201 { token, user }` (`400`, `409`) |
| `POST` | `/api/auth/login` | Public | `{ email, password }` | `200 { token, user }` (`400`, `401`) |
| `GET` | `/api/auth/me` | Bearer | — | `200 { user }` (`401`) |
| `GET` | `/api/matches` | Public | — | `200 { matches: MatchSummary[] }` |
| `GET` | `/api/matches/:id` | Public | — | `200 { match: MatchSummary }` (`404`) |
| `GET` | `/api/matches/:id/balls?since=<seq>&limit=<n>` | Public | Query: `since >= 0`, `limit > 0` | `200 { balls: BallEvent[] }` (`400`, `404`) |
| `POST` | `/api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` | `201 { prediction }` (`400`, `401`, `404`, `409`) |
| `GET` | `/api/matches/:id/predictions/me` | Bearer | — | `200 { predictions }` (`401`, `404`) |
| `GET` | `/api/matches/:id/leaderboard` | Public | Optional `limit` | `200 { leaderboard }` (`400`, `404`) |
| `GET` | `/api/matches/:id/chat` | Public | Optional `limit` | `200 { messages }` (`400`, `404`) |
| `POST` | `/api/matches/:id/chat` | Bearer | `{ text }` | `201 { message }` (`400`, `401`, `404`, `422`, `429`) |
| `POST` | `/api/matches/:id/ask` | Bearer | `{ question }` | `200 { answer }` (`400`, `401`, `404`) |
| `POST` | `/api/matches/:id/simulate` | Bearer + `admin` | `{ action?: "start" \| "stop" \| "once", intervalMs? }` | `200 { status, matchId, ball? }` (`401`, `403`, `404`) |
| `GET` | `/api/admin/users` | Bearer + `admin` | — | `200 { users }` (`401`, `403`) |
| `PATCH` | `/api/admin/users/:id/role` | Bearer + `admin` | `{ role: "fan" \| "admin" }` | `200 { user }` (`400`, `401`, `403`, `404`) |
| `POST` | `/api/admin/matches` | Bearer + `admin` | `{ id, title, status? }` | `201 { match }` (`400`, `401`, `403`, `409`) |
| `PATCH` | `/api/admin/matches/:id` | Bearer + `admin` | `{ title?, status? }` | `200 { match }` (`400`, `401`, `403`, `404`) |
| `DELETE` | `/api/admin/matches/:id` | Bearer + `admin` | — | `200 { deleted: true, matchId }` (`400`, `401`, `403`, `404`) |
| `GET` | `/api/push/vapid-public-key` | Public | — | `200 { enabled, publicKey }` |
| `POST` | `/api/push/subscribe` | Optional Bearer | `{ matchId, subscription: { endpoint, keys: { p256dh, auth } } }` | `201 { subscribed: true, matchId, webPushEnabled }` (`400`, `404`) |
| `POST` | `/api/push/unsubscribe` | Public | `{ endpoint, matchId? }` | `200 { unsubscribed: true }` (`400`) |

All error responses share a consistent JSON envelope: `{ "error": "<message>", "code": "<ERROR_CODE>", "details"?: ... }`.

### WebSocket Endpoint

- **URL**: `/ws?matchId=<id>&since=<seq>` (optional `&token=<jwt>` or `Authorization: Bearer <jwt>`, returning HTTP `401` on invalid token).
- **Ball Event Payload**:
  ```json
  {
    "type": "ball",
    "seq": 42,
    "matchId": "demo",
    "innings": 1,
    "over": 7,
    "ballInOver": 3,
    "batter": "V. Kohli",
    "bowler": "M. Starc",
    "runs": 1,
    "extras": 0,
    "extraType": null,
    "isWicket": false,
    "isLegal": true,
    "commentary": null,
    "createdAt": "2026-12-26T00:00:00.000Z"
  }
  ```
- **Additional Realtime Events**: `{ type: "chat", message }`, `{ type: "commentary", matchId, ballSeq, text }`, `{ type: "leaderboard", matchId }`.

---

## 5. WebSocket Sequence & Race-Free Reconnect Replay Design

A naive "query history, then subscribe" pattern can lose balls published between the query and subscription. Krikbuzz Live prevents both gaps and duplicates using a buffered replay handshake in `MatchRealtimeHub.subscribe()`:

```mermaid
sequenceDiagram
    participant Client
    participant Hub as MatchRealtimeHub
    participant DB as PostgreSQL

    Client->>Hub: Connect /ws?matchId=demo&since=10
    Note over Hub: 1. Add subscriber to room with replaying=true, highWaterMark=10
    Hub->>DB: 2. SELECT balls WHERE seq > 10 ORDER BY seq ASC
    Note over Hub: Any live ball (e.g. seq=13) arriving now is pushed to subscriber.buffer
    DB-->>Hub: Rows [seq=11, seq=12]
    Hub-->>Client: 3. Send seq=11, seq=12 (highWaterMark -> 12)
    Note over Hub: 4. Sort buffer & send only seq > highWaterMark (seq=13)
    Hub-->>Client: Send seq=13 (highWaterMark -> 13)
    Note over Hub: 5. Clear buffer, set replaying=false
    Hub-->>Client: 6. Stream subsequent live balls (seq=14, 15, ...)
```

On the frontend (`useMatchFeed`), initial page loads use **fast snapshot + bounded tail hydration** instead of replaying a match's entire history from `seq = 0`:

1. Fetch the authoritative match snapshot (`GET /api/matches/:id`), which returns `lastSeq` (`S`) and a scoreboard computed from stored balls bounded by `seq <= S`.
2. Fetch only the recent tail (`GET /api/matches/:id/balls?since=max(0, S - 120)&limit=120`) in parallel with recent chat messages.
3. Open `/ws?matchId=<id>&since=<latestSeqReceived>` so only balls emitted after hydration are replayed, followed by live deliveries.
4. Apply subsequent balls incrementally to the scoreboard snapshot (`applyBallsToScoreboard`, idempotent by `seq` and resetting on innings rollover), batch WebSocket frames per animation frame, cap in-memory balls to the latest 300 (`mergeBallsBounded`), and only fire live wicket alerts for balls with `seq > hydratedSeq`. Reconnects after a network drop still send the client's last received `seq` so every missed ball is replayed in order.

---

## 6. AI Guardrails & Isolation

1. **Strict Read-Only Authority**: The AI adapter never computes, modifies, or persists authoritative score or ball records.
2. **Non-Blocking Commentary**: Ball commentary is triggered asynchronously after `persistBall()` commits and `broadcastBall()` fans out. If the LLM provider is slow, unreachable, or unconfigured, a 5-second `AbortSignal.timeout` triggers a deterministic grounded fallback line derived solely from the ball payload.
3. **Grounded "Ask the Match"**:
   - Aggregates verified facts from PostgreSQL (`matches`, `balls`, scoreboard, top batters, top bowlers, extras, latest ball).
   - System prompt forbids inventing numbers, players, or external facts.
   - When the question cannot be answered from stored data (e.g. toss, weather, venue, pitch report), both the LLM prompt and the deterministic fallback explicitly respond that it cannot answer from the stored match data.
4. **Hybrid Chat Moderation**:
   - Instant deterministic regex filter blocks profanity, slurs, harassment, and threats immediately (even offline).
   - Optional LLM moderation check (`ALLOW` / `REJECT`) provides a second layer with safe timeout handling.
   - Rejected messages are logged with `moderation_status = 'rejected'`, never broadcast, excluded from `GET /api/matches/:id/chat`, and return HTTP `422`.

---

## 7. Design Trade-offs

| Decision | Chosen Approach | Alternative Considered | Trade-off & Rationale |
| --- | --- | --- | --- |
| **Source of truth & sequencing** | PostgreSQL `balls` table with atomic `matches.last_seq` row lock in a transaction | In-memory event log or MongoDB document updates | Adds a few milliseconds of DB write latency per ball, but guarantees ACID durability, strictly gapless per-match `seq` under concurrency, and relational integrity for predictions, commentary, and chat. |
| **Persist-before-broadcast** | Commit ball to PostgreSQL before calling `matchHub.broadcastBall()` | Optimistic broadcast before DB write | Slightly higher end-to-end delivery latency (~5–20 ms), but eliminates phantom balls on DB failure and ensures every broadcast `seq` is immediately replayable on reconnect. |
| **Scoreboard calculation** | Pure deterministic derivation (`calculateScoreboard`) from `balls` rows | Persisted mutable `runs`/`wickets`/`overs` counters on `matches` | Extra read query per summary request, but completely eliminates counter drift, double-counting bugs, and base-6 legal-over reconciliation errors. Can be cached in Redis at high scale without changing the write path. |
| **Realtime transport** | Native WebSocket hub (`/ws?matchId=<id>&since=<seq>`) + Socket.IO compatibility | Server-Sent Events (SSE) or HTTP polling | More connection lifecycle code (buffered replay + upgrade auth), but satisfies the exact `/ws` contract verbatim, keeps fan-out well under 1s at 50+ concurrent clients, and supports bidirectional events cleanly. |
| **AI isolation & fallback** | Async fire-and-forget commentary + 5s `AbortSignal.timeout` + deterministic grounded fallbacks | Synchronous LLM call on ball ingestion or hard dependency on external LLM | Commentary may appear ~0.5–2s after the ball event (and falls back to concise template phrasing if the LLM key is absent/slow), but live score delivery is never blocked and the app remains 100% functional offline or under API rate limits. |
| **Chat moderation** | Hybrid instant regex filter + optional LLM check (`ALLOW`/`REJECT`) | LLM-only moderation | Deterministic rules may miss nuanced sarcasm when no LLM key is configured, but obvious profanity/slurs/threats are blocked in `< 1 ms` with zero external latency or cost. |
| **Rate limiter & simulator state** | In-memory sliding-window map (`chatRateLimiter`) and embedded `ballSimulator` | Redis rate limiter + separate worker service | Zero extra infrastructure dependencies for single-instance deployment and fast local setup, at the cost of requiring Redis + leader election before scaling horizontally across multiple backend instances (detailed below). |

---

## 8. Scaling Analysis: What Breaks First at 100,000 Fans?

Running a single Node.js instance with PostgreSQL handles hundreds to a few thousand fans comfortably, but at **100,000 concurrent fans** on a single match, failures cascade in a predictable order:

1. **First to break — Single-process WebSocket fan-out, sockets & memory (`MatchRealtimeHub`)**
   - **Why**: Default OS file-descriptor limits (`ulimit -n`, often 1,024–65,536) reject new TCP/WS connections well before 100k. Even with tuned kernel limits, iterating over 100,000 sockets in one Node.js event loop and running `JSON.stringify(payload)` per subscriber (currently done inside `sendJson` per client) saturates CPU and stalls the event loop past the `< 1s` delivery SLA, while slow mobile clients cause outbound TCP buffer backpressure and OOM crashes.
   - **Fix**: Pre-serialize each broadcast frame once per ball/event, horizontally scale stateless WebSocket edge nodes (e.g., 10–20 instances at ~5k–10k connections each) behind a Layer-4/WebSocket load balancer, and fan out events across instances via **Redis Pub/Sub** (or Redis Streams). Drop/disconnect slow consumers whose `ws.bufferedAmount` exceeds a cap (they recover cleanly via `since=<seq>`).

2. **Second to break — PostgreSQL connection pool & reconnect thundering herd**
   - **Why**: Every WebSocket connect/reconnect runs `getBallsSince()` directly against PostgreSQL, and `GET /api/matches` + `GET /api/matches/:id/leaderboard` recompute aggregates per request. If a brief network blip disconnects 20,000–100,000 mobile clients at once, their simultaneous reconnects exhaust PostgreSQL's connection pool (`pg` default max 10–20) and CPU.
   - **Fix**: Cache the recent ball ring-buffer (e.g., last 200 balls / current innings) in **Redis** (or an in-process LRU populated from Redis Streams) so reconnect replays never hit PostgreSQL for recent `seq` values; cache `GET /api/matches` and `GET /api/matches/:id/leaderboard` with short TTLs (1–3s) or event-driven invalidation; put **PgBouncer** in transaction-pooling mode in front of PostgreSQL and add read replicas; add jitter to client reconnect backoff.

3. **Third to break — Over-end prediction scoring & leaderboard refresh spike**
   - **Why**: At the end of an over, `scorePredictionsForOver()` locks and updates every prediction row inside a single transaction, then broadcasts `{ type: "leaderboard" }`, prompting up to 100,000 clients to call `GET /api/matches/:id/leaderboard` simultaneously.
   - **Fix**: Batch prediction scoring in a background worker/queue, maintain top-N rankings in a **Redis Sorted Set (`ZINCRBY` / `ZREVRANGE`)**, and push the top-50 leaderboard snapshot directly inside the broadcast event (or serve it from a CDN/Redis cache) instead of triggering 100k REST refetches.

4. **Fourth to break — In-memory state when scaling horizontally (Rate Limiter & Simulator)**
   - **Why**: `chatRateLimiter` stores sliding-window timestamps in a process-local `Map` (allowing users to bypass the 5 msgs/10s limit across instances), and `ballSimulator` starts on every server boot (causing duplicate ball emissions if multiple backend instances run).
   - **Fix**: Move chat rate limiting to **Redis** (sliding window via `ZSET` or Lua token bucket), and isolate the ball simulator into a dedicated singleton worker process (or guard it with a Redis/PostgreSQL advisory leader lock).

5. **Fifth to break — External LLM provider rate limits & chat fan-out**
   - **Why**: Ball commentary only runs once per ball (constant load regardless of fan count), so it scales cleanly. However, **per-user** LLM calls (`POST /chat` moderation and `POST /ask`) scale linearly with active fans and will quickly hit Gemini/OpenAI RPM/TPM quotas.
   - **Fix**: Keep the fast deterministic moderation filter on the hot path, cache common "Ask the match" answers per `(matchId, lastSeq, normalizedQuestion)` in Redis, apply per-user rate limits to `/ask`, and degrade gracefully to the deterministic fact-based responder when LLM quotas are saturated.
