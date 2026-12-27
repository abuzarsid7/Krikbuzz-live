# Krikbuzz Live

A real-time, mobile-first cricket match centre with a persisted ball-by-ball event stream, live WebSocket delivery with gapless reconnect replay, over-by-over predictions, a live leaderboard, rate-limited & moderated fan chat, grounded AI ball commentary, and an "Ask the match" assistant.

## Live Deployment

- **Frontend (Vercel)**: https://krikbuzz-frontend-liard.vercel.app/
- **Backend API & WebSocket (Railway)**: https://krikbuzz-live-production-eef119a9.up.railway.app
- **Health Check**: https://krikbuzz-live-production-eef119a9.up.railway.app/api/health

## Key Features

- **Authoritative Live Feed & Scoreboard**: PostgreSQL-persisted ball stream with atomic per-match sequence numbers (`seq`). Scoreboard (runs, wickets, base-6 legal overs, run rate) is deterministically derived from legal and extra deliveries.
- **Real-Time Delivery & Race-Free Reconnect Replay**: Native WebSocket hub (`/ws?matchId=<id>&since=<seq>`) plus Socket.IO support. Reconnecting clients receive every missed ball in strict order before transitioning cleanly to live events, tested at 50 concurrent clients under the 1-second delivery target.
- **Always-Live Demo Simulator**: Automatically emits deliveries for the `demo` match every 3 seconds, persisting before broadcasting, locking predictions at over start, and scoring them on over completion.
- **Predictions & Leaderboard**: One prediction per fan per over (`0-5`, `6-10`, `11+`), locked when the over starts, scored after the over (`10` pts exact bucket, `3` pts adjacent bucket), with a live leaderboard.
- **Moderated, Rate-Limited Fan Chat**: Enforces 5 messages per user per 10 seconds (`429`) and rejects abusive/disallowed messages via deterministic + AI moderation (`422`).
- **Grounded AI Features (Non-Blocking)**:
  - Asynchronous one-line ball commentary generated strictly from ball data (never blocks score delivery).
  - "Ask the match" answers strictly from stored PostgreSQL match facts and explicitly refuses when data is unavailable.
- **Wicket Push Notifications (Bonus)**: Opt-in background Web Push notifications via Service Worker (`/sw.js`) + VAPID (`/api/push/*`) that alert fans on wickets even when the browser tab is closed, paired with instant in-app wicket toast alerts.
- **Mobile-First, Accessible UI**: Responsive mobile/tablet/desktop layout, visible connection status (`Live Connected` / `Connecting` / `Reconnecting` / `Offline`), skip-to-content link, keyboard-accessible tabs and focus indicators, plus loading, empty, error, and retry states.

## Tech Stack

- **Frontend**: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS, Service Worker + Web Push API
- **Backend**: Node.js, Express 5, TypeScript, Zod, `ws` + Socket.IO, `web-push`, bcrypt, JWT
- **Database**: PostgreSQL (`pg`)
- **AI Adapter**: Groq (`openai/gpt-oss-120b`), Google Gemini (`gemini-2.5-flash`), or OpenAI (`gpt-4o-mini`) with timeout and deterministic offline-safe fallback

## Repository Structure

```text
krikbuzz-live/
├── frontend/                 # Next.js + TypeScript mobile-first web app
│   ├── src/
│   │   ├── api/              # Typed REST API client
│   │   ├── app/              # App Router pages (/matches, /match/[id], /login, /signup)
│   │   ├── components/       # Scoreboard, BallFeed, Prediction, Leaderboard, Chat, AICommentary
│   │   ├── features/auth/    # AuthContext & token persistence
│   │   ├── hooks/            # useMatchFeed (sequence-aware WS + reconnect recovery)
│   │   └── lib/              # WebSocket / Socket.IO helpers
│   └── .env.example
├── backend/                  # Express + TypeScript API, WS hub & simulator
│   ├── src/
│   │   ├── config/           # Environment validation
│   │   ├── db/               # PostgreSQL pool, schema.sql, migrate.ts
│   │   ├── middleware/       # Auth, role checks, rate limiter, central error handler
│   │   ├── routes/           # auth, matches, predictions, leaderboard, chat, ai
│   │   ├── services/         # auth, match, score, prediction, chat, ai
│   │   ├── simulator/        # Continuous demo ball simulator
│   │   └── sockets/          # Native WebSocket (/ws) + Socket.IO hub
│   ├── tests/                # Unit, DB, API contract, sequencing, reconnect & realtime tests
│   └── .env.example
├── ARCHITECTURE.md           # System architecture, data model, API contract, guardrails & scaling
└── README.md
```

## Prerequisites

- **Node.js** v20+
- **PostgreSQL** 14+ (local or managed, e.g. Neon)

## Environment Variables (`.env.example`)

### Backend (`backend/.env`)

