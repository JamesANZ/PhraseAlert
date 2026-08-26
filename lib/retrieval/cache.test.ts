import { describe, expect, it } from "vitest";
import {
  RetrievalCache,
  runWithRetrievalCache,
  getRetrievalCache,
  tavilySearchCacheKey,
} from "./cache";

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

  it("separates depth and topic", () => {
    const basic = tavilySearchCacheKey({
      query: "q",
      searchDepth: "basic",
      topic: "news",
      maxResults: 5,
    });
    const advanced = tavilySearchCacheKey({
      query: "q",
      searchDepth: "advanced",
      topic: "news",
      maxResults: 5,
    });
    expect(basic).not.toBe(advanced);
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
});
