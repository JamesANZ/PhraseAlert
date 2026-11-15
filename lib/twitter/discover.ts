/**
 * @title Famous-profile X (Twitter) discovery and 1-click reply queue
 * @notice Discovers future-wish tweets from curated high-profile accounts (or manual tweet URLs),
 *         assembles full thread context, requires `CLEAR` specificity on the first pass (silently
 *         skipping vague tweets), pre-creates the shared alert `/a/<token>`, and queues a draft reply.
 */
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { twitterCandidates } from "@/lib/db/schema";
import {
  assembleTweetContext,
  buildTweetUrl,
  isTwitterReadConfigured,
  parseTweetIdFromInput,
  postTweetReply,
  searchRecentTweets,
  type TwitterTweetNode,
} from "@/lib/twitter/client";
import {
  createClearedWatchForTwitterUser,
  ingestTweetAsWatch,
} from "@/lib/twitter/ingest";
import { assessVagueness } from "@/lib/compiler";
import { normalizeTwitterHandle } from "@/lib/twitter/users";

/**
 * @notice Default curated list of high-signal X profiles across tech, finance, policy, and science.
 */
export const DEFAULT_FAMOUS_HANDLES = [
  "elonmusk",
  "sama",
  "naval",
  "paulg",
  "patrickc",
  "balajis",
  "VitalikButerin",
  "BrianArmstrong",
  "garrytan",
  "chamath",
  "ackman",
  "cathiedwood",
  "elerianm",
  "nicktimiraos",
  "EricTopol",
] as const;

export type TwitterCandidateRow = typeof twitterCandidates.$inferSelect;

/**
 * @notice List candidates in the 1-click queue, newest first.
 */
export async function listTwitterCandidates(
  status?: "pending" | "posted" | "dismissed",
): Promise<TwitterCandidateRow[]> {
  if (status) {
    return db
      .select()
      .from(twitterCandidates)
      .where(eq(twitterCandidates.status, status))
      .orderBy(desc(twitterCandidates.createdAt))
      .limit(100);
  }
  return db
    .select()
    .from(twitterCandidates)
    .orderBy(desc(twitterCandidates.createdAt))
    .limit(100);
}

/**
 * @notice Evaluate one tweet (with full thread context) for the famous-profile queue.
 * @dev Passive discovery requires `CLEAR` specificity on the first pass. Vague tweets are skipped.
 */
export async function evaluateTweetForDiscoveryQueue(params: {
  tweetId?: string;
  tweetNode?: TwitterTweetNode;
  manualPhraseOverride?: string;
  manualHandleOverride?: string;
  manualTweetTextOverride?: string;
}): Promise<
  | { status: "queued"; candidate: TwitterCandidateRow }
  | { status: "skipped"; reason: string }
> {
  const targetId = params.tweetId ?? params.tweetNode?.id;
  if (targetId) {
    const existing = await db
      .select()
      .from(twitterCandidates)
      .where(eq(twitterCandidates.tweetId, targetId))
      .limit(1);
    if (existing[0]) {
      return { status: "queued", candidate: existing[0] };
    }
  }

  let node = params.tweetNode ?? null;
  let threadContext = "";

  if (targetId && !node) {
    const assembled = await assembleTweetContext(targetId);
    if (assembled) {
      node = assembled.targetTweet;
      threadContext = assembled.formattedContext;
    }
  }

  if (!node) {
    const fallbackText =
      params.manualTweetTextOverride?.trim() ||
      params.manualPhraseOverride?.trim();
    if (!params.manualHandleOverride || !fallbackText) {
      return {
        status: "skipped",
        reason:
          "Could not fetch tweet automatically. Provide a valid Tweet URL or enter @handle and a watch phrase.",
      };
    }
    const syntheticId = targetId || `manual_${Date.now()}`;
    const cleanHandle = normalizeTwitterHandle(params.manualHandleOverride);
    node = {
      id: syntheticId,
      text: fallbackText,
      authorId: `handle_${cleanHandle}`,
      authorHandle: cleanHandle,
      conversationId: syntheticId,
      expandedUrls: [],
    };
    threadContext = `CURRENT TWEET by @${cleanHandle}: "${node.text}"`;
  } else if (!threadContext) {
    threadContext = `CURRENT TWEET by @${node.authorHandle}: "${node.text}"`;
  }

  const authorHandle = normalizeTwitterHandle(
    params.manualHandleOverride || node.authorHandle,
  );
  const tweetUrl = buildTweetUrl(authorHandle, node.id);

  let outcome;
  if (params.manualPhraseOverride?.trim()) {
    const explicitPhrase = params.manualPhraseOverride.trim();
    const vagueness = await assessVagueness(explicitPhrase);
    if (vagueness.classification !== "CLEAR") {
      return {
        status: "skipped",
        reason: `Explicit phrase did not pass specificity check: ${vagueness.reasoning ?? "Make it more specific."}`,
      };
    }
    outcome = await createClearedWatchForTwitterUser({
      twitterId: node.authorId || `handle_${authorHandle}`,
      twitterHandle: authorHandle,
      twitterName: node.authorName,
      sourceTweetId: node.id,
      sourceTweetUrl: tweetUrl,
      phrase: explicitPhrase,
      isFamousDiscovery: true,
    });
  } else {
    outcome = await ingestTweetAsWatch({
      twitterId: node.authorId || `handle_${authorHandle}`,
      twitterHandle: authorHandle,
      twitterName: node.authorName,
      sourceTweetId: node.id,
      sourceTweetUrl: tweetUrl,
      threadContext,
      isFamousDiscovery: true,
    });
  }

  // Famous profile passive discovery must pass specificity as CLEAR on the first pass!
  if (outcome.status === "skipped_no_intent") {
    return { status: "skipped", reason: outcome.reasoning };
  }
  if (outcome.status === "needs_clarification") {
    return {
      status: "skipped",
      reason: `Skipped because tweet was too vague for passive reply ("${outcome.synthesizedPhrase}" -> ${outcome.reasoning})`,
    };
  }
  if (outcome.status === "quota_reached") {
    return {
      status: "skipped",
      reason: `@${authorHandle} has already reached their ${outcome.limit} free active alerts.`,
    };
  }

  const inserted = await db
    .insert(twitterCandidates)
    .values({
      id: crypto.randomUUID(),
      tweetId: node.id,
      tweetUrl,
      authorTwitterId: node.authorId || `handle_${authorHandle}`,
      authorHandle,
      authorName: node.authorName ?? null,
      tweetText: node.text,
      threadContext,
      extractedPhrase: outcome.synthesizedPhrase,
      watchId: outcome.watch.id,
      shareToken: outcome.watch.shareToken,
      draftReply: outcome.replyText,
      status: "pending",
    })
    .returning();

  const row = inserted[0];
  if (!row) {
    return { status: "skipped", reason: "Failed to insert candidate" };
  }
  return { status: "queued", candidate: row };
}

