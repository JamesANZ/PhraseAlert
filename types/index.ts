/**
 * @title PhraseAlert core types
 * @notice Shared Zod schemas and TypeScript types for watches, detection, retrieval, and eval fixtures.
 * @dev All runtime validation flows through these schemas. API routes and the judgment pipeline import from here.
 * @custom:phase 1
 */
import { z } from "zod";

/** @notice Lifecycle state of a saved watch. @dev Only `watching` counts toward active-watch limits; `paused` and `triggered` do not. */
export const WatchStatusSchema = z.enum(["watching", "triggered", "paused"]);

/** @dev Hard caps on AI-authored monitoring plans so bad model output cannot blow up cost. */
export const PLAN_MAX_QUERIES = 4;
export const PLAN_MAX_QUERY_LENGTH = 200;
export const PLAN_MAX_REVISIT_DOMAINS = 10;
export const PLAN_MAX_REVISITS_PER_URL = 3;
export const PLAN_MAX_REVISIT_URLS_PER_ROUND = 3;
export const PLAN_MAX_RECHECK_HOURS = 24;
export const MAX_ALLOWED_SOURCES = 10;
export const MAX_SOURCE_STEM_LENGTH = 200;

/**
 * @notice Which previously seen pages may be fetched and judged again.
 * @dev `never` is the default. `allow` is only for sources that update in place.
 *      A legacy `{ allowed, domains }` object is accepted and collapsed so a
 *      disallowed policy cannot keep a leftover domain list.
 */
export type RevisitPolicy =
  | { mode: "never" }
  | {
      mode: "allow";
      domains: string[];
      max_revisits_per_url: number;
    };

const RevisitAllowSchema = z.object({
  mode: z.literal("allow"),
  domains: z
    .array(z.string().min(1).max(100))
    .max(PLAN_MAX_REVISIT_DOMAINS)
    .default([]),
  max_revisits_per_url: z
    .number()
    .int()
    .min(0)
    .max(PLAN_MAX_REVISITS_PER_URL)
    .default(2),
});

const RevisitLegacySchema = z
  .object({
    allowed: z.boolean(),
    domains: z
      .array(z.string())
      .max(PLAN_MAX_REVISIT_DOMAINS)
      .optional()
      .default([]),
    max_revisits_per_url: z.number().optional(),
  })
  .transform((value): RevisitPolicy => {
    if (!value.allowed) return { mode: "never" };
    const max =
      typeof value.max_revisits_per_url === "number"
        ? Math.max(
            0,
            Math.min(
              PLAN_MAX_REVISITS_PER_URL,
              Math.round(value.max_revisits_per_url),
            ),
          )
        : 2;
    return {
      mode: "allow",
      domains: value.domains
        .map((domain) => domain.trim())
        .filter(Boolean)
        .slice(0, PLAN_MAX_REVISIT_DOMAINS),
      max_revisits_per_url: max,
    };
  });

export const RevisitPolicySchema = z
  .union([
    z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("never") }),
      RevisitAllowSchema,
    ]),
    RevisitLegacySchema,
  ])
  .transform((value): RevisitPolicy => value);

/**
 * @title MonitoringPlan
 * @notice AI-written plan for how to monitor one watch: normal searches, backup
 *         searches for when results are weak, and the page re-check policy.
 * @dev Attached to WatchSpec at compile time. All fields are capped server-side.
 */
export const MonitoringPlanSchema = z.object({
  plan_version: z.literal(1).default(1),
  baseline_queries: z
    .array(z.string().min(3).max(PLAN_MAX_QUERY_LENGTH))
    .min(1)
    .max(PLAN_MAX_QUERIES),
  follow_up_queries: z
    .array(z.string().min(3).max(PLAN_MAX_QUERY_LENGTH))
    .max(PLAN_MAX_QUERIES)
    .default([]),
  revisit: RevisitPolicySchema.default({ mode: "never" }),
});
export type MonitoringPlan = z.infer<typeof MonitoringPlanSchema>;

/**
 * @notice A page the user pasted, plus the site to search for new URLs.
 * @dev baseline_excerpt is the page text at save time. Later checks notify only
 *      when new text on that page, or a new page on site_domain, matches.
 */
