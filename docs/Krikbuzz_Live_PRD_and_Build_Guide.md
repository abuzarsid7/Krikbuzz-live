# Krikbuzz Live --- Product Requirements Document (PRD)

**Project:** Krikbuzz Live: A live cricket match centre with AI\
**Challenge:** India AI Open --- Full Stack Developer\
**Document version:** 1.0\
**Status:** Build specification\
**Primary experience:** Mobile-first web application

------------------------------------------------------------------------

## 1. Product summary

Krikbuzz Live is a real-time cricket match centre that fans can keep
open throughout a match. It provides a live ball-by-ball feed, an
accurate scoreboard, over-by-over predictions, a live leaderboard, fan
chat, AI-generated commentary, and an AI "Ask the match" assistant.

The core product promise is that every connected fan receives each ball
update in sequence, including balls missed during a temporary
disconnection. The live feed must remain independent of AI availability:
AI features may enrich the experience, but must never block or delay
score delivery.

## 2. Problem and opportunity

During a live match, many fans follow the same screen at the same time.
They expect the score to update quickly and consistently, including when
their network briefly drops. They also want context and participation:
commentary, predictions, rankings, and a place to discuss the match.

Krikbuzz Live brings these needs together in one responsive match-centre
experience.

## 3. Goals

1.  Deliver a correct, persistent, sequenced ball-by-ball feed.
2.  Broadcast every new ball to connected clients in near real time.
3.  Recover missed balls in order when a client reconnects.
4.  Calculate a correct scoreboard and run rate from legal and extra
    deliveries.
5.  Let each fan make one prediction per over, lock it when the over
    starts, and score it after the over.
6.  Provide a live leaderboard and rate-limited, moderated match chat.
7.  Provide grounded AI commentary for each ball and grounded answers to
    match questions.
8.  Deliver a usable, responsive mobile-first UI with loading, empty,
    and error states.

## 4. Non-goals

The first release does not need: - A full cricket news, editorial, or
video-streaming platform. - Multi-match tournament administration beyond
what is needed to identify and open a match. - Real-money contests,
prizes, betting, or gambling functionality. - AI-generated score data or
AI as the source of truth for match statistics. - Multi-instance
WebSocket scaling unless time permits as a stretch goal.

## 5. Users and roles

### Fan

-   Creates an account and logs in.
-   Opens the live match centre.
-   Follows the scoreboard and ball feed.
-   Makes one prediction per over.
-   Views the leaderboard.
-   Sends messages in match chat.
-   Asks questions about stored match data.

### Admin

-   Has server-enforced admin permissions.
-   Can start or control the demo ball simulator.
-   Can trigger the simulation endpoint.
-   Can access any additional operational controls implemented for the
    demo.

Roles must be checked on the server. Hiding an admin button in the UI is
not authorization.

## 6. Core user journeys

### 6.1 Sign up and log in

1.  A visitor submits name, email, and password to sign up.
2.  The API validates the input, securely hashes the password, creates
    the user, and returns a bearer token and user object.
3.  The user logs in with email and password.
4.  Protected API routes and WebSocket connections use the authenticated
    identity.

### 6.2 Follow a live match

1.  A fan opens a match page.
2.  The client loads the match and current ball sequence from the API.
3.  The client connects to the match WebSocket using the last sequence
    it has received.
4.  New ball events update the feed and scoreboard.
5.  If the client disconnects, it reconnects with its last sequence and
    receives all missed balls in order before continuing with live
    events.

### 6.3 Predict the next over

1.  Before an over starts, the fan chooses a runs bucket: **0--5**,
    **6--10**, or **11+**.
2.  The API accepts at most one prediction per fan per over.
3.  When the over starts, the prediction is locked.
4.  At the end of the over, the system calculates the actual runs and
    scores the prediction.
5.  The leaderboard reflects the updated points.

Scoring rule from the challenge: **10 points** for the right bucket and
**3 points** for the next-one bucket. The exact definition of "next one"
should be encoded consistently and covered by tests.

### 6.4 Chat with fans

1.  A logged-in fan posts a message in the match chat.
2.  The server enforces the rate limit of **5 messages per 10 seconds**.
3.  The moderation layer checks the message.
4.  Accepted messages are broadcast in real time.
5.  Abusive or disallowed messages are rejected with HTTP **422**.

