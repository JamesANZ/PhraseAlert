/**
 * @title Watch compiler
 * @notice Turns a plain-language watch sentence into a structured WatchSpec, with a vagueness gate first.
 * @dev Phase 1 judgment layer. Uses Hugging Face chat completion via `completeJson` with strict system prompts.
 * @custom:pipeline step 1 — compile
 */
import { normalizeCategory } from "./category";
import { completeJson } from "./inference";
import { sanitizeMonitoringPlan } from "./monitoring-plan";
import {
  MonitoringPlanSchema,
  PLAN_MAX_QUERIES,
  VaguenessResultSchema,
  WatchSpecSchema,
  type VaguenessResult,
  type WatchSpec,
} from "@/types";

/** @dev System prompt for the vagueness classifier. Conservative: prefers VAGUE when unsure. */
const VAGUENESS_SYSTEM = `You assess whether a user's event-watch sentence is specific enough to monitor.
Return ONLY valid JSON with this shape:
{
  "classification": "CLEAR" | "VAGUE",
  "interpretations": ["concrete watch sentence 1", "..."] (only when VAGUE, max 3),
  "reasoning": "brief explanation"
}

STRICT rules — be conservative. Prefer VAGUE when unsure.

Core test — think this through before classifying:
1. Is the sentence fully descriptive and actionable using ONLY what is written?
2. Would a monitor know exactly which real-world event to watch, without filling in unstated facts?
3. What would you have to assume (locale, country, city, market, operator, product variant, legal path, actor, currency, exchange, etc.) to make it unambiguous?
If any non-trivial assumption is required, classify VAGUE. Do NOT silently assume a default locale, brand instance, or variant.

Invariant:
- If you would suggest any tighter alternative sentences, you MUST classify VAGUE and return those as interpretations.
- CLEAR means you are fully satisfied: return classification CLEAR with NO interpretations array (omit it or use []).
- Never return interpretations with CLEAR.

VAGUE (reject for monitoring) when ANY of these apply:
- Topic or keyword only (e.g. "Bitcoin", "visas", "interest rates") with no concrete outcome
- Missing threshold, direction, actor, jurisdiction, or other scope needed for a yes/no event
- The wording is only actionable if you assume something the user did not say
- Multiple plausible events / locales / variants could match the same sentence equally well
- Broader than a single monitorable outcome (would match endless related news)
- You can invent concrete tighter watch sentences that would reduce ambiguity

CLEAR only when ALL of these apply:
- One unambiguous real-world event a human could mark yes/no after the fact
- Specific entity/instrument AND specific change, threshold, or outcome
- All scope needed to disambiguate common variants is stated in the sentence itself
- Low interpretation branching — a searcher would know what counts as the event without guessing
- No useful tighter alternatives are needed

When VAGUE, interpretations must be concrete candidate watch sentences the user can pick
(each more specific than the input; each should supply the missing facts, not ask questions).
Do NOT return open questions alone.
Examples of good interpretations: "Notify me when Bitcoin passes $100,000",
"Tell me if Australian onshore partner visa application fees increase".`;

/** @dev System prompt for WatchSpec body generation (trigger/non-trigger conditions, queries, domains). */
const COMPILE_SYSTEM = `You compile event watches into structured JSON for a monitoring system.
Return ONLY valid JSON matching this schema:
{
  "clarified_statement": "precise statement of what counts as the event happening",
  "trigger_conditions": ["..."],
  "non_triggers": ["..."],
  "entities": ["..."],
  "search_queries": ["..."],
  "authoritative_domains": ["..."],
  "category": "Sports",
  "monitoring_plan": {
    "baseline_queries": ["..."],
    "follow_up_queries": ["..."],
    "revisit": {
      "allowed": true | false,
      "domains": ["..."],
      "max_revisits_per_url": 0-3
    }
  }
}
non_triggers is critical: list coverage that should NOT fire the watch (guides, speculation, predictions, unrelated events, live dashboards without the event, and recaps or historical reporting that the event already occurred before the watch was created).
Do NOT list factual post-watch reporting that the watched event newly occurred as a non-trigger.
entities: short canonical names (e.g. "Bitcoin", "Australian partner visa"), not full sentences — similar watches should reuse the same names.
search_queries should be 2-4 concrete web search phrases that find evidence the event OCCURRED
(results, winner declared, threshold crossed, official confirmation, recorded measurements). Prefer event/result phrasing with year or outcome words — NOT forecast/warning phrasing.
NEVER use live-dashboard queries such as "price today", "current value", "live chart", or "live score".
authoritative_domains should be official or primary news/data sources where applicable. Spell domain names correctly (e.g. metservice.com, not metervice.com).
category is a 1-2 word Title Case grouping keyword so similar watches can be listed together. Prefer Sports, Finance, Politics, Weather, Technology, Law, Health, Travel, Entertainment, Science when they fit. Reuse an existing category from the user prompt when it fits. Keep short acronyms (AFL, Fed, US) uppercase. Do not copy the full watch sentence.

monitoring_plan directs how the monitor keeps searching over time:
- baseline_queries: the searches to run on every check (usually the same as search_queries).
- follow_up_queries: 1-4 DIFFERENT searches to run only when the first results are inconclusive — corroboration phrasing, official-confirmation phrasing, alternate wording of the outcome.
- revisit: whether previously seen pages may be fetched and judged AGAIN. Set allowed=true when key sources publish at stable URLs that update in place (official statistics or data pages, results pages, agency summaries) so the outcome appears on a page the monitor has already seen. List those domains. Use allowed=false when confirmation will arrive as new articles instead.`;

