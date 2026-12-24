# Krikbuzz Live — Architecture

> Initial architecture specification aligned with the [PRD & Build Guide](Krikbuzz_Live_PRD_and_Build_Guide.md). This document will be updated as backend, realtime, AI, and frontend modules are implemented.

## 1. High-Level Overview

Krikbuzz Live separates authoritative live match state from AI enrichment so that AI latency or outages never block score delivery.

- **Frontend (`frontend/`)**: Next.js (TypeScript) mobile-first UI for auth, match centre, live scoreboard, ball-by-ball feed, over predictions, leaderboard, fan chat, and "Ask the match".
- **Backend API (`backend/`)**: Express (TypeScript) REST API for authentication (`fan`/`admin` roles), match/ball history, predictions, leaderboard, rate-limited & moderated chat, AI endpoints, and admin-only simulation control.
- **Database**: PostgreSQL as the single source of truth for users, matches, sequenced ball events, predictions, chat messages, and commentary.
- **Realtime Hub**: WebSocket server (`/ws?matchId=<id>&since=<seq>`) that replays missed balls from persistence and fans out live events in sequence.
- **Ball Simulator**: Continuously emits deliveries for the `demo` match (at least one ball every 3 seconds), persisting each ball atomically before broadcasting.
- **AI Adapter**: Server-side LLM wrapper generating grounded one-line ball commentary asynchronously and answering "Ask the match" queries strictly from stored match data with timeouts and safe fallbacks.

## 2. Core Engineering Principle

The persisted ball event stream (`balls` table, ordered by strictly increasing `seq` per match) is the source of truth:

1. Allocate the next `seq` atomically in a database transaction.
2. Persist the ball and update/derive scoreboard state.
3. Commit the transaction.
4. Broadcast the event to connected WebSocket subscribers.
5. Trigger asynchronous AI commentary generation without blocking delivery.

## 3. Data Model (Planned)

- `users`: `id`, `name`, `email` (unique), `password_hash`, `role` (`fan` | `admin`), `created_at`
- `matches`: `id` (including `demo`), `title`, `status`, `current_innings`, `created_at`, `updated_at`
- `balls`: `id`, `match_id`, `seq` (unique per match), `innings`, `over_number`, `ball_in_over`, `batter`, `bowler`, `batter_runs`, `extras`, `extra_type`, `is_wicket`, `is_legal`, `created_at`
- `predictions`: `id`, `match_id`, `user_id`, `innings`, `over_number`, `bucket` (`0-5` | `6-10` | `11+`), `status` (`open` | `locked` | `scored`), `points`, `created_at` — unique on `(match_id, user_id, innings, over_number)`
- `chat_messages`: `id`, `match_id`, `user_id`, `text`, `moderation_status`, `created_at`
- `commentary`: `id`, `match_id`, `ball_seq` (unique per match), `text`, `created_at`

## 4. Reconnect Replay Flow (Planned)

To prevent gaps or duplicates during reconnect:

1. Register the reconnecting socket as a subscriber and buffer incoming live events.
2. Query persisted balls where `seq > since`, ordered by `seq`.
3. Send replayed balls in order.
4. Drain buffered live events with `seq` greater than the replay high-water mark.
5. Switch to normal live delivery; the client deduplicates by `seq`.
