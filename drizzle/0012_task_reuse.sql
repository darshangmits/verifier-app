ALTER TABLE "task" ADD COLUMN "reused_from" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "task_user_email_idx" ON "task" USING btree ("user_id",lower("email")) WHERE status = 'done';