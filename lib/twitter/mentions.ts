/**
 * @title @PhraseAlert mention & clarification processor
 * @notice Processes inbound `@PhraseAlert` mentions on X, handles multi-turn `"yes"` / custom
 *         clarification replies in `twitterClarifications`, compiles watches, and posts replies.
 */
import { and, eq } from "drizzle-orm";
import { runCheckForWatch } from "@/lib/check";
import { db } from "@/lib/db";
import { twitterClarifications } from "@/lib/db/schema";
import {
  assembleTweetContext,
  buildTweetUrl,
  isTwitterReadConfigured,
  isTwitterWriteConfigured,
  postTweetReply,
  searchRecentTweets,
  type TwitterTweetNode,
} from "@/lib/twitter/client";
import {
  createClearedWatchForTwitterUser,
  formatClarificationCapReplyText,
  ingestTweetAsWatch,
  isAffirmativeClarificationReply,
  isAutomatedBotReplyTweet,
  MAX_TWITTER_CLARIFY_TURNS,
  stripLeadingMentions,
} from "@/lib/twitter/ingest";
import { normalizeTwitterHandle } from "@/lib/twitter/users";
import { getWatchBySourceTweetId } from "@/lib/watches";

export interface MentionProcessResult {
  tweetId: string;
  authorHandle: string;
  action:
    | "already_processed"
    | "skipped_self"
    | "skipped_no_intent"
    | "clarification_sent"
    | "clarification_capped"
    | "quota_reached"
    | "watch_created";
  watchId?: string;
  replyTweetId?: string;
}

/**
 * @notice Check if a tweet has already been handled as a watch or clarification trigger.
 */
async function hasProcessedMentionTweet(tweetId: string): Promise<boolean> {
  const [existingWatch, existingClarify] = await Promise.all([
    getWatchBySourceTweetId(tweetId),
    db
      .select({ id: twitterClarifications.id })
      .from(twitterClarifications)
      .where(eq(twitterClarifications.triggerTweetId, tweetId))
      .limit(1),
  ]);
  return Boolean(existingWatch || existingClarify[0]);
}

/**
 * @notice Process a single `@PhraseAlert` mention or reply to a clarification tweet.
 */
