CREATE TABLE player_profiles (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id),
  joined_at INTEGER,
  title TEXT
);
--> statement-breakpoint
CREATE TABLE activity_counts (
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (day, kind)
);
