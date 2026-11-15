CREATE TABLE "trend_boards" (
	"cache_key" text PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL,
	"fetched_at" timestamp NOT NULL,
	"expires_at" timestamp NOT NULL
);
