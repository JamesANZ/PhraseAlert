/**
 * @title Famous-profile X (Twitter) discovery, reply queue, and capped autopost
 * @notice Discovers future-wish tweets from curated high-profile accounts (or manual tweet URLs),
 *         assembles full thread context, requires `CLEAR` specificity on the first pass (silently
 *         skipping vague tweets), pre-creates the shared alert `/a/<token>`, and queues a draft reply.
 *         A scheduled run posts only drafts created on that run, up to a per-run and per-UTC-day cap.
 */
import { and, count, desc, eq, gte } from "drizzle-orm";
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

/** @notice Maximum famous-account replies posted by one autopost run. */
export const FAMOUS_AUTOPOST_PER_RUN = 2;

/** @notice Maximum famous-account replies posted across a UTC day. */
export const FAMOUS_AUTOPOST_PER_DAY = 8;

export type AutopostCandidate = {
  tweetId: string;
  status: string;
};

/**
 * @notice Midnight UTC for the day that contains `now`.
 */
export function startOfUtcDay(now: Date = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

/**
 * @notice Choose which new pending drafts may be posted given how many replies already went out today.
 * @dev Synthetic `manual_` ids are never auto-posted. Rows past the per-run or per-day cap are returned separately.
 */
export function selectCandidatesToAutopost<T extends AutopostCandidate>(
  candidates: readonly T[],
  postedToday: number,
  caps: { perRun: number; perDay: number } = {
    perRun: FAMOUS_AUTOPOST_PER_RUN,
    perDay: FAMOUS_AUTOPOST_PER_DAY,
  },
): { toPost: T[]; skippedForCap: T[] } {
  const eligible = candidates.filter(
    (candidate) =>
      candidate.status === "pending" &&
      !candidate.tweetId.startsWith("manual_"),
  );
  const remainingToday = Math.max(0, caps.perDay - postedToday);
  const allowed = Math.min(caps.perRun, remainingToday);
  return {
    toPost: eligible.slice(0, allowed),
    skippedForCap: eligible.slice(allowed),
  };
}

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
  | { status: "existing"; candidate: TwitterCandidateRow }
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
      return { status: "existing", candidate: existing[0] };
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
  existing: TwitterCandidateRow[];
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
  const existing: TwitterCandidateRow[] = [];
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
      } else if (res.status === "existing") {
        existing.push(res.candidate);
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
    existing,
    skipped,
  };
}

/**
 * @notice Count famous-account replies already posted since `since`.
 */
async function countPostedSince(since: Date): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(twitterCandidates)
    .where(
      and(
        eq(twitterCandidates.status, "posted"),
        gte(twitterCandidates.postedAt, since),
      ),
    );
  return Number(row?.value ?? 0);
}

/**
 * @notice Search famous accounts and post new specific drafts, within the per-run and daily caps.
 * @dev Older pending drafts stay in the admin queue. Already stored tweets are not replied to again.
 */
export async function runFamousDiscoveryAutopost(): Promise<{
  searched: number;
  newlyQueued: number;
  posted: TwitterCandidateRow[];
  skippedForCap: number;
  skipped: Array<{ tweetId: string; handle: string; reason: string }>;
  errors: Array<{ id: string; tweetId: string; error: string }>;
}> {
  const crawl = await discoverFamousProfileWishes();
  const postedToday = await countPostedSince(startOfUtcDay());
  const selection = selectCandidatesToAutopost(crawl.queued, postedToday);
  const posted: TwitterCandidateRow[] = [];
  const errors: Array<{ id: string; tweetId: string; error: string }> = [];

  for (const candidate of selection.toPost) {
    try {
      const updated = await actOnTwitterCandidate({
        id: candidate.id,
        action: "post",
      });
      if (updated) {
        posted.push(updated);
      } else {
        errors.push({
          id: candidate.id,
          tweetId: candidate.tweetId,
          error: "Candidate not found",
        });
      }
    } catch (err) {
      errors.push({
        id: candidate.id,
        tweetId: candidate.tweetId,
        error: err instanceof Error ? err.message : "Post failed",
      });
    }
  }

  return {
    searched: crawl.searched,
    newlyQueued: crawl.queued.length,
    posted,
    skippedForCap: selection.skippedForCap.length,
    skipped: crawl.skipped,
    errors,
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
