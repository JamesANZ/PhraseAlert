import { describe, expect, it } from "vitest";
import {
  canonicalTopicQuery,
  normalizeSearchQuery,
  resolveSearchQueries,
} from "./query";

describe("normalizeSearchQuery", () => {
  it("collapses case, punctuation, and currency so paraphrases share a job", () => {
    expect(normalizeSearchQuery("BTC $100,000")).toBe("btc 100000");
    expect(normalizeSearchQuery("btc 100000!")).toBe("btc 100000");
    expect(normalizeSearchQuery("  Auckland   rain. ")).toBe("auckland rain");
  });
});

describe("canonicalTopicQuery", () => {
  it("joins unique entities and category", () => {
    expect(
      canonicalTopicQuery({
        entities: ["Bitcoin", "bitcoin", "Truth Social"],
        category: "Finance",
      }),
    ).toBe("bitcoin truth social finance");
  });

  it("returns null when there is nothing to share", () => {
    expect(
      canonicalTopicQuery({ entities: [], category: undefined }),
    ).toBeNull();
  });
});

describe("resolveSearchQueries", () => {
  it("baseline prepends the topic query and keeps one specific phrase", () => {
    expect(
      resolveSearchQueries(
        { entities: ["Australian partner visa"], category: "Law" },
        [
          "Australian partner visa fees increase 2026",
          "Home Affairs partner visa fee change confirmed",
        ],
        "baseline",
      ),
    ).toEqual([
      "australian partner visa law",
      "Australian partner visa fees increase 2026",
    ]);
  });

  it("deep keeps the caller list without injecting a topic query", () => {
    expect(
      resolveSearchQueries(
        { entities: ["Bitcoin"], category: "Finance" },
        ["official confirmation bitcoin ETF approved"],
        "deep",
      ),
    ).toEqual(["official confirmation bitcoin ETF approved"]);
  });

  it("does not duplicate when the first query is already the topic string", () => {
    expect(
      resolveSearchQueries(
        { entities: ["Bitcoin"], category: "Finance" },
        ["bitcoin finance", "Bitcoin ETF approved"],
        "baseline",
      ),
    ).toEqual(["bitcoin finance", "Bitcoin ETF approved"]);
  });
});