### 6.5 Use AI

-   The system generates a one-line AI commentary item for every ball
    using ball data only.
-   The fan can ask a question such as "Who is the top scorer?"
-   The assistant answers from stored match data, does not invent
    numbers, and refuses or says it cannot answer when the data is
    insufficient.
-   AI requests and responses must not block the live ball pipeline.

## 7. Functional requirements

### M1 --- Authentication and roles (mandatory)

-   Support sign-up and login.
-   Sign-up request: `POST /api/auth/signup` with
    `{ "email", "password", "name" }`.
-   Login request: `POST /api/auth/login` with
    `{ "email", "password" }`.
-   Both return `{ "token": "...", "user": { ... } }`.
-   Use bearer-token authentication for protected API routes.
-   Enforce `fan` and `admin` roles on the server.
-   Hash passwords; never store plaintext passwords.

### M2 --- Persistent live feed and scoreboard (mandatory)

-   Store users, matches, balls, predictions, and chat messages
    persistently.
-   Every ball has a monotonically increasing sequence number within its
    match.
-   Maintain a correct scoreboard with runs, wickets, overs (legal balls
    only), and run rate.
-   Persist each ball before broadcasting it.
-   Recompute or update scoreboard state deterministically from stored
    ball events.
-   Handle extras and legal-delivery counting correctly.

### M3 --- Real-time delivery and recovery (mandatory)

-   Provide a WebSocket hub at `/ws?matchId=<id>&since=<seq>`.
-   Every ball is a JSON message with `type: "ball"` and an increasing
    integer `seq`.
-   Fan-out each new ball to every connected client for that match.
-   Target delivery: every ball reaches connected clients within **1
    second**.
-   On reconnect, replay every missed ball after the client's `since`
    sequence, in order, before delivering newer live balls.
-   Avoid gaps and duplicate application of events on the client by
    using sequence numbers.

### M4 --- Predictions and leaderboard (mandatory)

-   Provide `POST /api/matches/:id/predictions` with
    `{ "innings", "over", "bucket" }`.
-   Valid buckets are `0-5`, `6-10`, and `11+`.
-   Permit one prediction per fan per over.
-   Lock predictions when the over starts.
-   Score predictions after the over completes: 10 points for the
    correct bucket; 3 points for the next-one bucket.
-   Provide `GET /api/matches/:id/leaderboard`.
-   Return a stable ranking with user identity/display name and points.

### M5 --- Fan chat (mandatory)

-   Provide `POST /api/matches/:id/chat` with `{ "text" }`.
-   Enforce 5 messages per user per 10 seconds.
-   Apply AI moderation.
-   Reject abusive messages with HTTP 422.
-   Broadcast accepted messages to match participants in real time.
-   Validate and limit message length; escape or safely render
    user-provided content.

### M6 --- AI commentary and "Ask the match" (mandatory)

-   Generate one line of commentary for every ball, based only on the
    ball data.
-   Provide `POST /api/matches/:id/ask` with `{ "question" }`.
-   Return `{ "answer": "..." }`.
-   Answer questions from stored match data only.
-   Never invent statistics, players, events, or numbers.
-   If the data cannot support an answer, say so clearly.
-   Keep AI calls asynchronous or otherwise isolated from the live
    scoring and WebSocket path.
-   Add sensible timeouts and fallback behaviour if the AI provider is
    unavailable.

### M7 --- Product quality (mandatory)

-   Responsive, mobile-first UI.
-   Provide loading, empty, success, and error states.
-   Support keyboard navigation and basic screen-reader accessibility.
-   Make connection state visible (connected/reconnecting/offline).
-   Ensure the scoreboard remains readable on small screens.

## 8. Good-to-have and bonus requirements

### G1 --- Multi-instance WebSocket scaling

Scale the WebSocket hub across two instances using Redis pub/sub.

### G2 --- AI innings summary

When an innings ends, generate a summary with three highlights.

### Bonus

-   Push notifications for wickets.
-   An offline-capable PWA for the scorecard.
-   Voice-based "Ask the match".

These are secondary to completing and testing all mandatory
requirements.

## 9. Required API contract

