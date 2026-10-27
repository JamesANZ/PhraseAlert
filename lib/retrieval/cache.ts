/**
 * @title Request-scoped Tavily cache
 * @notice Dedupes identical search/extract jobs for one cron tick (or manual
 *         check) in memory, and optionally reads/writes a TTL store so the next
 *         tick does not re-pay Tavily for the same job.
 * @dev Cache hits do not add credits. In-flight promises collapse concurrent duplicates.
 * @custom:env TAVILY_CACHE_TTL_MS (0 disables the persistent store)
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { DEFAULT_TAVILY_CACHE_TTL_MS } from "@/lib/constants";
import { normalizeUrl } from "@/lib/filter";
import { normalizeSearchQuery } from "./query";
import type { TavilyExtractResult, TavilySearchResponse } from "./tavily";

type SearchLoader = () => Promise<TavilySearchResponse>;
type ExtractLoader = () => Promise<TavilyExtractResult | null>;

/** @notice Optional backing store (Neon). Memory-only when unset. */
export interface RetrievalPersist {
  getSearch(key: string): Promise<TavilySearchResponse | undefined>;
  setSearch(key: string, value: TavilySearchResponse): Promise<void>;
  getExtract(key: string): Promise<TavilyExtractResult | null | undefined>;
  setExtract(key: string, value: TavilyExtractResult | null): Promise<void>;
}

/** @notice In-memory search + extract memo for one request. */
export class RetrievalCache {
  private searches = new Map<string, Promise<TavilySearchResponse>>();
  private extracts = new Map<string, Promise<TavilyExtractResult | null>>();

  constructor(private persist?: RetrievalPersist) {}

  loadSearch(key: string, loader: SearchLoader): Promise<TavilySearchResponse> {
    const existing = this.searches.get(key);
    if (existing) return existing;
    const pending = this.hydrateSearch(key, loader);
    this.searches.set(key, pending);
    return pending;
  }

  loadExtract(
    key: string,
    loader: ExtractLoader,
    primed = false,
  ): Promise<TavilyExtractResult | null> {
    const existing = this.extracts.get(key);
    if (existing) return existing;
    const pending = this.hydrateExtract(key, loader, primed);
    this.extracts.set(key, pending);
    return pending;
  }

  peekExtract(key: string): Promise<TavilyExtractResult | null> | undefined {
    return this.extracts.get(key);
  }

  /**
   * @notice Fill memory from the persistent store so extract batching can skip Tavily.
   */
  async primeExtract(key: string): Promise<void> {
    if (this.extracts.has(key) || !this.persist) return;
    try {
      const hit = await this.persist.getExtract(key);
      if (hit === undefined) return;
      this.extracts.set(key, Promise.resolve(hit));
    } catch {
      // Treat persist failures as a miss.
    }
  }

  extractKey(url: string, extractDepth: string, provider = "tavily"): string {
    return `${provider}|${normalizeUrl(url)}|${extractDepth}`;
  }

  private async hydrateSearch(
    key: string,
    loader: SearchLoader,
  ): Promise<TavilySearchResponse> {
    if (this.persist) {
      try {
        const hit = await this.persist.getSearch(key);
        if (hit) return hit;
      } catch {
        // miss
      }
    }
    const fresh = await loader();
    if (this.persist) {
      try {
        await this.persist.setSearch(key, fresh);
      } catch {
        // Serving the fresh result matters more than persisting it.
      }
    }
    return fresh;
  }

  private async hydrateExtract(
    key: string,
    loader: ExtractLoader,
    primed: boolean,
  ): Promise<TavilyExtractResult | null> {
    if (this.persist && !primed) {
      try {
        const hit = await this.persist.getExtract(key);
        if (hit !== undefined) return hit;
      } catch {
        // miss
      }
    }
    const fresh = await loader();
    if (this.persist) {
      try {
        await this.persist.setExtract(key, fresh);
      } catch {
        // ignore
      }
    }
    return fresh;
  }
}

const retrievalCacheAls = new AsyncLocalStorage<RetrievalCache>();

/** @notice TTL for the Neon-backed Tavily cache; 0 disables persistence. */
export function tavilyCacheTtlMs(): number {
  const raw = process.env.TAVILY_CACHE_TTL_MS;
  if (raw === undefined || raw === "") return DEFAULT_TAVILY_CACHE_TTL_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0)
    return DEFAULT_TAVILY_CACHE_TTL_MS;
  return parsed;
}

/** @dev Options for runWithRetrievalCache. persist:true uses Neon when TTL > 0. */
export interface RetrievalCacheRunOptions {
  persist?: boolean | RetrievalPersist;
}

/**
 * @notice Run `fn` with a retrieval cache shared by every Tavily call in the tree.
 * @param options.persist true = Neon TTL store (production cron / check-now).
 */
export async function runWithRetrievalCache<T>(
  fn: () => Promise<T>,
  options: RetrievalCacheRunOptions = {},
): Promise<T> {
  let persist: RetrievalPersist | undefined;
  if (options.persist && tavilyCacheTtlMs() > 0) {
    persist =
      options.persist === true
        ? (await import("./persist")).neonRetrievalPersist
        : options.persist;
  }
  return retrievalCacheAls.run(new RetrievalCache(persist), fn);
}

/** @notice Active request cache, or undefined when running uncached (evals, tests). */
export function getRetrievalCache(): RetrievalCache | undefined {
  return retrievalCacheAls.getStore();
}

/** @notice Stable cache key for one Tavily /search job. */
export function tavilySearchCacheKey(args: {
  query: string;
  searchDepth: string;
  topic: string;
  maxResults: number;
  startDate?: string;
  includeDomains?: string[];
  provider?: string;
}): string {
  const domains = [...(args.includeDomains ?? [])].sort().join(",");
  return [
    args.provider ?? "tavily",
    normalizeSearchQuery(args.query),
    args.searchDepth,
    args.topic,
    String(args.maxResults),
    args.startDate ?? "",
    domains,
  ].join("|");
}
