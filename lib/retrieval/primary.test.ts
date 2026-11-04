import { describe, expect, it, vi } from "vitest";
import type { WatchSpec } from "@/types";
import {
  classifyPrimarySources,
  cryptoCandidate,
  f1CandidateForWatch,
  f1Events,
  federalRegisterCandidates,
  parseCryptoThreshold,
  primaryVetoesNotify,
  queryPrimarySources,
} from "./primary";

function spec(raw: string, overrides: Partial<WatchSpec> = {}): WatchSpec {
  return {
    id: "w",
    raw_input: raw,
    clarified_statement: raw,
    trigger_conditions: ["It happened"],
    non_triggers: ["A prediction"],
    entities: ["Bitcoin"],
    search_queries: [raw],
    authoritative_domains: [],
    created_at: "2026-01-01T00:00:00.000Z",
    check_frequency: "daily",
    status: "watching",
    ...overrides,
  };
}

describe("parseCryptoThreshold", () => {
  it("reads a coin, a direction, and a shortened amount", () => {
    expect(parseCryptoThreshold("Notify me when Bitcoin passes $100k")).toEqual(
      {
        coinId: "bitcoin",
        coinName: "Bitcoin",
        direction: "above",
        amount: 100_000,
      },
    );
    expect(
      parseCryptoThreshold("Tell me if ETH drops below $2,000"),
    ).toMatchObject({
      coinId: "ethereum",
      direction: "below",
      amount: 2000,
    });
  });

  it("ignores a price mention with no direction", () => {
    expect(parseCryptoThreshold("Bitcoin news around $100,000")).toBeNull();
  });
});

describe("cryptoCandidate", () => {
  it("confirms a crossed threshold and vetoes a miss", () => {
    const watch = parseCryptoThreshold("Bitcoin passes $100,000")!;
    const hit = cryptoCandidate(watch, 100_100, "2026-10-01T00:00:00.000Z");
    expect(hit.primary_fact?.confirmed).toBe(true);
    expect(hit.quote).toMatch(/\$100,100/);

    const miss = cryptoCandidate(watch, 90_000, "2026-10-01T00:00:00.000Z");
    expect(miss.primary_fact).toMatchObject({ confirmed: false, veto: true });
    expect(
      primaryVetoesNotify([
        {
          candidate: miss,
          detection: {
            verdict: "NOT_TRIGGERED",
            confidence: 0.99,
            reasoning: "no",
            event_date_claimed: null,
          },
        },
      ]),
    ).toBe(true);
  });
});

describe("classifyPrimarySources", () => {
  it("routes a fee rule to the Federal Register and ignores unrelated text", () => {
    expect(
      classifyPrimarySources(
        spec(
          "Tell me when the Federal Register publishes a final rule on visa fees",
        ),
      ),
    ).toContain("federal_register");
    expect(
      classifyPrimarySources(spec("Auckland records rain on Saturday")),
    ).toEqual([]);
  });
});

describe("federalRegisterCandidates", () => {
  it("maps a document into a cited candidate", () => {
    const [row] = federalRegisterCandidates(
      {
        results: [
          {
            title: "Visa Fee Schedule",
            html_url:
              "https://www.federalregister.gov/documents/2026/07/01/2026-1/visa-fees",
            publication_date: "2026-07-01",
            abstract: "This rule increases the partner visa fee.",
          },
        ],
      },
      "2026-07-02T00:00:00.000Z",
    );
    expect(row?.url).toContain("federalregister.gov");
    expect(row?.quote).toMatch(/partner visa fee/);
    expect(row?.claimed_event_date).toBe("2026-07-01T00:00:00.000Z");
  });
});

describe("f1CandidateForWatch", () => {
  const events = f1Events({
    events: [
      {
        name: "Singapore Grand Prix",
        date: "2026-10-04",
        competitions: [
          {
            status: { type: { completed: true } },
            competitors: [
              { winner: true, athlete: { displayName: "Oscar Piastri" } },
            ],
          },
        ],
      },
    ],
  });

  it("confirms only the race the watch names", () => {
    const match = f1CandidateForWatch(
      events,
      spec(
        "Tell me when the winner of the 2026 Singapore Grand Prix is official.",
      ),
      "2026-10-05T00:00:00.000Z",
    );
    expect(match?.claimed_value).toBe("Oscar Piastri");
    expect(match?.primary_fact?.confirmed).toBe(true);

    expect(
      f1CandidateForWatch(
        events,
        spec("Tell me when the winner of the Monaco Grand Prix is official."),
        "2026-10-05T00:00:00.000Z",
      ),
    ).toBeNull();
  });
});

describe("queryPrimarySources", () => {
  it("returns no candidates when the price API fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, json: async () => ({}) })),
    );
    await expect(
      queryPrimarySources(
        spec("Notify me when Bitcoin passes $100,000"),
        "2026-10-01T00:00:00.000Z",
      ),
    ).resolves.toEqual([]);
    vi.unstubAllGlobals();
  });
});
