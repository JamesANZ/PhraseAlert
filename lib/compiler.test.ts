import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./jev", () => ({
  askJev: vi.fn(),
}));
vi.mock("./inference", () => ({
  completeJson: vi.fn(),
}));

import { completeJson } from "./inference";
import { askJev } from "./jev";
import {
  SPECIFICITY_MIN_PROBABILITY,
  applyAllowedSources,
  assessVagueness,
  classifySpecificity,
  compileWatchSpec,
  enforceVaguenessInvariant,
  unnamedMeasureGap,
} from "./compiler";

function jevSpecificity(probabilities: {
  topic: number;
  underspecified: number;
  specific: number;
}) {
  const label = (
    Object.keys(probabilities) as Array<keyof typeof probabilities>
  ).sort((a, b) => probabilities[b] - probabilities[a])[0]!;
  return {
    model: "jev-1",
    usage: { input_tokens: 120, output_tokens: 3 },
    answers: {
      specificity: {
        type: "choice" as const,
        choice: label,
        confidence: 0.5,
        probabilities,
      },
    },
  };
}

beforeEach(() => {
  vi.mocked(askJev).mockReset();
  vi.mocked(completeJson).mockReset();
});

describe("enforceVaguenessInvariant", () => {
  it("forces VAGUE when interpretations are present", () => {
    const result = enforceVaguenessInvariant({
      classification: "CLEAR",
      interpretations: ["Notify me when Bitcoin passes $100,000"],
      reasoning: "needs a threshold",
    });
    expect(result.classification).toBe("VAGUE");
    expect(result.interpretations).toEqual([
      "Notify me when Bitcoin passes $100,000",
    ]);
  });

  it("strips interpretations from CLEAR with none needed", () => {
    const result = enforceVaguenessInvariant({
      classification: "CLEAR",
      interpretations: [],
      reasoning: "specific enough",
    });
    expect(result.classification).toBe("CLEAR");
    expect(result.interpretations).toBeUndefined();
  });

  it("keeps VAGUE without interpretations for custom rewrite", () => {
    const result = enforceVaguenessInvariant({
      classification: "VAGUE",
      reasoning: "too broad",
    });
    expect(result.classification).toBe("VAGUE");
    expect(result.interpretations).toBeUndefined();
  });
});

describe("classifySpecificity", () => {
  it("is CLEAR only at or above the specific threshold", () => {
    expect(
      classifySpecificity({
        topic: 0,
        underspecified: 1 - SPECIFICITY_MIN_PROBABILITY,
        specific: SPECIFICITY_MIN_PROBABILITY,
      }).classification,
    ).toBe("CLEAR");
    expect(
      classifySpecificity({ topic: 0, underspecified: 0.3, specific: 0.7 })
        .classification,
    ).toBe("VAGUE");
  });

  it("explains a bare topic differently from missing scope", () => {
    expect(
      classifySpecificity({ topic: 0.9, underspecified: 0.1, specific: 0 })
        .gaps[0],
    ).toMatch(/topic/);
    expect(
      classifySpecificity({ topic: 0.1, underspecified: 0.6, specific: 0.3 })
        .gaps[0],
    ).toMatch(/several different events/);
  });
});

describe("unnamedMeasureGap", () => {
  it("rejects a later change to CGT when the measure is not named", () => {
    expect(
      unnamedMeasureGap(
        "Notify me if the changes to CGT are delayed, repealed or amended in any way (Australia)",
      ),
    ).toMatch(/May 2026 removal of the CGT discount/);
  });

  it("accepts the watch only when both the date and the discount removal are named", () => {
    expect(
      unnamedMeasureGap(
        "Notify me if the May 2026 removal of the Australian CGT discount is delayed, repealed or amended",
      ),
    ).toBeNull();
  });

  it("rejects a date alone or the discount alone", () => {
    expect(
      unnamedMeasureGap(
        "Notify me if the May 2026 CGT changes are delayed, repealed or amended",
      ),
    ).toMatch(/Both what it does and when it was announced/);
    expect(
      unnamedMeasureGap(
        "Notify me if the removal of the CGT discount is delayed, repealed or amended",
      ),
    ).toMatch(/Both what it does and when it was announced/);
  });

  it("leaves ordinary specific sentences to the model", () => {
    expect(
      unnamedMeasureGap("Notify me when Bitcoin passes $100,000"),
    ).toBeNull();
    expect(
      unnamedMeasureGap(
        "Notify me when Australian mortgage rates drop below 5%",
      ),
    ).toBeNull();
    expect(
      unnamedMeasureGap(
        "Tell me if Australian onshore partner visa application fees increase",
      ),
    ).toBeNull();
  });
});

