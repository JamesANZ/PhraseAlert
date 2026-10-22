/**
 * @title TypeSafe Jev client
 * @notice Shared System One decision layer for the vagueness gate and the event detector.
 * @dev Jev returns typed probabilities, never text. Answer types are inferred from the questions passed in.
 * @custom:env TYPESAFE_API_KEY (required), JEV_MODEL (optional override)
 */
import {
  TypeSafeClient,
  type Questions,
  type SystemOneRequest,
  type SystemOneResult,
} from "@typesafe-ai/sdk";
import { getCostMeter } from "@/lib/billing/check-cost";

/** @dev Default System One model when JEV_MODEL is unset. */
export const DEFAULT_JEV_MODEL = "jev-latest";

let client: TypeSafeClient | null = null;

/** @dev Lazy singleton TypeSafeClient; throws if TYPESAFE_API_KEY missing. */
function getClient(): TypeSafeClient {
  const apiKey = process.env.TYPESAFE_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("TYPESAFE_API_KEY is not set in .env");
  }
  if (!client) {
    client = new TypeSafeClient({ apiKey, defaultModel: getJevModel() });
  }
  return client;
}

/** @notice Resolve the active Jev model id from env or default. */
export function getJevModel(): string {
  return process.env.JEV_MODEL ?? DEFAULT_JEV_MODEL;
}

/**
 * @notice Ask Jev typed questions about one state and meter the call.
 * @dev The SDK retries 408/429/5xx with backoff; remaining errors propagate to the caller.
 * @param state Content every question refers to (text or JSON).
 * @param questions Named noul/choice/score questions.
 * @return Answers typed by question name, plus model and usage.
 */
export async function askJev<const Q extends Questions>(
  state: SystemOneRequest<Q>["state"],
  questions: Q,
): Promise<SystemOneResult<Q>> {
  const result = await getClient().systemOne({
    model: getJevModel(),
    state,
    questions,
  });
  getCostMeter()?.addJevCall();
  return result;
}
