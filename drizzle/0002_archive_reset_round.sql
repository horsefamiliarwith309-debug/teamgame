CREATE TABLE daily_reset_archive (
  round_id TEXT PRIMARY KEY NOT NULL REFERENCES daily_boards(day)
);
--> statement-breakpoint
INSERT INTO daily_reset_archive (round_id)
SELECT day FROM daily_boards WHERE day = date('now', '+8 hours');