export const PageTargetSchema = z.object({
  url: z.string().url(),
  site_domain: z.string().min(1).max(253),
  baseline_hash: z.string().min(1).max(128),
  baseline_excerpt: z.string().max(12_000),
  captured_at: z.string().datetime({ offset: true }),
});
export type PageTarget = z.infer<typeof PageTargetSchema>;

/** @notice Create-flow preview of a pinned page before the watch is saved. */
export const PagePreviewStatusSchema = z.enum([
  "ready",
  "unreadable",
  "already_true",
]);
export type PagePreviewStatus = z.infer<typeof PagePreviewStatusSchema>;

export const PagePreviewSchema = z.object({
  url: z.string().url(),
  site_domain: z.string(),
  condition: z.string(),
  excerpt: z.string().nullable(),
  scope_line: z.string(),
  status: PagePreviewStatusSchema,
  quote: z.string().nullable(),
});
export type PagePreview = z.infer<typeof PagePreviewSchema>;

/**
 * @notice What a follow-up run should do besides waking up.
 * @dev `baseline` is a plain wake-up. Query and revisit work cannot be combined
 *      by two independent flags that are both empty.
 */
export type FollowUpWork =
  | { kind: "baseline" }
  | { kind: "queries" }
  | { kind: "revisit"; revisit_urls: string[] }
  | { kind: "queries_and_revisit"; revisit_urls: string[] };

const RevisitUrlListSchema = z
  .array(z.string())
  .min(1)
  .max(PLAN_MAX_REVISIT_URLS_PER_ROUND);

export const FollowUpWorkSchema: z.ZodType<FollowUpWork> = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("baseline") }),
    z.object({ kind: z.literal("queries") }),
    z.object({ kind: z.literal("revisit"), revisit_urls: RevisitUrlListSchema }),
    z.object({
      kind: z.literal("queries_and_revisit"),
      revisit_urls: RevisitUrlListSchema,
    }),
  ],
);

/** @notice Collapse the old boolean-plus-list pair into one follow-up kind. */
export function followUpWork(
  useQueries: boolean,
  revisitUrls: string[],
): FollowUpWork {
  const revisit_urls = revisitUrls
    .filter((url) => url.trim().length > 0)
    .slice(0, PLAN_MAX_REVISIT_URLS_PER_ROUND);
  if (useQueries && revisit_urls.length > 0) {
    return { kind: "queries_and_revisit", revisit_urls };
  }
  if (useQueries) return { kind: "queries" };
  if (revisit_urls.length > 0) return { kind: "revisit", revisit_urls };
  return { kind: "baseline" };
}

export function workUsesQueries(work: FollowUpWork): boolean {
  return work.kind === "queries" || work.kind === "queries_and_revisit";
}

export function workRevisitUrls(work: FollowUpWork): string[] {
  if (work.kind === "revisit" || work.kind === "queries_and_revisit") {
    return work.revisit_urls;
  }
  return [];
}

/** @dev Follow-up work the AI queued for a future run (executed on the next due tick). */
export type ScheduledFollowUp = {
  eligible_at: string;
  work: FollowUpWork;
};

const ScheduledFollowUpLegacySchema = z
  .object({
    eligible_at: z.string(),
    use_follow_up_queries: z.boolean().optional().default(false),
    revisit_urls: z
      .array(z.string())
      .max(PLAN_MAX_REVISIT_URLS_PER_ROUND)
      .optional()
      .default([]),
  })
  .transform(
    (value): ScheduledFollowUp => ({
      eligible_at: value.eligible_at,
      work: followUpWork(value.use_follow_up_queries, value.revisit_urls),
    }),
  );

export const ScheduledFollowUpSchema = z
  .union([
    z.object({
      eligible_at: z.string(),
      work: FollowUpWorkSchema,
    }),
    ScheduledFollowUpLegacySchema,
  ])
  .transform((value): ScheduledFollowUp => value);

/**
 * @title PlanRuntimeState
 * @notice What the monitoring plan has done so far for a watch, saved between runs.
 * @dev Stored inside the watch's spec JSON (no schema migration). Drives the
 *      hourly cron guard and per-URL re-check budgets.
 */
