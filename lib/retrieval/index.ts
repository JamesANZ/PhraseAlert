/**
 * @title Live retrieval orchestrator
 * @notice Runs Tavily search and extract for a WatchSpec's search_queries and builds RetrievalCandidates.
 * @dev Phase 2. Dedupes by normalized URL. Does NOT pass Tavily start_date — that filter
 *      silently drops undated live/official pages that often hold the confirmation. Temporal
 *      safety stays in applyRetrievalFilters + decide (event_date_claimed).
 *      Cost: "baseline" uses cheap 1-credit searches (news-only, capped queries,
 *      a shared topic query so similar watches collide, conditional site:);
 *      "deep" keeps dual-topic advanced searches for dig-deeper / follow-up rounds.
 *      Production cron persists search/extract JSON in Neon for TAVILY_CACHE_TTL_MS.
 * @custom:pipeline step 2 — retrieve
 * @custom:env TAVILY_API_KEY, MONID_API_KEY, RETRIEVAL_PROVIDER
 */
import { hashExtractContent } from "@/lib/change-gate";
import { normalizeUrl } from "@/lib/filter";
import {
  domainsFromSourceStems,
  matchesAllowedSources,
} from "@/lib/source-restriction";
import type { RetrievalCandidate, WatchSpec } from "@/types";
import { fetchPageText } from "./http-fetch";
import { queryPrimarySources } from "./primary";
import { canonicalTopicQuery, resolveSearchQueries } from "./query";
import { extractPages, getRetrievalProvider, searchWeb } from "./provider";
import type { RetrievalTrace } from "./trace";
import type { TavilySearchResult } from "./tavily";

export type { RetrievalTrace } from "./trace";
export { emptyRetrievalTrace } from "./trace";

export { runWithRetrievalCache } from "./cache";
export { getRetrievalProvider, missingRetrievalApiKey } from "./provider";
export {
  canonicalTopicQuery,
  normalizeSearchQuery,
  resolveSearchQueries,
} from "./query";

/** @dev Quiet check vs dig-deeper / AI follow-up. Controls Tavily credit spend. */
export type RetrievalMode = "baseline" | "deep";

/** @dev Max Tavily search hits per query before merge. */
const MAX_RESULTS_PER_QUERY = 5;
/** @dev Top unique URLs considered for Tavily extract. */
const MAX_EXTRACT_URLS = 5;
/** @dev Parallel Tavily search calls (one per search_query × topic). */
const SEARCH_CONCURRENCY = 3;
/** @dev Baseline runs the compiled plan (up to four specific phrases). */
const BASELINE_MAX_QUERIES = 4;
/** @dev Deep: allow the full plan budget. */
const DEEP_MAX_QUERIES = 4;
/** @dev Skip extract when search already returned a usable snippet (chars). */
const MIN_SNIPPET_SKIP_EXTRACT = 500;

type SearchTopic = "general" | "news";

interface ModePolicy {
  searchDepth: "basic" | "advanced";
  topics: SearchTopic[];
  maxQueries: number;
  /** @dev Max site: searches when open results miss authoritative domains. */
  maxSiteSearches: number;
  /** @dev When true, always schedule site: searches (deep). */
  alwaysSiteSearch: boolean;
  /** @dev When true, extract only URLs whose search content is thin. */
  skipExtractWhenRich: boolean;
}

const MODE_POLICY: Record<RetrievalMode, ModePolicy> = {
  baseline: {
    searchDepth: "basic",
    topics: ["news"],
    maxQueries: BASELINE_MAX_QUERIES,
    maxSiteSearches: 1,
    alwaysSiteSearch: false,
    skipExtractWhenRich: true,
  },
  deep: {
    searchDepth: "advanced",
    topics: ["general", "news"],
    maxQueries: DEEP_MAX_QUERIES,
    maxSiteSearches: 3,
    alwaysSiteSearch: true,
    skipExtractWhenRich: false,
  },
};

/** @dev Hostname without www prefix; "unknown" on parse failure. */
function domainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "unknown";
  }
}

/**
 * @dev Keep one prolific domain from consuming every bounded detector slot.
 *      Results are already relevance-ranked; defer only entries beyond the
 *      per-domain allowance, then append them so no result is discarded.
 */
