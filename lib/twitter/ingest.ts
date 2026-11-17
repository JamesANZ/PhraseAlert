/**
 * @title Tweet-to-watch phrase extraction, Jev specificity gate, and X clarification loop
 * @notice Synthesizes a self-contained future-event watch phrase from full X thread context,
 *         enforces Jev specificity (`assessVagueness`), manages multi-turn `"yes"` / custom
 *         clarification threads on X, and enforces the user's active-alert quota.
 */
import { z } from "zod";
import { getWatchLimit } from "@/lib/billing/entitlements";
import { getPublicAppUrl } from "@/lib/billing/stripe";
import { runCheckForWatch } from "@/lib/check";
import {
  assessVagueness,
  checkSpecificity,
  compileWatchSpec,
} from "@/lib/compiler";
import { isUnlimitedWatchLimit } from "@/lib/constants";
import { completeJson } from "@/lib/inference";
import { createAlertHref, sharePath } from "@/lib/share";
import { buildTweetUrl } from "@/lib/twitter/client";
import {
  getOrCreateTwitterUser,
  normalizeTwitterHandle,
} from "@/lib/twitter/users";
import {
  countActiveWatches,
  createWatch,
  getWatchBySourceTweetId,
  listWatchCategories,
  type WatchRow,
} from "@/lib/watches";

export const MAX_TWITTER_CLARIFY_TURNS = 2;

const AFFIRMATIVE_RE =
  /^(?:@[A-Za-z0-9_]+\s+)*(?:yes|yep|yeah|yup|correct|confirm|confirmed|do it|sure|ok|okay|please|y|1|👍|✅|🔔)[.!?\s]*$/i;

/**
 * @notice True when a user's reply to a clarification tweet confirms the proposed phrase.
 */
export function isAffirmativeClarificationReply(text: string): boolean {
  const stripped = text
    .trim()
    .replace(/^(?:@[A-Za-z0-9_]+\s*)+/gi, "")
    .trim();
  if (!stripped) return false;
  return AFFIRMATIVE_RE.test(stripped);
}

/**
 * @notice Strip leading `@PhraseAlert` and other leading `@mentions` from a user reply.
 */
export function stripLeadingMentions(text: string): string {
  return text
    .trim()
    .replace(/^(?:@[A-Za-z0-9_]+\s*)+/gi, "")
    .replace(/\s*@phrasealert\b/gi, "")
    .trim();
}

const EXTRACT_TWEET_PHRASE_SYSTEM = `You extract a self-contained future-event watch sentence from an X (Twitter) thread.
Return ONLY valid JSON with this shape:
{
  "has_future_event_intent": true | false,
  "synthesized_phrase": "Notify me when ...",
  "reasoning": "one short sentence"
}

Rules:
- Read the ENTIRE thread history, quoted tweet, and links to resolve pronouns like "this", "they", "it", "the bill", or "launch".
- Set has_future_event_intent = false if the tweet is purely a joke, sarcasm, spam, or only about an event that already finished with no future milestone to watch.
- If the user is tagging @PhraseAlert or expressing a wish/wonder about a future event ("wonder when...", "wake me up when...", "waiting for...", "let me know if..."), set has_future_event_intent = true.
- Write synthesized_phrase as a single, self-contained English watch sentence starting with "Notify me when..." or "Tell me if...".
- Do NOT invent thresholds, countries, or variants that were not stated in the thread — if the thread only says "tell me when rates drop" without naming a central bank or country, keep synthesized_phrase faithful to what was stated ("Notify me when interest rates drop") so the downstream specificity checker can ask the user to clarify.`;

const ExtractedTweetPhraseSchema = z.object({
  has_future_event_intent: z.boolean(),
  synthesized_phrase: z.string(),
  reasoning: z.string(),
});

export interface ExtractedTweetPhrase {
  hasFutureEventIntent: boolean;
  synthesizedPhrase: string;
  reasoning: string;
}

/**
 * @notice Synthesize a self-contained candidate watch phrase from a tweet + thread context.
 */
export async function extractPhraseFromTweetContext(params: {
  threadContext: string;
  clarificationTrail?: string[];
  latestUserReply?: string;
}): Promise<ExtractedTweetPhrase> {
  const trailSection =
    params.clarificationTrail && params.clarificationTrail.length > 0
      ? `\n\nPRIOR CLARIFICATION TRAIL:\n${params.clarificationTrail.map((t, i) => `${i + 1}. "${t}"`).join("\n")}`
      : "";
  const replySection = params.latestUserReply
    ? `\n\nUSER'S LATEST CLARIFICATION REPLY:\n"${params.latestUserReply}"`
    : "";

  const { parsed } = await completeJson<unknown>(
    EXTRACT_TWEET_PHRASE_SYSTEM,
    `${params.threadContext}${trailSection}${replySection}`,
  );
  const validated = ExtractedTweetPhraseSchema.parse(parsed);
  return {
    hasFutureEventIntent: validated.has_future_event_intent,
    synthesizedPhrase: validated.synthesized_phrase.trim(),
    reasoning: validated.reasoning.trim(),
  };
}

