import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RetrievalCandidate, WatchSpec } from "@/types";

vi.mock("./jev", () => ({
  askJev: vi.fn(),
}));

import { askJev } from "./jev";
import { detectEvents, detectionFromJev } from "./detector";

const CREATED_AT = "2026-07-24T20:00:00+12:00";

function spec(overrides: Partial<WatchSpec> = {}): WatchSpec {
  return {
    id: "w_test",
    raw_input: "Notify me if Auckland records rain on Saturday, 25 July 2026",
    clarified_statement:
      "Auckland records measurable rainfall on Saturday 25 July 2026",
    trigger_conditions: ["Official rainfall recorded in Auckland on 25 July"],
    non_triggers: ["Forecasts"],
    entities: ["Auckland"],
    search_queries: ["Auckland rainfall recorded 25 July 2026"],
    authoritative_domains: ["metservice.com"],
    created_at: CREATED_AT,
    ...overrides,
  };
}

function candidate(
  url: string,
  overrides: Partial<RetrievalCandidate> = {},
): RetrievalCandidate {
  return {
    url,
    domain: new URL(url).hostname.replace(/^www\./, ""),
    title: url,
    snippet: "snippet",
    published_at: "2026-07-25T10:00:00+12:00",
    retrieval_source: "tavily",
    ...overrides,
  };
}

function jevAnswer(
  verdict: "TRIGGERED" | "NOT_TRIGGERED" | "AMBIGUOUS",
  probability: number,
  postWatch: number,
) {
  const rest = (1 - probability) / 2;
  return {
    model: "jev-1",
    usage: { input_tokens: 300, output_tokens: 4 },
    answers: {
      verdict: {
        type: "choice" as const,
        choice: verdict,
        confidence: probability,
        probabilities: {
          TRIGGERED: verdict === "TRIGGERED" ? probability : rest,
          NOT_TRIGGERED: verdict === "NOT_TRIGGERED" ? probability : rest,
          AMBIGUOUS: verdict === "AMBIGUOUS" ? probability : rest,
        },
      },
      post_watch: { type: "noul" as const, noul: postWatch },
    },
  };
}

beforeEach(() => {
  vi.mocked(askJev).mockReset();
});

describe("detectionFromJev", () => {
  const source = candidate("https://metservice.com/rain");

  it("uses the chosen verdict's probability as confidence", () => {
    const result = detectionFromJev(source, {
      verdict: "NOT_TRIGGERED",
      probabilities: { TRIGGERED: 0.1, NOT_TRIGGERED: 0.8, AMBIGUOUS: 0.1 },
      postWatch: 0.2,
    });
    expect(result.verdict).toBe("NOT_TRIGGERED");
    expect(result.confidence).toBe(0.8);
    expect(result.event_date_claimed).toBeNull();
  });

  it("leaves the event date null when the only timestamp is the fetch clock", () => {
    const source = candidate("https://www.thestreet.com/crypto/markets/story", {
      published_at: "2026-11-17T01:40:00.000Z",
      published_at_kind: "retrieved",
    });
    const result = detectionFromJev(source, {
      verdict: "TRIGGERED",
      probabilities: { TRIGGERED: 0.57, NOT_TRIGGERED: 0.3, AMBIGUOUS: 0.13 },
      postWatch: 0.8,
    });
    expect(result.event_date_claimed).toBeNull();
  });

  it("dates a post-watch TRIGGERED source by its published_at", () => {
    const result = detectionFromJev(source, {
      verdict: "TRIGGERED",
      probabilities: { TRIGGERED: 0.95, NOT_TRIGGERED: 0.03, AMBIGUOUS: 0.02 },
      postWatch: 0.9,
    });
    expect(result.event_date_claimed).toBe(source.published_at);
    expect(result.reasoning).toMatch(/95% likely/);
  });

  it("leaves the event date null when Jev doubts post-watch timing", () => {
    const result = detectionFromJev(source, {
      verdict: "TRIGGERED",
      probabilities: { TRIGGERED: 0.95, NOT_TRIGGERED: 0.03, AMBIGUOUS: 0.02 },
      postWatch: 0.3,
    });
    expect(result.verdict).toBe("TRIGGERED");
    expect(result.event_date_claimed).toBeNull();
  });

  it("never dates a non-TRIGGERED source", () => {
    const result = detectionFromJev(source, {
      verdict: "AMBIGUOUS",
      probabilities: { TRIGGERED: 0.3, NOT_TRIGGERED: 0.2, AMBIGUOUS: 0.5 },
      postWatch: 0.99,
    });
    expect(result.event_date_claimed).toBeNull();
  });
});

