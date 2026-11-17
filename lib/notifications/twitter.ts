/**
 * @title X (Twitter) trigger notification delivery
 * @notice Replies to a watch's originating tweet (`sourceTweetId`) when the event comes true.
 * @dev Used for unclaimed X shadow accounts (and tweet-originating alerts) so users get notified
 *      directly on X even before creating an account on the website.
 */
import { eq } from "drizzle-orm";
import { getPublicAppUrl } from "@/lib/billing/stripe";
import { db } from "@/lib/db";
import { twitterCandidates } from "@/lib/db/schema";
import { softTruncate, type WatchFindings } from "@/lib/findings";
import { sharePath } from "@/lib/share";
import { isTwitterWriteConfigured, postTweetReply } from "@/lib/twitter/client";
import { normalizeTwitterHandle } from "@/lib/twitter/format";

/**
 * @notice Format the public X reply posted when a tweet-originated alert triggers.
 */
export function formatWatchTriggeredTweetReply(params: {
  twitterHandle?: string | null;
  shareToken?: string | null;
  findings: WatchFindings;
  appUrl?: string;
}): string {
  const baseUrl = params.appUrl ?? getPublicAppUrl();
  const link = params.shareToken
    ? `${baseUrl}${sharePath(params.shareToken)}`
    : `${baseUrl}/watches/${params.findings.watchId}`;

  const mention = params.twitterHandle
    ? `@${normalizeTwitterHandle(params.twitterHandle)} `
    : "";
  const topDomain = params.findings.sources[0]?.domain;
  const sourceTag = topDomain ? ` (${topDomain})` : "";
  const maxSummaryLen = Math.max(
    60,
    265 - mention.length - sourceTag.length - link.length,
  );
  const summary = softTruncate(params.findings.summary, maxSummaryLen);

  return `${mention}Alert triggered${sourceTag}: ${summary}\n\n${link}`.slice(
    0,
    280,
  );
}

/**
 * @notice Reply to the original tweet on X when a watch with `sourceTweetId` triggers.
 */
export async function sendWatchTriggeredTweetReply(params: {
  sourceTweetId: string;
  twitterHandle?: string | null;
  shareToken?: string | null;
  findings: WatchFindings;
}): Promise<void> {
  if (!isTwitterWriteConfigured()) {
    console.warn(
      "[notify] X write credentials missing; skip watch triggered tweet reply",
      {
        watchId: params.findings.watchId,
        sourceTweetId: params.sourceTweetId,
      },
    );
    return;
  }

  const announcement = await db
    .select({ replyTweetId: twitterCandidates.replyTweetId })
    .from(twitterCandidates)
    .where(eq(twitterCandidates.tweetId, params.sourceTweetId))
    .limit(1);
  const announcementTweetId = announcement[0]?.replyTweetId ?? null;

  const text = formatWatchTriggeredTweetReply({
    twitterHandle: announcementTweetId ? null : params.twitterHandle,
    shareToken: params.shareToken,
    findings: params.findings,
  });

  await postTweetReply({
    inReplyToTweetId: announcementTweetId ?? params.sourceTweetId,
    text,
  });
}