export async function processSingleMention(
  mention: TwitterTweetNode,
  options: { postReplies?: boolean } = {},
): Promise<MentionProcessResult> {
  const postReplies =
    options.postReplies !== false && isTwitterWriteConfigured();
  const authorHandle = normalizeTwitterHandle(mention.authorHandle);
  if (
    authorHandle === "phrasealert" &&
    isAutomatedBotReplyTweet(mention.text)
  ) {
    return {
      tweetId: mention.id,
      authorHandle,
      action: "skipped_self",
    };
  }

  if (await hasProcessedMentionTweet(mention.id)) {
    return {
      tweetId: mention.id,
      authorHandle,
      action: "already_processed",
    };
  }

  // 1. Check if this mention is a direct reply to an active clarification tweet from @PhraseAlert
  if (mention.inReplyToTweetId) {
    const clarifyRows = await db
      .select()
      .from(twitterClarifications)
      .where(
        and(
          eq(twitterClarifications.botReplyTweetId, mention.inReplyToTweetId),
          eq(twitterClarifications.status, "awaiting_user"),
        ),
      )
      .limit(1);

    const activeClarification = clarifyRows[0];
    if (activeClarification) {
      // Did the user reply "yes" / confirm?
      if (isAffirmativeClarificationReply(mention.text)) {
        const outcome = await createClearedWatchForTwitterUser({
          twitterId: mention.authorId,
          twitterHandle: authorHandle,
          twitterName: mention.authorName,
          sourceTweetId: mention.id,
          sourceTweetUrl: buildTweetUrl(authorHandle, mention.id),
          phrase: activeClarification.proposedPhrase,
          runInitialCheck: false,
        });

        await db
          .update(twitterClarifications)
          .set({
            status: "resolved",
            resolvedWatchId:
              outcome.status === "created" ? outcome.watch.id : null,
            updatedAt: new Date(),
          })
          .where(eq(twitterClarifications.id, activeClarification.id));

        let replyTweetId: string | undefined;
        if (
          postReplies &&
          (outcome.status === "created" || outcome.status === "quota_reached")
        ) {
          const posted = await postTweetReply({
            inReplyToTweetId: mention.id,
            text: outcome.replyText,
          });
          replyTweetId = posted.id;
        }

        if (outcome.status === "created" && !outcome.alreadyExisted) {
          try {
            await runCheckForWatch(outcome.watch);
          } catch (err) {
            console.warn(
              "[twitter-mentions] initial check failed (non-fatal)",
              {
                watchId: outcome.watch.id,
                err,
              },
            );
          }
        }

        return {
          tweetId: mention.id,
          authorHandle,
          action:
            outcome.status === "quota_reached"
              ? "quota_reached"
              : "watch_created",
          watchId: outcome.status === "created" ? outcome.watch.id : undefined,
          replyTweetId,
        };
      }

      // User replied with a custom rewrite instead of "yes"
      const cleanedCustom = stripLeadingMentions(mention.text);
      const nextTrail = [
        ...(activeClarification.trail ?? []),
        activeClarification.proposedPhrase,
      ];
      const nextTurn = activeClarification.turnCount + 1;

      const outcome = await ingestTweetAsWatch({
        twitterId: mention.authorId,
        twitterHandle: authorHandle,
        twitterName: mention.authorName,
        sourceTweetId: mention.id,
        sourceTweetUrl: buildTweetUrl(authorHandle, mention.id),
        threadContext: activeClarification.threadContext,
        clarificationTrail: nextTrail,
        latestUserReply: cleanedCustom,
        runInitialCheck: false,
      });

      if (outcome.status === "created" || outcome.status === "quota_reached") {
        await db
          .update(twitterClarifications)
          .set({
            status: "resolved",
            resolvedWatchId:
              outcome.status === "created" ? outcome.watch.id : null,
            updatedAt: new Date(),
          })
          .where(eq(twitterClarifications.id, activeClarification.id));

        let replyTweetId: string | undefined;
        if (postReplies) {
          const posted = await postTweetReply({
            inReplyToTweetId: mention.id,
            text: outcome.replyText,
          });
          replyTweetId = posted.id;
        }

        if (outcome.status === "created" && !outcome.alreadyExisted) {
          try {
            await runCheckForWatch(outcome.watch);
          } catch (err) {
            console.warn(
              "[twitter-mentions] initial check failed (non-fatal)",
              {
                watchId: outcome.watch.id,
                err,
              },
            );
          }
        }

        return {
          tweetId: mention.id,
          authorHandle,
          action:
            outcome.status === "quota_reached"
              ? "quota_reached"
              : "watch_created",
          watchId: outcome.status === "created" ? outcome.watch.id : undefined,
          replyTweetId,
        };
      }

      // Still vague — check if we hit the 2-round clarification cap
      await db
        .update(twitterClarifications)
        .set({
          status: "expired",
          updatedAt: new Date(),
        })
        .where(eq(twitterClarifications.id, activeClarification.id));

      if (
        nextTurn > MAX_TWITTER_CLARIFY_TURNS ||
        outcome.status === "skipped_no_intent"
      ) {
        let replyTweetId: string | undefined;
        if (postReplies) {
          const capText = formatClarificationCapReplyText({
            authorHandle,
            lastPhrase: cleanedCustom || activeClarification.proposedPhrase,
          });
          const posted = await postTweetReply({
            inReplyToTweetId: mention.id,
            text: capText,
          });
          replyTweetId = posted.id;
        }
        return {
          tweetId: mention.id,
          authorHandle,
          action: "clarification_capped",
          replyTweetId,
        };
      }

      // Send round 2 clarification
      let replyTweetId = `dryrun_${mention.id}`;
      if (postReplies) {
        const posted = await postTweetReply({
          inReplyToTweetId: mention.id,
          text: outcome.replyText,
        });
        replyTweetId = posted.id;
      }

      await db.insert(twitterClarifications).values({
        id: crypto.randomUUID(),
        conversationId: activeClarification.conversationId,
        triggerTweetId: mention.id,
        botReplyTweetId: replyTweetId,
        userTwitterId: mention.authorId,
        userTwitterHandle: authorHandle,
        rootTweetId: activeClarification.rootTweetId,
        rootTweetUrl: activeClarification.rootTweetUrl,
        threadContext: activeClarification.threadContext,
        proposedPhrase: outcome.proposedPhrase,
        trail: nextTrail,
        turnCount: nextTurn,
        status: "awaiting_user",
      });

      return {
        tweetId: mention.id,
        authorHandle,
        action: "clarification_sent",
        replyTweetId,
      };
    }
  }

  // 2. Fresh @PhraseAlert mention: assemble full thread + parent + quoted tweet context
  const assembled = await assembleTweetContext(mention.id);
  const threadContext = assembled
    ? assembled.formattedContext
    : `CURRENT TWEET by @${authorHandle}: "${mention.text}"`;
  const rootTweet = assembled?.rootTweet ?? mention;

  const outcome = await ingestTweetAsWatch({
    twitterId: mention.authorId,
    twitterHandle: authorHandle,
    twitterName: mention.authorName,
    sourceTweetId: mention.id,
    sourceTweetUrl: buildTweetUrl(authorHandle, mention.id),
    threadContext,
    runInitialCheck: false,
  });

  if (outcome.status === "skipped_no_intent") {
    return {
      tweetId: mention.id,
      authorHandle,
      action: "skipped_no_intent",
    };
  }

  if (outcome.status === "needs_clarification") {
    let replyTweetId = `dryrun_${mention.id}`;
    if (postReplies) {
      const posted = await postTweetReply({
        inReplyToTweetId: mention.id,
        text: outcome.replyText,
      });
      replyTweetId = posted.id;
    }

    await db.insert(twitterClarifications).values({
      id: crypto.randomUUID(),
      conversationId: mention.conversationId,
      triggerTweetId: mention.id,
      botReplyTweetId: replyTweetId,
      userTwitterId: mention.authorId,
      userTwitterHandle: authorHandle,
      rootTweetId: rootTweet.id,
      rootTweetUrl: buildTweetUrl(rootTweet.authorHandle, rootTweet.id),
      threadContext,
      proposedPhrase: outcome.proposedPhrase,
      trail: [outcome.synthesizedPhrase],
      turnCount: 1,
      status: "awaiting_user",
    });

    return {
      tweetId: mention.id,
      authorHandle,
      action: "clarification_sent",
      replyTweetId,
    };
  }

  let replyTweetId: string | undefined;
  const shouldPost =
    postReplies &&
    (outcome.status === "quota_reached" || !outcome.alreadyExisted);
  if (shouldPost) {
    const posted = await postTweetReply({
      inReplyToTweetId: mention.id,
      text: outcome.replyText,
    });
    replyTweetId = posted.id;
  }

  if (outcome.status === "created" && !outcome.alreadyExisted) {
    try {
      await runCheckForWatch(outcome.watch);
    } catch (err) {
      console.warn("[twitter-mentions] initial check failed (non-fatal)", {
        watchId: outcome.watch.id,
        err,
      });
    }
  }

  return {
    tweetId: mention.id,
    authorHandle,
    action:
      outcome.status === "quota_reached" ? "quota_reached" : "watch_created",
    watchId: outcome.status === "created" ? outcome.watch.id : undefined,
    replyTweetId,
  };
}

