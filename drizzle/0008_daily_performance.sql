-- Personal history and last result, newest first.
CREATE INDEX daily_player_history ON daily_attempts(user_id, day DESC) WHERE excluded = 0;
--> statement-breakpoint
-- Expired games can still have a null finish time. Seek by expiry before checking their round.
CREATE INDEX daily_open_expiry ON daily_attempts(expires_at, day) WHERE finished_at IS NULL;
