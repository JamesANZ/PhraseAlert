/**
 * @title Alert suggestions
 * @notice Builds 3–4 specific watch phrases for My alerts.
 * @dev Personalized path searches once for the user's topics, then asks the
 *      compiler model for adjacent future events. An empty account shares one
 *      live-news search. Only sentences that pass the Jev specificity check
 *      are returned. Phrases are not compiled or saved.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { checkSpecificity } from "@/lib/compiler";
import { DESKTOP_HERO_EXAMPLES } from "@/lib/hero-examples";
import { completeJson } from "@/lib/inference";
import { searchWeb } from "@/lib/retrieval/provider";
import type {
  TavilySearchOptions,
  TavilySearchResponse,
} from "@/lib/retrieval/tavily";
import type { VaguenessResult } from "@/types";

/** @notice How many phrases to show. */
export const SUGGESTION_LIMIT = 4;

/** @notice Watches included in the personalized prompt, starred first. */
export const SUGGESTION_WATCH_CAP = 12;

/** @notice Personalized cache lifetime. A changed alert set misses earlier. */
export const PERSONAL_SUGGESTION_TTL_MS = 30 * 60_000;

/** @notice Shared empty-account cache lifetime. */
export const EMPTY_SUGGESTION_TTL_MS = 20 * 60_000;

/** @notice One global key so empty accounts share a single news search. */
export const EMPTY_SUGGESTION_CACHE_KEY = "live:news";

const LIVE_NEWS_QUERY = "major world news today";
const HEADLINE_LIMIT = 6;

const SuggestionsSchema = z.object({
  suggestions: z.array(z.string()),
});

/** @dev System prompt aligned with the compiler's concrete-sentence rules. */
const SUGGEST_SYSTEM = `You propose event-watch sentences a person can save.
Return ONLY valid JSON with this shape:
{ "suggestions": ["concrete watch sentence 1", "..."] }

Rules:
- Return 3 or 4 suggestions.
- Each must describe one real-world event a human could mark yes/no after the fact.
- Each must include the facts that make it specific (threshold, direction, actor, jurisdiction, locale, market, operator, or product).
- Write those facts inside the sentence. Do not leave a locale, brand, or variant implied.
- Do not repeat or lightly paraphrase alerts the user already has.
- Headlines are context for what is happening now. Turn them into a future event to watch, not a link or a summary of the article.
- When the user has no existing alerts, spread suggestions across different subjects.
Examples: "Notify me when Bitcoin passes $100,000",
"Tell me if Australian onshore partner visa application fees increase".`;

/** @notice Watch fields the suggestion prompt can see. */
export interface SuggestionSource {
  id: string;
  rawInput: string;
  clarifiedStatement?: string;
  category?: string | null;
  entities?: string[];
  starred?: boolean;
  createdAt?: string;
}

/** @notice TTL store. Missing or expired keys return null. */
export interface SuggestionCache {
  get(key: string): Promise<string[] | null>;
  set(key: string, suggestions: string[], ttlMs: number): Promise<void>;
}

/** @notice Injected in tests. Defaults call the live model and search provider. */
export interface SuggestionDeps {
  searchWeb?: (
    query: string,
    opts?: TavilySearchOptions,
  ) => Promise<TavilySearchResponse>;
  completeJson?: (
    systemPrompt: string,
    userPrompt: string,
  ) => Promise<{ parsed: unknown }>;
  checkSpecificity?: (rawInput: string) => Promise<{
    classification: VaguenessResult["classification"];
    gaps: string[];
  }>;
  cache?: SuggestionCache;
}

interface Headline {
  title: string;
  snippet: string;
}

/**
 * @notice Collapse case, punctuation, and whitespace so duplicate phrases match.
 */