/**
 * @notice Pick the single best specific interpretation from `assessVagueness`, verifying via Jev.
 */
export async function pickBestProposedPhrase(
  candidates: string[],
): Promise<string | null> {
  const cleaned = candidates.map((c) => c.trim()).filter(Boolean);
  if (cleaned.length === 0) return null;

  for (const candidate of cleaned) {
    try {
      const check = await checkSpecificity(candidate);
      if (check.classification === "CLEAR") {
        return candidate;
      }
    } catch {
      // Fall back to first candidate if Jev check fails
    }
  }
  return cleaned[0] ?? null;
}

/**
 * @notice Format the clarification reply asking the user to reply "yes" or rewrite.
 */
export function formatClarificationReplyText(params: {
  authorHandle: string;
  proposedPhrase: string;
}): string {
  const handle = normalizeTwitterHandle(params.authorHandle);
  const maxPhraseLen = Math.max(80, 175 - handle.length);
  const clippedPhrase =
    params.proposedPhrase.length > maxPhraseLen
      ? `${params.proposedPhrase.slice(0, maxPhraseLen - 1)}…`
      : params.proposedPhrase;
  return `@${handle} Watch this event?\n\n"${clippedPhrase}"\n\nReply YES to confirm, or reply with your own phrase.`;
}

/**
 * @notice Format the fallback reply when a thread is still vague after max clarification rounds.
 */
export function formatClarificationCapReplyText(params: {
  authorHandle: string;
  lastPhrase: string;
  appUrl?: string;
}): string {
  const handle = normalizeTwitterHandle(params.authorHandle);
  const baseUrl = params.appUrl ?? getPublicAppUrl();
  const webUrl = `${baseUrl}${createAlertHref(params.lastPhrase)}`;
  return `@${handle} Still needs one specific detail to track accurately — finish setting up your alert here: ${webUrl}`;
}

/**
 * @notice Format the reply when a user has reached their 3 free active alerts on X.
 */
export function formatQuotaReachedReplyText(params: {
  authorHandle: string;
  limit: number;
  appUrl?: string;
}): string {
  const handle = normalizeTwitterHandle(params.authorHandle);
  const baseUrl = params.appUrl ?? getPublicAppUrl();
  return `@${handle} You've used all ${params.limit} of your free active alerts on X! Sign in with X & upgrade at ${baseUrl}/billing to sync your alerts, unlock up to 100 alerts, and get faster checks + SMS.`;
}

/**
 * @notice True when a tweet from `@PhraseAlert` is one of the bot's own generated replies
 *         (as opposed to the @PhraseAlert account tagging itself to create an alert).
 */
export function isAutomatedBotReplyTweet(text: string): boolean {
  const normalized = text.trim();
  return (
    normalized.includes("Watching this for you (") ||
    normalized.includes("Watching this (") ||
    normalized.includes("Set up a live alert for this") ||
    normalized.includes("Just to make sure I watch the right event") ||
    normalized.includes("Watch this event?") ||
    normalized.includes(
      "Still needs one specific detail to track accurately",
    ) ||
    normalized.includes("free active alerts on X! Sign in with X") ||
    normalized.includes("Alert triggered")
  );
}

/**
 * @notice Format the reply when a watch is created for a user on X.
 */
export function formatWatchCreatedReplyText(params: {
  authorHandle: string;
  shareToken: string;
  activeCount: number;
  limit: number;
  isFamousDiscovery?: boolean;
  sourceTweetUrl?: string | null;
  appUrl?: string;
}): string {
  const handle = normalizeTwitterHandle(params.authorHandle);
  const baseUrl = params.appUrl ?? getPublicAppUrl();
  const url = `${baseUrl}${sharePath(params.shareToken)}`;
  const unlimited = isUnlimitedWatchLimit(params.limit);
  if (params.isFamousDiscovery) {
    const quotaNote = unlimited
      ? `${params.activeCount} active`
      : `${params.activeCount}/${params.limit} free alerts active`;
    const source = params.sourceTweetUrl ? `\n\n${params.sourceTweetUrl}` : "";
    return `Set up a live alert for this (${quotaNote}): ${url}\n\nI'll post here when credible evidence confirms it happened.${source}`;
  }
  if (unlimited) {
    return `@${handle} Watching this (${params.activeCount} active): ${url}\n\nI'll reply here when credible evidence confirms it happened.`;
  }
  return `@${handle} Watching this for you (${params.activeCount}/${params.limit} free alerts active): ${url}\n\nI'll reply here when credible evidence confirms it happened, or sign in with X on PhraseAlert for email/SMS.`;
}

export type TweetIngestOutcome =
  | {
      status: "skipped_no_intent";
      reasoning: string;
    }
  | {
      status: "needs_clarification";
      synthesizedPhrase: string;
      proposedPhrase: string;
      reasoning: string;
      replyText: string;
    }
  | {
      status: "quota_reached";
      userId: string;
      activeCount: number;
      limit: number;
      synthesizedPhrase: string;
      replyText: string;
    }
  | {
      status: "created";
      userId: string;
      watch: WatchRow;
      activeCount: number;
      limit: number;
      synthesizedPhrase: string;
      replyText: string;
      alreadyExisted: boolean;
    };

