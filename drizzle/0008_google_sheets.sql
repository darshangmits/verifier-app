CREATE TABLE "google_connection" (
	"user_id" text PRIMARY KEY NOT NULL,
	"google_email" text,
	"refresh_token" text NOT NULL,
	"scope" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job" ADD COLUMN "sheet" jsonb;--> statement-breakpoint
ALTER TABLE "job" ADD COLUMN "sheet_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "source_row" integer;--> statement-breakpoint
ALTER TABLE "google_connection" ADD CONSTRAINT "google_connection_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_sheet_idx" ON "job" USING btree ("created_at") WHERE sheet IS NOT NULL;