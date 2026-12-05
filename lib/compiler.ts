/**
 * @title Watch compiler
 * @notice Turns a plain-language watch sentence into a structured WatchSpec, with a vagueness gate first.
 * @dev Phase 1 judgment layer. TypeSafe Jev decides CLEAR vs VAGUE; Hugging Face `completeJson`
 *      only writes text (suggested rewrites for VAGUE sentences and the WatchSpec body).
 * @custom:pipeline step 1 — compile
 */
import { choice } from "@typesafe-ai/sdk";
import { z } from "zod";
import { normalizeCategory } from "./category";
import { completeJson } from "./inference";
import { askJev } from "./jev";
import { sanitizeMonitoringPlan } from "./monitoring-plan";
import { sentenceForSpecificity } from "./page-url";
import { domainsFromSourceStems, parseSourceStems } from "./source-restriction";
import {
  MonitoringPlanSchema,
  PLAN_MAX_QUERIES,
  PLAN_MAX_REVISIT_DOMAINS,
  WatchSpecSchema,
  type VaguenessResult,
  type WatchSpec,
} from "@/types";

/**
 * @dev Minimum Jev probability of `specific` for CLEAR. Unsure → VAGUE.
 *      On the dialogue fixtures plus held-out sentences, VAGUE peaked at 0.70 and CLEAR bottomed at 0.86.
 */
export const SPECIFICITY_MIN_PROBABILITY = 0.8;

const SPECIFICITY_LABELS = {
  topic:
    "Just a topic or keyword with no outcome to wait for, e.g. 'Bitcoin', 'visas', 'tariffs'",
  underspecified:
    "Names an outcome, but the subject or scope could mean several distinct real-world things, so the monitor would have to guess which one. Different countries, lotteries, exchanges, visa categories, product variants, or elections count. So does a later delay, repeal, amendment, or cancellation of 'the changes', 'the reform', or 'the announcement' when the sentence does not name that measure by what it does or when it was announced. 'This page' or 'this site' without a URL is not one subject",
  specific:
    "One identifiable subject and one outcome to wait for; a monitor would know exactly what to search for without guessing. A country's headline rate, price, or index that is commonly reported as one figure counts as one subject. A single web page named by URL, together with one outcome on that page or its site, is one subject. A later delay, repeal, or amendment is specific only when the sentence names the existing measure by both what it does and when it was announced",
};

const SPECIFICITY_QUESTIONS = {
  specificity: choice(
    "Which best describes the watch sentence?",
    SPECIFICITY_LABELS,
  ),
};

/** @dev Jev probability per specificity label. */
export type SpecificityProbabilities = Record<
  keyof typeof SPECIFICITY_LABELS,
  number
>;

/**
 * @notice Turn Jev specificity probabilities into CLEAR / VAGUE plus what is missing.
 * @dev Exported for unit tests.
 */
export function classifySpecificity(probabilities: SpecificityProbabilities): {
  classification: VaguenessResult["classification"];
  gaps: string[];
} {
  if (probabilities.specific >= SPECIFICITY_MIN_PROBABILITY) {
    return { classification: "CLEAR", gaps: [] };
  }
  if (probabilities.topic >= probabilities.underspecified) {
    return {
      classification: "VAGUE",
      gaps: [
        "It is a topic, not a specific change, threshold, or outcome to wait for.",
      ],
    };
  }
  return {
    classification: "VAGUE",
    gaps: [
      "It could mean several different events; it does not pin down the location, market, operator, or variant.",
    ],
  };
}

/** @dev System prompt for rewrite suggestions once Jev has judged a sentence VAGUE. */
const SUGGEST_SYSTEM = `You rewrite a vague event-watch sentence into concrete watch sentences the user can pick.
Return ONLY valid JSON with this shape:
{ "interpretations": ["concrete watch sentence 1", "..."] }

Rules:
- Return 1 to 3 interpretations, each more specific than the input.
- Each must describe one real-world event a human could mark yes/no after the fact.
- Each must supply the missing facts (threshold, direction, actor, jurisdiction, locale, market, operator, product variant) rather than ask questions.
- State every piece of scope needed to disambiguate inside the sentence itself. Do NOT leave a locale, brand instance, or variant implied.
- When the sentence asks whether an existing change, reform, or announcement is delayed, repealed, or amended, every interpretation must name that measure in full: both what it does and when it was announced. A date alone, or a topic such as "CGT changes", is not enough.
- When the input could mean several locales or variants, offer different ones across the interpretations.
Examples of good interpretations: "Notify me when Bitcoin passes $100,000",
"Tell me if Australian onshore partner visa application fees increase".`;

