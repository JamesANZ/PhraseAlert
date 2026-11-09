/**
 * @title Hugging Face inference client
 * @notice Shared LLM completion layer for compiler, detector, and eval harness.
 * @dev Uses @huggingface/inference chatCompletion with low temperature for structured JSON outputs.
 *      Provider "auto" pins Together for the default Llama 3.3 model. Together rejects accounts
 *      that only have free or included access, so a pay-as-you-go refusal is retried on the next
 *      live provider. Together is attempted last unless HF_PROVIDER or a model suffix pins it.
 * @custom:env HUGGINGFACE_API_KEY (required), HF_MODEL (optional override), HF_PROVIDER (optional pin)
 */
import {
  InferenceClient,
  INFERENCE_PROVIDERS,
  type InferenceProvider,
} from "@huggingface/inference";
import { getCostMeter } from "@/lib/billing/check-cost";
import {
  FALLBACK_PROVIDER_ORDER,
  conversationalProvidersFromMapping,
  inferenceErrorMessage,
  isSkippableProviderFailure,
  orderProviderAttempts,
  paygDisabledProvider,
  splitModelRoute,
} from "@/lib/inference-route";

/** @dev Default instruct model when HF_MODEL is unset. */
export const DEFAULT_MODEL = "meta-llama/Llama-3.3-70B-Instruct";

/** @dev Default speech-to-text model when HF_ASR_MODEL is unset. */
export const DEFAULT_ASR_MODEL = "openai/whisper-large-v3-turbo";

const KNOWN_PROVIDERS: readonly string[] = INFERENCE_PROVIDERS;
const PROVIDER_DISCOVERY_TIMEOUT_MS = 10_000;
const COMPLETION_TIMEOUT_MS = 45_000;
const ASR_TIMEOUT_MS = 30_000;
const FAL_SUPPORTED_AUDIO_TYPES = new Set([
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/x-wav",
]);

let client: InferenceClient | null = null;
const providerListCache = new Map<string, string[]>();
const paygBlockedProviders = new Set<string>();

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

/** @notice Optional provider pin from HF_PROVIDER. "auto" means no pin. */
function pinnedProviderFromEnv(): string | null {
  const raw = process.env.HF_PROVIDER?.trim().toLowerCase();
  if (!raw || raw === "auto") return null;
  return raw;
}

/**
 * @notice Live conversational providers for a model, in the caller's Hub order.
 * @dev Authenticated so Inference Provider settings (free access, preference
 *      order) apply. Falls back to a static list if the Hub cannot be reached.
 */
async function liveProvidersForModel(
  modelId: string,
  apiKey: string,
): Promise<string[]> {
  const cached = providerListCache.get(modelId);
  if (cached) return cached;

  try {
    const headers: Record<string, string> = {};
    if (apiKey.startsWith("hf_")) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const response = await fetch(
      `https://huggingface.co/api/models/${modelId}?expand[]=inferenceProviderMapping`,
      { headers, signal: AbortSignal.timeout(PROVIDER_DISCOVERY_TIMEOUT_MS) },
    );
    if (!response.ok) {
      throw new Error(`Hub provider mapping returned ${response.status}`);
    }
    const body = (await response.json()) as {
      inferenceProviderMapping?: unknown;
    };
    const live = conversationalProvidersFromMapping(
      body.inferenceProviderMapping,
    );
    if (live.length === 0) return [...FALLBACK_PROVIDER_ORDER];
    providerListCache.set(modelId, live);
    return live;
  } catch (err) {
    console.warn("[inference] provider list unavailable", err);
    return [...FALLBACK_PROVIDER_ORDER];
  }
}

/**
 * @notice Resolve the active model id from env or default.
 * @return Model string passed to chatCompletion.
 */
export function getModel(): string {
  return process.env.HF_MODEL ?? DEFAULT_MODEL;
}

/**
 * @notice Resolve the active speech recognition model id from env or default.
 * @return Model string passed to automaticSpeechRecognition.
 */
export function getAsrModel(): string {
  return process.env.HF_ASR_MODEL?.trim() || DEFAULT_ASR_MODEL;
}

/**
 * @notice Strip common Whisper non-speech artifacts and collapse whitespace.
 * @param text Raw text from speech recognition.
 * @return Cleaned transcript.
 */
