/**
 * @title u/PhraseAlertBot mention and clarification processor
 * @notice Polls comment replies and private messages, continues clarification threads,
 *         and creates watches. One item failure does not abort the batch.
 */
import { and, desc, eq } from "drizzle-orm";
import { runCheckForWatch } from "@/lib/check";
import { isMasterRedditAccount } from "@/lib/constants";
import { db } from "@/lib/db";
import { redditClarifications } from "@/lib/db/schema";
import {
  absoluteRedditPermalink,
  assembleRedditContext,
  deliverRedditReply,
  fetchBotInbox,
  isRedditBotConfigured,
  isRedditWriteConfigured,
  searchPublicSummonComments,
  type RedditThingNode,
} from "@/lib/reddit/client";
import {
  createClearedWatchForRedditUser,
  formatClarificationCapReplyText,
  ingestRedditThingAsWatch,
  isAffirmativeClarificationReply,
  isAutomatedBotReply,
  isRedditSummon,
  MAX_REDDIT_CLARIFY_TURNS,
  stripLeadingMentions,
} from "@/lib/reddit/ingest";
import { normalizeRedditUsername } from "@/lib/reddit/users";
import { getWatchBySourceRedditCommentId } from "@/lib/watches";

export interface MentionProcessResult {
  thingId: string;
  authorUsername: string;
  action:
    | "already_processed"
    | "skipped_self"
    | "skipped_not_summon"
    | "skipped_no_intent"
    | "clarification_sent"
    | "clarification_capped"
    | "quota_reached"
    | "watch_created";
  watchId?: string;
  replyId?: string;
}

async function hasProcessedThing(fullname: string): Promise<boolean> {
  const [existingWatch, existingClarify] = await Promise.all([
    getWatchBySourceRedditCommentId(fullname),
    db
      .select({ id: redditClarifications.id })
      .from(redditClarifications)
      .where(eq(redditClarifications.triggerCommentId, fullname))
      .limit(1),
  ]);
  return Boolean(existingWatch || existingClarify[0]);
}

async function deliverOrDryRun(params: {
  postReplies: boolean;
  parentFullname: string;
  toUsername: string;
  text: string;
}): Promise<{ id: string; via: "comment" | "pm" }> {
  if (!params.postReplies) {
    return { id: `dryrun_${params.parentFullname}`, via: "comment" };
  }
  return deliverRedditReply({
    parentFullname: params.parentFullname,
    toUsername: params.toUsername,
    text: params.text,
  });
}

/**
 * @notice Process one inbox item, public summon, or clarification reply.
 */
