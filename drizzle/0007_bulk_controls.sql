ALTER TABLE task ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS task_job_updated_idx ON task (job_id, updated_at);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION touch_task_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = clock_timestamp();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS task_updated_at ON task;
--> statement-breakpoint
CREATE TRIGGER task_updated_at BEFORE UPDATE ON task
FOR EACH ROW EXECUTE FUNCTION touch_task_updated_at();
--> statement-breakpoint
-- Older dispatchers saved exhausted engine failures as unknown, without a charge.
UPDATE task SET status = 'failed', reachable = NULL
WHERE status = 'done' AND reachable = 'unknown' AND jsonb_typeof(result->'error') = 'string';
