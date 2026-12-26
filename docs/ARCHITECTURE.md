# Krikbuzz Live — System Architecture

This document describes the implemented architecture of **Krikbuzz Live**, covering system components, PostgreSQL data model, REST & WebSocket API contracts, atomic ball sequencing, race-free reconnect replay, and AI safety guardrails.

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

On the frontend (`useMatchFeed`), incoming ball events are merged into a `seq`-indexed map, ignoring already-applied sequence numbers so reconnects are completely idempotent.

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