export async function processSingleRedditItem(
  item: RedditThingNode,
  options: { postReplies?: boolean } = {},
): Promise<MentionProcessResult> {
  const postReplies =
    options.postReplies !== false && isRedditWriteConfigured();
  const authorUsername = normalizeRedditUsername(item.author);
  const authorId = item.authorId || `username:${authorUsername}`;
  if (
    isMasterRedditAccount({ redditUsername: authorUsername }) &&
    isAutomatedBotReply(item.body)
  ) {
    return {
      thingId: item.fullname,
      authorUsername,
      action: "skipped_self",
    };
  }

  if (await hasProcessedThing(item.fullname)) {
    return {
      thingId: item.fullname,
      authorUsername,
      action: "already_processed",
    };
  }

  const permalink = absoluteRedditPermalink(item.permalink, item.fullname);

  let activeClarification: typeof redditClarifications.$inferSelect | undefined;
  if (item.parentId) {
    const byParent = await db
      .select()
      .from(redditClarifications)
      .where(
        and(
          eq(redditClarifications.botReplyId, item.parentId),
          eq(redditClarifications.status, "awaiting_user"),
        ),
      )
      .limit(1);
    activeClarification = byParent[0];
  }
  if (!activeClarification && item.kind === "t4") {
    const byPm = await db
      .select()
      .from(redditClarifications)
      .where(
        and(
          eq(redditClarifications.delivery, "pm"),
          eq(redditClarifications.status, "awaiting_user"),
          eq(redditClarifications.userRedditUsername, authorUsername),
        ),
      )
      .orderBy(desc(redditClarifications.updatedAt))
      .limit(1);
    activeClarification = byPm[0];
  }

  if (activeClarification) {
    if (isAffirmativeClarificationReply(item.body)) {
      const outcome = await createClearedWatchForRedditUser({
        redditId: authorId,
        redditUsername: authorUsername,
        sourceRedditCommentId: item.fullname,
        sourceRedditUrl: permalink,
        phrase: activeClarification.proposedPhrase,
        runInitialCheck: false,
      });

      await db
        .update(redditClarifications)
        .set({
          status: "resolved",
          resolvedWatchId:
            outcome.status === "created" ? outcome.watch.id : null,
          updatedAt: new Date(),
        })
        .where(eq(redditClarifications.id, activeClarification.id));

      let replyId: string | undefined;
      if (
        outcome.status === "created" ||
        outcome.status === "quota_reached"
      ) {
        const posted = await deliverOrDryRun({
          postReplies,
          parentFullname: item.fullname,
          toUsername: authorUsername,
          text: outcome.replyText,
        });
        replyId = posted.id;
      }

      if (outcome.status === "created" && !outcome.alreadyExisted) {
        try {
          await runCheckForWatch(outcome.watch);
        } catch (err) {
          console.warn("[reddit-mentions] initial check failed (non-fatal)", {
            watchId: outcome.watch.id,
            err,
          });
        }
      }

      return {
        thingId: item.fullname,
        authorUsername,
        action:
          outcome.status === "quota_reached"
            ? "quota_reached"
            : "watch_created",
        watchId: outcome.status === "created" ? outcome.watch.id : undefined,
        replyId,
      };
    }

    const cleanedCustom = stripLeadingMentions(item.body);
    const nextTrail = [
      ...(activeClarification.trail ?? []),
      activeClarification.proposedPhrase,
    ];
    const nextTurn = activeClarification.turnCount + 1;

    const outcome = await ingestRedditThingAsWatch({
      redditId: authorId,
      redditUsername: authorUsername,
      sourceRedditCommentId: item.fullname,
      sourceRedditUrl: permalink,
      threadContext: activeClarification.threadContext,
      clarificationTrail: nextTrail,
      latestUserReply: cleanedCustom,
      runInitialCheck: false,
    });

    if (outcome.status === "created" || outcome.status === "quota_reached") {
      await db
        .update(redditClarifications)
        .set({
          status: "resolved",
          resolvedWatchId:
            outcome.status === "created" ? outcome.watch.id : null,
          updatedAt: new Date(),
        })
        .where(eq(redditClarifications.id, activeClarification.id));

      const posted = await deliverOrDryRun({
        postReplies,
        parentFullname: item.fullname,
        toUsername: authorUsername,
        text: outcome.replyText,
      });

      if (outcome.status === "created" && !outcome.alreadyExisted) {
        try {
          await runCheckForWatch(outcome.watch);
        } catch (err) {
          console.warn("[reddit-mentions] initial check failed (non-fatal)", {
            watchId: outcome.watch.id,
            err,
          });
        }
      }

      return {
        thingId: item.fullname,
        authorUsername,
        action:
          outcome.status === "quota_reached"
            ? "quota_reached"
            : "watch_created",
        watchId: outcome.status === "created" ? outcome.watch.id : undefined,
        replyId: posted.id,
      };
    }

    await db
      .update(redditClarifications)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(redditClarifications.id, activeClarification.id));

    if (
      nextTurn > MAX_REDDIT_CLARIFY_TURNS ||
      outcome.status === "skipped_no_intent"
    ) {
      const capText = formatClarificationCapReplyText({
        lastPhrase: cleanedCustom || activeClarification.proposedPhrase,
      });
      const posted = await deliverOrDryRun({
        postReplies,
        parentFullname: item.fullname,
        toUsername: authorUsername,
        text: capText,
      });
      return {
        thingId: item.fullname,
        authorUsername,
        action: "clarification_capped",
        replyId: posted.id,
      };
    }

    const posted = await deliverOrDryRun({
      postReplies,
      parentFullname: item.fullname,
      toUsername: authorUsername,
      text: outcome.replyText,
    });

    await db.insert(redditClarifications).values({
      id: crypto.randomUUID(),
      conversationId: activeClarification.conversationId,
      triggerCommentId: item.fullname,
      botReplyId: posted.id,
      userRedditId: authorId,
      userRedditUsername: authorUsername,
      rootThingId: activeClarification.rootThingId,
      permalink: activeClarification.permalink,
      threadContext: activeClarification.threadContext,
      proposedPhrase: outcome.proposedPhrase,
      trail: nextTrail,
      turnCount: nextTurn,
      delivery: posted.via,
      status: "awaiting_user",
    });

    return {
      thingId: item.fullname,
      authorUsername,
      action: "clarification_sent",
      replyId: posted.id,
    };
  }

  const summoned = isRedditSummon(item.body);
  if (!summoned && item.kind === "t4") {
    return {
      thingId: item.fullname,
      authorUsername,
      action: "skipped_not_summon",
    };
  }
  if (!summoned && item.kind === "t3") {
    return {
      thingId: item.fullname,
      authorUsername,
      action: "skipped_not_summon",
    };
  }

  const assembled = await assembleRedditContext(
    item.permalink || item.fullname,
  );
  const threadContext =
    assembled?.formattedContext ??
    `CURRENT COMMENT by u/${authorUsername}: "${item.body}"`;
  const root = assembled?.submission;

  const outcome = await ingestRedditThingAsWatch({
    redditId: authorId,
    redditUsername: authorUsername,
    sourceRedditCommentId: item.fullname,
    sourceRedditUrl: permalink,
    threadContext,
    runInitialCheck: false,
  });

  if (outcome.status === "skipped_no_intent") {
    return {
      thingId: item.fullname,
      authorUsername,
      action: "skipped_no_intent",
    };
  }

  if (outcome.status === "needs_clarification") {
    const posted = await deliverOrDryRun({
      postReplies,
      parentFullname: item.fullname,
      toUsername: authorUsername,
      text: outcome.replyText,
    });

    await db.insert(redditClarifications).values({
      id: crypto.randomUUID(),
      conversationId: item.linkId || root?.fullname || item.fullname,
      triggerCommentId: item.fullname,
      botReplyId: posted.id,
      userRedditId: authorId,
      userRedditUsername: authorUsername,
      rootThingId: root?.fullname || item.linkId || item.fullname,
      permalink,
      threadContext,
      proposedPhrase: outcome.proposedPhrase,
      trail: [outcome.synthesizedPhrase],
      turnCount: 1,
      delivery: posted.via,
      status: "awaiting_user",
    });

    return {
      thingId: item.fullname,
      authorUsername,
      action: "clarification_sent",
      replyId: posted.id,
    };
  }

  let replyId: string | undefined;
  if (outcome.status === "quota_reached" || !outcome.alreadyExisted) {
    const posted = await deliverOrDryRun({
      postReplies,
      parentFullname: item.fullname,
      toUsername: authorUsername,
      text: outcome.replyText,
    });
    replyId = posted.id;
  }

  if (outcome.status === "created" && !outcome.alreadyExisted) {
    try {
      await runCheckForWatch(outcome.watch);
    } catch (err) {
      console.warn("[reddit-mentions] initial check failed (non-fatal)", {
        watchId: outcome.watch.id,
        err,
      });
    }
  }

  return {
    thingId: item.fullname,
    authorUsername,
    action:
      outcome.status === "quota_reached" ? "quota_reached" : "watch_created",
    watchId: outcome.status === "created" ? outcome.watch.id : undefined,
    replyId,
  };
}

/**
 * @notice Poll the bot inbox, falling back to public search when OAuth reads fail.
 * @dev Returns `configured: false` when bot credentials are absent instead of throwing.
 */
export async function pollAndProcessMentions(): Promise<{
  configured: boolean;
  processed: MentionProcessResult[];
}> {
  const configured = isRedditBotConfigured();
  let items: RedditThingNode[] = [];

  if (configured) {
    try {
      items = await fetchBotInbox();
    } catch (err) {
      console.warn(
        "[reddit-mentions] oauth inbox failed; falling back to public search",
        err,
      );
      try {
        items = await searchPublicSummonComments();
      } catch (searchErr) {
        console.error("[reddit-mentions] public search failed", searchErr);
        return { configured, processed: [] };
      }
    }
  } else {
    try {
      items = await searchPublicSummonComments();
    } catch (err) {
      console.warn("[reddit-mentions] public search failed", err);
      return { configured: false, processed: [] };
    }
  }

  const processed: MentionProcessResult[] = [];
  for (const item of items) {
    try {
      processed.push(await processSingleRedditItem(item));
    } catch (err) {
      console.error("[reddit-mentions] failed to process item", {
        thingId: item.fullname,
        err,
      });
    }
  }

  return { configured, processed };
}
