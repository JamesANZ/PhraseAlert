/**
 * @title Famous-profile X (Twitter) discovery, reply queue, and capped autopost
 * @notice Discovers future-looking posts from curated high-profile accounts (or manual tweet URLs),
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
  postTweet,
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

/** @notice How many curated accounts one autopost run searches. */
export const FAMOUS_DISCOVERY_BATCH = 5;

/** @notice Matches the production cron interval so each run advances the account rotation. */
const DISCOVERY_SLOT_MS = 2 * 60 * 60 * 1000;

/**
 * @notice Pick the accounts this run should search.
 * @dev A single recent-search call returns the newest matches, so searching every
 *      account at once is dominated by whoever posts most. Rotating a batch each
 *      two-hour slot gives the rest of the list a turn.
 */
export function discoveryHandlesForRun(
  now: Date = new Date(),
  handles: readonly string[] = DEFAULT_FAMOUS_HANDLES,
  batchSize: number = FAMOUS_DISCOVERY_BATCH,
): string[] {
  if (handles.length === 0 || batchSize <= 0) return [];
  const size = Math.min(batchSize, handles.length);
  const slot = Math.floor(now.getTime() / DISCOVERY_SLOT_MS);
  const start = (slot * size) % handles.length;
  return Array.from(
    { length: size },
    (_, index) => handles[(start + index) % handles.length]!,
  );
}

/**
 * @notice Recent-search query for original posts that state something still ahead.
 * @dev Exact wish phrases ("wonder when", "wake me up when") match almost nothing
 *      on these accounts, so the cron was searching successfully and posting zero replies.
 */
export function buildFamousDiscoveryQuery(handles: readonly string[]): string {
  const fromClause = handles
    .map((handle) => `from:${normalizeTwitterHandle(handle)}`)
    .filter(Boolean)
    .join(" OR ");
  const futureClause =
    '(will OR "going to" OR announce OR launch OR expect OR waiting OR soon OR next OR hope)';
  return `(${fromClause}) ${futureClause} -is:retweet -is:reply lang:en`;
}

/**
 * @notice Text for a famous-account alert posted on the @PhraseAlert timeline.
 * @dev Drops @mentions. Self-serve API posts cannot mention or reply to an
 *      account that did not mention @PhraseAlert. The source URL is kept at the
 *      end so X shows that post under ours.
 */
export function famousAccountPostText(params: {
  draftReply: string;
  tweetUrl: string;
}): string {
  const withoutMentions = params.draftReply
    .replace(/@[A-Za-z0-9_]+/g, (mention) => mention.slice(1))
    .replace(/I'll reply here/g, "I'll post here")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  const sourceLink = `\n\n${params.tweetUrl}`;
  const room = Math.max(0, 280 - sourceLink.length);
  const body = (
    withoutMentions.includes(params.tweetUrl)
      ? withoutMentions.replace(params.tweetUrl, "").trim()
      : withoutMentions
  ).slice(0, room);
  return `${body.trimEnd()}${sourceLink}`.slice(0, 280);
}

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
 * @notice Crawl recent future-looking posts from the accounts due this run.
 */
export async function discoverFamousProfileWishes(
  handles: readonly string[] = discoveryHandlesForRun(),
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
  const query = buildFamousDiscoveryQuery(cleanHandles);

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
 * @dev Also retries drafts queued earlier today that failed to publish. Older pending drafts stay in the admin queue.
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
  const dayStart = startOfUtcDay();
  const postedToday = await countPostedSince(dayStart);
  const pendingToday = await db
    .select()
    .from(twitterCandidates)
    .where(
      and(
        eq(twitterCandidates.status, "pending"),
        gte(twitterCandidates.createdAt, dayStart),
      ),
    )
    .orderBy(desc(twitterCandidates.createdAt));
  const seen = new Set<string>();
  const pool = [];
  for (const candidate of [...crawl.queued, ...pendingToday]) {
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    pool.push(candidate);
  }
  const selection = selectCandidatesToAutopost(pool, postedToday);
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
 * @notice Post a queued famous-account alert on the @PhraseAlert timeline, or dismiss it.
 * @dev This is an original post that links the source tweet. A reply under that
 *      tweet is rejected unless the author mentioned @PhraseAlert.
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

  const replyText = famousAccountPostText({
    draftReply: (params.customReplyText ?? candidate.draftReply).trim(),
    tweetUrl: candidate.tweetUrl,
  });
  const posted = await postTweet({ text: replyText });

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
