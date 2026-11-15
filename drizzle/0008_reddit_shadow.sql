CREATE TABLE "reddit_candidates" (
	"id" text PRIMARY KEY NOT NULL,
	"thing_id" text NOT NULL,
	"permalink" text NOT NULL,
	"author_reddit_id" text NOT NULL,
	"author_username" text NOT NULL,
	"body" text NOT NULL,
	"thread_context" text,
	"extracted_phrase" text NOT NULL,
	"watch_id" text,
	"share_token" text,
	"draft_reply" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reply_id" text,
	"created_at" timestamp NOT NULL,
	"posted_at" timestamp,
	CONSTRAINT "reddit_candidates_thing_id_unique" UNIQUE("thing_id")
);
--> statement-breakpoint
CREATE TABLE "reddit_clarifications" (
	"id" text PRIMARY KEY NOT NULL,
	"conversation_id" text NOT NULL,
	"trigger_comment_id" text NOT NULL,
	"bot_reply_id" text NOT NULL,
	"user_reddit_id" text NOT NULL,
	"user_reddit_username" text NOT NULL,
	"root_thing_id" text NOT NULL,
	"permalink" text NOT NULL,
	"thread_context" text NOT NULL,
	"proposed_phrase" text NOT NULL,
	"trail" jsonb NOT NULL,
	"turn_count" integer DEFAULT 1 NOT NULL,
	"delivery" text DEFAULT 'comment' NOT NULL,
	"status" text DEFAULT 'awaiting_user' NOT NULL,
	"resolved_watch_id" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "reddit_clarifications_bot_reply_id_unique" UNIQUE("bot_reply_id")
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "reddit_id" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "reddit_username" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "reddit_linked_at" timestamp;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN "source_reddit_comment_id" text;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN "source_reddit_url" text;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN "source_reddit_username" text;--> statement-breakpoint
ALTER TABLE "reddit_candidates" ADD CONSTRAINT "reddit_candidates_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reddit_clarifications" ADD CONSTRAINT "reddit_clarifications_resolved_watch_id_watches_id_fk" FOREIGN KEY ("resolved_watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reddit_candidates_status_created_idx" ON "reddit_candidates" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reddit_clarifications_bot_reply_unique" ON "reddit_clarifications" USING btree ("bot_reply_id");--> statement-breakpoint
CREATE INDEX "reddit_clarifications_conversation_user_idx" ON "reddit_clarifications" USING btree ("conversation_id","user_reddit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "watches_source_reddit_comment_id_unique" ON "watches" USING btree ("source_reddit_comment_id");--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_reddit_id_unique" UNIQUE("reddit_id");