/**
 * @notice Compile and persist a verified `CLEAR` phrase for an X user, enforcing their plan quota.
 */
export async function createClearedWatchForTwitterUser(params: {
  twitterId: string;
  twitterHandle: string;
  twitterName?: string | null;
  sourceTweetId: string;
  sourceTweetUrl?: string | null;
  phrase: string;
  isFamousDiscovery?: boolean;
  runInitialCheck?: boolean;
}): Promise<TweetIngestOutcome> {
  const handle = normalizeTwitterHandle(params.twitterHandle);
  const tweetUrl =
    params.sourceTweetUrl || buildTweetUrl(handle, params.sourceTweetId);

  const existingByTweet = await getWatchBySourceTweetId(params.sourceTweetId);
  const user = await getOrCreateTwitterUser({
    twitterId: params.twitterId,
    twitterHandle: handle,
    name: params.twitterName,
  });

  const [limit, currentActive] = await Promise.all([
    getWatchLimit(user.id),
    countActiveWatches(user.id),
  ]);

  if (existingByTweet) {
    const shareToken = existingByTweet.shareToken ?? "";
    return {
      status: "created",
      userId: user.id,
      watch: existingByTweet,
      activeCount: currentActive,
      limit,
      synthesizedPhrase: existingByTweet.rawInput,
      replyText: formatWatchCreatedReplyText({
        authorHandle: handle,
        shareToken,
        activeCount: currentActive,
        limit,
        isFamousDiscovery: params.isFamousDiscovery,
        sourceTweetUrl: tweetUrl,
      }),
      alreadyExisted: true,
    };
  }

  if (currentActive >= limit) {
    return {
      status: "quota_reached",
      userId: user.id,
      activeCount: currentActive,
      limit,
      synthesizedPhrase: params.phrase,
      replyText: formatQuotaReachedReplyText({
        authorHandle: handle,
        limit,
      }),
    };
  }

  const existingCategories = await listWatchCategories(user.id);
  const spec = await compileWatchSpec(params.phrase, {
    clarifiedStatement: params.phrase,
    existingCategories,
  });

  const created = await createWatch(spec, user.id, {
    sourceTweetId: params.sourceTweetId,
    sourceTweetUrl: tweetUrl,
    sourceTwitterHandle: handle,
  });

  if (params.runInitialCheck !== false) {
    try {
      await runCheckForWatch(created);
    } catch (err) {
      console.warn("[twitter-ingest] initial check failed (non-fatal)", {
        watchId: created.id,
        err,
      });
    }
  }

  const nextActive = currentActive + 1;
  return {
    status: "created",
    userId: user.id,
    watch: created,
    activeCount: nextActive,
    limit,
    synthesizedPhrase: params.phrase,
    replyText: formatWatchCreatedReplyText({
      authorHandle: handle,
      shareToken: created.shareToken ?? "",
      activeCount: nextActive,
      limit,
      isFamousDiscovery: params.isFamousDiscovery,
      sourceTweetUrl: tweetUrl,
    }),
    alreadyExisted: false,
  };
}

/**
 * @notice End-to-end tweet ingestion: extract phrase from full context -> Jev specificity check -> create or request clarification.
 */
export async function ingestTweetAsWatch(params: {
  twitterId: string;
  twitterHandle: string;
  twitterName?: string | null;
  sourceTweetId: string;
  sourceTweetUrl?: string | null;
  threadContext: string;
  clarificationTrail?: string[];
  latestUserReply?: string;
  isFamousDiscovery?: boolean;
  runInitialCheck?: boolean;
}): Promise<TweetIngestOutcome> {
  const extracted = await extractPhraseFromTweetContext({
    threadContext: params.threadContext,
    clarificationTrail: params.clarificationTrail,
    latestUserReply: params.latestUserReply,
  });

  if (!extracted.hasFutureEventIntent || !extracted.synthesizedPhrase) {
    return {
      status: "skipped_no_intent",
      reasoning:
        extracted.reasoning || "No verifiable future event intent detected.",
    };
  }

  const vagueness = await assessVagueness(extracted.synthesizedPhrase);
  if (vagueness.classification !== "CLEAR") {
    const proposed =
      (await pickBestProposedPhrase(vagueness.interpretations ?? [])) ??
      extracted.synthesizedPhrase;
    return {
      status: "needs_clarification",
      synthesizedPhrase: extracted.synthesizedPhrase,
      proposedPhrase: proposed,
      reasoning: vagueness.reasoning ?? "Phrase is too vague to monitor.",
      replyText: formatClarificationReplyText({
        authorHandle: params.twitterHandle,
        proposedPhrase: proposed,
      }),
    };
  }

  return createClearedWatchForTwitterUser({
    twitterId: params.twitterId,
    twitterHandle: params.twitterHandle,
    twitterName: params.twitterName,
    sourceTweetId: params.sourceTweetId,
    sourceTweetUrl: params.sourceTweetUrl,
    phrase: extracted.synthesizedPhrase,
    isFamousDiscovery: params.isFamousDiscovery,
    runInitialCheck: params.runInitialCheck,
  });
}