export function cleanTranscript(text: string): string {
  return text
    .replace(/\[(?:BLANK_AUDIO|MUSIC|NOISE|INAUDIBLE|SILENCE)\]/gi, " ")
    .replace(/\((?:blank audio|music|noise|silence)\)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @notice Transcribe an audio blob to text via Hugging Face speech recognition.
 * @dev Tries "hf-inference" first, then falls back to "fal-ai" if the error is
 *      skippable and the audio MIME type is supported by Fal.
 * @param audio Audio recording Blob.
 * @param model Optional ASR model override.
 * @return Cleaned transcript and model id.
 */
export async function transcribeAudio(
  audio: Blob,
  model = getAsrModel(),
): Promise<{ text: string; model: string }> {
  const { modelId, pinnedProvider } = splitModelRoute(model, KNOWN_PROVIDERS);
  const mime = audio.type.split(";")[0]?.trim().toLowerCase() ?? "";
  const providers: InferenceProvider[] = pinnedProvider
    ? [pinnedProvider as InferenceProvider]
    : FAL_SUPPORTED_AUDIO_TYPES.has(mime)
      ? ["hf-inference", "fal-ai"]
      : ["hf-inference"];

  let lastError: unknown;
  for (const provider of providers) {
    try {
      const output = await getClient().automaticSpeechRecognition(
        {
          model: modelId,
          provider,
          data: audio,
        },
        { signal: AbortSignal.timeout(ASR_TIMEOUT_MS) },
      );
      return {
        text: cleanTranscript(output.text ?? ""),
        model: modelId,
      };
    } catch (err) {
      lastError = err;
      if (!isSkippableProviderFailure(err)) {
        throw new Error(inferenceErrorMessage(err));
      }
      console.warn(
        `[inference] ASR provider ${provider} unavailable (${inferenceErrorMessage(err)}); trying next provider`,
      );
    }
  }

  throw new Error(inferenceErrorMessage(lastError));
}

/**
 * @notice Chat completion that survives a provider pay-as-you-go refusal.
 * @dev Together is last unless pinned. A refusal is remembered for this process
 *      so later calls try an enabled provider first.
 */
async function chatCompletion(params: {
  model: string;
  messages: Array<{ role: string; content: string }>;
  maxTokens: number;
}) {
  const apiKey = process.env.HUGGINGFACE_API_KEY;
  if (!apiKey) {
    throw new Error("HUGGINGFACE_API_KEY is not set in .env");
  }

  const { modelId, pinnedProvider } = splitModelRoute(
    params.model,
    KNOWN_PROVIDERS,
  );
  const pinned = pinnedProviderFromEnv() ?? pinnedProvider;
  if (pinned && !KNOWN_PROVIDERS.includes(pinned)) {
    throw new Error(
      `HF_PROVIDER "${pinned}" is not a Hugging Face inference provider this client can call.`,
    );
  }
  const live = await liveProvidersForModel(modelId, apiKey);
  const attempts = orderProviderAttempts(live, {
    pinned,
    knownProviders: KNOWN_PROVIDERS,
    blocked: [...paygBlockedProviders],
  });
  if (attempts.length === 0) {
    throw new Error(
      `No Hugging Face inference provider is available for ${modelId}`,
    );
  }

  let lastError: unknown;
  for (const provider of attempts) {
    try {
      return await getClient().chatCompletion(
        {
          model: modelId,
          provider: provider as InferenceProvider,
          messages: params.messages,
          max_tokens: params.maxTokens,
          temperature: 0.1,
        },
        { signal: AbortSignal.timeout(COMPLETION_TIMEOUT_MS) },
      );
    } catch (err) {
      lastError = err;
      if (!isSkippableProviderFailure(err)) {
        throw new Error(inferenceErrorMessage(err));
      }
      const blocked = paygDisabledProvider(err);
      if (blocked) paygBlockedProviders.add(blocked);
      console.warn(
        `[inference] ${provider} unavailable (${inferenceErrorMessage(err)}); trying next provider`,
      );
    }
  }

  const detail = inferenceErrorMessage(lastError);
  if (paygDisabledProvider(lastError)) {
    throw new Error(
      `${detail} No other live Hugging Face provider for this model accepted the request.`,
    );
  }
  throw new Error(detail);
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
  const response = await chatCompletion({
    model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    maxTokens,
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
