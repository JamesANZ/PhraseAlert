CREATE TABLE IF NOT EXISTS "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"email" text NOT NULL UNIQUE,
	"emailVerified" timestamp,
	"image" text,
	"plan" text DEFAULT 'free' NOT NULL,
	"stripe_customer_id" text,
	"plan_period_end" timestamp,
	"billing_mode" text DEFAULT 'none' NOT NULL,
	"phone_e164" text,
	"phone_verified_at" timestamp,
	"webhook_url" text,
	"webhook_secret" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "watches" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "user"("id"),
	"raw_input" text NOT NULL,
	"spec" jsonb NOT NULL,
	"status" text DEFAULT 'watching' NOT NULL,
	"created_at" text NOT NULL,
	"triggered_at" text,
	"last_activity_at" text,
	"last_viewed_at" text,
	"starred" boolean DEFAULT false NOT NULL,
	"share_token" text,
	"search_group_id" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "checks" (
	"id" text PRIMARY KEY NOT NULL,
	"watch_id" text NOT NULL REFERENCES "watches"("id") ON DELETE CASCADE,
	"ran_at" text NOT NULL,
	"sources_retrieved" integer DEFAULT 0 NOT NULL,
	"sources_evaluated" integer DEFAULT 0 NOT NULL,
	"verdict" text,
	"confidence" integer,
	"model_used" text,
	"escalated" boolean DEFAULT false NOT NULL,
	"cost_cents" integer DEFAULT 0 NOT NULL,
	"decide_reasoning" text,
	"findings_summary" text,
	"check_trace" jsonb
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "evidence" (
	"id" text PRIMARY KEY NOT NULL,
	"check_id" text NOT NULL REFERENCES "checks"("id") ON DELETE CASCADE,
	"url" text NOT NULL,
	"domain" text NOT NULL,
	"title" text,
	"published_at" text,
	"snippet" text,
	"verdict" text,
	"confidence" integer,
	"reasoning" text,
	"quote" text,
	"claimed_value" text,
	"event_date_claimed" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account" (
	"userId" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"type" text NOT NULL,
	"provider" text NOT NULL,
	"providerAccountId" text NOT NULL,
	"refresh_token" text,
	"access_token" text,
	"expires_at" integer,
	"token_type" text,
	"scope" text,
	"id_token" text,
	"session_state" text,
	PRIMARY KEY ("provider", "providerAccountId")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "session" (
	"sessionToken" text PRIMARY KEY NOT NULL,
	"userId" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"expires" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "verificationToken" (
	"identifier" text NOT NULL,
	"token" text NOT NULL,
	"expires" timestamp NOT NULL,
	PRIMARY KEY ("identifier", "token")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "billing_events" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"event_type" text NOT NULL,
	"processed_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"provider" text NOT NULL,
	"provider_ref" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"current_period_end" timestamp,
	"amount_cents" integer DEFAULT 900 NOT NULL,
	"currency" text DEFAULT 'usd' NOT NULL,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "retrieval_cache" (
	"cache_key" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"expires_at" timestamp NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "phone_e164" text;
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "phone_verified_at" timestamp;
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "webhook_url" text;
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "webhook_secret" text;
--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "last_activity_at" text;
--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "last_viewed_at" text;
--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "starred" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "share_token" text;
--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "search_group_id" text;
--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN IF NOT EXISTS "decide_reasoning" text;
--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN IF NOT EXISTS "findings_summary" text;
--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN IF NOT EXISTS "check_trace" jsonb;
--> statement-breakpoint
ALTER TABLE "evidence" ADD COLUMN IF NOT EXISTS "title" text;
--> statement-breakpoint
ALTER TABLE "evidence" ADD COLUMN IF NOT EXISTS "confidence" integer;
--> statement-breakpoint
ALTER TABLE "evidence" ADD COLUMN IF NOT EXISTS "quote" text;
--> statement-breakpoint
ALTER TABLE "evidence" ADD COLUMN IF NOT EXISTS "claimed_value" text;
--> statement-breakpoint
ALTER TABLE "evidence" ADD COLUMN IF NOT EXISTS "event_date_claimed" text;
--> statement-breakpoint
UPDATE "watches" SET "search_group_id" = "id" WHERE "search_group_id" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watches_share_token_unique" ON "watches" USING btree ("share_token");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watches_search_group_id_idx" ON "watches" USING btree ("search_group_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watches_user_search_group_unique" ON "watches" USING btree ("user_id", "search_group_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "subscriptions_provider_ref_unique" ON "subscriptions" USING btree ("provider", "provider_ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "retrieval_cache_expires_at_idx" ON "retrieval_cache" USING btree ("expires_at");