/** @dev Per-URL content fingerprint for the quiet-check change gate. */
export const UrlFingerprintSchema = z.object({
  content_hash: z.string().min(1),
  last_seen_at: z.string(),
});
export type UrlFingerprint = z.infer<typeof UrlFingerprintSchema>;

export const PlanRuntimeStateSchema = z.object({
  last_check_at: z.string().optional(),
  scheduled_follow_up: ScheduledFollowUpSchema.nullable().default(null),
  planner_note: z.string().max(500).nullable().default(null),
  url_revisits: z
    .record(
      z.string(),
      z.object({ count: z.number().int().min(0), last_at: z.string() }),
    )
    .default({}),
  /** @dev Extract-content hashes so unchanged pages skip re-judgment. */
  url_fingerprints: z.record(z.string(), UrlFingerprintSchema).default({}),
});
export type PlanRuntimeState = z.infer<typeof PlanRuntimeStateSchema>;

/**
 * @notice The AI's answer after a check round, split into work now and work later.
 * @dev The model still returns one flat object. `explicitNextAction` separates the
 *      immediate dig from the later wake-up so a "done" answer cannot also dig now.
 */
export const NextActionModelSchema = z.object({
  action: z.enum(["done", "dig_deeper"]),
  use_follow_up_queries: z.boolean().default(false),
  revisit_urls: z.array(z.string()).default([]),
  recheck_after_hours: z
    .number()
    .min(0.25)
    .max(PLAN_MAX_RECHECK_HOURS)
    .nullable()
    .default(null),
  reasoning: z.string().max(1000).default(""),
});

export type NextAction = {
  reasoning: string;
  /** @dev `baseline` means this check does not start another retrieval round. */
  immediate: FollowUpWork;
  schedule: { after_hours: number; work: FollowUpWork } | null;
};

export function explicitNextAction(input: {
  action: "done" | "dig_deeper";
  use_follow_up_queries: boolean;
  revisit_urls: string[];
  recheck_after_hours: number | null;
  reasoning: string;
}): NextAction {
  const work = followUpWork(
    input.use_follow_up_queries,
    input.revisit_urls,
  );
  return {
    reasoning: input.reasoning.slice(0, 500),
    immediate: input.action === "dig_deeper" ? work : { kind: "baseline" },
    schedule:
      input.recheck_after_hours == null
        ? null
        : { after_hours: input.recheck_after_hours, work },
  };
}

/**
 * @title WatchSpec
 * @notice Structured specification produced when a user's sentence is compiled into a monitorable watch.
 * @dev Persisted as JSON on the `watches` row. Drives search queries, detection prompts, and notification rules.
 * @custom:pipeline compile → retrieve → filter → detect → decide
 */
export const WatchSpecSchema = z.object({
  id: z.string(),
  raw_input: z.string(),
  clarified_statement: z.string(),
  trigger_conditions: z.array(z.string()).min(1),
  non_triggers: z.array(z.string()).min(1),
  entities: z.array(z.string()),
  search_queries: z.array(z.string()).min(1),
  authoritative_domains: z.array(z.string()),
  /** @dev User-specified source URL stems (e.g. "sec.gov", "sec.gov/edgar") to restrict retrieval and filtering. */
  allowed_sources: z
    .array(z.string().min(1).max(MAX_SOURCE_STEM_LENGTH))
    .max(MAX_ALLOWED_SOURCES)
    .optional(),
  /** @dev AI-written monitoring plan; absent on legacy watches (fallback derives from search_queries). */
  monitoring_plan: MonitoringPlanSchema.optional(),
  /** @dev Mutable plan state updated after each check; absent until the first plan-aware run. */
  plan_state: PlanRuntimeStateSchema.optional(),
  /** @dev Short grouping keyword from the HF compile/categorize pass. Absent on legacy watches. */
  category: z.string().min(1).max(40).optional(),
  /** @dev Set when the user pasted one page URL. Absent on web-search watches. */
  page_target: PageTargetSchema.optional(),
  created_at: z.string().datetime({ offset: true }),
});
export type WatchSpec = z.infer<typeof WatchSpecSchema>;

/**
 * @title VaguenessResult
 * @notice Outcome of the vagueness gate before a watch can be saved.
 * @dev CLEAR proceeds to compilation; VAGUE returns up to three concrete alternative sentences.
 */
