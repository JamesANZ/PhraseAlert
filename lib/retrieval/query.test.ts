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
  it("baseline searches the specific phrases and skips the generic topic", () => {
    expect(
      resolveSearchQueries(
        { entities: ["Binance"], category: "Finance" },
        [
          "Binance 2026 hack customer compensation",
          "Binance reimburses hack victims",
          "Binance hack restitution 2026",
          "Binance makes customers whole after hack",
        ],
        "baseline",
      ),
    ).toEqual([
      "Binance 2026 hack customer compensation",
      "Binance reimburses hack victims",
      "Binance hack restitution 2026",
      "Binance makes customers whole after hack",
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

  it("drops duplicate phrases after punctuation normalization", () => {
    expect(
      resolveSearchQueries(
        { entities: ["Bitcoin"], category: "Finance" },
        ["Bitcoin ETF approved", "bitcoin etf approved!"],
        "baseline",
      ),
    ).toEqual(["Bitcoin ETF approved"]);
  });
});
