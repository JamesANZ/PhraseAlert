/**
 * @title TinyFish search + fetch via Monid
 * @notice Free TinyFish Search/Fetch called through Monid POST /v1/run.
 * @dev Normalizes TinyFish payloads to the Tavily-shaped cache contract used
 *      by retrieveCandidates. Uses /free/search and /free/fetch ($0 within
 *      Monid's free quotas) — do not meter Tavily credits.
 * @custom:env MONID_API_KEY
 */
import { getRetrievalCache, tavilySearchCacheKey } from "./cache";
import { normalizeUrl } from "@/lib/filter";
import type {
  TavilyExtractOptions,
  TavilyExtractResponse,
  TavilyExtractResult,
  TavilySearchOptions,
  TavilySearchResponse,
  TavilySearchResult,
} from "./tavily";

const MONID_BASE = "https://api.monid.ai";
const SEARCH_ENDPOINT = "/free/search";
const FETCH_ENDPOINT = "/free/fetch";
const POLL_INTERVAL_MS = 1000;
const POLL_TIMEOUT_MS = 60_000;
const TERMINAL_STATUSES = new Set([
  "COMPLETED",
  "FAILED",
  "BLOCKED",
  "STOPPED",
  "TIME_OUT",
  "TIMED_OUT",
]);

interface MonidRunResult {
  runId?: string;
  status?: string;
  output?: unknown;
  providerResponse?: {
    httpStatus?: number;
    error?: unknown;
  };
}

/** @dev Reads MONID_API_KEY; throws if missing. */
function getApiKey(): string {
  const key = process.env.MONID_API_KEY;
  if (!key) {
    throw new Error("MONID_API_KEY is not configured");
  }
  return key;
}

function authHeaders(): HeadersInit {
  return {
    Authorization: `Bearer ${getApiKey()}`,
    "Content-Type": "application/json",
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "");
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { message: text };
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringField(
  record: Record<string, unknown>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

async function pollRun(runId: string): Promise<MonidRunResult> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    const response = await fetch(`${MONID_BASE}/v1/runs/${runId}`, {
      headers: { Authorization: `Bearer ${getApiKey()}` },
    });
    const body = asRecord(await readJson(response));
    if (!response.ok) {
      throw new Error(
        `Monid GET /v1/runs/${runId} failed (${response.status}): ${JSON.stringify(body).slice(0, 300)}`,
      );
    }
    const status = typeof body.status === "string" ? body.status : "";
    if (TERMINAL_STATUSES.has(status)) {
      return body as MonidRunResult;
    }
  }
  throw new Error(`Monid run ${runId} timed out after ${POLL_TIMEOUT_MS}ms`);
}

async function monidRun(
  endpoint: string,
  input: {
    queryParams?: Record<string, unknown>;
    body?: Record<string, unknown>;
  },
): Promise<unknown> {
  const response = await fetch(`${MONID_BASE}/v1/run`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      provider: "tinyfish",
      endpoint,
      input,
    }),
  });
  const body = asRecord(await readJson(response));

  let result: MonidRunResult = body;
  if (response.status === 202 && typeof body.runId === "string") {
    result = await pollRun(body.runId);
  } else if (!response.ok) {
    throw new Error(
      `Monid tinyfish ${endpoint} failed (${response.status}): ${JSON.stringify(body).slice(0, 300)}`,
    );
  }

  const status = result.status ?? "COMPLETED";
  if (status !== "COMPLETED") {
    throw new Error(
      `Monid tinyfish ${endpoint} ${status}: ${JSON.stringify(result.providerResponse?.error ?? result).slice(0, 300)}`,
    );
  }

  const httpStatus = result.providerResponse?.httpStatus ?? 200;
  if (httpStatus >= 400) {
    throw new Error(
      `TinyFish ${endpoint} failed (${httpStatus}): ${JSON.stringify(result.providerResponse?.error ?? result.output).slice(0, 300)}`,
    );
  }

  return result.output;
}

function domainTypeForTopic(
  topic: TavilySearchOptions["topic"],
): "news" | "web" {
  return topic === "news" ? "news" : "web";
}

