/**
 * @title Tavily API client
 * @notice Thin fetch wrapper for Tavily /search and /extract endpoints.
 * @dev Used by lib/retrieval/index.ts. Requires TAVILY_API_KEY in environment.
 *      include_usage is always on so billed credits can feed checks.cost_cents.
 * @custom:env TAVILY_API_KEY
 */
import {
  estimateTavilyExtractCredits,
  estimateTavilySearchCredits,
  getCostMeter,
  tavilyCreditsFromUsage,
} from "@/lib/billing/check-cost";
import { getRetrievalCache, tavilySearchCacheKey } from "./cache";
import { normalizeUrl } from "@/lib/filter";

const TAVILY_BASE = "https://api.tavily.com";

/** @dev Single result from Tavily search API. */
export interface TavilySearchResult {
  title: string;
  url: string;
  content: string;
  score?: number;
  published_date?: string | null;
  raw_content?: string | null;
}

/** @dev Credit usage envelope when include_usage is true. */
export interface TavilyUsage {
  credits?: number;
}

/** @dev Response envelope from POST /search. */
export interface TavilySearchResponse {
  results: TavilySearchResult[];
  response_time?: number;
  usage?: TavilyUsage;
}

/** @dev Extracted page content for one URL. */
export interface TavilyExtractResult {
  url: string;
  raw_content: string;
}

/** @dev Response envelope from POST /extract. */
export interface TavilyExtractResponse {
  results: TavilyExtractResult[];
  failed_results?: Array<{ url: string; error: string }>;
  usage?: TavilyUsage;
}

/** @dev Options for tavilySearch. */
export interface TavilySearchOptions {
  maxResults?: number;
  searchDepth?: "basic" | "advanced";
  startDate?: string;
  topic?: "general" | "news" | "finance";
  /** @dev Prefer results from these hostnames when the API honors the filter. */
  includeDomains?: string[];
  /** @dev Optional intent for TinyFish Search; ignored by Tavily. */
  purpose?: string;
}

/** @dev Options for tavilyExtract. query enables chunked relevance extraction. */
export interface TavilyExtractOptions {
  query?: string;
  chunksPerSource?: number;
  extractDepth?: "basic" | "advanced";
}

/** @dev Reads TAVILY_API_KEY; throws if missing. */
function getApiKey(): string {
  const key = process.env.TAVILY_API_KEY;
  if (!key) {
    throw new Error("TAVILY_API_KEY is not configured");
  }
  return key;
}

/** @dev Shared POST helper with Bearer auth and error surfacing. */
async function tavilyFetch<T>(
  path: string,
  body: Record<string, unknown>,
): Promise<T> {
  const response = await fetch(`${TAVILY_BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify({ ...body, include_usage: true }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `Tavily ${path} failed (${response.status}): ${text.slice(0, 300) || response.statusText}`,
    );
  }

  return (await response.json()) as T;
}

/**
 * @notice Run a Tavily web search for one query string.
 * @param query Search phrase from WatchSpec.search_queries.
 * @param opts maxResults, searchDepth, startDate (YYYY-MM-DD), topic.
 */
export async function tavilySearch(
  query: string,
  opts: TavilySearchOptions = {},
): Promise<TavilySearchResponse> {
  const searchDepth = opts.searchDepth ?? "basic";
  const topic = opts.topic ?? "general";
  const maxResults = opts.maxResults ?? 5;
  const cache = getRetrievalCache();
  const key = tavilySearchCacheKey({
    query,
    searchDepth,
    topic,
    maxResults,
    startDate: opts.startDate,
    includeDomains: opts.includeDomains,
    provider: "tavily",
  });

  const load = () =>
    fetchAndMeterSearch(query, {
      ...opts,
      searchDepth,
      topic,
      maxResults,
    });

  if (!cache) return load();
  return cache.loadSearch(key, load);
}

async function fetchAndMeterSearch(
  query: string,
  opts: TavilySearchOptions & {
    searchDepth: "basic" | "advanced";
    topic: "general" | "news" | "finance";
    maxResults: number;
  },
): Promise<TavilySearchResponse> {
  const body: Record<string, unknown> = {
    query,
    search_depth: opts.searchDepth,
    max_results: opts.maxResults,
    include_answer: false,
    topic: opts.topic,
  };

  if (opts.startDate) {
    body.start_date = opts.startDate;
  }

  if (opts.includeDomains && opts.includeDomains.length > 0) {
    body.include_domains = opts.includeDomains;
  }

  const response = await tavilyFetch<TavilySearchResponse>("/search", body);
  const fallback = estimateTavilySearchCredits(opts.searchDepth);
  getCostMeter()?.addTavilyCredits(
    tavilyCreditsFromUsage(response.usage, fallback),
  );
  return response;
}

/**
 * @notice Fetch full or chunked page content for a list of URLs.
 * @param urls Up to MAX_EXTRACT_URLS in practice from retrieval layer.
 * @param opts query + chunksPerSource for relevance-focused excerpts.
 */
export async function tavilyExtract(
  urls: string[],
  opts: TavilyExtractOptions = {},
): Promise<TavilyExtractResponse> {
  if (urls.length === 0) {
    return { results: [] };
  }

  const extractDepth = opts.extractDepth ?? "basic";
  const cache = getRetrievalCache();
  if (!cache) {
    return fetchAndMeterExtract(urls, opts, extractDepth);
  }

  const uniqueUrls = [...new Set(urls)];
  const uncached: string[] = [];
  for (const url of uniqueUrls) {
    const key = cache.extractKey(url, extractDepth, "tavily");
    await cache.primeExtract(key);
    if (!cache.peekExtract(key)) uncached.push(url);
  }

  if (uncached.length > 0) {
    const batch = fetchAndMeterExtract(uncached, opts, extractDepth);
    for (const url of uncached) {
      const key = cache.extractKey(url, extractDepth, "tavily");
      cache.loadExtract(key, async () => {
        const response = await batch;
        return matchExtractResult(response, url);
      });
    }
  }

  const results: TavilyExtractResult[] = [];
  for (const url of uniqueUrls) {
    const hit = await cache.peekExtract(
      cache.extractKey(url, extractDepth, "tavily"),
    );
    if (hit) results.push(hit);
  }
  return { results };
}

function matchExtractResult(
  response: TavilyExtractResponse,
  requestedUrl: string,
): TavilyExtractResult | null {
  const wanted = normalizeUrl(requestedUrl);
  return (
    (response.results ?? []).find(
      (item) => item.url && normalizeUrl(item.url) === wanted,
    ) ?? null
  );
}

async function fetchAndMeterExtract(
  urls: string[],
  opts: TavilyExtractOptions,
  extractDepth: "basic" | "advanced",
): Promise<TavilyExtractResponse> {
  const body: Record<string, unknown> = {
    urls,
    extract_depth: extractDepth,
  };

  if (opts.query) {
    body.query = opts.query;
    body.chunks_per_source = opts.chunksPerSource ?? 3;
  }

  const response = await tavilyFetch<TavilyExtractResponse>("/extract", body);
  const successful = (response.results ?? []).filter(
    (item) => item.url && item.raw_content,
  ).length;
  const fallback = estimateTavilyExtractCredits(successful, extractDepth);
  getCostMeter()?.addTavilyCredits(
    tavilyCreditsFromUsage(response.usage, fallback),
  );
  return response;
}
