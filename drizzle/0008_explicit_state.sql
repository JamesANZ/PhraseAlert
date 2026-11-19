ALTER TABLE "checks" ADD COLUMN "outcome" text DEFAULT 'quiet';--> statement-breakpoint
UPDATE "checks"
SET "outcome" = CASE
  WHEN "escalated" = true THEN 'needs_corroboration'
  WHEN "verdict" = 'TRIGGERED' THEN 'notify'
  ELSE 'quiet'
END
WHERE "outcome" IS NULL OR "outcome" = 'quiet';--> statement-breakpoint
ALTER TABLE "checks" ALTER COLUMN "outcome" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "checks" DROP COLUMN "escalated";--> statement-breakpoint
UPDATE "watches"
SET "spec" = jsonb_set(
  "spec",
  '{monitoring_plan,revisit}',
  CASE
    WHEN COALESCE(("spec"->'monitoring_plan'->'revisit'->>'allowed')::boolean, false)
    THEN jsonb_build_object(
      'mode', 'allow',
      'domains', COALESCE("spec"->'monitoring_plan'->'revisit'->'domains', '[]'::jsonb),
      'max_revisits_per_url', COALESCE(("spec"->'monitoring_plan'->'revisit'->>'max_revisits_per_url')::int, 2)
    )
    ELSE jsonb_build_object('mode', 'never')
  END
)
WHERE "spec"->'monitoring_plan'->'revisit' ? 'allowed';--> statement-breakpoint
UPDATE "watches"
SET "spec" = jsonb_set(
  "spec",
  '{plan_state,scheduled_follow_up}',
  jsonb_build_object(
    'eligible_at', "spec"->'plan_state'->'scheduled_follow_up'->>'eligible_at',
    'work',
    CASE
      WHEN COALESCE(("spec"->'plan_state'->'scheduled_follow_up'->>'use_follow_up_queries')::boolean, false)
           AND jsonb_array_length(COALESCE("spec"->'plan_state'->'scheduled_follow_up'->'revisit_urls', '[]'::jsonb)) > 0
      THEN jsonb_build_object(
        'kind', 'queries_and_revisit',
        'revisit_urls', "spec"->'plan_state'->'scheduled_follow_up'->'revisit_urls'
      )
      WHEN COALESCE(("spec"->'plan_state'->'scheduled_follow_up'->>'use_follow_up_queries')::boolean, false)
      THEN jsonb_build_object('kind', 'queries')
      WHEN jsonb_array_length(COALESCE("spec"->'plan_state'->'scheduled_follow_up'->'revisit_urls', '[]'::jsonb)) > 0
      THEN jsonb_build_object(
        'kind', 'revisit',
        'revisit_urls', "spec"->'plan_state'->'scheduled_follow_up'->'revisit_urls'
      )
      ELSE jsonb_build_object('kind', 'baseline')
    END
  )
)
WHERE "spec"->'plan_state'->'scheduled_follow_up' IS NOT NULL
  AND "spec"->'plan_state'->'scheduled_follow_up' <> 'null'::jsonb
  AND ("spec"->'plan_state'->'scheduled_follow_up') ? 'use_follow_up_queries';