export const VaguenessResultSchema = z.object({
  classification: z.enum(["CLEAR", "VAGUE"]),
  interpretations: z.array(z.string()).max(3).optional(),
  reasoning: z.string().optional(),
});
export type VaguenessResult = z.infer<typeof VaguenessResultSchema>;

/**
 * @notice Per-source judgment on whether credible evidence shows the watched event occurred.
 * @dev TRIGGERED does not alone imply notification — `decideFromEvidence` applies corroboration rules.
 */
export const VerdictSchema = z.enum([
  "TRIGGERED",
  "NOT_TRIGGERED",
  "AMBIGUOUS",
]);
export type Verdict = z.infer<typeof VerdictSchema>;

/** @notice LLM output for a single retrieval candidate against a WatchSpec. */
export const DetectionResultSchema = z.object({
  verdict: VerdictSchema,
  confidence: z.number().min(0).max(1),
  reasoning: z.string(),
  event_date_claimed: z.string().nullable().optional(),
});
export type DetectionResult = z.infer<typeof DetectionResultSchema>;

/**
 * @title RetrievalCandidate
 * @notice A web page (or fixture) candidate passed to the detector after retrieval and filtering.
 * @dev `published_at` must be on or after watch creation for the candidate to survive filtering.
 */
/**
 * @notice Mechanical measurement from a primary source.
 * @dev `met` and `recorded` confirm the event. `unmet` is an authoritative miss
 *      that blocks a web-only notification. The old `confirmed` + `veto` pair is
 *      accepted and collapsed; both-false is rejected.
 */
export type PrimaryFact = {
  outcome: "met" | "unmet" | "recorded";
  event_date: string;
  quote: string;
  value: string;
};

const PrimaryFactFields = {
  event_date: z.string(),
  quote: z.string(),
  value: z.string(),
};

const PrimaryFactLegacySchema = z
  .object({
    confirmed: z.boolean(),
    veto: z.boolean(),
    ...PrimaryFactFields,
  })
  .superRefine((value, ctx) => {
    if (!value.confirmed && !value.veto) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A primary fact must confirm the event or veto a web notify",
      });
    }
  })
  .transform((value): PrimaryFact => {
    const body = {
      event_date: value.event_date,
      quote: value.quote,
      value: value.value,
    };
    if (!value.confirmed) return { outcome: "unmet", ...body };
    if (value.veto) return { outcome: "met", ...body };
    return { outcome: "recorded", ...body };
  });

export const PrimaryFactSchema = z
  .union([
    z.discriminatedUnion("outcome", [
      z.object({ outcome: z.literal("met"), ...PrimaryFactFields }),
      z.object({ outcome: z.literal("unmet"), ...PrimaryFactFields }),
      z.object({ outcome: z.literal("recorded"), ...PrimaryFactFields }),
    ]),
    PrimaryFactLegacySchema,
  ])
  .transform((value): PrimaryFact => value);

export const RetrievalCandidateSchema = z.object({
  url: z.string().url(),
  domain: z.string(),
  title: z.string(),
  snippet: z.string(),
  published_at: z.string().datetime({ offset: true }),
  /**
   * @dev `observed` is a date from the provider, the URL, or the page text.
   *      `retrieved` is the fetch clock, used only so an undated page can be
   *      judged. It must not pass the post-watch lock or become the event date.
   */
  published_at_kind: z.enum(["observed", "retrieved"]).optional(),
  retrieval_source: z
    .enum(["fixture", "tavily", "tinyfish", "brave", "rss", "primary"])
    .default("fixture"),
  /** @dev Passage the detector should judge, copied from the page. */
  quote: z.string().optional(),
  /** @dev Figure or outcome named in the quote (price, fee, winner). */
  claimed_value: z.string().nullable().optional(),
  /** @dev When the source says the event happened, not when the page was published. */
  claimed_event_date: z.string().nullable().optional(),
  primary_fact: PrimaryFactSchema.optional(),
});
export type RetrievalCandidate = z.infer<typeof RetrievalCandidateSchema>;