export function diversifyResultsByDomain<T extends { url: string }>(
  ranked: T[],
  maxPerDomain = 2,
): T[] {
  const selected: T[] = [];
  const deferred: T[] = [];
  const counts = new Map<string, number>();

  for (const result of ranked) {
    const domain = domainFromUrl(result.url);
    const count = counts.get(domain) ?? 0;
    if (count < maxPerDomain) {
      selected.push(result);
      counts.set(domain, count + 1);
    } else {
      deferred.push(result);
    }
  }

  return [...selected, ...deferred];
}

/**
 * @dev Normalize Tavily published_date to ISO.
 * @return ISO string, or retrievedAt when missing/invalid so undated news and
 *         official live pages still reach the detector (decide still requires a
 *         post-watch event_date_claimed before notifying).
 */
export function toIsoDate(
  value: string | null | undefined,
  retrievedAt?: string,
): string | null {
  if (value) {
    const trimmed = value.trim();
    // YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const d = new Date(`${trimmed}T00:00:00.000Z`);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }

    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  if (retrievedAt) {
    const fallback = new Date(retrievedAt);
    if (!Number.isNaN(fallback.getTime())) return fallback.toISOString();
  }

  return null;
}

const MONTH_INDEX: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

const MONTH_NAME =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

/**
 * @dev First calendar date in the page lead. Catches bylines the search
 *      provider omitted, including a month glued to the author name.
 */
export function publishedDateFromText(text: string): string | null {
  const lead = text.slice(0, 800);
  const monthFirst = lead.match(
    new RegExp(
      `(${MONTH_NAME})(?![a-z])\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d{2})`,
      "i",
    ),
  );
  if (monthFirst) {
    return calendarDay(monthFirst[3], monthFirst[1], monthFirst[2]);
  }
  const dayFirst = lead.match(
    new RegExp(
      `(?:^|\\D)(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_NAME})(?![a-z]),?\\s+(20\\d{2})`,
      "i",
    ),
  );
  if (dayFirst) {
    return calendarDay(dayFirst[3], dayFirst[2], dayFirst[1]);
  }
  const iso = lead.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return toIsoDate(`${iso[1]}-${iso[2]}-${iso[3]}`);
  return null;
}

function calendarDay(
  year: string | undefined,
  monthName: string | undefined,
  day: string | undefined,
): string | null {
  if (!year || !monthName || !day) return null;
  const month = MONTH_INDEX[monthName.toLowerCase()];
  if (!month) return null;
  const dayNum = Number(day);
  if (dayNum < 1 || dayNum > 31) return null;
  return toIsoDate(`${year}-${month}-${String(dayNum).padStart(2, "0")}`);
}

/** @dev A real publish date, or the fetch clock when the page gives none. */
export function resolvePublishedAt(input: {
  providerDate?: string | null;
  url: string;
  text: string;
  retrievedAt: string;
}): {
  published_at: string;
  published_at_kind: "observed" | "retrieved";
} | null {
  const observed =
    toIsoDate(input.providerDate) ||
    publishedDateFromUrl(input.url) ||
    publishedDateFromText(input.text);
  if (observed) {
    return { published_at: observed, published_at_kind: "observed" };
  }
  const fallback = toIsoDate(null, input.retrievedAt);
  if (!fallback) return null;
  return { published_at: fallback, published_at_kind: "retrieved" };
}

/** @dev Infer a publish date from common CMS URL patterns when Tavily omits it. */
export function publishedDateFromUrl(url: string): string | null {
  try {
    const path = new URL(url).pathname;
    // /2026/07/25/ or /2026-07-25/
    const dashed = path.match(/\/(20\d{2})\/(\d{2})\/(\d{2})(?:\/|$)/);
    if (dashed) {
      return toIsoDate(`${dashed[1]}-${dashed[2]}-${dashed[3]}`);
    }
    const compact = path.match(/\/(20\d{2})-(\d{2})-(\d{2})(?:\/|$)/);
    if (compact) {
      return toIsoDate(`${compact[1]}-${compact[2]}-${compact[3]}`);
    }
  } catch {
    // ignore
  }
  return null;
}

/** @dev Bounded-concurrency map for parallel Tavily searches. */
async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;

  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(items.length, 1)) },
    () => worker(),
  );
  await Promise.all(workers);
  return results;
}