const SuggestionsSchema = z.object({
  interpretations: z.array(z.string()),
});

/**
 * @notice Ask the LLM for up to three tighter watch sentences.
 * @dev Soft-fails to [] so the UI falls back to a custom rewrite.
 */
async function suggestInterpretations(
  rawInput: string,
  gaps: string[],
): Promise<string[]> {
  try {
    const { parsed } = await completeJson<unknown>(
      SUGGEST_SYSTEM,
      `Vague watch sentence:\n"${rawInput}"\n\nWhat is missing:\n${gaps.map((g) => `- ${g}`).join("\n")}`,
    );
    return SuggestionsSchema.parse(parsed).interpretations;
  } catch (err) {
    console.warn("[compiler] suggestion generation failed", err);
    return [];
  }
}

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
  raw_input: true,
  created_at: true,
  allowed_sources: true,
  monitoring_plan: true,
  plan_state: true,
  category: true,
  page_target: true,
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

const META_CHANGE =
  /\b(?:delay(?:ed|s|ing)?|repeal(?:ed|s|ing)?|amend(?:ed|s|ing|ment|ments)?|cancel(?:led|ed|s|ling|ing)?|scrap(?:ped|s|ping)?|revers(?:e|ed|es|al|ing)|overturn(?:ed|s|ing)?|postpon(?:e|ed|es|ing)|defer(?:red|s|ral|ring)?|brought forward|wound back|walked back)\b/i;

const UNNAMED_MEASURE =
  /\b(?:changes|reforms?|measures|announcements?|packages?)\b/i;

const MEASURE_WHEN =
  /\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\b[^.]{0,24}\b20\d{2}\b|\b20\d{2}\s*[-–]\s*(?:20)?\d{2}\b|\b(?:budget|announced|announcement)\s+(?:in\s+|of\s+)?20\d{2}\b/i;

const MEASURE_WHAT =
  /\b(?:discount|exemption|threshold|negative gearing|indexation|withholding|offset|rebate|levy)\b|\b(?:removal|abolition|introduction)\s+of\b|\b\d+(?:\.\d+)?\s?%/i;

/**
 * @notice Gap when a later-change watch does not fully name the measure.
 * @dev Both parts are required. A date alone ("the May 2026 CGT changes") is
 *      not enough, and neither is the policy alone ("removal of the CGT
 *      discount"). Returns null when this gate does not apply.
 */
export function unnamedMeasureGap(sentence: string): string | null {
  const aboutCgt = /\b(cgt|capital gains)\b/i.test(sentence);
  if (
    !META_CHANGE.test(sentence) ||
    (!UNNAMED_MEASURE.test(sentence) && !aboutCgt)
  ) {
    return null;
  }
  if (MEASURE_WHEN.test(sentence) && MEASURE_WHAT.test(sentence)) return null;
  if (aboutCgt) {
    return "Name the CGT measure in full. Both what it does and when it was announced are required, for example the May 2026 removal of the CGT discount.";
  }
  return "Name the measure in full. Both what it does and when it was announced are required.";
}

/**
 * @notice Judge whether a watch sentence is CLEAR or VAGUE via Jev without generating rewrites.
 * @dev An unnamed prior measure is VAGUE before Jev. Used by assessVagueness and to pre-filter suggestions.
 */
export async function checkSpecificity(rawInput: string): Promise<{
  classification: VaguenessResult["classification"];
  gaps: string[];
}> {
  const sentence = sentenceForSpecificity(rawInput);
  const unnamed = unnamedMeasureGap(sentence);
  if (unnamed) {
    return { classification: "VAGUE", gaps: [unnamed] };
  }
  const { answers } = await askJev(
    { watch_sentence: sentence },
    SPECIFICITY_QUESTIONS,
  );
  return classifySpecificity(answers.specificity.probabilities);
}

/**
 * @notice Classify whether a watch sentence is specific enough to monitor.
 * @dev First step in watch creation. Jev answers the specificity checks; only VAGUE sentences
 *      reach the LLM, which writes suggested concrete alternatives.
 * @param rawInput User's watch sentence (3–500 chars at API layer).
 * @return VaguenessResult with CLEAR or VAGUE classification.
 */
