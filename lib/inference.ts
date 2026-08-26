/**
 * @title Hugging Face inference client
 * @notice Shared LLM completion layer for compiler, detector, and eval harness.
 * @dev Uses @huggingface/inference chatCompletion with low temperature for structured JSON outputs.
 * @custom:env HUGGINGFACE_API_KEY (required), HF_MODEL (optional override)
 */
import { InferenceClient } from "@huggingface/inference";
import { getCostMeter } from "@/lib/billing/check-cost";

/** @dev Default instruct model when HF_MODEL is unset. */
export const DEFAULT_MODEL = "meta-llama/Llama-3.3-70B-Instruct";

let client: InferenceClient | null = null;

/** @dev Lazy singleton InferenceClient; throws if HUGGINGFACE_API_KEY missing. */
function getClient(): InferenceClient {
  const apiKey = process.env.HUGGINGFACE_API_KEY;
  if (!apiKey) {
    throw new Error("HUGGINGFACE_API_KEY is not set in .env");
  }
  if (!client) {
    client = new InferenceClient(apiKey);
  }
  return client;
}

/**
 * @notice Resolve the active model id from env or default.
 * @return Model string passed to chatCompletion.
 */
export function getModel(): string {
  return process.env.HF_MODEL ?? DEFAULT_MODEL;
}

/**
 * @notice Run a chat completion and parse the assistant message as JSON.
 * @dev temperature 0.1, max_tokens 1200. Use Zod schemas on `parsed` at call sites.
 * @param systemPrompt System role instructions (compiler/detect/vagueness prompts).
 * @param userPrompt User role content (watch text, candidate source, etc.).
 * @param model Optional model override.
 * @param maxTokens Optional output cap (default 1200; batch detect may raise it).
 * @return Raw text, parsed JSON, and model id.
 */
export async function completeJson<T>(
  systemPrompt: string,
  userPrompt: string,
  model = getModel(),
  maxTokens = 1200,
): Promise<{ raw: string; parsed: T; model: string }> {
  const response = await getClient().chatCompletion({
    model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    max_tokens: maxTokens,
    temperature: 0.1,
  });

  getCostMeter()?.addHfUsage(
    response.usage?.prompt_tokens ?? 0,
    response.usage?.completion_tokens ?? 0,
  );

  const raw = response.choices[0]?.message?.content ?? "";
  const parsed = parseJsonFromModel<T>(raw);
  return { raw, parsed, model };
}

/**
 * @notice Extract JSON from model output, including fenced ```json blocks.
 * @dev Falls back to first `{...}` substring if direct parse fails.
 * @param text Raw assistant message.
 * @return Parsed value cast to T (caller should validate with Zod).
 */
export function parseJsonFromModel<T>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? text.trim();

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as T;
    }
    throw new Error(`Model did not return valid JSON:\n${text}`);
  }
}