The following routes and shapes are specified by the challenge and
should be treated as compatibility requirements.

  ----------------------------------------------------------------------------------------------------------------------------------
  Method            Endpoint                               Request / behaviour                 Expected response / notes
  ----------------- -------------------------------------- ----------------------------------- -------------------------------------
  GET               `/api/health`                          No auth required                    `{ "status": "ok" }`

  POST              `/api/auth/signup`                     `{ "email", "password", "name" }`   `{ "token": "...", "user": {...} }`

  POST              `/api/auth/login`                      `{ "email", "password" }`           `{ "token": "...", "user": {...} }`

  GET               `/api/matches`                         List matches                        Match list

  GET               `/api/matches/:id/balls?since=<seq>`   Fetch balls after sequence          `{ "balls": [...] }`

  WebSocket         `/ws?matchId=<id>&since=<seq>`         Subscribe and replay after sequence Each ball:
                                                                                               `{ "type": "ball", "seq": ... }`

  POST              `/api/matches/:id/predictions`         `{ "innings", "over", "bucket" }`   Prediction result

  GET               `/api/matches/:id/leaderboard`         Fetch current ranking               Leaderboard

  POST              `/api/matches/:id/chat`                `{ "text" }`                        Accepted message or HTTP 422 when
                                                                                               moderation rejects

  POST              `/api/matches/:id/ask`                 `{ "question" }`                    `{ "answer": "..." }`

  POST              `/api/matches/:id/simulate`            Admin only                          Starts/triggers demo simulation
  ----------------------------------------------------------------------------------------------------------------------------------

The challenge also requires the simulator to create an always-live demo
match with ID `demo`, emitting at least one ball every **3 seconds**,
looping forever.

### Suggested ball event shape

The challenge specifies `type: "ball"` and `seq`, but does not prescribe
every field. A practical event shape is:

``` json
{
  "type": "ball",
  "seq": 42,
  "matchId": "demo",
  "innings": 1,
  "over": 7,
  "ballInOver": 3,
  "batter": "Player A",
  "bowler": "Player B",
  "runs": 1,
  "extras": 0,
  "extraType": null,
  "isWicket": false,
  "isLegal": true,
  "commentary": "A single into the off side."
}
```

This is a proposed implementation shape, not an additional
challenge-mandated contract. Keep the required `type` and `seq` fields
intact.

## 10. Scoreboard and cricket data rules

-   Overs are displayed using legal balls only. For example, 7.3 means
    seven completed overs and three legal balls in the current over; it
    is not the decimal number 7.3.
-   Wides and no-balls do not count as legal balls.
-   Byes and leg-byes generally count as legal balls, unless the
    delivery is otherwise illegal.
-   Team total must include batter runs and extras.
-   Run rate should be calculated from runs scored and legal overs
    completed, with a defined display rule when zero legal balls have
    been bowled.
-   Store enough detail to distinguish batter runs, extras, wickets, and
    legal deliveries.
-   Do not let an AI model calculate or mutate the authoritative score.

## 11. Data model

A relational database such as PostgreSQL is recommended.

### User

-   `id`
-   `name`
-   `email` (unique)
-   `password_hash`
-   `role` (`fan` or `admin`)
-   `created_at`

### Match

-   `id` (include `demo`)
-   `title`
-   `status`
-   `current_innings`
-   `created_at`
-   `updated_at`

### Ball

-   `id`
-   `match_id`
-   `seq` (unique per match)
-   `innings`
-   `over_number`
-   `ball_in_over`
-   `batter_id` or batter name
-   `bowler_id` or bowler name
-   `batter_runs`
-   `extras`
-   `extra_type`
-   `is_wicket`
-   `is_legal`
-   `created_at`

### Prediction

-   `id`
-   `match_id`
-   `user_id`
-   `innings`
-   `over_number`
-   `bucket`
-   `status` (`open`, `locked`, `scored`)
-   `points`
-   `created_at`

Add a unique constraint on `(match_id, user_id, innings, over_number)`.

### ChatMessage

-   `id`
-   `match_id`
-   `user_id`
-   `text`
-   `moderation_status`
-   `created_at`

### Commentary

-   `id`
-   `match_id`
-   `ball_seq`
-   `text`
-   `created_at`

Add a unique constraint on `(match_id, ball_seq)` if there should be
exactly one commentary line per ball.

## 12. Recommended architecture

The challenge permits multiple technology choices. The following is a
practical TypeScript implementation recommendation:

