import { describe, expect, it } from "vitest";
import {
  formatMarketOdds,
  marketMatchScore,
  marketSearchText,
  parseKalshi,
  parseManifold,
  parsePolymarket,
  searchMarketFindings,
  selectMarketFindings,
} from "@/lib/markets";

describe("marketSearchText", () => {
  it("strips an instruction lead when the alert was not clarified", () => {
    expect(
      marketSearchText("Tell me if Bitcoin passes $100,000", ""),
    ).toBe("Bitcoin passes $100,000");
  });

  it("prefers a clarified statement", () => {
    expect(
      marketSearchText(
        "Notify me when the Fed cuts rates",
        "The Federal Reserve cuts interest rates",
      ),
    ).toBe("The Federal Reserve cuts interest rates");
  });
});

describe("marketMatchScore", () => {
  it("matches a bitcoin threshold and ranks the same number higher", () => {
    const query = "Bitcoin passes $100,000";
    const exact = marketMatchScore(
      query,
      "Will Bitcoin reach $100,000 by December 31, 2026?",
    );
    const other = marketMatchScore(
      query,
      "Will Bitcoin reach $150,000 by December 31, 2026?",
    );
    const unrelated = marketMatchScore(query, "Bitcoin best month in 2026?");
    expect(exact).toBeGreaterThan(other);
    expect(other).toBeGreaterThan(0);
    expect(unrelated).toBe(0);
  });

  it("matches a rate cut without treating a rate hike as the same bet", () => {
    const query = "The Fed cuts interest rates";
    const cut = marketMatchScore(
      query,
      "Will the Fed decrease interest rates by 25 bps after the December 2026 meeting?",
    );
    const hike = marketMatchScore(
      query,
      "Will the Fed increase interest rates by 25 bps after the December 2026 meeting?",
    );
    expect(cut).toBeGreaterThan(hike);
    expect(hike).toBeGreaterThan(0);
  });

  it("rejects a market that only shares one ordinary word", () => {
    expect(
      marketMatchScore(
        "Australian partner visa fees increase",
        "Will visa-free travel expand in 2026?",
      ),
    ).toBe(0);
  });
});

describe("parsers", () => {
  it("reads an active Polymarket contract and links the event", () => {
    const markets = parsePolymarket(
      {
        events: [
          {
            title: "What price will Bitcoin hit in 2026?",
            slug: "what-price-will-bitcoin-hit-before-2027",
            markets: [
              {
                id: "1",
                question: "Will Bitcoin reach $100,000 by December 31, 2026?",
                slug: "will-bitcoin-reach-100k",
                outcomes: '["Yes", "No"]',
                outcomePrices: '["0.42", "0.58"]',
                volumeNum: 1_600_000,
                closed: false,
                active: true,
                endDate: "2026-12-31T05:00:00Z",
              },
            ],
          },
        ],
      },
      "Bitcoin passes $100,000",
    );
    expect(markets).toHaveLength(1);
    expect(markets[0]?.url).toBe(
      "https://polymarket.com/event/what-price-will-bitcoin-hit-before-2027",
    );
    expect(markets[0]?.yesPrice).toBe(0.42);
    expect(markets[0]?.volumeLabel).toBe("$1.6M");
    expect(markets[0]?.open).toBe(true);
  });

  it("reads a Kalshi contract in dollars and builds a market link", () => {
    const markets = parseKalshi(
      {
        current_page: [
          {
            series_ticker: "KXRATECUT",
            series_title: "Fed rate cut",
            event_ticker: "KXRATECUT-26DEC31",
            event_title: "Fed rate cut before 2027?",
            markets: [
              {
                ticker: "KXRATECUT-26DEC31",
                title: "Will the Federal Reserve cut rates before 2027?",
                last_price_dollars: "0.0170",
                last_price: 1,
                volume: 3_870_536,
                close_ts: "2026-12-31T21:00:00Z",
                result: "",
              },
            ],
          },
        ],
      },
      "The Fed cuts interest rates",
    );
    expect(markets[0]?.yesPrice).toBeCloseTo(0.017);
    expect(markets[0]?.url).toBe(
      "https://kalshi.com/markets/kxratecut/fed-rate-cut/kxratecut-26dec31",
    );
    expect(markets[0]?.volumeLabel).toBe("3.9M contracts");
  });

  it("reads an open Manifold market", () => {
    const markets = parseManifold(
      [
        {
          id: "m1",
          question: "Bitcoin below $55K in 2026?",
          url: "https://manifold.markets/predyx_markets/bitcoin-below-55k-in-2026",
          probability: 0.56,
          volume: 132_869,
          closeTime: 1_798_761_540_000,
          isResolved: false,
        },
      ],
      "Bitcoin passes $55,000",
    );
    expect(markets[0]?.yesPrice).toBe(0.56);
    expect(markets[0]?.volumeLabel).toBe("M$133k");
    expect(markets[0]?.open).toBe(true);
  });
});

