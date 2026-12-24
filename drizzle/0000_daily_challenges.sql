CREATE TABLE daily_boards (
  day TEXT PRIMARY KEY NOT NULL,
  board TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE daily_attempts (
  day TEXT NOT NULL REFERENCES daily_boards(day),
  user_id TEXT NOT NULL,
  nickname TEXT NOT NULL,
  avatar TEXT NOT NULL,
  board TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_score_at INTEGER,
  finished_at INTEGER,
  PRIMARY KEY (day, user_id)
);
--> statement-breakpoint
CREATE INDEX daily_attempt_scores ON daily_attempts (day, score DESC);
--> statement-breakpoint
CREATE TABLE accounts (
  id TEXT PRIMARY KEY NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL,
  avatar TEXT NOT NULL,
  password_hash TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE account_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES accounts(id),
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_session_expiry ON account_sessions (expires_at);
--> statement-breakpoint
CREATE TABLE account_limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  hits INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