-   **Frontend:** React or Next.js, TypeScript.
-   **Backend:** Node.js with Express or NestJS, TypeScript.
-   **Database:** PostgreSQL.
-   **Realtime:** Socket.IO or native WebSocket.
-   **Cache / pub-sub:** Redis if needed for scaling and rate limiting.
-   **AI:** An LLM provider behind a small server-side adapter.
-   **Deployment:** A static/web frontend host and a Node-capable
    backend host, with managed PostgreSQL.

### Component responsibilities

**Frontend** - Auth pages and token handling. - Match list and
match-centre page. - Scoreboard, ball feed, predictions, leaderboard,
chat, and Ask panel. - WebSocket connection, reconnect logic, and
sequence-aware event handling.

**Backend API** - Auth and authorization. - Match and ball reads. -
Prediction creation, locking, and scoring. - Chat validation, rate
limiting, and moderation. - Ask-the-match retrieval and answer
generation. - Admin-only simulation control.

**Ball simulator** - Produces deterministic or randomized demo
deliveries. - Persists each event with the next sequence number. -
Updates the authoritative score. - Publishes the event after
persistence. - Runs independently from AI commentary generation.

**Realtime hub** - Authenticates clients. - Subscribes clients to a
match. - Replays events after `since`. - Sends new events in sequence. -
Supports reconnect without gaps.

**AI adapter** - Accepts structured, validated match context. - Produces
commentary or answers. - Is not allowed to write score or ball
records. - Has timeout, error handling, and safe fallback responses.

## 13. Non-functional requirements

  -----------------------------------------------------------------------
  Area                                Requirement
  ----------------------------------- -----------------------------------
  Realtime                            Connected clients receive each ball
                                      within 1 second in the evaluation
                                      scenario.

  Recovery                            Reconnecting clients receive every
                                      missed ball in order.

  Persistence                         Ball events and user-generated data
                                      survive server restarts.

  Security                            Password hashing, bearer auth,
                                      server-side roles, input
                                      validation.

  Reliability                         AI outages must not stop score
                                      updates or ball delivery.

  Performance                         Paginate or bound historical
                                      ball/chat responses as data grows.

  Accessibility                       Keyboard access, visible focus,
                                      labels, readable contrast, semantic
                                      controls.

  Observability                       Log errors, simulator activity,
                                      sequence gaps, and WebSocket
                                      connection events.
  -----------------------------------------------------------------------

## 14. Evaluation alignment

The challenge evaluation checklist assigns:

  ------------------------------------------------------------------------
  Area                  What is evaluated                           Points
  --------------------- --------------------- ----------------------------
  Auth and roles        Secure auth, roles on                           10
                        server                

  Live feed and data    Sequenced balls,                                12
  model                 replay, correct       
                        scoreboard            

  Realtime              50 clients, every                               20
                        ball to every client  
                        within 1 second,      
                        reconnect replay      

  Predictions and       Locking, scoring, no                            15
  leaderboard           double predictions    

  Fan chat              Realtime, rate limit,                           10
                        AI moderation         

  AI features           Grounded commentary                             18
                        and answers,          
                        guardrails            

  Engineering           Contract tests, unit                            15
                        tests, docs, commits, 
                        UX                    

  Bonus                 Any working live                               +30
                        bonus feature         
  ------------------------------------------------------------------------

**Build priority:** M1 → M2 → M3 → M4 → M5 → M6 → M7, with testing
throughout. Realtime and data correctness carry high evaluation weight.
Do not spend time on bonus features before the mandatory contract works.

## 15. Acceptance criteria

The product is ready for submission when all of the following can be
demonstrated:

1.  A user can sign up, log in, and receive a token.
2.  A fan cannot invoke admin-only simulation actions.
3.  `GET /api/health` returns exactly the required status shape.
4.  The `demo` match continuously emits at least one ball every three
    seconds.
5.  Every stored ball has a strictly increasing match sequence number.
6.  The scoreboard reflects runs, wickets, legal overs, and run rate
    correctly.
7.  A client can fetch balls after a given sequence.
8.  A client that reconnects with `since=<last-seq>` receives all missed
    balls in order and then live events.
9.  Connected test clients receive each ball within one second under the
    required test load.
10. A fan can submit only one prediction per over; it locks when the
    over starts and is scored after the over.
11. The leaderboard updates based on prediction points.
12. Chat enforces the stated rate limit and rejects moderated abusive
    content with HTTP 422.
