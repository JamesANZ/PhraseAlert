CREATE TABLE "suggestion_cache" (
	"cache_key" text PRIMARY KEY NOT NULL,
	"suggestions" jsonb NOT NULL,
	"expires_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE INDEX "suggestion_cache_expires_at_idx" ON "suggestion_cache" USING btree ("expires_at");