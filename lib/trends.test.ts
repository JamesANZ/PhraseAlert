import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseTrendingNowHtml,
  pickTrendsForCountry,
  refreshTrendBoard,
  resolveTrendView,
  suggestTrendAlerts,
  trendCardTitle,
  visibleTrendGroups,
  type PickedTrend,
  type TrendAlert,
  type TrendBoard,
  type TrendBoardStore,
} from "./trends";

const country = { code: "US", name: "United States" };

function trendRow(input: {
  title: string;
  volume: number;
  ended?: boolean;
  categoryIds: number[];
  breakdown?: string[];
}): unknown[] {
  return [
    input.title,
    null,
    "US",
    [1_700_000_000],
    input.ended ? [1_700_000_100] : null,
    null,
    input.volume,
    null,
    100,
    input.breakdown ?? [input.title],
    input.categoryIds,
    [],
    input.title,
  ];
}

function page(rows: unknown[][]): string {
  return `<script>AF_initDataCallback({key: 'ds:0', hash: '1', data:${JSON.stringify([null, rows])}, sideChannel: {}});</script>`;
}

function alert(
  partial: Partial<TrendAlert> &
    Pick<TrendAlert, "query" | "category" | "countryCode">,
): TrendAlert {
  return {
    suggestion: `Notify me when ${partial.query} changes`,
    countryName: partial.countryCode === "CN" ? "China" : "United States",
    volume: 1000,
    ...partial,
  };
}

function memoryStore(initial?: TrendBoard) {
  let current: { board: TrendBoard; expiresAt: Date } | null = initial
    ? { board: initial, expiresAt: new Date("2026-11-16T08:00:00.000Z") }
    : null;
  const store: TrendBoardStore = {
    async get() {
      return current;
    },
    async save(board, expiresAt) {
      current = { board, expiresAt };
    },
  };
  return { store, read: () => current };
}

describe("parseTrendingNowHtml", () => {
  it("reads title, volume, active flag, and category ids", () => {
    const trends = parseTrendingNowHtml(
      page([
        trendRow({
          title: "airport outage",
          volume: 50000,
          categoryIds: [18, 19],
          breakdown: ["airport outage", "microsoft"],
        }),
        trendRow({
          title: "ended game",
          volume: 90000,
          ended: true,
          categoryIds: [17],
        }),
      ]),
    );

    expect(trends).toEqual([
      {
        title: "airport outage",
        volume: 50000,
        active: true,
        categoryIds: [18, 19],
        breakdown: ["airport outage", "microsoft"],
      },
      {
        title: "ended game",
        volume: 90000,
        active: false,
        categoryIds: [17],
        breakdown: ["ended game"],
      },
    ]);
  });

  it("returns no rows when Google sends an empty geo payload", () => {
    const html = `AF_initDataCallback({key: 'ds:0', hash: '9', data:[3], sideChannel: {}});`;
    expect(parseTrendingNowHtml(html)).toEqual([]);
  });

  it("throws when the trending script is missing", () => {
    expect(() => parseTrendingNowHtml("<html>consent</html>")).toThrow(
      /trending data/,
    );
  });
});

describe("pickTrendsForCountry", () => {
  const rows = parseTrendingNowHtml(
    page([
      trendRow({
        title: "airport outage",
        volume: 50000,
        categoryIds: [18, 19],
      }),
      trendRow({
        title: "ended game",
        volume: 90000,
        ended: true,
        categoryIds: [17],
      }),
      trendRow({
        title: "senate vote",
        volume: 20000,
        categoryIds: [14],
      }),
      trendRow({
        title: "second politics",
        volume: 10000,
        categoryIds: [14],
      }),
      trendRow({
        title: "third politics",
        volume: 80000,
        categoryIds: [14],
      }),
      trendRow({
        title: "shopping sale",
        volume: 999999,
        categoryIds: [16],
      }),
    ]),
  );

  const picked = pickTrendsForCountry(rows, country);

  it("keeps the two highest-volume active trends in a mapped category", () => {
    expect(
      picked
        .filter((trend) => trend.category === "Politics")
        .map((trend) => trend.query),
    ).toEqual(["third politics", "senate vote"]);
  });

  it("drops ended trends and unmapped categories", () => {
    expect(picked.map((trend) => trend.query)).not.toContain("ended game");
    expect(picked.map((trend) => trend.query)).not.toContain("shopping sale");
  });

  it("keeps a search in each mapped category it belongs to", () => {
    const outage = picked.filter((trend) => trend.query === "airport outage");
    expect(outage.map((trend) => trend.category).sort()).toEqual([
      "Technology",
      "Travel",
    ]);
  });
});