describe("assessVagueness", () => {
  it("returns CLEAR from Jev without calling the LLM", async () => {
    vi.mocked(askJev).mockResolvedValue(
      jevSpecificity({
        topic: 0,
        underspecified: 0.02,
        specific: 0.98,
      }) as never,
    );

    const result = await assessVagueness(
      "Notify me when Bitcoin passes $100,000",
    );

    expect(askJev).toHaveBeenCalledWith(
      { watch_sentence: "Notify me when Bitcoin passes $100,000" },
      expect.objectContaining({ specificity: expect.any(Object) }),
    );
    expect(completeJson).not.toHaveBeenCalled();
    expect(result.classification).toBe("CLEAR");
    expect(result.interpretations).toBeUndefined();
  });

  it("asks the LLM for suggestions only when Jev says VAGUE", async () => {
    vi.mocked(askJev).mockResolvedValue(
      jevSpecificity({ topic: 1, underspecified: 0, specific: 0 }) as never,
    );
    vi.mocked(completeJson).mockResolvedValue({
      parsed: {
        interpretations: [
          "Notify me when Bitcoin passes $100,000",
          "Notify me when Bitcoin falls below $50,000",
        ],
      },
      raw: "{}",
      model: "llama",
    });

    const result = await assessVagueness("Bitcoin");

    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(vi.mocked(completeJson).mock.calls[0]![1]).toContain("Bitcoin");
    expect(result.classification).toBe("VAGUE");
    expect(result.interpretations).toHaveLength(2);
    expect(result.reasoning).toMatch(/topic/);
  });

  it("stays VAGUE with no suggestions when the LLM fails", async () => {
    vi.mocked(askJev).mockResolvedValue(
      jevSpecificity({
        topic: 0.1,
        underspecified: 0.8,
        specific: 0.1,
      }) as never,
    );
    vi.mocked(completeJson).mockRejectedValue(new Error("HF down"));
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await assessVagueness("Tell me when interest rates go up");

    expect(result.classification).toBe("VAGUE");
    expect(result.interpretations).toBeUndefined();
  });

  it("asks which CGT change is meant before judging the sentence as specific", async () => {
    vi.mocked(completeJson).mockResolvedValue({
      parsed: {
        interpretations: [
          "Notify me if the May 2026 removal of the Australian CGT discount is delayed, repealed or amended",
        ],
      },
      raw: "{}",
      model: "llama",
    });

    const result = await assessVagueness(
      "Notify me if the changes to CGT are delayed, repealed or amended in any way (Australia)",
    );

    expect(askJev).not.toHaveBeenCalled();
    expect(result.classification).toBe("VAGUE");
    expect(result.reasoning).toMatch(/Both what it does and when it was announced/);
    expect(result.interpretations?.[0]).toMatch(/May 2026/);
  });

  it("names a pasted page as the subject before judging specificity", async () => {
    vi.mocked(askJev).mockResolvedValue(
      jevSpecificity({
        topic: 0,
        underspecified: 0.02,
        specific: 0.98,
      }) as never,
    );

    await assessVagueness(
      "Notify me if this page announces a new AI course https://www.unsw.edu.au/ai/courses/sydney",
    );

    const sentence = vi.mocked(askJev).mock.calls[0]![0] as {
      watch_sentence: string;
    };
    expect(sentence.watch_sentence).toMatch(
      /^On the page https:\/\/www\.unsw\.edu\.au\/ai\/courses\/sydney \(unsw\.edu\.au\),/,
    );
    expect(completeJson).not.toHaveBeenCalled();
  });
});

describe("compileWatchSpec and applyAllowedSources", () => {
  it("applies allowedSources and merges their domains into authoritative_domains", async () => {
    vi.mocked(completeJson).mockResolvedValue({
      parsed: {
        clarified_statement: "SEC approves spot Solana ETF",
        trigger_conditions: ["SEC issues order approving spot Solana ETF"],
        non_triggers: ["Rumors or analyst predictions"],
        entities: ["SEC", "Solana ETF"],
        search_queries: ["SEC approves spot Solana ETF order"],
        authoritative_domains: ["reuters.com"],
        category: "Finance",
      },
      raw: "{}",
      model: "llama",
    });

    const spec = await compileWatchSpec(
      "Tell me when SEC approves Solana ETF",
      {
        clarifiedStatement: "SEC approves spot Solana ETF",
        allowedSources: ["https://www.sec.gov/rules", "fda.gov"],
      },
    );

    expect(spec.allowed_sources).toEqual(["sec.gov/rules", "fda.gov"]);
    expect(spec.authoritative_domains).toEqual([
      "sec.gov",
      "fda.gov",
      "reuters.com",
    ]);

    const cleared = applyAllowedSources(spec, []);
    expect(cleared.allowed_sources).toBeUndefined();
  });
});