/** @dev Why a check stayed quiet or what retrieval did, stored on the check row. */
export const CheckTraceSchema = z.object({
  provider: z.string(),
  queries: z.array(z.string()),
  primary_sources: z.array(z.string()),
  extract_fallbacks: z.array(z.string()),
  dropped: z.array(z.object({ url: z.string(), reason: z.string() })).max(25),
  change_gate_skipped: z.boolean(),
  quiet_reason: z.string().nullable(),
});
export type CheckTrace = z.infer<typeof CheckTraceSchema>;

/** @dev Backdated eval fixture: labeled candidate with optional expected verdict for regression scoring. */
export const EvalFixtureSchema = z.object({
  label: z.enum(["positive", "negative", "distractor"]),
  candidate: RetrievalCandidateSchema,
  expect_verdict: VerdictSchema.optional(),
});

/**
 * @title EvalEvent
 * @notice A historical scenario used by the eval harness to score detection quality without live retrieval.
 */
export const EvalEventSchema = z.object({
  id: z.string(),
  description: z.string(),
  raw_input: z.string(),
  clarified_statement: z.string().optional(),
  created_at: z.string().datetime({ offset: true }),
  known_event_date: z.string().datetime({ offset: true }).nullable(),
  expected_outcome: z.enum(["should_trigger", "should_not_trigger"]),
  known_answer: z.string().optional(),
  fixtures: z.array(EvalFixtureSchema),
});
export type EvalEvent = z.infer<typeof EvalEventSchema>;

export const EvalEventsFileSchema = z.object({
  events: z.array(EvalEventSchema),
});

/** @dev Aggregate metrics returned by `evals/run.ts` after fixture and dialogue runs. */
export interface EvalScores {
  detection_rate: number;
  false_positive_rate: number;
  filter_precision: number;
  total_fixtures: number;
  triggered_count: number;
  should_trigger_events: number;
  should_trigger_detected: number;
  should_not_trigger_events: number;
  should_not_trigger_false_positives: number;
  distractors_dropped: number;
  distractors_total: number;
}

/** @dev One turn in a multi-step vagueness/clarification smoke dialogue eval. */
export const DialogueStepSchema = z.object({
  input: z.string(),
  expect_classification: z.enum(["CLEAR", "VAGUE"]),
  expect_suggestion_keywords: z.array(z.string()).optional(),
  expect_compile: z.boolean().optional(),
  expect_domain_keywords: z.array(z.string()).optional(),
});

export const EvalDialogueSchema = z.object({
  id: z.string(),
  description: z.string(),
  steps: z.array(DialogueStepSchema).min(1),
});
export type EvalDialogue = z.infer<typeof EvalDialogueSchema>;

export const EvalDialoguesFileSchema = z.object({
  dialogues: z.array(EvalDialogueSchema),
});

/**
 * @title RevisitEvalCase
 * @notice Eval scenario where the same URL's content changes between two checks
 *         (the rain-alert shape): pass 1 shows no outcome, pass 2 shows it.
 * @dev Verifies default seen-URL blocking, plan-approved re-check, and detector judgment.
 */
export const RevisitEvalCaseSchema = z.object({
  id: z.string(),
  description: z.string(),
  spec: WatchSpecSchema,
  pass1: EvalFixtureSchema,
  pass2: EvalFixtureSchema,
});
export type RevisitEvalCase = z.infer<typeof RevisitEvalCaseSchema>;

export const RevisitEvalFileSchema = z.object({
  cases: z.array(RevisitEvalCaseSchema),
});

/**
 * @title LiveRetrievalCase
 * @notice Integration eval that hits Tavily with real queries and exercises the full check pipeline.
 */
export const LiveRetrievalCaseSchema = z.object({
  id: z.string(),
  description: z.string(),
  raw_input: z.string(),
  clarified_statement: z.string().optional(),
  created_at: z.string().datetime({ offset: true }),
  require_min_retrieved: z.number().int().min(1).default(1),
  require_min_after_filter: z.number().int().min(0).default(1),
  expect_any_triggered: z.boolean().default(false),
  max_candidates_to_judge: z.number().int().min(1).max(8).default(5),
});
export type LiveRetrievalCase = z.infer<typeof LiveRetrievalCaseSchema>;

export const LiveRetrievalFileSchema = z.object({
  cases: z.array(LiveRetrievalCaseSchema),
});
