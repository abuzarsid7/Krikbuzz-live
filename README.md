# Krikbuzz Live

A real-time, mobile-first cricket match centre with AI commentary, over-by-over predictions, live leaderboard, moderated fan chat, and an "Ask the match" assistant.

## Repository Structure

```text
krikbuzz-live/
├── frontend/                 # Next.js + TypeScript web application
├── backend/                  # Express + TypeScript + Socket.IO API & realtime server
├── docs/
│   ├── ARCHITECTURE.md       # System architecture, data model, and realtime design
│   └── Krikbuzz_Live_PRD_and_Build_Guide.md
├── .gitignore
├── package.json
└── README.md
```

## Prerequisites

- Node.js (v20+)
- PostgreSQL

## Getting Started

### Backend

```bash
cd backend
npm install
npm run typecheck
npm run build
npm run dev
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

> **Status:** Repository setup (Phase 1) and backend TypeScript project initialization (Phase 2, Step 3) are complete. Environment configuration, database schema, API routes, simulator, and frontend features are in progress.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [PRD & Build Guide](docs/Krikbuzz_Live_PRD_and_Build_Guide.md)