describe("trend board slices", () => {
  const items: TrendAlert[] = [
    alert({
      query: "senate vote",
      category: "Politics",
      countryCode: "US",
      volume: 20,
    }),
    alert({
      query: "party congress",
      category: "Politics",
      countryCode: "CN",
      countryName: "China",
      volume: 50,
    }),
    alert({
      query: "nuggets",
      category: "Sports",
      countryCode: "US",
      volume: 10,
    }),
  ];

  it("shows one category across countries", () => {
    const view = resolveTrendView(items, { category: "Politics" });
    const groups = visibleTrendGroups(items, view);
    expect(view).toEqual({
      mode: "category",
      category: "Politics",
      countryCode: null,
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.items.map((item) => item.countryCode)).toEqual([
      "CN",
      "US",
    ]);
  });

  it("shows one country split by category", () => {
    const view = resolveTrendView(items, { view: "country", country: "cn" });
    const groups = visibleTrendGroups(items, view);
    expect(view.mode).toBe("country");
    expect(view.countryCode).toBe("CN");
    expect(groups.map((group) => group.category)).toEqual(["Politics"]);
    expect(groups[0]?.items).toHaveLength(1);
  });

  it("falls back when the country is not on the board", () => {
    const view = resolveTrendView(items, { view: "country", country: "ZZ" });
    expect(view.countryCode).toBe("US");
  });
});

describe("refreshTrendBoard", () => {
  const completeJson = vi.fn();
  const checkSpecificity = vi.fn();

  beforeEach(() => {
    completeJson.mockReset();
    checkSpecificity.mockReset();
    checkSpecificity.mockResolvedValue({ classification: "CLEAR", gaps: [] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("does not replace the board when every country fetch fails", async () => {
    const existing: TrendBoard = {
      fetchedAt: "2026-11-14T06:00:00.000Z",
      items: [
        alert({
          query: "senate vote",
          category: "Politics",
          countryCode: "US",
        }),
      ],
    };
    const { store, read } = memoryStore(existing);

    const result = await refreshTrendBoard({
      store,
      now: new Date("2026-11-15T06:00:00.000Z"),
      fetchHtml: async () => {
        throw new Error("down");
      },
      fetchSources: async () => ({ trends: [], failures: [] }),
      completeJson,
      checkSpecificity,
    });

    expect(result.status).toBe("unchanged");
    expect(read()?.board).toEqual(existing);
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("skips a board that was already stored today", async () => {
    const fetchHtml = vi.fn();
    const existing: TrendBoard = {
      fetchedAt: "2026-11-15T01:00:00.000Z",
      items: [
        alert({
          query: "senate vote",
          category: "Politics",
          countryCode: "US",
        }),
      ],
    };
    const { store } = memoryStore(existing);

    const result = await refreshTrendBoard({
      store,
      now: new Date("2026-11-15T06:00:00.000Z"),
      fetchHtml,
      completeJson,
      checkSpecificity,
    });

    expect(result.status).toBe("skipped");
    expect(fetchHtml).not.toHaveBeenCalled();
  });

  it("stores sentences from a successful country and keeps going after a failed one", async () => {
    completeJson.mockResolvedValue({
      parsed: {
        alerts: [
          {
            id: "0",
            suggestion:
              "Notify me when the US Senate votes on the airport funding bill and it receives enough votes to pass.",
          },
        ],
      },
    });
    const { store, read } = memoryStore();
    const html = page([
      trendRow({
        title: "senate vote",
        volume: 20000,
        categoryIds: [14],
      }),
    ]);

    const result = await refreshTrendBoard({
      store,
      now: new Date("2026-11-15T06:00:00.000Z"),
      fetchHtml: async (url) => {
        if (!url.includes("geo=US")) throw new Error("down");
        return html;
      },
      fetchSources: async () => ({ trends: [], failures: [] }),
      completeJson,
      checkSpecificity,
    });

    expect(result.status).toBe("stored");
    expect(result.failures).not.toContain("US");
    expect(result.failures.length).toBeGreaterThan(0);
    expect(read()?.board.items).toEqual([
      {
        query: "senate vote",
        suggestion:
          "Notify me when the US Senate votes on the airport funding bill and it receives enough votes to pass.",
        category: "Politics",
        countryCode: "US",
        countryName: "United States",
        volume: 20000,
        heat: 100,
        sources: [
          {
            kind: "google",
            label: "Google",
            url: "https://trends.google.com/trending?geo=US&hl=en-US&hours=24",
          },
        ],
      },
    ]);
  });
});

describe("suggestTrendAlerts", () => {
  it("drops a sentence that is too short", async () => {
    const trends: PickedTrend[] = [
      {
        query: "senate vote",
        category: "Politics",
        countryCode: "US",
        countryName: "United States",
        volume: 10,
        breakdown: [],
      },
    ];
    const checkSpecificity = vi.fn();
    const alerts = await suggestTrendAlerts(trends, {
      completeJson: async () => ({
        parsed: { alerts: [{ id: "0", suggestion: "too short" }] },
      }),
      checkSpecificity,
    });
    expect(alerts).toEqual([]);
    expect(checkSpecificity).not.toHaveBeenCalled();
  });

  it("drops a sentence that fails the specificity check", async () => {
    const trends: PickedTrend[] = [
      {
        query: "senate vote",
        category: "Politics",
        countryCode: "US",
        countryName: "United States",
        volume: 10,
        breakdown: [],
      },
      {
        query: "cash rate",
        category: "Finance",
        countryCode: "AU",
        countryName: "Australia",
        volume: 20,
        breakdown: [],
      },
    ];
    const alerts = await suggestTrendAlerts(trends, {
      completeJson: async () => ({
        parsed: {
          alerts: [
            {
              id: "0",
              suggestion: "Notify me when the senate vote happens soon",
            },
            {
              id: "1",
              suggestion:
                "Notify me when the Reserve Bank of Australia cuts the cash rate below 3 percent at a scheduled meeting.",
            },
          ],
        },
      }),
      checkSpecificity: async (phrase) => ({
        classification: phrase.includes("cash rate") ? "CLEAR" : "VAGUE",
        gaps: phrase.includes("cash rate") ? [] : ["missing outcome"],
      }),
    });
    expect(alerts.map((alert) => alert.query)).toEqual(["cash rate"]);
  });
});

describe("trendCardTitle", () => {
  it("turns a raw search into the subject of the alert", () => {
    expect(
      trendCardTitle({
        query: "brasil singapura",
        suggestion:
          "Notify me when Brazil and Singapore finish their football match and the official final score, including the winner and both goal totals, is published.",
      }),
    ).toBe("Brazil and Singapore finish their football match");
  });

  it("keeps a real headline and a Chinese title", () => {
    expect(
      trendCardTitle({
        query: "How Ukraine struck the Kerch bridge, a symbol of Putin’s rule",
        suggestion: "Notify me when Ukraine releases the investigation.",
      }),
    ).toBe("How Ukraine struck the Kerch bridge, a symbol of Putin’s rule");
    expect(
      trendCardTitle({
        query: "普京抵达深圳",
        suggestion: "Notify me when Putin's visit ends.",
      }),
    ).toBe("普京抵达深圳");
  });
});
