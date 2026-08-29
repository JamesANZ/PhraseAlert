/**
 * @title Retrieval provider switch
 * @notice Picks Tavily or TinyFish (via Monid) for live search + extract.
 * @custom:env RETRIEVAL_PROVIDER, TAVILY_API_KEY, MONID_API_KEY
 */
import { tinyfishExtract, tinyfishSearch } from "./tinyfish";
import {
  tavilyExtract,
  tavilySearch,
  type TavilyExtractOptions,
  type TavilyExtractResponse,
  type TavilySearchOptions,
  type TavilySearchResponse,
} from "./tavily";

export type RetrievalProviderName = "tavily" | "tinyfish";

/** @notice Active live-retrieval backend. Defaults to TinyFish via Monid. */
export function getRetrievalProvider(): RetrievalProviderName {
  const raw = process.env.RETRIEVAL_PROVIDER?.trim().toLowerCase();
  return raw === "tavily" ? "tavily" : "tinyfish";
}

/** @notice Error string when the active provider's API key is missing. */
export function missingRetrievalApiKey(): string | null {
  if (getRetrievalProvider() === "tinyfish") {
    return process.env.MONID_API_KEY ? null : "MONID_API_KEY is not configured";
  }
  return process.env.TAVILY_API_KEY ? null : "TAVILY_API_KEY is not configured";
}

/** @notice Search via the active retrieval provider. */
export async function searchWeb(
  query: string,
  opts: TavilySearchOptions = {},
): Promise<TavilySearchResponse> {
  return getRetrievalProvider() === "tinyfish"
    ? tinyfishSearch(query, opts)
    : tavilySearch(query, opts);
}

/** @notice Extract/fetch pages via the active retrieval provider. */
export async function extractPages(
  urls: string[],
  opts: TavilyExtractOptions = {},
): Promise<TavilyExtractResponse> {
  return getRetrievalProvider() === "tinyfish"
    ? tinyfishExtract(urls, opts)
    : tavilyExtract(urls, opts);
}