13. Each ball receives one line of grounded AI commentary, without
    delaying the live feed.
14. Ask-the-match answers from stored data and admits when the answer is
    unavailable.
15. The UI works on mobile and includes loading, empty, and error
    states.
16. README and ARCHITECTURE documentation explain setup, design,
    environment variables, API, WebSocket flow, and testing.

## 16. Risks and mitigations

  -----------------------------------------------------------------------
  Risk                                Mitigation
  ----------------------------------- -----------------------------------
  Reconnect race causes missing or    Use sequence numbers; replay from
  duplicate balls                     persistence; coordinate replay and
                                      live subscription carefully; make
                                      client updates idempotent.

  Scoreboard becomes inconsistent     Treat ball events as source of
                                      truth; use transactions and tested
                                      score calculations.

  AI latency blocks live feed         Persist and broadcast ball first;
                                      generate AI output asynchronously.

  Duplicate predictions               Enforce a database unique
                                      constraint and validate state on
                                      the server.

  Chat abuse or spam                  Rate limit, moderate, validate
                                      length, and safely render text.

  Simulator creates duplicate         Allocate sequence numbers
  sequence numbers                    atomically per match.

  Deployment host sleeps or drops     Select a host that supports
  sockets                             persistent WebSocket connections
                                      and verify the live link
                                      externally.
  -----------------------------------------------------------------------

## 17. Testing strategy

### Unit tests

-   Legal-ball and over calculations.
-   Runs, extras, wickets, and run-rate calculations.
-   Prediction bucket selection and scoring.
-   Prediction lock timing.
-   Role checks and rate-limit windows.
-   AI grounding/fallback behaviour.

### API contract tests

-   Health response.
-   Signup and login response shapes.
-   Match and ball retrieval.
-   Prediction duplicate rejection.
-   Chat moderation response.
-   Ask response shape.
-   Admin-only simulation access.

### Realtime integration tests

-   New ball delivery to multiple clients.
-   Sequence ordering.
-   Reconnect replay after a known sequence.
-   No gaps or duplicates when replay transitions to live delivery.
-   50-client delivery latency target.

### Manual product checks

-   Small-screen layout.
-   Loading, empty, error, and offline/reconnecting states.
-   Keyboard navigation and screen-reader labels.
-   Live deployment remains available without the developer's machine
    running.

## 18. Delivery and submission checklist

The challenge submission form shown in the supplied registration PDF
asks for: - A public GitHub repository link. - A live link to the
working solution. - A three-line description of what was built, how it
was built, and what comes next. - Confirmation that the public
repository includes `README.md` and `ARCHITECTURE.md`, and that the
entrant built it themselves and understands every line.

The PDF also states that the live solution should stay up until 31
January. Check the challenge portal for the current submission deadline
and any updates before submitting.

------------------------------------------------------------------------

# Step-by-step project build guide

This guide assumes a single Git repository at the project root, with
separate `frontend/` and `backend/` directories. Do not initialize
nested Git repositories inside those directories.

## Phase 1 --- Prepare the repository

### Step 1. Create the root project

``` bash
mkdir krikbuzz-live
cd krikbuzz-live
git init
```

Create the top-level folders:

``` bash
mkdir frontend backend docs
```

Recommended layout:

``` text
krikbuzz-live/
├── frontend/
├── backend/
├── docs/
│   ├── PRD.md
│   └── ARCHITECTURE.md
├── .gitignore
├── README.md
└── package.json
```

Keep one `.git` directory at the root. The frontend and backend are
folders in the same repository.

### Step 2. Add a root `.gitignore`

``` gitignore
# Dependencies
node_modules/
.pnp/
.pnp.js

# Build output
dist/
build/
.next/
out/
coverage/

# Environment files
.env
.env.*
!.env.example

# Logs
*.log
npm-debug.log*
yarn-debug.log*
pnpm-debug.log*

# OS / editor
.DS_Store
Thumbs.db
.vscode/
.idea/

# Test / temporary output
.tmp/
.temp/

# Local databases and uploaded files
*.sqlite
*.sqlite3
uploads/
```

Do not commit secrets, real `.env` files, generated build folders, or
dependencies.

## Phase 2 --- Set up the backend

### Step 3. Initialize the backend TypeScript project

