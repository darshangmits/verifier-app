CREATE TABLE "delivery_report" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"email" text NOT NULL,
	"outcome" text NOT NULL,
	"verdict" text,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "delivery_report" ADD CONSTRAINT "delivery_report_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_report_user_email_idx" ON "delivery_report" USING btree ("user_id","email");--> statement-breakpoint
CREATE INDEX "delivery_report_created_idx" ON "delivery_report" USING btree ("created_at");