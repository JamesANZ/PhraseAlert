import { describe, expect, it } from "vitest";
import {
  RetrievalCache,
  runWithRetrievalCache,
  getRetrievalCache,
  tavilyCacheTtlMs,
  tavilySearchCacheKey,
  type RetrievalPersist,
} from "./cache";
import type { TavilySearchResponse } from "./tavily";

describe("tavilySearchCacheKey", () => {
  it("treats includeDomains order as the same job", () => {
    const a = tavilySearchCacheKey({
      query: "Auckland rain",
      searchDepth: "basic",
      topic: "news",
      maxResults: 5,
      includeDomains: ["bbc.com", "metservice.com"],
    });
    const b = tavilySearchCacheKey({
      query: "Auckland rain",
      searchDepth: "basic",
      topic: "news",
      maxResults: 5,
      includeDomains: ["metservice.com", "bbc.com"],
    });
    expect(a).toBe(b);
  });

  it("treats punctuation-equivalent queries as the same job", () => {
    const a = tavilySearchCacheKey({
      query: "BTC $100,000",
      searchDepth: "basic",
      topic: "news",
      maxResults: 5,
    });
    const b = tavilySearchCacheKey({
      query: "btc 100000!",
      searchDepth: "basic",
      topic: "news",
      maxResults: 5,
    });
    expect(a).toBe(b);
  });

  it("separates Tavily and TinyFish jobs", () => {
    const tavily = tavilySearchCacheKey({
      query: "q",
      searchDepth: "basic",
      topic: "news",
      maxResults: 5,
      provider: "tavily",
    });
    const tinyfish = tavilySearchCacheKey({
      query: "q",
      searchDepth: "basic",
      topic: "news",
      maxResults: 5,
      provider: "tinyfish",
    });
    expect(tavily).not.toBe(tinyfish);
  });
});

describe("RetrievalCache", () => {
  it("loads a search key once", async () => {
    const cache = new RetrievalCache();
    let loads = 0;
    const loader = async () => {
      loads += 1;
      return { results: [] };
    };
    const [a, b] = await Promise.all([
      cache.loadSearch("k", loader),
      cache.loadSearch("k", loader),
    ]);
    expect(a).toBe(b);
    expect(loads).toBe(1);
  });

  it("keys extracts by canonical URL and depth, ignoring watch query and tracking params", () => {
    const cache = new RetrievalCache();
    expect(
      cache.extractKey("https://news.example.com/story?utm_source=x", "basic"),
    ).toBe(cache.extractKey("https://news.example.com/story", "basic"));
    expect(
      cache.extractKey("https://news.example.com/story", "basic"),
    ).not.toBe(cache.extractKey("https://news.example.com/story", "advanced"));
    expect(
      cache.extractKey("https://news.example.com/story", "basic"),
    ).not.toContain("watch");
  });
});

describe("runWithRetrievalCache", () => {
  it("exposes a cache only inside the run", async () => {
    expect(getRetrievalCache()).toBeUndefined();
    await runWithRetrievalCache(async () => {
      expect(getRetrievalCache()).toBeInstanceOf(RetrievalCache);
    });
    expect(getRetrievalCache()).toBeUndefined();
  });

  it("reuses a persisted search without calling the loader", async () => {
    const stored: TavilySearchResponse = {
      results: [{ url: "https://cached.example", title: "t", content: "c" }],
    };
    const persist: RetrievalPersist = {
      getSearch: async () => stored,
      setSearch: async () => {},
      getExtract: async () => undefined,
      setExtract: async () => {},
    };

    await runWithRetrievalCache(
      async () => {
        const cache = getRetrievalCache()!;
        let loads = 0;
        const result = await cache.loadSearch("k", async () => {
          loads += 1;
          return { results: [] };
        });
        expect(result).toEqual(stored);
        expect(loads).toBe(0);
      },
      { persist },
    );
  });

  it("writes a miss into persist so the next tick can reuse it", async () => {
    const written: TavilySearchResponse[] = [];
    const persist: RetrievalPersist = {
      getSearch: async () => undefined,
      setSearch: async (_key, value) => {
        written.push(value);
      },
      getExtract: async () => undefined,
      setExtract: async () => {},
    };
    const fresh: TavilySearchResponse = {
      results: [{ url: "https://live.example", title: "t", content: "c" }],
    };

    await runWithRetrievalCache(
      async () => {
        const result = await getRetrievalCache()!.loadSearch(
          "k",
          async () => fresh,
        );
        expect(result).toEqual(fresh);
        expect(written).toEqual([fresh]);
      },
      { persist },
    );
  });

  it("ignores persist when TAVILY_CACHE_TTL_MS is 0", async () => {
    const prev = process.env.TAVILY_CACHE_TTL_MS;
    process.env.TAVILY_CACHE_TTL_MS = "0";
    try {
      expect(tavilyCacheTtlMs()).toBe(0);
      let gets = 0;
      const persist: RetrievalPersist = {
        getSearch: async () => {
          gets += 1;
          return { results: [] };
        },
        setSearch: async () => {},
        getExtract: async () => undefined,
        setExtract: async () => {},
      };

      await runWithRetrievalCache(
        async () => {
          let loads = 0;
          await getRetrievalCache()!.loadSearch("k", async () => {
            loads += 1;
            return {
              results: [
                { url: "https://live.example", title: "t", content: "c" },
              ],
            };
          });
          expect(loads).toBe(1);
          expect(gets).toBe(0);
        },
        { persist },
      );
    } finally {
      if (prev === undefined) delete process.env.TAVILY_CACHE_TTL_MS;
      else process.env.TAVILY_CACHE_TTL_MS = prev;
    }
  });
});
