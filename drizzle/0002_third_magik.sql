ALTER TABLE "checks" DROP CONSTRAINT IF EXISTS "checks_watch_id_fkey";
--> statement-breakpoint
ALTER TABLE "checks" DROP CONSTRAINT IF EXISTS "checks_watch_id_watches_id_fk";
--> statement-breakpoint
ALTER TABLE "checks" ALTER COLUMN "watch_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "search_group_id" text;
--> statement-breakpoint
UPDATE "checks" AS c
SET "search_group_id" = COALESCE(w.search_group_id, w.id)
FROM "watches" AS w
WHERE c.watch_id = w.id AND c.search_group_id IS NULL;
--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "checks_search_group_ran_idx" ON "checks" USING btree ("search_group_id", "ran_at");
