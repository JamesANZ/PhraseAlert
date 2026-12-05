import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RetrievalCandidate, WatchSpec } from "@/types";

vi.mock("./jev", () => ({
  askJev: vi.fn(),
}));

import { askJev } from "./jev";
import {
  detectEvents,
  detectionFromJev,
  passageReportsExistingMeasureChanged,
  watchWantsExistingMeasureChanged,
} from "./detector";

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
          outcome: "unmet",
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

const CGT_WATCH = {
  raw_input:
    "Notify me if the changes to CGT are delayed, repealed or amended in any way (Australia)",
  clarified_statement:
    "The Australian CGT changes are delayed, repealed, or amended",
  trigger_conditions: [
    "The CGT changes are delayed, repealed, or amended after this watch was created",
  ],
};

describe("existing measure false triggers", () => {
  it("recognises a watch for a later delay, repeal, or amendment", () => {
    expect(watchWantsExistingMeasureChanged(spec(CGT_WATCH))).toBe(true);
    expect(
      watchWantsExistingMeasureChanged(
        spec({
          raw_input:
            "Notify me when the Treasury Laws Amendment (Tax Reform No. 1) Act 2026 becomes law",
          clarified_statement:
            "The Treasury Laws Amendment (Tax Reform No. 1) Act 2026 becomes law",
          trigger_conditions: ["The Act is enacted"],
        }),
      ),
    ).toBe(false);
  });

  it("does not treat the reform Act, its commencement, or schedule boilerplate as a repeal", () => {
    expect(
      passageReportsExistingMeasureChanged(
        "Subsection 110-36(1) Repeal the subsection, substitute: Indexation for working out capital gains of Australian resident individuals or trusts for CGT events happening on or after 1 July 2027.",
      ),
    ).toBe(false);
    expect(
      passageReportsExistingMeasureChanged(
        "The Treasury Laws Amendment (Tax Reform No. 1) Act 2026, available on ato.gov.au, repeals a subsection and substitutes a new indexation method for working out capital gains of Australian resident individuals or trusts for CGT events. This change is scheduled to take effect on or after 1 July 2027.",
      ),
    ).toBe(false);
    expect(
      passageReportsExistingMeasureChanged(
        "The first stage of this measure (Treasury Laws Amendment (Tax Reform No. 1) Act 2026) is now law. From 1 July 2027, the CGT changes will replace the 50% CGT discount with cost base indexation.",
      ),
    ).toBe(false);
    expect(
      passageReportsExistingMeasureChanged(
        "Legislation that is specified in a Schedule to this Act is amended or repealed as set out in the applicable items in the Schedule concerned, and any other item in a Schedule to this Act has effect according to its terms.",
      ),
    ).toBe(false);
  });

  it("keeps a passage that reports the changes themselves were delayed or repealed", () => {
    expect(
      passageReportsExistingMeasureChanged(
        "The government has delayed the CGT changes until 1 July 2029.",
      ),
    ).toBe(true);
    expect(
      passageReportsExistingMeasureChanged(
        "Parliament repealed the CGT discount.",
      ),
    ).toBe(true);
  });

  it("does not notify when Jev mistakes the enacting Act for a repeal of the changes", async () => {
    vi.mocked(askJev).mockResolvedValue(
      jevAnswer("TRIGGERED", 0.7, 0.86) as never,
    );
    const passages = [
      "Subsection 110-36(1) Repeal the subsection, substitute: Indexation for working out capital gains of Australian resident individuals or trusts for CGT events happening on or after 1 July 2027.",
      "The Treasury Laws Amendment (Tax Reform No. 1) Act 2026, available on ato.gov.au, repeals a subsection and substitutes a new indexation method for working out capital gains of Australian resident individuals or trusts for CGT events. This change is scheduled to take effect on or after 1 July 2027.",
      "The first stage of this measure (Treasury Laws Amendment (Tax Reform No. 1) Act 2026) is now law. From 1 July 2027, the CGT changes will replace the 50% CGT discount with cost base indexation.",
    ];

    const results = await detectEvents(
      spec(CGT_WATCH),
      passages.map((quote, index) =>
        candidate(`https://www.ato.gov.au/law/cgt-${index}`, {
          title: "Treasury Laws Amendment (Tax Reform No. 1) Act 2026",
          quote,
          snippet: quote,
          claimed_event_date: "2027-07-01T00:00:00.000Z",
        }),
      ),
    );

    expect(results.map((result) => result.verdict)).toEqual([
      "NOT_TRIGGERED",
      "NOT_TRIGGERED",
      "NOT_TRIGGERED",
    ]);
    expect(results.every((result) => result.event_date_claimed == null)).toBe(
      true,
    );
  });

  it("still alerts when a source reports that the CGT changes were delayed", async () => {
    vi.mocked(askJev).mockResolvedValue(
      jevAnswer("TRIGGERED", 0.92, 0.9) as never,
    );
    const [result] = await detectEvents(spec(CGT_WATCH), [
      candidate("https://www.abc.net.au/news/cgt-delay", {
        quote: "The government has delayed the CGT changes until 1 July 2029.",
      }),
    ]);
    expect(result?.verdict).toBe("TRIGGERED");
  });

  it("does not treat statute text as a fee increase or a price move", async () => {
    vi.mocked(askJev).mockResolvedValue(
      jevAnswer("TRIGGERED", 0.92, 0.9) as never,
    );
    const act =
      "Subsection 110-36(1) Repeal the subsection, substitute: Indexation for working out capital gains of Australian resident individuals or trusts for CGT events happening on or after 1 July 2027.";
    const results = await detectEvents(
      spec({
        raw_input: "Tell me if Australian partner visa application fees increase",
        clarified_statement: "Australian partner visa application fees increase",
        trigger_conditions: ["The partner visa application charge increases"],
      }),
      [
        candidate("https://www.legislation.gov.au/C2026A00049", {
          quote: act,
          snippet: act,
        }),
      ],
    );
    expect(results[0]?.verdict).toBe("NOT_TRIGGERED");

    const [price] = await detectEvents(
      spec({
        raw_input: "Notify me when Bitcoin passes $100,000",
        clarified_statement: "Bitcoin passes $100,000",
        trigger_conditions: ["Bitcoin trades at or above $100,000"],
      }),
      [
        candidate("https://www.ato.gov.au/law/view/pdf/acts/20260049.pdf", {
          quote: act,
          snippet: act,
        }),
      ],
    );
    expect(price?.verdict).toBe("NOT_TRIGGERED");
  });

  it("still alerts when a source states the fee increase in plain language", async () => {
    vi.mocked(askJev).mockResolvedValue(
      jevAnswer("TRIGGERED", 0.93, 0.9) as never,
    );
    const [result] = await detectEvents(
      spec({
        raw_input: "Tell me if Australian partner visa application fees increase",
        clarified_statement: "Australian partner visa application fees increase",
        trigger_conditions: ["The partner visa application charge increases"],
      }),
      [
        candidate("https://immi.homeaffairs.gov.au/fees", {
          quote:
            "From 1 July 2026 the partner visa application charge increases for new applications.",
        }),
      ],
    );
    expect(result?.verdict).toBe("TRIGGERED");
  });

  it("does not treat an explainer of the reform as the discount being abolished", async () => {
    vi.mocked(askJev).mockResolvedValue(
      jevAnswer("TRIGGERED", 0.88, 0.9) as never,
    );
    const [result] = await detectEvents(
      spec({
        raw_input: "Notify me if the CGT discount is abolished",
        clarified_statement: "The CGT discount is abolished",
        trigger_conditions: ["The CGT discount is abolished"],
      }),
      [
        candidate("https://www.ato.gov.au/cgt-reform", {
          quote:
            "From 1 July 2027, the CGT changes will replace the 50% CGT discount with cost base indexation.",
        }),
      ],
    );
    expect(result?.verdict).toBe("NOT_TRIGGERED");
  });

  it("still alerts when the watch is for the reform Act becoming law", async () => {
    vi.mocked(askJev).mockResolvedValue(
      jevAnswer("TRIGGERED", 0.93, 0.9) as never,
    );
    const [result] = await detectEvents(
      spec({
        raw_input:
          "Notify me when the Treasury Laws Amendment (Tax Reform No. 1) Act 2026 becomes law",
        clarified_statement:
          "The Treasury Laws Amendment (Tax Reform No. 1) Act 2026 becomes law",
        trigger_conditions: ["Royal assent is reported"],
      }),
      [
        candidate("https://www.ato.gov.au/cgt-reform", {
          quote:
            "The first stage of this measure (Treasury Laws Amendment (Tax Reform No. 1) Act 2026) is now law.",
        }),
      ],
    );
    expect(result?.verdict).toBe("TRIGGERED");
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
