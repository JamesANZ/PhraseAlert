CREATE TABLE "twitter_candidates" (
	"id" text PRIMARY KEY NOT NULL,
	"tweet_id" text NOT NULL,
	"tweet_url" text NOT NULL,
	"author_twitter_id" text NOT NULL,
	"author_handle" text NOT NULL,
	"author_name" text,
	"tweet_text" text NOT NULL,
	"thread_context" text,
	"extracted_phrase" text NOT NULL,
	"watch_id" text,
	"share_token" text,
	"draft_reply" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reply_tweet_id" text,
	"created_at" timestamp NOT NULL,
	"posted_at" timestamp,
	CONSTRAINT "twitter_candidates_tweet_id_unique" UNIQUE("tweet_id")
);
--> statement-breakpoint
CREATE TABLE "twitter_clarifications" (
	"id" text PRIMARY KEY NOT NULL,
	"conversation_id" text NOT NULL,
	"trigger_tweet_id" text NOT NULL,
	"bot_reply_tweet_id" text NOT NULL,
	"user_twitter_id" text NOT NULL,
	"user_twitter_handle" text NOT NULL,
	"root_tweet_id" text NOT NULL,
	"root_tweet_url" text NOT NULL,
	"thread_context" text NOT NULL,
	"proposed_phrase" text NOT NULL,
	"trail" jsonb NOT NULL,
	"turn_count" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'awaiting_user' NOT NULL,
	"resolved_watch_id" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "twitter_clarifications_bot_reply_tweet_id_unique" UNIQUE("bot_reply_tweet_id")
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "twitter_id" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "twitter_handle" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "twitter_linked_at" timestamp;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN "source_tweet_id" text;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN "source_tweet_url" text;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN "source_twitter_handle" text;--> statement-breakpoint
ALTER TABLE "twitter_candidates" ADD CONSTRAINT "twitter_candidates_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "twitter_clarifications" ADD CONSTRAINT "twitter_clarifications_resolved_watch_id_watches_id_fk" FOREIGN KEY ("resolved_watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "twitter_candidates_status_created_idx" ON "twitter_candidates" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "twitter_clarifications_bot_reply_unique" ON "twitter_clarifications" USING btree ("bot_reply_tweet_id");--> statement-breakpoint
CREATE INDEX "twitter_clarifications_conversation_user_idx" ON "twitter_clarifications" USING btree ("conversation_id","user_twitter_id");--> statement-breakpoint
CREATE UNIQUE INDEX "watches_source_tweet_id_unique" ON "watches" USING btree ("source_tweet_id");--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_twitter_id_unique" UNIQUE("twitter_id");