/** @dev Collapse whitespace and cap snippet length for detector prompts. */
function truncateSnippet(text: string, max = 2500): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max - 1)}…`;
}

/** Live tickers/dashboards rarely confirm a discrete watched event. */
function looksLikeLiveDashboard(title: string, url: string): boolean {
  const hay = `${title} ${url}`.toLowerCase();
  return /price today|live (?:price|chart|score|quotes?)|current (?:price|value)|btc to usd live|live bitcoin chart/.test(
    hay,
  );
}

/**
 * @dev True when every year embedded in the URL is before the watch's year.
 *      Catches historical climate PDFs / archive paths that Tavily still ranks high
 *      and that can confuse the detector into inventing a post-watch event date.
 */
export function urlLooksHistorical(
  url: string,
  watchCreatedAt: string,
): boolean {
  const created = new Date(watchCreatedAt);
  if (Number.isNaN(created.getTime())) return false;
  const createdYear = created.getUTCFullYear();
  const years = [...url.matchAll(/20\d{2}/g)].map((m) => Number(m[0]));
  if (years.length === 0) return false;
  return years.every((y) => y < createdYear);
}

/** @dev Normalize authoritative domain list from the watch spec. */
function normalizeAuthDomains(spec: WatchSpec): string[] {
  return spec.authoritative_domains
    .map((d) =>
      d
        .toLowerCase()
        .replace(/^www\./, "")
        .trim(),
    )
    .filter(Boolean)
    .slice(0, 4);
}

/** @dev Hostname matches an authoritative domain or one of its subdomains. */
export function isAuthoritativeUrl(
  url: string,
  authDomains: string[],
): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    return authDomains.some((a) => host === a || host.endsWith(`.${a}`));
  } catch {
    return false;
  }
}

/**
 * @dev Build open-web search jobs for the mode (query × topic).
 * @notice Exported for unit tests that assert credit-saving job shape.
 */
export function buildOpenSearchJobs(
  queries: string[],
  mode: RetrievalMode,
): Array<{ query: string; topic: SearchTopic }> {
  const policy = MODE_POLICY[mode];
  const capped = queries.slice(0, policy.maxQueries);
  return capped.flatMap((query) =>
    policy.topics.map((topic) => ({ query, topic })),
  );
}

/**
 * @dev site: jobs for domains not already present in open results (unless always).
 *      When `allowedSources` is set, restricts `site:` queries to those stems.
 * @notice Exported for unit tests.
 */
export function buildSiteSearchJobs(args: {
  mode: RetrievalMode;
  seed: string;
  authDomains: string[];
  allowedSources?: string[];
  openResults: Array<{ url: string }>;
}): Array<{ query: string; topic: SearchTopic }> {
  const policy = MODE_POLICY[args.mode];
  const stems =
    args.allowedSources && args.allowedSources.length > 0
      ? args.allowedSources
      : args.authDomains;
  if (policy.maxSiteSearches <= 0 || stems.length === 0) return [];

  const hitTarget =
    args.allowedSources && args.allowedSources.length > 0
      ? args.openResults.some((r) =>
          matchesAllowedSources(r.url, args.allowedSources),
        )
      : args.openResults.some((r) =>
          isAuthoritativeUrl(r.url, args.authDomains),
        );
  if (!policy.alwaysSiteSearch && hitTarget) return [];

  return stems.slice(0, policy.maxSiteSearches).map((stem) => ({
    query: `site:${stem} ${args.seed}`,
    topic: "general" as const,
  }));
}

function rememberSiteQueries(
  jobs: Array<{ query: string }>,
  trace?: RetrievalTrace,
): void {
  for (const job of jobs) trace?.queries.push(job.query);
}

/**
 * @notice URLs to extract, authoritative domains first even when the snippet is long.
 * @dev Baseline otherwise skips extract once a snippet is already usable.
 */
export function selectExtractUrls(
  ranked: Array<{ url: string; content?: string | null }>,
  options: {
    skipExtractWhenRich: boolean;
    authDomains: string[];
    maxUrls: number;
  },
): string[] {
  const auth: string[] = [];
  const rest: string[] = [];
  for (const result of ranked) {
    if (isAuthoritativeUrl(result.url, options.authDomains)) {
      auth.push(result.url);
      continue;
    }
    const rich =
      (result.content?.trim().length ?? 0) >= MIN_SNIPPET_SKIP_EXTRACT;
    if (!options.skipExtractWhenRich || !rich) rest.push(result.url);
  }

  const urls: string[] = [];
  for (const url of [...auth, ...rest]) {
    if (urls.length >= options.maxUrls) break;
    if (!urls.includes(url)) urls.push(url);
  }
  return urls;
}

/**
 * @notice Prefer a primary-source row when the same URL also came back from search.
 */
export function mergePrimaryCandidates(
  primary: RetrievalCandidate[],
  searched: RetrievalCandidate[],
): RetrievalCandidate[] {
  const byUrl = new Map<string, RetrievalCandidate>();
  for (const candidate of searched) {
    byUrl.set(normalizeUrl(candidate.url), candidate);
  }
  for (const candidate of primary) {
    byUrl.set(normalizeUrl(candidate.url), candidate);
  }
  return [...byUrl.values()].sort((a, b) => {
    const aPrimary = a.retrieval_source === "primary" ? 0 : 1;
    const bPrimary = b.retrieval_source === "primary" ? 0 : 1;
    return aPrimary - bPrimary;
  });
}

/**
 * @notice Retrieve web candidates for a watch using its compiled search_queries
 *         (or an explicit query list from the monitoring plan's current round).
 * @dev Merges searches per mode policy, enriches thin snippets via extract,
 *      returns RetrievalCandidate[]. Undated hits keep a retrievedAt fallback
 *      so official observation pages are not silently discarded.
 * @param spec WatchSpec with search_queries and created_at.
 * @param options.retrievedAt Used as published_at when Tavily omits a date.
 * @param options.queries Bounded query list for this round; defaults to spec.search_queries.
 * @param options.mode "baseline" (cheap quiet check) or "deep" (dig-deeper / follow-up).
 * @param options.trace Filled with queries, primary sources, and HTTP extract fallbacks.
 * @return Deduplicated candidates ready for applyRetrievalFilters.
 */
export async function retrieveCandidates(
  spec: WatchSpec,
  options: {
    retrievedAt?: string;
    queries?: string[];
    mode?: RetrievalMode;
    trace?: RetrievalTrace;
  } = {},
): Promise<RetrievalCandidate[]> {
  const retrievedAt = options.retrievedAt ?? new Date().toISOString();
  const mode = options.mode ?? "baseline";
  const policy = MODE_POLICY[mode];
  const requested =
    options.queries && options.queries.length > 0
      ? options.queries
      : spec.search_queries;
  const queries = resolveSearchQueries(spec, requested, mode);
  if (options.trace) {
    options.trace.provider = getRetrievalProvider();
  }

  // Do not pass Tavily start_date — it drops undated confirmation pages entirely.
  const openJobs = buildOpenSearchJobs(queries, mode);
  const authDomains = normalizeAuthDomains(spec);
  const allowedSources = spec.allowed_sources ?? [];
  const allowedDomains = domainsFromSourceStems(allowedSources);
  for (const job of openJobs) options.trace?.queries.push(job.query);

  const [primaryCandidates, openBatches] = await Promise.all([
    queryPrimarySources(spec, retrievedAt, options.trace),
    mapPool(openJobs, SEARCH_CONCURRENCY, async ({ query, topic }) => {
      const response = await searchWeb(query, {
        maxResults: MAX_RESULTS_PER_QUERY,
        searchDepth: policy.searchDepth,
        topic,
        purpose: spec.clarified_statement,
        // User-restricted sources always pass includeDomains so search stays on-source;
        // otherwise domain filters only apply on deep news jobs so baseline jobs remain cacheable.
        includeDomains:
          allowedDomains.length > 0
            ? allowedDomains
            : mode === "deep" && topic === "news" && authDomains.length > 0
              ? authDomains
              : undefined,
      });
      return response.results ?? [];
    }),
  ]);

  const openResults = openBatches.flat();
  const seed =
    (mode === "baseline" ? canonicalTopicQuery(spec) : null) ??
    queries[0] ??
    spec.clarified_statement;
  const siteJobs = buildSiteSearchJobs({
    mode,
    seed,
    authDomains,
    allowedSources,
    openResults,
  });
  rememberSiteQueries(siteJobs, options.trace);

  const siteBatches =
    siteJobs.length > 0
      ? await mapPool(
          siteJobs,
          SEARCH_CONCURRENCY,
          async ({ query, topic }) => {
            const response = await searchWeb(query, {
              maxResults: MAX_RESULTS_PER_QUERY,
              searchDepth: policy.searchDepth,
              topic,
              purpose: spec.clarified_statement,
            });
            return response.results ?? [];
          },
        )
      : [];

  const byUrl = new Map<string, TavilySearchResult>();
  for (const batch of [...openBatches, ...siteBatches]) {
    for (const result of batch) {
      if (!result?.url) continue;
      const key = normalizeUrl(result.url);
      const existing = byUrl.get(key);
      // Prefer the hit that has a publish date; otherwise keep the higher score.
      const resultDated = Boolean(result.published_date);
      const existingDated = Boolean(existing?.published_date);
      if (!existing) {
        byUrl.set(key, result);
        continue;
      }
      if (resultDated && !existingDated) {
        byUrl.set(key, result);
        continue;
      }
      if (
        resultDated === existingDated &&
        (result.score ?? 0) > (existing.score ?? 0)
      ) {
        byUrl.set(key, result);
      }
    }
  }

  // Prefer authoritative domains, then dated hits, then Tavily score. Demote
  // live dashboards so extract + judge see confirmation pages first.
  const rankedResults = [...byUrl.values()].sort((a, b) => {
    const dashA = looksLikeLiveDashboard(a.title || "", a.url) ? 1 : 0;
    const dashB = looksLikeLiveDashboard(b.title || "", b.url) ? 1 : 0;
    if (dashA !== dashB) return dashA - dashB;
    const authA = isAuthoritativeUrl(a.url, authDomains) ? 0 : 1;
    const authB = isAuthoritativeUrl(b.url, authDomains) ? 0 : 1;
    if (authA !== authB) return authA - authB;
    const datedA = a.published_date ? 0 : 1;
    const datedB = b.published_date ? 0 : 1;
    if (datedA !== datedB) return datedA - datedB;
    return (b.score ?? 0) - (a.score ?? 0);
  });
  const uniqueResults = diversifyResultsByDomain(rankedResults);

  const extractUrls = selectExtractUrls(uniqueResults, {
    skipExtractWhenRich: policy.skipExtractWhenRich,
    authDomains,
    maxUrls: MAX_EXTRACT_URLS,
  });

  const extractedByUrl = new Map<string, string>();
  if (extractUrls.length > 0) {
    try {
      const extracted = await extractPages(extractUrls, {
        query: spec.clarified_statement,
        chunksPerSource: 3,
        extractDepth: "basic",
      });
      for (const item of extracted.results ?? []) {
        if (item.url && item.raw_content) {
          extractedByUrl.set(normalizeUrl(item.url), item.raw_content);
        }
      }
    } catch {
      // Search snippets alone are enough to continue judging.
    }
    await fillMissingExtracts(extractUrls, extractedByUrl, options.trace);
  }

  const candidates: RetrievalCandidate[] = [];
  for (const result of uniqueResults) {
    if (urlLooksHistorical(result.url, spec.created_at)) continue;

    const key = normalizeUrl(result.url);
    const extracted = extractedByUrl.get(key);
    const snippet = truncateSnippet(
      extracted || result.content || result.title || "",
    );
    const dated = resolvePublishedAt({
      providerDate: result.published_date,
      url: result.url,
      text: `${result.title ?? ""}\n${snippet}`,
      retrievedAt,
    });
    if (!dated) continue;

    candidates.push({
      url: result.url,
      domain: domainFromUrl(result.url),
      title: result.title || result.url,
      snippet,
      published_at: dated.published_at,
      published_at_kind: dated.published_at_kind,
      retrieval_source: getRetrievalProvider(),
    });
  }
  return mergePrimaryCandidates(primaryCandidates, candidates);
}

/** @dev Fetch pages the provider extract left empty. Failures stay on the search snippet. */
async function fillMissingExtracts(
  urls: string[],
  extractedByUrl: Map<string, string>,
  trace?: RetrievalTrace,
): Promise<void> {
  const missing = urls.filter((url) => !extractedByUrl.has(normalizeUrl(url)));
  if (missing.length === 0) return;

  const fetched = await mapPool(missing, SEARCH_CONCURRENCY, async (url) => ({
    url,
    text: await fetchPageText(url),
  }));
  for (const item of fetched) {
    if (!item.text) continue;
    extractedByUrl.set(normalizeUrl(item.url), item.text);
    trace?.extractFallbacks.push(item.url);
  }
}

/**
 * @notice One re-fetched page plus a content hash for the quiet-check change gate.
 * @dev contentHash is over the full extract text (before snippet truncate) so the
 *      gate is stable across truncate boundaries.
 */
export interface RetrievedPage {
  candidate: RetrievalCandidate;
  contentHash: string;
  /** @dev Normalized extract, capped, for pinned-page diffs. */
  text: string;
}

/**
 * @notice Re-fetch specific previously seen pages so their CURRENT content can be judged again.
 * @dev Used for plan-approved re-checks of pages that update in place (official data
 *      pages, results pages). published_at is set to fetch time: the page's original
 *      date is unknown after an in-place update, and the notify decision still
 *      requires a post-watch event date from the judged content itself.
 *      Callers should skip detectEvent when contentHash matches a stored fingerprint.
 * @param spec WatchSpec (clarified_statement focuses the extract chunks).
 * @param urls Budget-validated URLs from the monitoring plan.
 * @return One page per URL that returned content; failures are skipped.
 */
export async function retrieveByUrls(
  spec: WatchSpec,
  urls: string[],
  trace?: RetrievalTrace,
): Promise<RetrievedPage[]> {
  if (urls.length === 0) return [];

  const extractedByUrl = new Map<string, string>();
  try {
    const extracted = await extractPages(urls, {
      query: spec.clarified_statement,
      chunksPerSource: 3,
      extractDepth: "basic",
    });
    for (const item of extracted.results ?? []) {
      if (item.url && item.raw_content) {
        extractedByUrl.set(normalizeUrl(item.url), item.raw_content);
      }
    }
  } catch {
    // Provider extract failed; HTTP fallback below still runs.
  }

  await fillMissingExtracts(urls, extractedByUrl, trace);

  const fetchedAt = new Date().toISOString();
  const pages: RetrievedPage[] = [];
  for (const url of urls) {
    const raw = extractedByUrl.get(normalizeUrl(url));
    if (!raw) continue;
    const text = raw.replace(/\s+/g, " ").trim().slice(0, 12_000);
    pages.push({
      candidate: {
        url,
        domain: domainFromUrl(url),
        title: url,
        snippet: truncateSnippet(raw),
        published_at: fetchedAt,
        published_at_kind: "retrieved",
        retrieval_source: getRetrievalProvider(),
      },
      contentHash: hashExtractContent(raw),
      text,
    });
  }
  return pages;
}

/**
 * @notice Search one registrable site for new pages. No open-web query.
 * @dev Failures return no candidates so a pinned-page diff can still notify.
 *      Results off the site, and the pinned URL itself, are dropped.
 */
export async function retrieveSameSite(
  spec: WatchSpec,
  siteDomain: string,
  seed: string,
  options: {
    retrievedAt?: string;
    trace?: RetrievalTrace;
  } = {},
): Promise<RetrievalCandidate[]> {
  const domain = siteDomain.toLowerCase().replace(/^www\./, "");
  const query = `site:${domain} ${seed}`
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  options.trace?.queries.push(query);

  let results: TavilySearchResult[] = [];
  try {
    const response = await searchWeb(query, {
      maxResults: MAX_RESULTS_PER_QUERY,
      searchDepth: "basic",
      topic: "general",
      purpose: spec.clarified_statement,
    });
    results = response.results ?? [];
  } catch (err) {
    console.warn("[retrieval] same-site search failed", err);
    return [];
  }

  const pinned = spec.page_target?.url
    ? normalizeUrl(spec.page_target.url)
    : null;
  const retrievedAt = options.retrievedAt ?? new Date().toISOString();
  const candidates: RetrievalCandidate[] = [];
  for (const result of results) {
    if (!result?.url) continue;
    if (!isAuthoritativeUrl(result.url, [domain])) continue;
    if (pinned && normalizeUrl(result.url) === pinned) continue;
    if (urlLooksHistorical(result.url, spec.created_at)) continue;
    const snippet = truncateSnippet(result.content || result.title || "");
    const dated = resolvePublishedAt({
      providerDate: result.published_date,
      url: result.url,
      text: `${result.title ?? ""}\n${snippet}`,
      retrievedAt,
    });
    if (!dated) continue;
    candidates.push({
      url: result.url,
      domain: domainFromUrl(result.url),
      title: result.title || result.url,
      snippet,
      published_at: dated.published_at,
      published_at_kind: dated.published_at_kind,
      retrieval_source: getRetrievalProvider(),
    });
    if (candidates.length >= MAX_RESULTS_PER_QUERY) break;
  }
  return candidates;
}
