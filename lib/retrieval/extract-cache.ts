/**
 * @title Shared provider extract caching
 * @notice Primes persistent URL entries concurrently and batches only cache misses.
 */
import { normalizeUrl } from "@/lib/filter";
import { getRetrievalCache } from "./cache";
import type { TavilyExtractResponse, TavilyExtractResult } from "./tavily";

interface ExtractWithProviderCacheOptions {
  urls: string[];
  provider: "tavily" | "tinyfish";
  extractDepth: string;
  fetchBatch: (urls: string[]) => Promise<TavilyExtractResponse>;
}

/** @notice Shared Tavily/TinyFish cache flow, preserving input URL order. */
export async function extractWithProviderCache({
  urls,
  provider,
  extractDepth,
  fetchBatch,
}: ExtractWithProviderCacheOptions): Promise<TavilyExtractResponse> {
  if (urls.length === 0) return { results: [] };

  const cache = getRetrievalCache();
  if (!cache) return fetchBatch(urls);

  const uniqueUrls = [...new Set(urls)];
  const keys = new Map(
    uniqueUrls.map((url) => [
      url,
      cache.extractKey(url, extractDepth, provider),
    ]),
  );

  await Promise.all(
    uniqueUrls.map((url) => cache.primeExtract(keys.get(url)!)),
  );
  const uncached = uniqueUrls.filter(
    (url) => !cache.peekExtract(keys.get(url)!),
  );

  if (uncached.length > 0) {
    const batch = fetchBatch(uncached);
    for (const url of uncached) {
      cache.loadExtract(
        keys.get(url)!,
        async () => {
          const response = await batch;
          return matchExtractResult(response, url);
        },
        true,
      );
    }
  }

  const results: TavilyExtractResult[] = [];
  for (const url of uniqueUrls) {
    const hit = await cache.peekExtract(keys.get(url)!);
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