``` bash
cd backend
npm init -y
npm install express cors dotenv helmet bcrypt jsonwebtoken zod
npm install socket.io pg
npm install -D typescript tsx @types/node @types/express @types/cors @types/bcrypt @types/jsonwebtoken
npx tsc --init
```

Add scripts to `backend/package.json`:

``` json
{
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "build": "tsc",
    "start": "node dist/server.js",
    "typecheck": "tsc --noEmit"
  }
}
```

Configure TypeScript for a Node runtime and compile `src` into `dist`.
If using ESM, set `type: "module"` and align `module`/`moduleResolution`
in `tsconfig.json`; otherwise use CommonJS consistently.

### Step 4. Create backend folders

``` bash
mkdir -p src/config src/db src/middleware src/routes src/services src/sockets src/simulator src/utils src/types
```

Suggested structure:

``` text
backend/
├── src/
│   ├── server.ts
│   ├── app.ts
│   ├── config/
│   │   └── env.ts
│   ├── db/
│   │   ├── pool.ts
│   │   └── schema.sql
│   ├── middleware/
│   │   ├── auth.ts
│   │   ├── requireRole.ts
│   │   ├── errorHandler.ts
│   │   └── rateLimit.ts
│   ├── routes/
│   │   ├── auth.ts
│   │   ├── matches.ts
│   │   ├── predictions.ts
│   │   ├── leaderboard.ts
│   │   ├── chat.ts
│   │   └── ai.ts
│   ├── services/
│   │   ├── authService.ts
│   │   ├── matchService.ts
│   │   ├── scoreService.ts
│   │   ├── predictionService.ts
│   │   ├── chatService.ts
│   │   └── aiService.ts
│   ├── sockets/
│   │   └── matchSocket.ts
│   ├── simulator/
│   │   └── ballSimulator.ts
│   ├── utils/
│   └── types/
├── .env.example
├── package.json
└── tsconfig.json
```

### Step 5. Configure environment variables

Create `backend/.env.example`:

``` env
PORT=4000
DATABASE_URL=postgresql://postgres:password@localhost:5432/krikbuzz
JWT_SECRET=replace_with_a_long_random_secret
FRONTEND_URL=http://localhost:5173
AI_PROVIDER_API_KEY=
```

Copy it to `.env` and replace local values. Never commit `.env`.

### Step 6. Implement the backend in dependency order

1.  `GET /api/health` and central error handling.
2.  Database connection and schema/migrations.
3.  Signup, login, password hashing, JWT verification.
4.  Server-side fan/admin authorization.
5.  Match list and ball-history endpoints.
6.  Score calculation and ball persistence.
7.  Simulator for the `demo` match.
8.  WebSocket authentication, subscription, replay, and live fan-out.
9.  Prediction create/lock/score and leaderboard.
10. Chat rate limiting and moderation.
11. AI commentary and Ask-the-match.

After each item, add tests before moving on.

## Phase 3 --- Set up the frontend

### Step 7. Create the frontend app

From the project root:

``` bash
cd frontend
npm create vite@latest . -- --template react-ts
npm install
npm install react-router-dom socket.io-client
```

Add a frontend `.env.example`:

``` env
VITE_API_URL=http://localhost:4000
VITE_SOCKET_URL=http://localhost:4000
```

### Step 8. Create frontend folders

``` bash
mkdir -p src/api src/components src/features/auth src/features/matches src/features/scoreboard src/features/predictions src/features/leaderboard src/features/chat src/features/ai src/hooks src/pages src/types
```

Suggested structure:

``` text
frontend/
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── api/
│   │   └── client.ts
│   ├── components/
│   ├── features/
│   │   ├── auth/
│   │   ├── matches/
│   │   ├── scoreboard/
│   │   ├── predictions/
│   │   ├── leaderboard/
│   │   ├── chat/
│   │   └── ai/
│   ├── hooks/
│   ├── pages/
│   └── types/
├── .env.example
└── package.json
```

### Step 9. Build screens in this order

1.  Signup and login.
2.  Match list.
3.  Match centre shell and responsive navigation.
4.  Scoreboard and ball-by-ball feed.
5.  WebSocket connection indicator and reconnect recovery.
6.  Prediction form and locked/submitted states.
7.  Leaderboard.
8.  Fan chat.
9.  AI commentary and Ask-the-match panel.
10. Loading, empty, error, and offline states.