function mapSearchHit(hit: unknown, index: number): TavilySearchResult | null {
  const record = asRecord(hit);
  const url = stringField(record, "url");
  if (!url) return null;
  const position =
    typeof record.position === "number" && record.position > 0
      ? record.position
      : index + 1;
  return {
    url,
    title: stringField(record, "title") ?? url,
    content: stringField(record, "snippet", "content") ?? "",
    published_date: stringField(
      record,
      "date",
      "published_date",
      "publishedAt",
    ),
    score: 1 / position,
  };
}

function mapFetchHit(hit: unknown): TavilyExtractResult | null {
  const record = asRecord(hit);
  const url = stringField(record, "url", "final_url");
  const rawContent = stringField(record, "text", "raw_content");
  if (!url || !rawContent) return null;
  return { url, raw_content: rawContent };
}

function searchResultsFromOutput(output: unknown): TavilySearchResult[] {
  const record = asRecord(output);
  const rows = asArray(record.results).length > 0 ? record.results : output;
  return asArray(rows)
    .map(mapSearchHit)
    .filter((row): row is TavilySearchResult => row !== null);
}

function fetchResultsFromOutput(output: unknown): TavilyExtractResult[] {
  const record = asRecord(output);
  const rows = asArray(record.results).length > 0 ? record.results : output;
  return asArray(rows)
    .map(mapFetchHit)
    .filter((row): row is TavilyExtractResult => row !== null);
}

/**
 * @notice Run TinyFish web search for one query string via Monid.
 */
export async function tinyfishSearch(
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
    provider: "tinyfish",
  });

  const load = () =>
    fetchSearch(query, {
      ...opts,
      searchDepth,
      topic,
      maxResults,
    });

  if (!cache) return load();
  return cache.loadSearch(key, load);
}

async function fetchSearch(
  query: string,
  opts: TavilySearchOptions & {
    searchDepth: "basic" | "advanced";
    topic: "general" | "news" | "finance";
    maxResults: number;
  },
): Promise<TavilySearchResponse> {
  const input: Record<string, unknown> = {
    query,
    domain_type: domainTypeForTopic(opts.topic),
  };
  if (opts.purpose) input.purpose = opts.purpose;
  if (opts.includeDomains && opts.includeDomains.length > 0) {
    input.include_domains = opts.includeDomains.join(",");
  }

  const output = await monidRun(SEARCH_ENDPOINT, { queryParams: input });
  return {
    results: searchResultsFromOutput(output).slice(0, opts.maxResults),
  };
}

/**
 * @notice Fetch clean page content for URLs via TinyFish Fetch on Monid.
 */
export async function tinyfishExtract(
  urls: string[],
  opts: TavilyExtractOptions = {},
): Promise<TavilyExtractResponse> {
  if (urls.length === 0) {
    return { results: [] };
  }

  const extractDepth = opts.extractDepth ?? "basic";
  const cache = getRetrievalCache();
  if (!cache) {
    return fetchExtract(urls, opts);
  }

  const uniqueUrls = [...new Set(urls)];
  const uncached: string[] = [];
  for (const url of uniqueUrls) {
    const key = cache.extractKey(url, extractDepth, "tinyfish");
    await cache.primeExtract(key);
    if (!cache.peekExtract(key)) uncached.push(url);
  }

  if (uncached.length > 0) {
    const batch = fetchExtract(uncached, opts);
    for (const url of uncached) {
      const key = cache.extractKey(url, extractDepth, "tinyfish");
      cache.loadExtract(key, async () => {
        const response = await batch;
        return matchExtractResult(response, url);
      });
    }
  }

  const results: TavilyExtractResult[] = [];
  for (const url of uniqueUrls) {
    const hit = await cache.peekExtract(
      cache.extractKey(url, extractDepth, "tinyfish"),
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

async function fetchExtract(
  urls: string[],
  opts: TavilyExtractOptions,
): Promise<TavilyExtractResponse> {
  const input: Record<string, unknown> = {
    urls,
    format: "markdown",
    ttl: 0,
  };
  if (opts.query) input.purpose = opts.query;

  const output = await monidRun(FETCH_ENDPOINT, { body: input });
  return { results: fetchResultsFromOutput(output) };
}
