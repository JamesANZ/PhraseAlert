/**
 * @title Reddit discovery queue
 * @notice Paste any post or comment URL (public `.json`, no API keys) or crawl target
 *         subreddits and `!RemindMe` comments. Only a CLEAR phrase under quota is queued,
 *         and the shared watch is pre-created. Vague crawl hits are skipped.
 */
import { desc, eq } from "drizzle-orm";
import { assessVagueness } from "@/lib/compiler";
import { db } from "@/lib/db";
import { redditCandidates } from "@/lib/db/schema";
import {
  absoluteRedditPermalink,
  assembleRedditContext,
  deliverRedditReply,
  parseRedditThingFromInput,
  searchSubredditComments,
  type RedditThingNode,
} from "@/lib/reddit/client";
import {
  createClearedWatchForRedditUser,
  ingestRedditThingAsWatch,
} from "@/lib/reddit/ingest";
import { normalizeRedditUsername } from "@/lib/reddit/users";

export const DEFAULT_TARGET_SUBREDDITS = [
  "AusVisa",
  "law",
  "SpaceX",
  "biotech",
  "stocks",
] as const;

const WISH_QUERY =
  '("wonder when" OR "waiting for" OR "wake me up when" OR "let me know when" OR "when will" OR "!RemindMe")';

export type RedditCandidateRow = typeof redditCandidates.$inferSelect;

export async function listRedditCandidates(
  status?: "pending" | "posted" | "dismissed",
): Promise<RedditCandidateRow[]> {
  if (status) {
    return db
      .select()
      .from(redditCandidates)
      .where(eq(redditCandidates.status, status))
      .orderBy(desc(redditCandidates.createdAt))
      .limit(100);
  }
  return db
    .select()
    .from(redditCandidates)
    .orderBy(desc(redditCandidates.createdAt))
    .limit(100);
}

/**
 * @notice Evaluate one Reddit thing for the discovery queue.
 * @dev Passive discovery requires `CLEAR` specificity on the first pass.
 */
export async function evaluateRedditThingForDiscoveryQueue(params: {
  thingIdOrUrl?: string;
  thingNode?: RedditThingNode;
  manualPhraseOverride?: string;
}): Promise<
  | { status: "queued"; candidate: RedditCandidateRow }
  | { status: "skipped"; reason: string }
> {
  const parsed = params.thingIdOrUrl
    ? parseRedditThingFromInput(params.thingIdOrUrl)
    : { fullname: null, kind: null, id: null, permalink: null };

  let node = params.thingNode ?? null;
  let threadContext = "";
  let permalink = node
    ? absoluteRedditPermalink(node.permalink, node.fullname)
    : "";

  if (!node && params.thingIdOrUrl) {
    const assembled = await assembleRedditContext(params.thingIdOrUrl);
    if (!assembled) {
      return {
        status: "skipped",
        reason:
          "Could not fetch that Reddit URL. Paste a post or comment permalink (public .json, no API key required).",
      };
    }
    node = assembled.target;
    threadContext = assembled.formattedContext;
    permalink = absoluteRedditPermalink(
      node.permalink || parsed.permalink,
      node.fullname,
    );
  }

  if (!node) {
    return {
      status: "skipped",
      reason: "Paste a Reddit post or comment URL to queue a reply.",
    };
  }

  if (!threadContext) {
    const assembled = await assembleRedditContext(node.permalink || node.fullname);
    threadContext =
      assembled?.formattedContext ??
      `CURRENT COMMENT by u/${node.author}: "${node.body || node.title || ""}"`;
    if (!permalink) {
      permalink = absoluteRedditPermalink(node.permalink, node.fullname);
    }
  }

  const existing = await db
    .select()
    .from(redditCandidates)
    .where(eq(redditCandidates.thingId, node.fullname))
    .limit(1);
  if (existing[0]) {
    return { status: "queued", candidate: existing[0] };
  }

  const authorUsername = normalizeRedditUsername(node.author);
  const authorId = node.authorId || `username:${authorUsername}`;
  const body = node.body || node.selftext || node.title || "";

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
    outcome = await createClearedWatchForRedditUser({
      redditId: authorId,
      redditUsername: authorUsername,
      sourceRedditCommentId: node.fullname,
      sourceRedditUrl: permalink,
      phrase: explicitPhrase,
    });
  } else {
    outcome = await ingestRedditThingAsWatch({
      redditId: authorId,
      redditUsername: authorUsername,
      sourceRedditCommentId: node.fullname,
      sourceRedditUrl: permalink,
      threadContext,
    });
  }

  if (outcome.status === "skipped_no_intent") {
    return { status: "skipped", reason: outcome.reasoning };
  }
  if (outcome.status === "needs_clarification") {
    return {
      status: "skipped",
      reason: `Skipped because the post was too vague for a passive reply ("${outcome.synthesizedPhrase}" -> ${outcome.reasoning})`,
    };
  }
  if (outcome.status === "quota_reached") {
    return {
      status: "skipped",
      reason: `u/${authorUsername} has already reached their ${outcome.limit} free active alerts.`,
    };
  }

  const inserted = await db
    .insert(redditCandidates)
    .values({
      id: crypto.randomUUID(),
      thingId: node.fullname,
      permalink,
      authorRedditId: authorId,
      authorUsername,
      body,
      threadContext,
      extractedPhrase: outcome.synthesizedPhrase,
      watchId: outcome.watch.id,
      shareToken: outcome.watch.shareToken,
      draftReply: outcome.replyText,
      status: "pending",
    })
    .returning();

  const row = inserted[0];
  if (!row) return { status: "skipped", reason: "Failed to insert candidate" };
  return { status: "queued", candidate: row };
}

