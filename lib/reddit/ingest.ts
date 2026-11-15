/**
 * @title Reddit comment-to-watch phrase extraction, Jev specificity gate, and clarification loop
 * @notice Synthesizes a self-contained future-event watch phrase from a Reddit submission and
 *         parent comments, enforces Jev specificity, and enforces the free-tier alert quota.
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
import {
  isUnlimitedWatchLimit,
  MAX_TIER_MAX_WATCHES,
  PLUS_TIER_MAX_WATCHES,
} from "@/lib/constants";
import { completeJson } from "@/lib/inference";
import { absoluteRedditPermalink } from "@/lib/reddit/client";
import {
  getOrCreateRedditUser,
  normalizeRedditUsername,
} from "@/lib/reddit/users";
import { createAlertHref, sharePath } from "@/lib/share";
import {
  countActiveWatches,
  createWatch,
  getWatchBySourceRedditCommentId,
  listWatchCategories,
  type WatchRow,
} from "@/lib/watches";

export const MAX_REDDIT_CLARIFY_TURNS = 2;

const AFFIRMATIVE_RE =
  /^(?:(?:@|\/?u\/)[A-Za-z0-9_-]+\s+)*(?:yes|yep|yeah|yup|correct|confirm|confirmed|do it|sure|ok|okay|please|y|1|👍|✅|🔔)[.!?\s]*$/i;

const SUMMON_RE = /(?:^|[^a-z0-9_])(?:\/?u\/phrasealertbot|!phrasealert)\b/i;

/**
 * @notice True when the body summons u/PhraseAlertBot or uses the `!PhraseAlert` command.
 */
export function isRedditSummon(text: string): boolean {
  return SUMMON_RE.test(text);
}

/**
 * @notice True when a reply to a clarification confirms the proposed phrase.
 */
export function isAffirmativeClarificationReply(text: string): boolean {
  const stripped = stripLeadingMentions(text);
  if (!stripped) return false;
  return AFFIRMATIVE_RE.test(stripped);
}

/**
 * @notice Strip leading `u/PhraseAlertBot` and other leading mentions from a user reply.
 */
export function stripLeadingMentions(text: string): string {
  return text
    .trim()
    .replace(/^(?:(?:@|\/?u\/)[A-Za-z0-9_-]+\s*)+/gi, "")
    .replace(/\s*(?:@|\/?u\/)phrasealertbot\b/gi, "")
    .trim();
}

const EXTRACT_REDDIT_PHRASE_SYSTEM = `You extract a self-contained future-event watch sentence from a Reddit submission and its comment chain.
Return ONLY valid JSON with this shape:
{
  "has_future_event_intent": true | false,
  "synthesized_phrase": "Notify me when ...",
  "reasoning": "one short sentence"
}

Rules:
- Read the ENTIRE submission (title, selftext, external URL, subreddit) and parent comments to resolve pronouns like "this", "they", "it", "the bill", or "this bill".
- Set has_future_event_intent = false if the comment is purely a joke, sarcasm, spam, or only about an event that already finished with no future milestone to watch.
- If the user is summoning u/PhraseAlertBot or !PhraseAlert, or expressing a wish/wonder about a future event ("wonder when...", "wake me up when...", "waiting for...", "let me know if...", "!RemindMe"), set has_future_event_intent = true.
- Write synthesized_phrase as a single, self-contained English watch sentence starting with "Notify me when..." or "Tell me if...".
- Do NOT invent thresholds, countries, or variants that were not stated in the thread — if the thread only says "tell me when rates drop" without naming a central bank or country, keep synthesized_phrase faithful to what was stated ("Notify me when interest rates drop") so the downstream specificity checker can ask the user to clarify.`;

const ExtractedRedditPhraseSchema = z.object({
  has_future_event_intent: z.boolean(),
  synthesized_phrase: z.string(),
  reasoning: z.string(),
});

export interface ExtractedRedditPhrase {
  hasFutureEventIntent: boolean;
  synthesizedPhrase: string;
  reasoning: string;
}

/**
 * @notice Synthesize a self-contained candidate watch phrase from Reddit thread context.
 */
export async function extractPhraseFromRedditContext(params: {
  threadContext: string;
  clarificationTrail?: string[];
  latestUserReply?: string;
}): Promise<ExtractedRedditPhrase> {
  const trailSection =
    params.clarificationTrail && params.clarificationTrail.length > 0
      ? `\n\nPRIOR CLARIFICATION TRAIL:\n${params.clarificationTrail.map((t, i) => `${i + 1}. "${t}"`).join("\n")}`
      : "";
  const replySection = params.latestUserReply
    ? `\n\nUSER'S LATEST CLARIFICATION REPLY:\n"${params.latestUserReply}"`
    : "";

  const { parsed } = await completeJson<unknown>(
    EXTRACT_REDDIT_PHRASE_SYSTEM,
    `${params.threadContext}${trailSection}${replySection}`,
  );
  const validated = ExtractedRedditPhraseSchema.parse(parsed);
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
      // Fall back to the first candidate if the specificity check fails.
    }
  }
  return cleaned[0] ?? null;
}

/**
 * @notice Ask the user to confirm one specific interpretation or rewrite it.
 */
export function formatClarificationReplyText(params: {
  proposedPhrase: string;
}): string {
  return `Just to make sure I watch the right event — should I alert you when:\n"${params.proposedPhrase}"\nReply yes to confirm, or reply with the exact phrase you want me to watch.`;
}

