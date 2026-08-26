/**
 * @title Request-scoped Tavily cache
 * @notice Dedupes identical search/extract jobs for the duration of one cron tick
 *         (or one manual check) so overlapping watches do not re-pay Tavily.
 * @dev Cache hits do not add credits. In-flight promises collapse concurrent duplicates.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { normalizeUrl } from "@/lib/filter";
import type { TavilyExtractResult, TavilySearchResponse } from "./tavily";

type SearchLoader = () => Promise<TavilySearchResponse>;
type ExtractLoader = () => Promise<TavilyExtractResult | null>;

/** @notice In-memory search + extract memo for one request. */
export class RetrievalCache {
  private searches = new Map<string, Promise<TavilySearchResponse>>();
  private extracts = new Map<string, Promise<TavilyExtractResult | null>>();

  loadSearch(key: string, loader: SearchLoader): Promise<TavilySearchResponse> {
    const existing = this.searches.get(key);
    if (existing) return existing;
    const pending = loader();
    this.searches.set(key, pending);
    return pending;
  }

  loadExtract(
    key: string,
    loader: ExtractLoader,
  ): Promise<TavilyExtractResult | null> {
    const existing = this.extracts.get(key);
    if (existing) return existing;
    const pending = loader();
    this.extracts.set(key, pending);
    return pending;
  }

  peekExtract(key: string): Promise<TavilyExtractResult | null> | undefined {
    return this.extracts.get(key);
  }

  extractKey(url: string, extractDepth: string): string {
    return `${normalizeUrl(url)}|${extractDepth}`;
  }
}

const retrievalCacheAls = new AsyncLocalStorage<RetrievalCache>();

/** @notice Run `fn` with a retrieval cache shared by every Tavily call in the tree. */
export function runWithRetrievalCache<T>(fn: () => Promise<T>): Promise<T> {
  return retrievalCacheAls.run(new RetrievalCache(), fn);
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
}): string {
  const domains = [...(args.includeDomains ?? [])].sort().join(",");
  return [
    args.query.trim().toLowerCase(),
    args.searchDepth,
    args.topic,
    String(args.maxResults),
    args.startDate ?? "",
    domains,
  ].join("|");
}