/**
 * @notice Crawl target subreddits and `!RemindMe` comments for clear future-event wishes.
 */
export async function discoverSubredditWishes(
  subreddits: readonly string[] = DEFAULT_TARGET_SUBREDDITS,
): Promise<{
  searched: number;
  queued: RedditCandidateRow[];
  skipped: Array<{ thingId: string; username: string; reason: string }>;
}> {
  const cleanSubs = subreddits
    .map((name) => name.trim().replace(/^\/?r\//i, ""))
    .filter(Boolean)
    .slice(0, 10);

  const batches: Array<{ label: string; run: () => Promise<RedditThingNode[]> }> =
    [
      ...cleanSubs.map((subreddit) => ({
        label: `r/${subreddit}`,
        run: () => searchSubredditComments({ subreddit, query: WISH_QUERY }),
      })),
      {
        label: "!RemindMe",
        run: () =>
          searchSubredditComments({ query: "!RemindMe", limit: 25 }),
      },
    ];

  const queued: RedditCandidateRow[] = [];
  const skipped: Array<{ thingId: string; username: string; reason: string }> =
    [];
  const seen = new Set<string>();
  let searched = 0;

  for (const batch of batches) {
    let comments: RedditThingNode[] = [];
    try {
      comments = await batch.run();
    } catch (err) {
      skipped.push({
        thingId: batch.label,
        username: "",
        reason: err instanceof Error ? err.message : "Search failed",
      });
      continue;
    }

    for (const comment of comments) {
      if (seen.has(comment.fullname)) continue;
      seen.add(comment.fullname);
      searched += 1;
      try {
        const res = await evaluateRedditThingForDiscoveryQueue({
          thingNode: comment,
        });
        if (res.status === "queued") queued.push(res.candidate);
        else {
          skipped.push({
            thingId: comment.fullname,
            username: comment.author,
            reason: res.reason,
          });
        }
      } catch (err) {
        skipped.push({
          thingId: comment.fullname,
          username: comment.author,
          reason: err instanceof Error ? err.message : "Evaluation failed",
        });
      }
    }
  }

  return { searched, queued, skipped };
}

/**
 * @notice Post a queued candidate via u/PhraseAlertBot or mark it dismissed.
 */
export async function actOnRedditCandidate(params: {
  id: string;
  action: "post" | "dismiss";
  customReplyText?: string;
}): Promise<RedditCandidateRow | null> {
  const rows = await db
    .select()
    .from(redditCandidates)
    .where(eq(redditCandidates.id, params.id))
    .limit(1);
  const candidate = rows[0];
  if (!candidate) return null;

  if (params.action === "dismiss") {
    const updated = await db
      .update(redditCandidates)
      .set({ status: "dismissed" })
      .where(eq(redditCandidates.id, candidate.id))
      .returning();
    return updated[0] ?? null;
  }

  const replyText = (params.customReplyText ?? candidate.draftReply).trim();
  const posted = await deliverRedditReply({
    parentFullname: candidate.thingId,
    toUsername: candidate.authorUsername,
    text: replyText,
  });

  const updated = await db
    .update(redditCandidates)
    .set({
      status: "posted",
      draftReply: replyText,
      replyId: posted.id,
      postedAt: new Date(),
    })
    .where(eq(redditCandidates.id, candidate.id))
    .returning();

  return updated[0] ?? null;
}

/**
 * @notice Parse a Reddit URL or fullname and queue it.
 */
export async function ingestRedditInputToQueue(input: {
  thingUrlOrId?: string;
  phraseOverride?: string;
}) {
  return evaluateRedditThingForDiscoveryQueue({
    thingIdOrUrl: input.thingUrlOrId,
    manualPhraseOverride: input.phraseOverride,
  });
}
