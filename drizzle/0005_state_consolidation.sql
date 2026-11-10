UPDATE "watches"
SET "spec" = ("spec" - 'status' - 'user_id' - 'check_frequency')
WHERE "spec" ?| array['status', 'user_id', 'check_frequency'];--> statement-breakpoint
UPDATE "watches"
SET "spec" = jsonb_set(
  "spec",
  '{plan_state}',
  (("spec"->'plan_state') - 'pending_follow_up' - 'next_eligible_at' - 'pending_actions')
  || jsonb_build_object(
    'scheduled_follow_up',
    CASE
      WHEN COALESCE(("spec"->'plan_state'->>'pending_follow_up')::boolean, false)
           AND ("spec"->'plan_state'->>'next_eligible_at') IS NOT NULL
      THEN jsonb_build_object(
        'eligible_at', "spec"->'plan_state'->>'next_eligible_at',
        'use_follow_up_queries', COALESCE(("spec"->'plan_state'->'pending_actions'->>'use_follow_up_queries')::boolean, false),
        'revisit_urls', COALESCE("spec"->'plan_state'->'pending_actions'->'revisit_urls', '[]'::jsonb)
      )
      ELSE 'null'::jsonb
    END
  )
)
WHERE "spec"->'plan_state' IS NOT NULL
  AND ("spec"->'plan_state') ?| array['pending_follow_up', 'next_eligible_at', 'pending_actions'];--> statement-breakpoint
UPDATE "subscriptions" AS s
SET "status" = 'expired',
    "updated_at" = NOW()
FROM "user" AS u
WHERE s."user_id" = u."id"
  AND s."status" = 'active'
  AND s."current_period_end" <= NOW()
  AND u."plan" = 'free';
