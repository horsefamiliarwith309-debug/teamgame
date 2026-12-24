CREATE TABLE practice_runs (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  board TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  final_score INTEGER
);
--> statement-breakpoint
CREATE INDEX practice_runs_expiry ON practice_runs (expires_at);
--> statement-breakpoint
CREATE TABLE practice_records (
  day TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES accounts(id),
  score INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (day, user_id)
);
--> statement-breakpoint
CREATE INDEX practice_today_scores ON practice_records (day, score DESC, recorded_at);
--> statement-breakpoint
CREATE INDEX practice_history_scores ON practice_records (score DESC, recorded_at);
--> statement-breakpoint
CREATE INDEX practice_personal_scores ON practice_records (user_id, score DESC);