Copy [`backend/.env.example`](backend/.env.example) to `backend/.env`:

```env
NODE_ENV=development
PORT=4000
DATABASE_URL=postgresql://postgres:password@localhost:5432/krikbuzz
# Optional direct (non-pooled) URL for schema migrations on Neon
DIRECT_DATABASE_URL=
JWT_SECRET=replace_with_a_long_random_secret
# Deployed frontend URL (required in production unless CORS_ORIGIN is set)
FRONTEND_URL=http://localhost:3000
# Optional comma-separated list of allowed frontend CORS origins (prioritized alongside FRONTEND_URL)
CORS_ORIGIN=
# Optional: Groq (gsk_...), Gemini (AIza... / AQ....), or OpenAI (sk-...) API key
# Leave blank to run with deterministic grounded fallbacks
AI_PROVIDER_API_KEY=
# Optional model override (defaults: Groq -> openai/gpt-oss-120b, Gemini -> gemini-2.5-flash, OpenAI -> gpt-4o-mini)
AI_PROVIDER_MODEL=
# Optional VAPID keys for background Web Push wicket notifications (generate via: cd backend && npm run vapid:generate)
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:admin@krikbuzz.local
# Optional bootstrap admin account (created or promoted automatically on startup or via npm run admin:seed)
ADMIN_NAME=Admin
ADMIN_EMAIL=
ADMIN_PASSWORD=
```

### Frontend (`frontend/.env.local`)

Copy [`frontend/.env.example`](frontend/.env.example) to `frontend/.env.local`:

```env
# Deployed backend base URL (required in production; defaults to http://localhost:4000 in local development)
NEXT_PUBLIC_API_URL=http://localhost:4000
# Optional WebSocket URL (automatically derived from NEXT_PUBLIC_API_URL as ws(s)://<host>/ws if omitted)
NEXT_PUBLIC_WS_URL=ws://localhost:4000/ws
```

## Test Logins

Use the credentials below to test the deployed app, or create a new fan account via `/signup`:

| Role | Email | Password | Permissions |
| --- | --- | --- | --- |
| **Admin** (`admin`) | `admin123@gmail.com` | `admin123` | All fan features + `POST /api/matches/:id/simulate` and `/api/admin/*` management routes |
| **Fan** (`fan`) | Register any email via `/signup` or `POST /api/auth/signup` | Choose any password (min 6 chars) | Predictions, moderated fan chat, "Ask the match" AI |

### Creating or Promoting an Admin Account Locally

For local setups, set `ADMIN_EMAIL` & `ADMIN_PASSWORD` in `backend/.env` (auto-bootstrapped on server startup) or use the CLI:

```bash
cd backend

# Option 1: Seed/promote the account configured in ADMIN_EMAIL & ADMIN_PASSWORD
npm run admin:seed

# Option 2: Promote an already-registered user by email
npm run admin:promote -- admin123@gmail.com
```

## Feature Status