/**
 * @notice Crawl recent tweets from famous handles matching future-uncertainty phrases.
 */
export async function discoverFamousProfileWishes(
  handles: readonly string[] = DEFAULT_FAMOUS_HANDLES,
): Promise<{
  searched: number;
  queued: TwitterCandidateRow[];
  skipped: Array<{ tweetId: string; handle: string; reason: string }>;
}> {
  if (!isTwitterReadConfigured()) {
    throw new Error(
      "TWITTER_BEARER_TOKEN is required to crawl famous profiles on X.",
    );
  }

  const cleanHandles = handles
    .map(normalizeTwitterHandle)
    .filter(Boolean)
    .slice(0, 15);
  const fromClause = cleanHandles.map((h) => `from:${h}`).join(" OR ");
  const wishClause =
    '("wonder when" OR "waiting for" OR "wake me up when" OR "let me know when" OR "when will" OR "hope they announce")';
  const query = `(${fromClause}) ${wishClause} -is:retweet -is:reply`;

  const tweets = await searchRecentTweets(query, 20);
  const queued: TwitterCandidateRow[] = [];
  const skipped: Array<{ tweetId: string; handle: string; reason: string }> =
    [];

  for (const tweet of tweets) {
    try {
      const res = await evaluateTweetForDiscoveryQueue({
        tweetId: tweet.id,
        tweetNode: tweet,
      });
      if (res.status === "queued") {
        queued.push(res.candidate);
      } else {
        skipped.push({
          tweetId: tweet.id,
          handle: tweet.authorHandle,
          reason: res.reason,
        });
      }
    } catch (err) {
      skipped.push({
        tweetId: tweet.id,
        handle: tweet.authorHandle,
        reason: err instanceof Error ? err.message : "Evaluation failed",
      });
    }
  }

  return {
    searched: tweets.length,
    queued,
    skipped,
  };
}

/**
 * @notice Post a queued candidate reply via `@PhraseAlert` or mark it dismissed.
 */
export async function actOnTwitterCandidate(params: {
  id: string;
  action: "post" | "dismiss";
  customReplyText?: string;
}): Promise<TwitterCandidateRow | null> {
  const rows = await db
    .select()
    .from(twitterCandidates)
    .where(eq(twitterCandidates.id, params.id))
    .limit(1);
  const candidate = rows[0];
  if (!candidate) return null;

  if (params.action === "dismiss") {
    const updated = await db
      .update(twitterCandidates)
      .set({ status: "dismissed" })
      .where(eq(twitterCandidates.id, candidate.id))
      .returning();
    return updated[0] ?? null;
  }

  const replyText = (params.customReplyText ?? candidate.draftReply).trim();
  const posted = await postTweetReply({
    inReplyToTweetId: candidate.tweetId,
    text: replyText,
  });

  const updated = await db
    .update(twitterCandidates)
    .set({
      status: "posted",
      draftReply: replyText,
      replyTweetId: posted.id,
      postedAt: new Date(),
    })
    .where(eq(twitterCandidates.id, candidate.id))
    .returning();

  return updated[0] ?? null;
}

/**
 * @notice Parse a tweet URL or raw tweet ID and queue it into the discovery queue.
 */
export async function ingestTweetInputToQueue(input: {
  tweetUrlOrId?: string;
  handle?: string;
  tweetText?: string;
  phraseOverride?: string;
}) {
  const parsed = input.tweetUrlOrId
    ? parseTweetIdFromInput(input.tweetUrlOrId)
    : { tweetId: null, handle: null };

  return evaluateTweetForDiscoveryQueue({
    tweetId: parsed.tweetId ?? undefined,
    manualHandleOverride: input.handle || parsed.handle || undefined,
    manualTweetTextOverride: input.tweetText,
    manualPhraseOverride: input.phraseOverride,
  });
}