/**
 * @notice Enforce: suggestions always mean VAGUE; CLEAR never carries interpretations.
 * @dev Exported for unit tests; applied at the end of assessVagueness.
 */
export function enforceVaguenessInvariant(
  result: VaguenessResult,
): VaguenessResult {
  const interpretations = (result.interpretations ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3);

  if (interpretations.length > 0) {
    return {
      ...result,
      classification: "VAGUE",
      interpretations,
    };
  }

  return {
    classification: result.classification,
    reasoning: result.reasoning,
  };
}

/** @dev Zod subset of WatchSpec fields the model is allowed to produce (metadata added in code; monitoring plan sanitized separately). */
const CompiledSpecBodySchema = WatchSpecSchema.omit({
  id: true,
  user_id: true,
  raw_input: true,
  created_at: true,
  check_frequency: true,
  status: true,
  monitoring_plan: true,
  plan_state: true,
  category: true,
});

/** @dev Common LLM misspellings of well-known domains. */
const DOMAIN_TYPOS: Record<string, string> = {
  "metervice.com": "metservice.com",
  "metservce.com": "metservice.com",
  "metsrevice.com": "metservice.com",
};

/** @notice Fix known domain typos from model output. */
export function normalizeDomains(domains: unknown): string[] {
  if (!Array.isArray(domains)) return [];
  return domains
    .filter((d): d is string => typeof d === "string")
    .map((d) => {
      const cleaned = d
        .trim()
        .toLowerCase()
        .replace(/^www\./, "");
      return DOMAIN_TYPOS[cleaned] ?? cleaned;
    })
    .filter(Boolean);
}

/**
 * @notice Classify whether a watch sentence is specific enough to monitor.
 * @dev First step in watch creation. Returns VAGUE with suggested concrete alternatives when rejected.
 * @param rawInput User's watch sentence (3–500 chars at API layer).
 * @return VaguenessResult with CLEAR or VAGUE classification.
 */
export async function assessVagueness(
  rawInput: string,
): Promise<VaguenessResult> {
  const { parsed } = await completeJson<unknown>(
    VAGUENESS_SYSTEM,
    `Assess this watch sentence:\n"${rawInput}"`,
  );
  return enforceVaguenessInvariant(VaguenessResultSchema.parse(parsed));
}

/**
 * @notice Compile a cleared watch sentence into a full WatchSpec ready for persistence.
 * @dev Assigns id, user_id, created_at, check_frequency, and status unless overridden in options.
 * @param rawInput Original user input (preserved on the spec).
 * @param options
 * @param options.clarifiedStatement Final unambiguous statement after clarification.
 * @param options.createdAt ISO timestamp anchoring the post-watch-only filter.
 * @param options.id Optional watch id (defaults to `w_<uuid8>`).
 * @param options.userId Owner user id.
 * @param options.existingCategories Category keywords already used by this user.
 * @return Validated WatchSpec.
 */
export async function compileWatchSpec(
  rawInput: string,
  options: {
    clarifiedStatement?: string;
    createdAt?: string;
    id?: string;
    userId?: string;
    checkFrequency?: "daily" | "every_6h" | "hourly" | "every_15m";
    existingCategories?: string[];
  } = {},
): Promise<WatchSpec> {
  const clarified = options.clarifiedStatement ?? rawInput;
  const existing = (options.existingCategories ?? [])
    .map(normalizeCategory)
    .filter((category, index, all) => all.indexOf(category) === index);
  const existingHint =
    existing.length > 0
      ? `Existing categories to reuse when they fit: ${existing.join(", ")}.`
      : "No existing categories yet.";
  const { parsed } = await completeJson<unknown>(
    COMPILE_SYSTEM,
    `Raw input: "${rawInput}"
Clarified statement: "${clarified}"
${existingHint}

Compile this into a Watch Spec body.`,
  );

  const rawParsed = parsed as Record<string, unknown>;
  const body = CompiledSpecBodySchema.parse({
    ...rawParsed,
    clarified_statement: clarified,
    // Fix common model typos in domain names before Zod accepts the body.
    authoritative_domains: normalizeDomains(rawParsed.authoritative_domains),
  });

  // Sanitize the AI-written monitoring plan; fall back to a plan that mirrors
  // today's behavior (baseline queries only, no re-checks) when it is unusable.
  const monitoringPlanRaw = rawParsed.monitoring_plan;
  if (
    monitoringPlanRaw &&
    typeof monitoringPlanRaw === "object" &&
    "revisit" in monitoringPlanRaw
  ) {
    const revisit = (monitoringPlanRaw as { revisit?: { domains?: unknown } })
      .revisit;
    if (revisit) {
      revisit.domains = normalizeDomains(revisit.domains);
    }
  }

  const monitoringPlan =
    sanitizeMonitoringPlan(monitoringPlanRaw) ??
    MonitoringPlanSchema.parse({
      baseline_queries: body.search_queries.slice(0, PLAN_MAX_QUERIES),
    });

  const category =
    typeof rawParsed.category === "string" && rawParsed.category.trim()
      ? normalizeCategory(rawParsed.category)
      : undefined;

  return WatchSpecSchema.parse({
    ...body,
    monitoring_plan: monitoringPlan,
    ...(category ? { category } : {}),
    id: options.id ?? `w_${crypto.randomUUID().slice(0, 8)}`,
    user_id: options.userId ?? "eval_user",
    raw_input: rawInput,
    created_at: options.createdAt ?? new Date().toISOString(),
    check_frequency: options.checkFrequency ?? "daily",
    status: "watching",
  });
}