| Category | Requirement | Status | Notes |
| --- | --- | --- | --- |
| **Mandatory** | **M1** Auth & server-side roles (`fan`, `admin`) | ✅ Implemented | JWT Bearer auth, bcrypt password hashing, server-enforced RBAC, bootstrap/promote admin CLI |
| **Mandatory** | **M2** Authoritative live feed & scoreboard | ✅ Implemented | Atomic per-match `seq` in PostgreSQL; runs, wickets, base-6 legal overs, run rate |
| **Mandatory** | **M3** Realtime fan-out & reconnect replay | ✅ Implemented | Native WebSocket `/ws?matchId=<id>&since=<seq>` + Socket.IO, buffered replay without gaps/duplicates, verified at 50 concurrent clients `< 1s` |
| **Mandatory** | **M4** Over predictions & live leaderboard | ✅ Implemented | Buckets `0-5`, `6-10`, `11+`; locked at over start; 1 per fan per over; `10` exact / `3` adjacent / `0` pts |
| **Mandatory** | **M5** Fan chat, rate limit & AI moderation | ✅ Implemented | Realtime match chat, 5 msgs / 10s sliding window (`429`), hybrid regex + LLM moderation (`422`) |
| **Mandatory** | **M6** Grounded AI commentary & "Ask the match" | ✅ Implemented | Non-blocking async 1-line commentary from ball data; read-only DB-grounded Q&A with explicit refusal on missing data |
| **Mandatory** | **M7** Product quality & accessibility | ✅ Implemented | Mobile-first responsive UI, loading/empty/error/retry states, live connection badge, keyboard & ARIA basics |
| **Good to Have** | **G1** Scale WS hub across 2 instances with Redis pub/sub | ⬜ Not implemented | Multi-instance Redis pub/sub architecture & bottlenecks documented in [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| **Good to Have** | **G2** AI innings summary with 3 highlights | ⬜ Not implemented | Planned extension on innings completion |
| **Bonus** | Push notifications for wickets | ✅ Implemented | Background Web Push via Service Worker (`/sw.js`) + VAPID (`/api/push/*`) for closed tabs, plus foreground browser notifications and in-app toast alerts (`WicketAlerts.tsx`) |
| **Bonus** | PWA offline scorecard | ⬜ Not implemented | — |
| **Bonus** | Voice "Ask the match" | ⬜ Not implemented | — |

## Local Setup & Running

### 1. Install dependencies & run database migrations

```bash
cd backend
npm install
npm run db:migrate
```

### 2. Start the backend server

```bash
cd backend
npm run dev
```

Verify health:

```bash
curl http://localhost:4000/api/health
# {"status":"ok"}
```

### 3. Start the frontend app

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000` (redirects to `/matches`, or jump straight to `/match/demo`).

## Running Tests & Verification

### Backend test suite (12 test files)

```bash
cd backend
npm run typecheck
npm test
```

The test suite covers:
- `tests/health.test.ts` — Health route & central error handling
- `tests/db.test.ts` — PostgreSQL connectivity, schema tables, seed data & constraints
- `tests/unit.test.ts` — Prediction scoring, sliding-window rate limiter, AI grounding/moderation
- `tests/cricketCalculations.test.ts` — Dot balls, batter runs, wides, no-balls, byes/leg-byes, wickets, over completion, run rate, and innings transitions
- `tests/sequencing.test.ts` — Atomic gapless ball sequencing under concurrency & persist-before-broadcast
- `tests/api.test.ts` & `tests/apiContract.test.ts` — Full REST API contract, response shapes, 400/401/403/404/409/422/429 handling
- `tests/admin.test.ts` & `tests/accessControl.test.ts` — Admin RBAC, self-demotion & demo-match deletion guardrails, and anonymous/fan/admin access matrix
- `tests/cors.test.ts` — Multi-origin & production CORS validation
- `tests/reconnect.test.ts` & `tests/realtime.test.ts` — Multi-client broadcast, disconnect/reconnect replay without gaps or duplicates, WS auth, and 50-client `< 1s` delivery target

### Frontend build & lint check

```bash
cd frontend
npm run lint
npm run build
```

## AI Usage Log

AI coding assistants were used during development under human direction, with every generated change reviewed, edited, and verified against automated tests:

| Phase | Tool(s) Used | How AI Was Used | Human Review & Verification |
| --- | --- | --- | --- |
| **Planning & Architecture** | Antigravity / LLM coding assistant | Drafted PRD milestones, PostgreSQL schema layout, and WebSocket replay state machine | Verified against exact problem contract, tuned indexes and transactional sequencing (`matches.last_seq`) |
| **Backend Implementation** | Antigravity / LLM coding assistant | Scaffolded Express 5 routes, Zod schemas, `MatchRealtimeHub`, `ballSimulator`, and AI adapter with deterministic fallbacks | Audited RBAC, error envelopes, persist-before-broadcast ordering, and non-blocking AI isolation |
| **Frontend Implementation** | Antigravity / LLM coding assistant | Built mobile-first Next.js App Router views, `useMatchFeed` reconnect hook, accessibility semantics, and wicket alerts | Verified responsive layout, keyboard navigation, sequence deduplication, and `npm run lint` / `npm run build` |
| **Testing & Documentation** | Antigravity / LLM coding assistant | Generated contract, concurrency, reconnect, RBAC, and cricket calculation test suites; audited `README.md` and `ARCHITECTURE.md` | Executed full TypeScript typechecks and backend test suites; verified all required endpoints match the contract verbatim |

## Deployment Guide

1. **Database**: Provision a managed PostgreSQL database (e.g. Neon, Supabase, or RDS) and run `npm run db:migrate` from `backend/`.
2. **Backend**: Deploy `backend/` to a Node.js host that supports persistent WebSocket connections (e.g. Render, Railway, Fly.io):
   - Build command: `npm install && npm run build`
   - Start command: `npm start`
   - Set `PORT`, `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL` (your deployed frontend origin), and optionally `AI_PROVIDER_API_KEY`.
   - The `demo` match simulator starts automatically on server boot.
3. **Frontend**: Deploy `frontend/` to Vercel (or any Next.js host):
   - Set `NEXT_PUBLIC_API_URL` (`https://<backend-host>`), `NEXT_PUBLIC_SOCKET_URL` (`https://<backend-host>`), and `NEXT_PUBLIC_WS_URL` (`wss://<backend-host>/ws`).
4. **Verify**: Check `GET https://<backend-host>/api/health`, open the deployed frontend on mobile and desktop, sign up, and confirm live ball updates, predictions, chat, and Ask-the-match work end-to-end.

## Documentation

- [Architecture Specification](ARCHITECTURE.md)
