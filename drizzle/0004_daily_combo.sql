ALTER TABLE daily_attempts ADD COLUMN combo INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE daily_attempts ADD COLUMN max_combo INTEGER NOT NULL DEFAULT 0;
