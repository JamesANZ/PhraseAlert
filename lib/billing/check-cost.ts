/**
 * @title Check cost estimate
 * @notice Converts Tavily credits, Hugging Face tokens, and Jev calls into integer cents for checks.cost_cents.
 * @dev Published list prices, not invoices. Round once per check so sub-cent LLM calls are not lost.
 * @custom:env TAVILY_USD_PER_CREDIT, HF_INPUT_USD_PER_MILLION, HF_OUTPUT_USD_PER_MILLION, JEV_USD_PER_CALL
 */
import { AsyncLocalStorage } from "node:async_hooks";

/** @dev Tavily pay-as-you-go USD per API credit. */
export const DEFAULT_TAVILY_USD_PER_CREDIT = 0.008;
/** @dev HF Inference Providers Novita list price for Llama 3.3 70B ($/1M input). */
export const DEFAULT_HF_INPUT_USD_PER_MILLION = 0.14;
/** @dev HF Inference Providers Novita list price for Llama 3.3 70B ($/1M output). */
export const DEFAULT_HF_OUTPUT_USD_PER_MILLION = 0.4;
/** @dev TypeSafe Jev System One decision, approximate USD per call. */
export const DEFAULT_JEV_USD_PER_CALL = 0.00002;

/** @dev Snapshot of spend accumulated during one check pipeline. */
export interface CostSnapshot {
  tavilyCredits: number;
  promptTokens: number;
  completionTokens: number;
  jevCalls: number;
}

/** @notice Mutable accumulator; stored in AsyncLocalStorage for retrieval + inference. */
export class CostMeter implements CostSnapshot {
  tavilyCredits = 0;
  promptTokens = 0;
  completionTokens = 0;
  jevCalls = 0;

  addTavilyCredits(credits: number): void {
    if (credits > 0) this.tavilyCredits += credits;
  }

  addHfUsage(promptTokens: number, completionTokens: number): void {
    if (promptTokens > 0) this.promptTokens += promptTokens;
    if (completionTokens > 0) this.completionTokens += completionTokens;
  }

  addJevCall(): void {
    this.jevCalls += 1;
  }

  snapshot(): CostSnapshot {
    return {
      tavilyCredits: this.tavilyCredits,
      promptTokens: this.promptTokens,
      completionTokens: this.completionTokens,
      jevCalls: this.jevCalls,
    };
  }

  restore(snapshot: CostSnapshot): void {
    this.tavilyCredits = snapshot.tavilyCredits;
    this.promptTokens = snapshot.promptTokens;
    this.completionTokens = snapshot.completionTokens;
    this.jevCalls = snapshot.jevCalls;
  }
}

const costMeterAls = new AsyncLocalStorage<CostMeter>();

/** @notice Run `fn` with a fresh cost meter visible to Tavily and HF helpers. */
export function runWithCostMeter<T>(
  fn: (meter: CostMeter) => Promise<T>,
): Promise<T> {
  const meter = new CostMeter();
  return costMeterAls.run(meter, () => fn(meter));
}

/** @notice Active check meter, or null outside a check. */
export function getCostMeter(): CostMeter | undefined {
  return costMeterAls.getStore();
}

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/** @notice USD/credit used for costCents (env override or PAYG list price). */
export function tavilyUsdPerCredit(): number {
  return envNumber("TAVILY_USD_PER_CREDIT", DEFAULT_TAVILY_USD_PER_CREDIT);
}

/** @notice HF input $/1M tokens (env override or Novita list price). */
export function hfInputUsdPerMillion(): number {
  return envNumber(
    "HF_INPUT_USD_PER_MILLION",
    DEFAULT_HF_INPUT_USD_PER_MILLION,
  );
}

/** @notice HF output $/1M tokens (env override or Novita list price). */
export function hfOutputUsdPerMillion(): number {
  return envNumber(
    "HF_OUTPUT_USD_PER_MILLION",
    DEFAULT_HF_OUTPUT_USD_PER_MILLION,
  );
}

/** @notice Jev USD per System One call (env override or approximate list price). */
export function jevUsdPerCall(): number {
  return envNumber("JEV_USD_PER_CALL", DEFAULT_JEV_USD_PER_CALL);
}

/**
 * @notice Basic search = 1 credit; advanced = 2. Used when Tavily omits usage.
 */
export function estimateTavilySearchCredits(
  searchDepth: "basic" | "advanced" = "basic",
): number {
  return searchDepth === "advanced" ? 2 : 1;
}

/**
 * @notice Fractional credits: 1 (basic) or 2 (advanced) per 5 successful URLs.
 * @dev Do not ceil a 1–4 URL extract to a whole credit; Tavily bills per five.
 */
export function estimateTavilyExtractCredits(
  successfulUrls: number,
  extractDepth: "basic" | "advanced" = "basic",
): number {
  if (successfulUrls <= 0) return 0;
  const perFive = extractDepth === "advanced" ? 2 : 1;
  return (successfulUrls / 5) * perFive;
}

/**
 * @notice Prefer billed usage.credits when Tavily reports a positive amount.
 * @dev Extract of fewer than 5 URLs may report 0; then use the fractional fallback.
 */
export function tavilyCreditsFromUsage(
  usage: { credits?: number } | null | undefined,
  fallbackCredits: number,
): number {
  const billed = usage?.credits;
  if (typeof billed === "number" && billed > 0) return billed;
  return fallbackCredits;
}

/** @dev Inputs for estimateCheckCostCents. */
export interface EstimateCheckCostInput extends Omit<CostSnapshot, "jevCalls"> {
  jevCalls?: number;
  tavilyUsdPerCredit?: number;
  hfInputUsdPerMillion?: number;
  hfOutputUsdPerMillion?: number;
  jevUsdPerCall?: number;
}

/**
 * @notice Integer cents for one check: round(100 * (tavilyUsd + hfUsd + jevUsd)).
 * @dev Never round per LLM call — quiet-check HF and Jev spend is typically sub-cent.
 */
export function estimateCheckCostCents(input: EstimateCheckCostInput): number {
  const tavilyUsd =
    input.tavilyCredits * (input.tavilyUsdPerCredit ?? tavilyUsdPerCredit());
  const hfUsd =
    (input.promptTokens *
      (input.hfInputUsdPerMillion ?? hfInputUsdPerMillion()) +
      input.completionTokens *
        (input.hfOutputUsdPerMillion ?? hfOutputUsdPerMillion())) /
    1_000_000;
  const jevUsd =
    (input.jevCalls ?? 0) * (input.jevUsdPerCall ?? jevUsdPerCall());
  return Math.max(0, Math.round(100 * (tavilyUsd + hfUsd + jevUsd)));
}
