import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_HF_INPUT_USD_PER_MILLION,
  DEFAULT_HF_OUTPUT_USD_PER_MILLION,
  DEFAULT_JEV_USD_PER_CALL,
  DEFAULT_TAVILY_USD_PER_CREDIT,
  CostMeter,
  estimateCheckCostCents,
  estimateTavilyExtractCredits,
  estimateTavilySearchCredits,
  getCostMeter,
  runWithCostMeter,
  tavilyCreditsFromUsage,
} from "./check-cost";

afterEach(() => {
  delete process.env.TAVILY_USD_PER_CREDIT;
  delete process.env.HF_INPUT_USD_PER_MILLION;
  delete process.env.HF_OUTPUT_USD_PER_MILLION;
});

describe("estimateTavilySearchCredits", () => {
  it("charges 1 for basic and 2 for advanced", () => {
    expect(estimateTavilySearchCredits("basic")).toBe(1);
    expect(estimateTavilySearchCredits("advanced")).toBe(2);
  });
});

describe("estimateTavilyExtractCredits", () => {
  it("uses fractional credits so 3 URLs are 0.6 not 1", () => {
    expect(estimateTavilyExtractCredits(3, "basic")).toBeCloseTo(0.6);
    expect(estimateTavilyExtractCredits(5, "basic")).toBe(1);
    expect(estimateTavilyExtractCredits(10, "advanced")).toBe(4);
    expect(estimateTavilyExtractCredits(0)).toBe(0);
  });
});

describe("tavilyCreditsFromUsage", () => {
  it("prefers a positive billed amount", () => {
    expect(tavilyCreditsFromUsage({ credits: 2 }, 1)).toBe(2);
  });

  it("falls back when usage is missing or zero (short extracts)", () => {
    expect(tavilyCreditsFromUsage({ credits: 0 }, 0.6)).toBe(0.6);
    expect(tavilyCreditsFromUsage(undefined, 1)).toBe(1);
  });
});

describe("estimateCheckCostCents", () => {
  it("rounds once after summing Tavily + HF (quiet-check worked example)", () => {
    expect(
      estimateCheckCostCents({
        tavilyCredits: 2.6,
        promptTokens: 5 * 2000,
        completionTokens: 5 * 250,
        tavilyUsdPerCredit: DEFAULT_TAVILY_USD_PER_CREDIT,
        hfInputUsdPerMillion: DEFAULT_HF_INPUT_USD_PER_MILLION,
        hfOutputUsdPerMillion: DEFAULT_HF_OUTPUT_USD_PER_MILLION,
      }),
    ).toBe(2);
  });

  it("does not drop sub-cent HF spend when Tavily is zero", () => {
    expect(
      estimateCheckCostCents({
        tavilyCredits: 0,
        promptTokens: 2_000_000,
        completionTokens: 0,
        hfInputUsdPerMillion: 0.14,
      }),
    ).toBe(28);
  });

  it("adds Jev calls at the per-call rate before rounding", () => {
    expect(
      estimateCheckCostCents({
        tavilyCredits: 0,
        promptTokens: 0,
        completionTokens: 0,
        jevCalls: 1000,
        jevUsdPerCall: DEFAULT_JEV_USD_PER_CALL,
      }),
    ).toBe(2);
  });

  it("never returns negative cents", () => {
    expect(
      estimateCheckCostCents({
        tavilyCredits: 0,
        promptTokens: 0,
        completionTokens: 0,
      }),
    ).toBe(0);
  });
});

describe("CostMeter + ALS", () => {
  it("isolates meters across runWithCostMeter", async () => {
    expect(getCostMeter()).toBeUndefined();
    await runWithCostMeter(async (meter) => {
      meter.addTavilyCredits(1);
      expect(getCostMeter()?.tavilyCredits).toBe(1);
    });
    expect(getCostMeter()).toBeUndefined();
  });

  it("snapshot/restore copies totals", () => {
    const meter = new CostMeter();
    meter.addTavilyCredits(2);
    meter.addHfUsage(100, 20);
    meter.addJevCall();
    const snap = meter.snapshot();
    expect(snap.jevCalls).toBe(1);
    meter.addTavilyCredits(9);
    meter.restore(snap);
    expect(meter.snapshot()).toEqual(snap);
  });
});
