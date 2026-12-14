ALTER TABLE "job" ADD COLUMN "share_token" text;--> statement-breakpoint
CREATE UNIQUE INDEX "job_share_token_idx" ON "job" USING btree ("share_token");