# Krikbuzz Live

A real-time, mobile-first cricket match centre with a persisted ball-by-ball event stream, live WebSocket delivery with gapless reconnect replay, over-by-over predictions, a live leaderboard, rate-limited & moderated fan chat, grounded AI ball commentary, and an "Ask the match" assistant.

## Key Features

- **Authoritative Live Feed & Scoreboard**: PostgreSQL-persisted ball stream with atomic per-match sequence numbers (`seq`). Scoreboard (runs, wickets, base-6 legal overs, run rate) is deterministically derived from legal and extra deliveries.
- **Real-Time Delivery & Race-Free Reconnect Replay**: Native WebSocket hub (`/ws?matchId=<id>&since=<seq>`) plus Socket.IO support. Reconnecting clients receive every missed ball in strict order before transitioning cleanly to live events, tested at 50 concurrent clients under the 1-second delivery target.
- **Always-Live Demo Simulator**: Automatically emits deliveries for the `demo` match every 3 seconds, persisting before broadcasting, locking predictions at over start, and scoring them on over completion.
- **Predictions & Leaderboard**: One prediction per fan per over (`0-5`, `6-10`, `11+`), locked when the over starts, scored after the over (`10` pts exact bucket, `3` pts adjacent bucket), with a live leaderboard.
- **Moderated, Rate-Limited Fan Chat**: Enforces 5 messages per user per 10 seconds (`429`) and rejects abusive/disallowed messages via deterministic + AI moderation (`422`).
- **Grounded AI Features (Non-Blocking)**:
  - Asynchronous one-line ball commentary generated strictly from ball data (never blocks score delivery).
  - "Ask the match" answers strictly from stored PostgreSQL match facts and explicitly refuses when data is unavailable.
- **Mobile-First, Accessible UI**: Responsive mobile/tablet/desktop layout, visible connection status (`Live Connected` / `Connecting` / `Reconnecting` / `Offline`), skip-to-content link, keyboard-accessible tabs and focus indicators, plus loading, empty, error, and retry states.

## Tech Stack

- **Frontend**: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS
- **Backend**: Node.js, Express 5, TypeScript, Zod, `ws` + Socket.IO, bcrypt, JWT
- **Database**: PostgreSQL (`pg`)
- **AI Adapter**: Google Gemini (`gemini-2.5-flash`) or OpenAI (`gpt-4o-mini`) with timeout and deterministic offline-safe fallback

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
├── docs/
│   └── Krikbuzz_Live_PRD_and_Build_Guide.md
├── ARCHITECTURE.md           # System architecture, data model, API contract, guardrails & scaling
└── README.md
```

## Prerequisites

- **Node.js** v20+
- **PostgreSQL** 14+ (local or managed, e.g. Neon)

## Environment Variables

### Backend (`backend/.env`)

Copy `backend/.env.example` to `backend/.env`:

```env
PORT=4000
DATABASE_URL=postgresql://postgres:password@localhost:5432/krikbuzz
# Optional direct (non-pooled) URL for schema migrations on Neon
DIRECT_DATABASE_URL=
JWT_SECRET=replace_with_a_long_random_secret
FRONTEND_URL=http://localhost:3000
# Optional: Gemini (AIza... / AQ....) or OpenAI (sk-...) API key
# Leave blank to run with deterministic grounded fallbacks
AI_PROVIDER_API_KEY=
```

### Frontend (`frontend/.env.local`)

Copy `frontend/.env.example` to `frontend/.env.local`:

```env
NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_SOCKET_URL=http://localhost:4000
NEXT_PUBLIC_WS_URL=ws://localhost:4000/ws
```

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

### Backend test suite (46 tests across 12 suites)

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
- `tests/reconnect.test.ts` & `tests/realtime.test.ts` — Multi-client broadcast, disconnect/reconnect replay without gaps or duplicates, WS auth, and 50-client `< 1s` delivery target

### Frontend build & lint check

```bash
cd frontend
npm run lint
npm run build
```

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
- [PRD & Build Guide](docs/Krikbuzz_Live_PRD_and_Build_Guide.md)
