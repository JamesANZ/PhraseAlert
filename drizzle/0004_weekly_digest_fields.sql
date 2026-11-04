ALTER TABLE "user" ADD COLUMN "weekly_digest_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "weekly_digest_last_sent_at" timestamp;