/**
 * @notice Fallback when a thread is still vague after the clarification cap.
 */
export function formatClarificationCapReplyText(params: {
  lastPhrase: string;
  appUrl?: string;
}): string {
  const baseUrl = params.appUrl ?? getPublicAppUrl();
  const webUrl = `${baseUrl}${createAlertHref(params.lastPhrase)}`;
  return `Still needs one specific detail to track accurately — finish setting up your alert here: ${webUrl}`;
}

/**
 * @notice Reply when a user has used every free active alert on Reddit.
 */
export function formatQuotaReachedReplyText(params: {
  limit: number;
  appUrl?: string;
}): string {
  const baseUrl = params.appUrl ?? getPublicAppUrl();
  return `You've used all ${params.limit} of your free active alerts on Reddit. Sign in and connect Reddit at ${baseUrl}/billing to upgrade to Plus (${PLUS_TIER_MAX_WATCHES}) or Max (${MAX_TIER_MAX_WATCHES}).`;
}

/**
 * @notice True when a u/PhraseAlertBot comment is one of our own generated replies.
 * @dev The bot may still summon itself with other text. Every reply template must match.
 */
export function isAutomatedBotReply(text: string): boolean {
  const normalized = text.trim();
  return (
    normalized.includes("Watching this") ||
    normalized.includes("free alerts") ||
    normalized.includes("Just to make sure I watch the right event") ||
    normalized.includes("Still needs one specific detail") ||
    normalized.includes("free active alerts on Reddit") ||
    normalized.includes("/billing") ||
    normalized.includes("Alert triggered")
  );
}

/**
 * @notice Reply when a watch is created from Reddit, including the public share link.
 */
export function formatWatchCreatedReplyText(params: {
  shareToken: string;
  activeCount: number;
  limit: number;
  appUrl?: string;
}): string {
  const baseUrl = params.appUrl ?? getPublicAppUrl();
  const url = `${baseUrl}${sharePath(params.shareToken)}`;
  const shareNote = "Others can click the link to get notified too.";
  if (isUnlimitedWatchLimit(params.limit)) {
    return `Watching this (${params.activeCount} active): ${url}\n\nI'll reply here when credible evidence confirms it happened. ${shareNote}`;
  }
  return `Watching this for you (${params.activeCount}/${params.limit} free alerts active): ${url}\n\nI'll reply here when credible evidence confirms it happened. ${shareNote}`;
}

export type RedditIngestOutcome =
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
 * @notice Compile and persist a verified `CLEAR` phrase for a Reddit user, enforcing their plan quota.
 */
export async function createClearedWatchForRedditUser(params: {
  redditId: string;
  redditUsername: string;
  redditName?: string | null;
  sourceRedditCommentId: string;
  sourceRedditUrl?: string | null;
  phrase: string;
  runInitialCheck?: boolean;
}): Promise<RedditIngestOutcome> {
  const username = normalizeRedditUsername(params.redditUsername);
  const commentId = params.sourceRedditCommentId.trim();
  const permalink =
    params.sourceRedditUrl ||
    absoluteRedditPermalink(null, commentId);

  const existing = await getWatchBySourceRedditCommentId(commentId);
  const user = await getOrCreateRedditUser({
    redditId: params.redditId,
    redditUsername: username,
    name: params.redditName,
  });

  const [limit, currentActive] = await Promise.all([
    getWatchLimit(user.id),
    countActiveWatches(user.id),
  ]);

  if (existing) {
    return {
      status: "created",
      userId: user.id,
      watch: existing,
      activeCount: currentActive,
      limit,
      synthesizedPhrase: existing.rawInput,
      replyText: formatWatchCreatedReplyText({
        shareToken: existing.shareToken ?? "",
        activeCount: currentActive,
        limit,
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
      replyText: formatQuotaReachedReplyText({ limit }),
    };
  }

  const existingCategories = await listWatchCategories(user.id);
  const spec = await compileWatchSpec(params.phrase, {
    clarifiedStatement: params.phrase,
    existingCategories,
  });

  const created = await createWatch(spec, user.id, {
    sourceRedditCommentId: commentId,
    sourceRedditUrl: permalink,
    sourceRedditUsername: username,
  });

  if (params.runInitialCheck !== false) {
    try {
      await runCheckForWatch(created);
    } catch (err) {
      console.warn("[reddit-ingest] initial check failed (non-fatal)", {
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
      shareToken: created.shareToken ?? "",
      activeCount: nextActive,
      limit,
    }),
    alreadyExisted: false,
  };
}

/**
 * @notice Extract a phrase from full Reddit context, then create a watch or ask for one clarification.
 */
export async function ingestRedditThingAsWatch(params: {
  redditId: string;
  redditUsername: string;
  redditName?: string | null;
  sourceRedditCommentId: string;
  sourceRedditUrl?: string | null;
  threadContext: string;
  clarificationTrail?: string[];
  latestUserReply?: string;
  runInitialCheck?: boolean;
}): Promise<RedditIngestOutcome> {
  const extracted = await extractPhraseFromRedditContext({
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
        proposedPhrase: proposed,
      }),
    };
  }

  return createClearedWatchForRedditUser({
    redditId: params.redditId,
    redditUsername: params.redditUsername,
    redditName: params.redditName,
    sourceRedditCommentId: params.sourceRedditCommentId,
    sourceRedditUrl: params.sourceRedditUrl,
    phrase: extracted.synthesizedPhrase,
    runInitialCheck: params.runInitialCheck,
  });
}
