CREATE TABLE game_admins (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id)
);
--> statement-breakpoint
ALTER TABLE accounts ADD COLUMN unranked INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE daily_attempts ADD COLUMN excluded INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE practice_records ADD COLUMN excluded INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE moderation_log (
  id INTEGER PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES accounts(id),
  player_id TEXT NOT NULL REFERENCES accounts(id),
  action TEXT NOT NULL,
  record_key TEXT,
  created_at INTEGER NOT NULL
);