export async function assessVagueness(
  rawInput: string,
): Promise<VaguenessResult> {
  const { classification, gaps } = await checkSpecificity(rawInput);

  if (classification === "CLEAR") {
    return {
      classification,
      reasoning:
        "Specific enough to monitor: one named event with a stated outcome and no missing scope.",
    };
  }

  return enforceVaguenessInvariant({
    classification,
    interpretations: await suggestInterpretations(rawInput, gaps),
    reasoning: gaps.join(" "),
  });
}

/**
 * @notice Apply or clear user-restricted source stems on a WatchSpec.
 * @dev Merges stem domains into authoritative_domains and an allowed revisit policy.
 *      when non-empty; omits `allowed_sources` when empty.
 */
export function applyAllowedSources(
  spec: WatchSpec,
  allowedSources: readonly string[],
): WatchSpec {
  const normalized = parseSourceStems([...allowedSources], { keepPath: true });
  const nextSpec: Record<string, unknown> = { ...spec };
  if (normalized.length === 0) {
    delete nextSpec.allowed_sources;
    return WatchSpecSchema.parse(nextSpec);
  }

  const stemDomains = domainsFromSourceStems(normalized);
  const mergedAuth = [
    ...new Set([...stemDomains, ...spec.authoritative_domains]),
  ];

  nextSpec.allowed_sources = normalized;
  nextSpec.authoritative_domains = mergedAuth;

  if (spec.monitoring_plan?.revisit.mode === "allow") {
    const mergedRevisitDomains = [
      ...new Set([
        ...stemDomains,
        ...spec.monitoring_plan.revisit.domains,
      ]),
    ].slice(0, PLAN_MAX_REVISIT_DOMAINS);
    nextSpec.monitoring_plan = {
      ...spec.monitoring_plan,
      revisit: {
        ...spec.monitoring_plan.revisit,
        domains: mergedRevisitDomains,
      },
    };
  }

  return WatchSpecSchema.parse(nextSpec);
}

/**
 * @notice Compile a cleared watch sentence into a full WatchSpec ready for persistence.
 * @dev Assigns id and created_at unless overridden in options.
 * @param rawInput Original user input (preserved on the spec).
 * @param options
 * @param options.clarifiedStatement Final unambiguous statement after clarification.
 * @param options.createdAt ISO timestamp anchoring the post-watch-only filter.
 * @param options.id Optional watch id (defaults to `w_<uuid8>`).
 * @param options.existingCategories Category keywords already used by this user.
 * @param options.allowedSources Optional user-specified source stems to restrict retrieval and filtering.
 * @return Validated WatchSpec.
 */
export async function compileWatchSpec(
  rawInput: string,
  options: {
    clarifiedStatement?: string;
    createdAt?: string;
    id?: string;
    existingCategories?: string[];
    allowedSources?: string[];
  } = {},
): Promise<WatchSpec> {
  const clarified = options.clarifiedStatement ?? rawInput;
  const allowedSources = parseSourceStems(options.allowedSources ?? [], {
    keepPath: true,
  });
  const existing = (options.existingCategories ?? [])
    .map(normalizeCategory)
    .filter((category, index, all) => all.indexOf(category) === index);
  const existingHint =
    existing.length > 0
      ? `Existing categories to reuse when they fit: ${existing.join(", ")}.`
      : "No existing categories yet.";
  const sourcesHint =
    allowedSources.length > 0
      ? `\nRestricted sources (only results from these URL stems will be accepted): ${allowedSources.join(", ")}. Include their domains in authoritative_domains and tailor search_queries accordingly.`
      : "";
  const { parsed } = await completeJson<unknown>(
    COMPILE_SYSTEM,
    `Raw input: "${rawInput}"
Clarified statement: "${clarified}"
${existingHint}${sourcesHint}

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

  const compiled = WatchSpecSchema.parse({
    ...body,
    monitoring_plan: monitoringPlan,
    ...(category ? { category } : {}),
    id: options.id ?? `w_${crypto.randomUUID().slice(0, 8)}`,
    raw_input: rawInput,
    created_at: options.createdAt ?? new Date().toISOString(),
  });

  return allowedSources.length > 0
    ? applyAllowedSources(compiled, allowedSources)
    : compiled;
}
