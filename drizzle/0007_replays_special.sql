ALTER TABLE daily_attempts ADD COLUMN replay TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
CREATE TABLE special_boards (
  week TEXT PRIMARY KEY NOT NULL,
  board TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE special_scores (
  week TEXT NOT NULL REFERENCES special_boards(week),
  user_id TEXT NOT NULL REFERENCES accounts(id),
  score INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (week, user_id)
);
