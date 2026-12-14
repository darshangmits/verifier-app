-- Run through npm run db:migrate: it sets the session time zone to APP_TIMEZONE
-- and holds the dispatcher's advisory lock, preventing concurrent charges/refunds.
-- Keep existing counters when they already include more attempts than task rows.
INSERT INTO daily_usage (user_id, day, used)
SELECT user_id, started_at::date, count(*)::integer
FROM task
WHERE started_at IS NOT NULL
GROUP BY user_id, started_at::date
ON CONFLICT (user_id, day) DO UPDATE
SET used = greatest(daily_usage.used, EXCLUDED.used);