describe("selectMarketFindings", () => {
  it("shows one strong match from each venue before a second from the same site", () => {
    const selected = selectMarketFindings([
      market("Polymarket", 12, "https://polymarket.com/event/a"),
      market("Polymarket", 11, "https://polymarket.com/event/b"),
      market("Kalshi", 9, "https://kalshi.com/markets/a/b/c"),
      market("Manifold", 8, "https://manifold.markets/a/b"),
    ]);
    expect(selected.map((item) => item.venue)).toEqual([
      "Polymarket",
      "Kalshi",
      "Manifold",
      "Polymarket",
    ]);
  });
});

describe("searchMarketFindings", () => {
  it("keeps a bitcoin alert and drops an unrelated visa alert", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("polymarket.com")) {
        return Response.json({
          events: [
            {
              title: "Bitcoin price",
              slug: "bitcoin-price",
              markets: [
                {
                  id: "btc",
                  question: "Will Bitcoin reach $100,000 in 2026?",
                  outcomes: '["Yes","No"]',
                  outcomePrices: '["0.2","0.8"]',
                  closed: false,
                  active: true,
                },
              ],
            },
          ],
        });
      }
      return Response.json(url.includes("manifold") ? [] : { current_page: [] });
    }) as typeof fetch;

    const bitcoin = await searchMarketFindings(
      "Tell me if Bitcoin passes $100,000",
      null,
      { fetchImpl, skipCache: true },
    );
    const visa = await searchMarketFindings(
      "Tell me if Australian partner visa fees increase",
      null,
      { fetchImpl, skipCache: true },
    );

    expect(bitcoin.map((item) => item.title)).toEqual([
      "Will Bitcoin reach $100,000 in 2026?",
    ]);
    expect(visa).toEqual([]);
  });

  it("returns nothing when every site fails", async () => {
    const fetchImpl = (async () =>
      new Response("no", { status: 503 })) as typeof fetch;
    await expect(
      searchMarketFindings("Bitcoin passes $100,000", null, {
        fetchImpl,
        skipCache: true,
      }),
    ).resolves.toEqual([]);
  });
});

describe("formatMarketOdds", () => {
  it("labels a settled market and a fractional yes price", () => {
    expect(
      formatMarketOdds({
        id: "1",
        venue: "Polymarket",
        title: "Resolved",
        url: "https://polymarket.com/event/x",
        yesPrice: 1,
        resolved: "yes",
        open: false,
        closesAt: null,
        volumeLabel: null,
      }),
    ).toBe("Resolved Yes");
    expect(
      formatMarketOdds({
        id: "2",
        venue: "Kalshi",
        title: "Open",
        url: "https://kalshi.com/markets/x/y/z",
        yesPrice: 0.017,
        resolved: null,
        open: true,
        closesAt: null,
        volumeLabel: null,
      }),
    ).toBe("Yes 1.7%");
  });
});

function market(
  venue: "Polymarket" | "Kalshi" | "Manifold",
  score: number,
  url: string,
) {
  return {
    id: url,
    venue,
    title: venue,
    url,
    yesPrice: 0.5,
    resolved: null,
    open: true,
    closesAt: null,
    volumeLabel: null,
    score,
    volume: score,
  };
}