Keep the scoreboard usable even if the AI panel fails.

## Phase 4 --- Database and real-time correctness

### Step 10. Create the database schema

Create tables for: - users - matches - balls - predictions -
chat_messages - commentary

Add database constraints for unique email, unique ball sequence per
match, and one prediction per user per over. Add indexes for
`(match_id, seq)`, match chat chronology, and leaderboard queries.

### Step 11. Implement ball sequencing safely

For every simulated delivery: 1. Start a database transaction. 2.
Allocate the next sequence number atomically for the match. 3. Insert
the ball. 4. Update or derive the scoreboard. 5. Commit. 6. Publish the
event to the WebSocket hub.

Never broadcast a ball before it is persisted. The persisted sequence is
the recovery cursor.

### Step 12. Implement reconnect replay without a race

A safe approach is: 1. Register the socket as a subscriber and buffer
incoming live events. 2. Read persisted balls where `seq > since`,
ordered by `seq`. 3. Send the replay in order. 4. Drain buffered live
events with sequence numbers greater than the replay high-water mark. 5.
Continue normal live delivery. 6. On the client, ignore already-applied
sequence numbers and detect gaps.

Test this carefully; a simple "fetch history, then subscribe" flow can
miss a ball between those operations.

## Phase 5 --- Testing and polish

### Step 13. Test the API contract

Use an API client or automated integration tests to verify every
required route and response shape. Test unauthorized requests, invalid
payloads, duplicate predictions, and rejected chat messages.

### Step 14. Test realtime behaviour

Open multiple browser tabs or run a small client test: - Confirm every
ball reaches connected clients. - Disconnect one client. - Let several
balls arrive. - Reconnect using the last received `seq`. - Confirm every
missed ball arrives in order, with no duplicates. - Run a 50-client test
and measure the one-second delivery target.

### Step 15. Test cricket calculations

Create test cases for: - Dot ball. - Batter scoring runs. - Wide. -
No-ball. - Bye and leg-bye. - Wicket. - Over completion. - Run-rate
calculation. - Innings transition.

### Step 16. Finish the UX and documentation

-   Check mobile, tablet, and desktop widths.
-   Add visible connection status.
-   Add keyboard focus and accessible labels.
-   Add useful error messages and retry behaviour.
-   Write `README.md` with install, run, test, and deployment steps.
-   Write `ARCHITECTURE.md` with component diagram/description, data
    model, API contract, WebSocket sequence/replay design, and AI
    guardrails.
-   Keep commits small and meaningful.

## Phase 6 --- Run locally and deploy

### Step 17. Run the services locally

Terminal 1:

``` bash
cd backend
npm run dev
```

Terminal 2:

``` bash
cd frontend
npm run dev
```

Verify the backend health endpoint and confirm the frontend can sign in
and load the demo match.

### Step 18. Deploy

1.  Provision a managed PostgreSQL database.
2.  Deploy the backend to a host that supports persistent WebSocket
    connections.
3.  Configure backend environment variables and database migrations.
4.  Deploy the frontend and set its API and socket URLs to the deployed
    backend.
5.  Configure CORS and WebSocket origins.
6.  Start the demo simulator on the server, not on a developer laptop.
7.  Test the live URL from a separate device/network.
8.  Verify the solution remains available independently of your local
    machine.

### Step 19. Prepare the submission

-   Push a **public** repository created for the challenge.
-   Include `README.md` and `ARCHITECTURE.md`.
-   Add the deployed live URL.
-   Verify all mandatory requirements against the acceptance criteria.
-   Prepare the requested three-line project description.
-   Check the challenge portal for the current deadline and submission
    instructions.

------------------------------------------------------------------------

## Recommended build order if time is limited

1.  Health route, database, auth, and roles.
2.  Demo match, ball persistence, score calculation.
3.  WebSocket broadcast and reconnect replay.
4.  Prediction locking, scoring, leaderboard.
5.  Chat and moderation.
6.  AI commentary and Ask-the-match.
7.  Responsive polish, tests, documentation, deployment.
8.  Bonus features only after the mandatory requirements are stable.

**Important engineering principle:** The database-backed ball event
stream is the source of truth. The scoreboard, WebSocket feed,
predictions, and AI commentary should derive from it; AI must never
become the authority for live match state.
