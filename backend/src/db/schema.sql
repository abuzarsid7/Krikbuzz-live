-- Krikbuzz Live PostgreSQL Schema
-- Idempotent DDL aligned with PRD Section 11 & Step 10

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('upcoming', 'live', 'completed')),
  current_innings SMALLINT NOT NULL DEFAULT 1 CHECK (current_innings >= 1),
  last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS balls (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK (seq > 0),
  innings SMALLINT NOT NULL CHECK (innings >= 1),
  over_number SMALLINT NOT NULL CHECK (over_number >= 0),
  ball_in_over SMALLINT NOT NULL CHECK (ball_in_over >= 0),
  batter TEXT NOT NULL,
  bowler TEXT NOT NULL,
  batter_runs SMALLINT NOT NULL DEFAULT 0 CHECK (batter_runs >= 0),
  extras SMALLINT NOT NULL DEFAULT 0 CHECK (extras >= 0),
  extra_type TEXT CHECK (
    extra_type IS NULL OR extra_type IN ('wide', 'noball', 'bye', 'legbye', 'penalty')
  ),
  is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
  is_legal BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, seq)
);

CREATE TABLE IF NOT EXISTS predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings SMALLINT NOT NULL CHECK (innings >= 1),
  over_number SMALLINT NOT NULL CHECK (over_number >= 0),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'locked', 'scored')),
  points SMALLINT NOT NULL DEFAULT 0 CHECK (points >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, user_id, innings, over_number)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (
    moderation_status IN ('approved', 'rejected', 'pending')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commentary (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  ball_seq INTEGER NOT NULL CHECK (ball_seq > 0),
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, ball_seq),
  FOREIGN KEY (match_id, ball_seq) REFERENCES balls(match_id, seq) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, endpoint)
);

-- Indexes for replay, scoreboard, chat chronology, leaderboard, and push queries
CREATE INDEX IF NOT EXISTS idx_balls_match_seq
  ON balls (match_id, seq);

CREATE INDEX IF NOT EXISTS idx_balls_match_innings_over
  ON balls (match_id, innings, over_number);

CREATE INDEX IF NOT EXISTS idx_chat_messages_match_created
  ON chat_messages (match_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_predictions_match_leaderboard
  ON predictions (match_id, user_id, points);

CREATE INDEX IF NOT EXISTS idx_predictions_match_over_status
  ON predictions (match_id, innings, over_number, status);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_match
  ON push_subscriptions (match_id);

-- Ensure the always-live demo match exists
INSERT INTO matches (id, title, status, current_innings)
VALUES ('demo', 'India vs Australia — Live Demo Match', 'live', 1)
ON CONFLICT (id) DO NOTHING;