describe("detectEvents", () => {
  it("asks Jev once per source with the watch and only that source in state", async () => {
    vi.mocked(askJev)
      .mockResolvedValueOnce(jevAnswer("NOT_TRIGGERED", 0.9, 0.1) as never)
      .mockResolvedValueOnce(jevAnswer("TRIGGERED", 0.97, 0.95) as never);

    const results = await detectEvents(spec(), [
      candidate("https://news.example.com/forecast"),
      candidate("https://metservice.com/confirmed"),
    ]);

    expect(askJev).toHaveBeenCalledTimes(2);
    const [firstState, questions] = vi.mocked(askJev).mock.calls[0]!;
    expect(firstState).toMatchObject({
      watch: {
        created_at: CREATED_AT,
        statement:
          "Auckland records measurable rainfall on Saturday 25 July 2026",
        non_triggers: ["Forecasts"],
      },
      source: { url: "https://news.example.com/forecast" },
    });
    expect(Object.keys(questions)).toEqual(["verdict", "post_watch"]);

    expect(results).toHaveLength(2);
    expect(results[0]?.verdict).toBe("NOT_TRIGGERED");
    expect(results[1]?.verdict).toBe("TRIGGERED");
    expect(results[1]?.confidence).toBe(0.97);
    expect(results[1]?.event_date_claimed).toBe("2026-07-25T10:00:00+12:00");
    expect(results[1]?.model).toBe("jev-1");
  });

  it("rejects when any Jev call fails so unjudged sources are not recorded", async () => {
    vi.mocked(askJev)
      .mockResolvedValueOnce(jevAnswer("TRIGGERED", 0.9, 0.9) as never)
      .mockRejectedValueOnce(new Error("Jev unavailable"));

    await expect(
      detectEvents(spec(), [
        candidate("https://metservice.com/a"),
        candidate("https://news.example.com/b"),
      ]),
    ).rejects.toThrow("Jev unavailable");
  });

  it("returns nothing without calling Jev for zero candidates", async () => {
    expect(await detectEvents(spec(), [])).toEqual([]);
    expect(askJev).not.toHaveBeenCalled();
  });

  it("judges the quoted passage and skips Jev for a primary measurement", async () => {
    vi.mocked(askJev).mockResolvedValueOnce(
      jevAnswer("NOT_TRIGGERED", 0.9, 0.1) as never,
    );

    const results = await detectEvents(spec(), [
      candidate("https://news.example.com/story", {
        quote: "Auckland recorded 12 mm on 25 July 2026.",
        claimed_event_date: "2024-07-25T00:00:00.000Z",
      }),
      candidate("https://www.coingecko.com/en/coins/bitcoin", {
        retrieval_source: "primary",
        primary_fact: {
          confirmed: false,
          veto: true,
          event_date: "2026-07-25T10:00:00.000Z",
          quote: "Bitcoin is $90,000, which is not above $100,000.",
          value: "Bitcoin $90,000",
        },
      }),
    ]);

    expect(askJev).toHaveBeenCalledTimes(1);
    const state = vi.mocked(askJev).mock.calls[0]![0] as {
      source: { snippet: string };
    };
    expect(state.source.snippet).toBe(
      "Auckland recorded 12 mm on 25 July 2026.",
    );
    expect(results[0]?.event_date_claimed).toBeNull();
    expect(results[1]?.verdict).toBe("NOT_TRIGGERED");
    expect(results[1]?.model).toBe("primary");
  });
});

describe("extracted event dates", () => {
  it("keeps a recap's older event date even when Jev says the article is post-watch", () => {
    const source = candidate("https://abc.net.au/guide", {
      published_at: "2026-07-25T10:00:00+12:00",
      claimed_event_date: "2024-07-01T00:00:00.000Z",
    });
    const result = detectionFromJev(source, {
      verdict: "TRIGGERED",
      probabilities: { TRIGGERED: 0.96, NOT_TRIGGERED: 0.02, AMBIGUOUS: 0.02 },
      postWatch: 0.95,
    });
    expect(result.event_date_claimed).toBe("2024-07-01T00:00:00.000Z");
  });
});