export function normalizePhrase(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKC")
    .replace(/…/g, "")
    .replace(/[^\p{L}\p{N}\s%$]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @notice Hash of watch ids and raw phrases. Any add, delete, or edit misses.
 */
export function suggestionFingerprint(
  watches: Array<Pick<SuggestionSource, "id" | "rawInput">>,
): string {
  const body = [...watches]
    .map((watch) => `${watch.id}\n${watch.rawInput}`)
    .sort()
    .join("\n---\n");
  return createHash("sha256").update(body).digest("hex").slice(0, 16);
}

/**
 * @notice Starred watches first, then newest, capped for the prompt.
 */
export function watchesForSuggestions(
  watches: SuggestionSource[],
): SuggestionSource[] {
  return [...watches]
    .sort((a, b) => {
      const starred = Number(Boolean(b.starred)) - Number(Boolean(a.starred));
      if (starred !== 0) return starred;
      return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
    })
    .slice(0, SUGGESTION_WATCH_CAP);
}

/**
 * @notice News query from entities and categories, else a few raw phrases.
 */
export function buildPersonalizedNewsQuery(
  watches: SuggestionSource[],
): string {
  const terms: string[] = [];
  const add = (value: string | undefined | null) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (terms.some((term) => term.toLowerCase() === key)) return;
    terms.push(trimmed);
  };
  for (const watch of watches) {
    for (const entity of watch.entities ?? []) add(entity);
    add(watch.category);
  }
  if (terms.length > 0) return terms.slice(0, 6).join(" ");
  return watches
    .slice(0, 3)
    .map((watch) => watch.rawInput)
    .join(" ")
    .slice(0, 180);
}

/**
 * @notice Drop blanks and phrases that match an existing alert after normalize.
 */
export function dropDuplicateSuggestions(
  suggestions: string[],
  existingRawInputs: string[],
): string[] {
  const taken = new Set(
    existingRawInputs
      .map(normalizePhrase)
      .filter((phrase) => phrase.length > 0),
  );
  const kept: string[] = [];
  for (const suggestion of suggestions) {
    const cleaned = cleanSuggestion(suggestion);
    if (!cleaned) continue;
    const key = normalizePhrase(cleaned);
    if (!key || taken.has(key)) continue;
    taken.add(key);
    kept.push(cleaned);
  }
  return kept.slice(0, SUGGESTION_LIMIT);
}

/**
 * @notice Static landing phrases when live news cannot be turned into ideas.
 */
export function fallbackHeroSuggestions(): string[] {
  return DESKTOP_HERO_EXAMPLES.slice(0, SUGGESTION_LIMIT).map((phrase) =>
    phrase.replace(/[.…]+$/u, "").trim(),
  );
}

/**
 * @notice Suggestions for this user. Soft-fails to [] when personalization cannot run.
 * @dev Empty accounts fall back to hero phrases and those are not cached.
 */
export async function suggestAlerts(
  input: { userId: string; watches: SuggestionSource[] },
  deps: SuggestionDeps = {},
): Promise<string[]> {
  const selected = watchesForSuggestions(input.watches);
  const personalized = selected.length > 0;
  const key = personalized
    ? `user:${input.userId}:${suggestionFingerprint(input.watches)}`
    : EMPTY_SUGGESTION_CACHE_KEY;

  const cached = await readCache(deps.cache, key);
  if (cached) return cached;

  const generated = personalized
    ? await suggestFromWatches(
        selected,
        input.watches.map((watch) => watch.rawInput),
        deps,
      )
    : await suggestFromLiveNews(deps);

  if (generated.cacheable && generated.phrases.length > 0) {
    const ttl = personalized
      ? PERSONAL_SUGGESTION_TTL_MS
      : EMPTY_SUGGESTION_TTL_MS;
    await writeCache(deps.cache, key, generated.phrases, ttl);
  }
  return generated.phrases;
}

async function suggestFromWatches(
  watches: SuggestionSource[],
  existingRawInputs: string[],
  deps: SuggestionDeps,
): Promise<{ phrases: string[]; cacheable: boolean }> {
  try {
    const headlines = await loadHeadlines(
      buildPersonalizedNewsQuery(watches),
      deps,
    );
    const parsed = await completeSuggestion(
      deps,
      personalizedPrompt(watches, headlines),
    );
    const phrases = await keepSpecificSuggestions(
      dropDuplicateSuggestions(parsed, existingRawInputs),
      deps,
    );
    return { phrases, cacheable: phrases.length > 0 };
  } catch (err) {
    console.warn("[suggestions] personalized generation failed", err);
    return { phrases: [], cacheable: false };
  }
}

async function suggestFromLiveNews(
  deps: SuggestionDeps,
): Promise<{ phrases: string[]; cacheable: boolean }> {
  try {
    const headlines = await loadHeadlines(LIVE_NEWS_QUERY, deps);
    if (headlines.length === 0) {
      return { phrases: fallbackHeroSuggestions(), cacheable: false };
    }
    const phrases = await keepSpecificSuggestions(
      dropDuplicateSuggestions(
        await completeSuggestion(deps, liveNewsPrompt(headlines)),
        [],
      ),
      deps,
    );
    if (phrases.length === 0) {
      return { phrases: fallbackHeroSuggestions(), cacheable: false };
    }
    return { phrases, cacheable: true };
  } catch (err) {
    console.warn("[suggestions] live news generation failed", err);
    return { phrases: fallbackHeroSuggestions(), cacheable: false };
  }
}

async function loadHeadlines(
  query: string,
  deps: SuggestionDeps,
): Promise<Headline[]> {
  try {
    const search = deps.searchWeb ?? searchWeb;
    const response = await search(query, {
      topic: "news",
      maxResults: HEADLINE_LIMIT,
      searchDepth: "basic",
      purpose: "Find recent news to suggest specific future-event alerts.",
    });
    return (response.results ?? [])
      .slice(0, HEADLINE_LIMIT)
      .map((result) => ({
        title: result.title?.trim() ?? "",
        snippet: (result.content ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 180),
      }))
      .filter((headline) => headline.title.length > 0);
  } catch (err) {
    console.warn("[suggestions] news search failed", err);
    return [];
  }
}

async function completeSuggestion(
  deps: SuggestionDeps,
  userPrompt: string,
): Promise<string[]> {
  const complete = deps.completeJson ?? completeJson;
  const { parsed } = await complete(SUGGEST_SYSTEM, userPrompt);
  return SuggestionsSchema.parse(parsed).suggestions;
}

function personalizedPrompt(
  watches: SuggestionSource[],
  headlines: Headline[],
): string {
  const alerts = watches
    .map((watch) => {
      const facts = [
        watch.category?.trim() ? `category: ${watch.category.trim()}` : "",
        watch.entities && watch.entities.length > 0
          ? `entities: ${watch.entities.join(", ")}`
          : "",
      ]
        .filter(Boolean)
        .join("; ");
      const meaning = watch.clarifiedStatement?.trim()
        ? `\n  means: ${watch.clarifiedStatement.trim()}`
        : "";
      return `- ${watch.rawInput}${facts ? ` (${facts})` : ""}${meaning}`;
    })
    .join("\n");
  return `Existing alerts:\n${alerts}\n\n${formatHeadlines(headlines)}\n\nPropose adjacent alerts they do not already have.`;
}

function liveNewsPrompt(headlines: Headline[]): string {
  return `The user has no alerts yet.\n\n${formatHeadlines(headlines)}\n\nPropose specific alerts drawn from different subjects in these headlines.`;
}

function formatHeadlines(headlines: Headline[]): string {
  if (headlines.length === 0) {
    return "Recent headlines:\n(none)";
  }
  const lines = headlines
    .map((headline) =>
      headline.snippet
        ? `- ${headline.title} — ${headline.snippet}`
        : `- ${headline.title}`,
    )
    .join("\n");
  return `Recent headlines:\n${lines}`;
}

async function keepSpecificSuggestions(
  phrases: string[],
  deps: SuggestionDeps,
): Promise<string[]> {
  const verifySpecificity = deps.checkSpecificity ?? checkSpecificity;
  const checks = await Promise.all(
    phrases.map(async (phrase) => {
      try {
        const result = await verifySpecificity(phrase);
        return result.classification === "CLEAR" ? phrase : null;
      } catch (err) {
        console.warn("[suggestions] specificity check failed", err);
        return null;
      }
    }),
  );
  return checks.filter((phrase): phrase is string => phrase !== null);
}

function cleanSuggestion(value: string): string | null {
  const trimmed = value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["']+|["']+$/g, "");
  if (trimmed.length < 12 || trimmed.length > 280) return null;
  return trimmed;
}

async function readCache(
  cache: SuggestionCache | undefined,
  key: string,
): Promise<string[] | null> {
  if (!cache) return null;
  try {
    const hit = await cache.get(key);
    if (!hit || hit.length === 0) return null;
    return hit.slice(0, SUGGESTION_LIMIT);
  } catch (err) {
    console.warn("[suggestions] cache read failed", err);
    return null;
  }
}

async function writeCache(
  cache: SuggestionCache | undefined,
  key: string,
  suggestions: string[],
  ttlMs: number,
): Promise<void> {
  if (!cache) return;
  try {
    await cache.set(key, suggestions, ttlMs);
  } catch (err) {
    console.warn("[suggestions] cache write failed", err);
  }
}