/**
 * @notice Poll recent `@PhraseAlert` mentions and replies to awaiting clarification tweets on X.
 */
export async function pollAndProcessMentions(): Promise<{
  configured: boolean;
  processed: MentionProcessResult[];
}> {
  if (!isTwitterReadConfigured()) {
    return { configured: false, processed: [] };
  }

  // Also include `in_reply_to_tweet_id:<botReplyTweetId>` for any awaiting clarifications
  // so replies from @PhraseAlert itself (where X omits @PhraseAlert from the reply text) are found.
  const awaitingRows = await db
    .select({ botReplyTweetId: twitterClarifications.botReplyTweetId })
    .from(twitterClarifications)
    .where(eq(twitterClarifications.status, "awaiting_user"))
    .limit(10);

  const replyClauses = awaitingRows
    .map((r) => r.botReplyTweetId)
    .filter((id) => /^\d+$/.test(id))
    .map((id) => `in_reply_to_tweet_id:${id}`);

  const searchTerms = ["@PhraseAlert", "to:PhraseAlert", ...replyClauses].join(
    " OR ",
  );

  const mentions = await searchRecentTweets(`(${searchTerms}) -is:retweet`, 25);
  const results: MentionProcessResult[] = [];

  for (const mention of mentions) {
    try {
      const res = await processSingleMention(mention);
      results.push(res);
    } catch (err) {
      console.error("[twitter-mentions] failed to process mention", {
        tweetId: mention.id,
        err,
      });
    }
  }

  return {
    configured: true,
    processed: results,
  };
}
