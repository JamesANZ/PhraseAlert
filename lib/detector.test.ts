import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RetrievalCandidate, WatchSpec } from "@/types";

vi.mock("./inference", () => ({
  completeJson: vi.fn(),
  getModel: vi.fn(() => "meta-llama/Llama-3.3-70B-Instruct"),
}));

import { completeJson } from "./inference";
import { alignBatchDetections, detectEvents } from "./detector";

const CREATED_AT = "2026-07-24T20:00:00+12:00";

function spec(overrides: Partial<WatchSpec> = {}): WatchSpec {
  return {
    id: "w_test",
    user_id: "u_test",
    raw_input: "Notify me if Auckland records rain on Saturday, 25 July 2026",
    clarified_statement:
      "Auckland records measurable rainfall on Saturday 25 July 2026",
    trigger_conditions: ["Official rainfall recorded in Auckland on 25 July"],
    non_triggers: ["Forecasts"],
    entities: ["Auckland"],
    search_queries: ["Auckland rainfall recorded 25 July 2026"],
    authoritative_domains: ["metservice.com"],
    created_at: CREATED_AT,
    check_frequency: "daily",
    status: "watching",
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

beforeEach(() => {
  vi.mocked(completeJson).mockReset();
});

describe("alignBatchDetections", () => {
  it("maps detections by index and fills gaps as AMBIGUOUS", () => {
    const aligned = alignBatchDetections(
      {
        detections: [
          {
            index: 1,
            verdict: "TRIGGERED",
            confidence: 0.9,
            reasoning: "official",
            event_date_claimed: "2026-07-25",
          },
        ],
      },
      2,
    );

    expect(aligned[0]?.verdict).toBe("AMBIGUOUS");
    expect(aligned[0]?.confidence).toBe(0);
    expect(aligned[1]?.verdict).toBe("TRIGGERED");
    expect(aligned[1]?.event_date_claimed).toBe("2026-07-25");
  });

  it("accepts a bare DetectionResult when judging one candidate", () => {
    const aligned = alignBatchDetections(
      {
        verdict: "NOT_TRIGGERED",
        confidence: 0.8,
        reasoning: "forecast only",
        event_date_claimed: null,
      },
      1,
    );
    expect(aligned).toHaveLength(1);
    expect(aligned[0]?.verdict).toBe("NOT_TRIGGERED");
  });

  it("does not treat malformed output as TRIGGERED", () => {
    const aligned = alignBatchDetections({ nope: true }, 2);
    expect(aligned.every((row) => row.verdict === "AMBIGUOUS")).toBe(true);
  });
});

describe("detectEvents", () => {
  it("uses the single-source JSON schema for one candidate", async () => {
    vi.mocked(completeJson).mockResolvedValue({
      parsed: {
        verdict: "NOT_TRIGGERED",
        confidence: 0.8,
        reasoning: "forecast only",
        event_date_claimed: null,
      },
      model: "meta-llama/Llama-3.3-70B-Instruct",
      raw: "{}",
    });

    const [result] = await detectEvents(spec(), [
      candidate("https://news.example.com/a"),
    ]);

    expect(completeJson).toHaveBeenCalledTimes(1);
    const [systemPrompt, userPrompt, model, maxTokens] =
      vi.mocked(completeJson).mock.calls[0]!;
    expect(systemPrompt).not.toContain("detections");
    expect(userPrompt).toContain("https://news.example.com/a");
    expect(userPrompt).toContain("Candidate source:");
    expect(model).toBeUndefined();
    expect(maxTokens).toBeUndefined();
    expect(result?.verdict).toBe("NOT_TRIGGERED");
    expect(result?.model).toBe("meta-llama/Llama-3.3-70B-Instruct");
  });

  it("judges two-plus sources in one call and maps verdicts by index", async () => {
    vi.mocked(completeJson).mockResolvedValue({
      parsed: {
        detections: [
          {
            index: 0,
            verdict: "NOT_TRIGGERED",
            confidence: 0.8,
            reasoning: "forecast",
            event_date_claimed: null,
          },
          {
            index: 1,
            verdict: "TRIGGERED",
            confidence: 0.9,
            reasoning: "official",
            event_date_claimed: "2026-07-25",
          },
        ],
      },
      model: "meta-llama/Llama-3.3-70B-Instruct",
      raw: "{}",
    });

    const results = await detectEvents(spec(), [
      candidate("https://news.example.com/forecast"),
      candidate("https://metservice.com/confirmed"),
    ]);

    expect(completeJson).toHaveBeenCalledTimes(1);
    const [systemPrompt, userPrompt, model, maxTokens] =
      vi.mocked(completeJson).mock.calls[0]!;
    expect(systemPrompt).toContain("Do not mix evidence across sources");
    expect(userPrompt).toContain("Candidate 0:");
    expect(userPrompt).toContain("https://news.example.com/forecast");
    expect(userPrompt).toContain("https://metservice.com/confirmed");
    expect(model).toBe("meta-llama/Llama-3.3-70B-Instruct");
    expect(maxTokens).toBe(1200);
    expect(results).toHaveLength(2);
    expect(results[0]?.verdict).toBe("NOT_TRIGGERED");
    expect(results[1]?.verdict).toBe("TRIGGERED");
    expect(results[1]?.event_date_claimed).toBe("2026-07-25");
  });

  it("does not treat a missing batch slot as TRIGGERED", async () => {
    vi.mocked(completeJson).mockResolvedValue({
      parsed: {
        detections: [
          {
            index: 1,
            verdict: "TRIGGERED",
            confidence: 0.95,
            reasoning: "only source 1 returned",
            event_date_claimed: "2026-07-25",
          },
        ],
      },
      model: "meta-llama/Llama-3.3-70B-Instruct",
      raw: "{}",
    });

    const results = await detectEvents(spec(), [
      candidate("https://news.example.com/a"),
      candidate("https://metservice.com/b"),
    ]);

    expect(results[0]?.verdict).toBe("AMBIGUOUS");
    expect(results[0]?.confidence).toBe(0);
    expect(results[1]?.verdict).toBe("TRIGGERED");
  });
});
