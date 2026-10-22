/**
 * @title Hugging Face provider routing
 * @notice Chooses which Inference Provider hosts a chat completion.
 * @dev The JS client resolves provider "auto" to the first key of the public
 *      inferenceProviderMapping. For Llama 3.3 70B that key is Together, and
 *      Together answers 402 when the account only has free or included access:
 *      "Pay-as-you-go is not enabled for provider together yet."
 *      Caller order is preserved, with Together last unless it was pinned.
 */

/** @dev Providers tried when the Hub mapping cannot be loaded. Together is last. */
export const FALLBACK_PROVIDER_ORDER = [
  "featherless-ai",
  "scaleway",
  "ovhcloud",
  "groq",
  "novita",
  "fireworks-ai",
  "sambanova",
  "hf-inference",
  "together",
] as const;

const ROUTING_POLICIES = new Set(["fastest", "cheapest", "preferred"]);

/**
 * @notice Pull a readable message out of an InferenceClient error.
 * @dev chatCompletion JSON.stringifies string error bodies, so the UI otherwise
 *      shows the message wrapped in quotes.
 */
export function inferenceErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    trimmed.startsWith("{")
  ) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (typeof parsed === "string") return parsed;
      if (
        parsed &&
        typeof parsed === "object" &&
        "message" in parsed &&
        typeof parsed.message === "string"
      ) {
        return parsed.message;
      }
    } catch {
      // Keep the original text when it is not JSON.
    }
  }
  return raw;
}

/**
 * @notice Provider name from a pay-as-you-go refusal, if this error is one.
 * @return Lowercase provider id, or null when the error is something else.
 */
export function paygDisabledProvider(error: unknown): string | null {
  const match = inferenceErrorMessage(error).match(
    /pay-as-you-?go is not enabled for provider\s+([a-z0-9-]+)/i,
  );
  return match?.[1]?.toLowerCase() ?? null;
}

const TRANSIENT_PROVIDER_FAILURE = [
  "internal server error",
  "service unavailable",
  "too many requests",
  "overloaded",
  "bad gateway",
  "gateway timeout",
  "timed out",
  "timeout",
  "rate limit",
];

/** @notice True when another provider might still serve this model. */
export function isSkippableProviderFailure(error: unknown): boolean {
  if (paygDisabledProvider(error)) return true;
  const message = inferenceErrorMessage(error).toLowerCase();
  if (
    message.includes("invalid token") ||
    message.includes("unauthorized") ||
    message.includes("invalid username or password")
  ) {
    return false;
  }
  if (TRANSIENT_PROVIDER_FAILURE.some((part) => message.includes(part))) {
    return true;
  }
  return (
    message.includes("not been able to find inference provider") ||
    message.includes("is not supported for task") ||
    message.includes("does not seem to support chat completion")
  );
}

interface MappingEntry {
  provider: string;
  status?: string;
  task?: string;
}

function asEntry(provider: string, value: unknown): MappingEntry {
  const record =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  return {
    provider,
    status: typeof record.status === "string" ? record.status : undefined,
    task: typeof record.task === "string" ? record.task : undefined,
  };
}

/**
 * @notice Live conversational providers from a Hub inferenceProviderMapping.
 * @dev Accepts the object shape (provider → mapping) and the newer array shape.
 *      Order is the order the Hub returned, which follows the caller's settings
 *      when the request is authenticated.
 */
export function conversationalProvidersFromMapping(mapping: unknown): string[] {
  const entries: MappingEntry[] = [];
  if (Array.isArray(mapping)) {
    for (const item of mapping) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      if (typeof record.provider !== "string") continue;
      entries.push(asEntry(record.provider, record));
    }
  } else if (mapping && typeof mapping === "object") {
    for (const [provider, value] of Object.entries(mapping)) {
      entries.push(asEntry(provider, value));
    }
  }

  return entries
    .filter(
      (entry) =>
        entry.status === "live" &&
        (!entry.task || entry.task === "conversational"),
    )
    .map((entry) => entry.provider);
}

/**
 * @notice Split an optional `:provider` or `:policy` suffix off a model id.
 * @dev `:fastest`, `:cheapest`, and `:preferred` are router policies, not pins.
 */
export function splitModelRoute(
  model: string,
  knownProviders: readonly string[],
): { modelId: string; pinnedProvider: string | null } {
  const colon = model.lastIndexOf(":");
  if (colon <= 0) return { modelId: model, pinnedProvider: null };
  const suffix = model.slice(colon + 1).toLowerCase();
  const modelId = model.slice(0, colon);
  if (ROUTING_POLICIES.has(suffix)) {
    return { modelId, pinnedProvider: null };
  }
  if (knownProviders.includes(suffix)) {
    return { modelId, pinnedProvider: suffix };
  }
  return { modelId: model, pinnedProvider: null };
}

/**
 * @notice Attempt order for one chat completion.
 * @dev A pinned provider goes first. Together stays last so an account with
 *      free or included access is not blocked by Together pay-as-you-go.
 *      Providers already known to refuse pay-as-you-go also go last.
 */
export function orderProviderAttempts(
  live: readonly string[],
  options: {
    pinned?: string | null;
    knownProviders: readonly string[];
    blocked?: readonly string[];
  },
): string[] {
  const known = new Set(options.knownProviders);
  const blocked = new Set(
    (options.blocked ?? []).map((provider) => provider.toLowerCase()),
  );
  const usable: string[] = [];
  const seen = new Set<string>();
  for (const provider of live) {
    const name = provider.trim().toLowerCase();
    if (!name || seen.has(name) || !known.has(name)) continue;
    seen.add(name);
    usable.push(name);
  }

  const pinned = options.pinned?.trim().toLowerCase() || null;
  const pinnedOk = pinned && known.has(pinned) ? pinned : null;
  const rest = usable.filter((provider) => provider !== pinnedOk);
  const ready = rest.filter(
    (provider) => provider !== "together" && !blocked.has(provider),
  );
  const deferred = rest.filter(
    (provider) => provider === "together" || blocked.has(provider),
  );

  const ordered = [...(pinnedOk ? [pinnedOk] : []), ...ready, ...deferred];
  return [...new Set(ordered)];
}
