/**
 * @title Reddit trigger notification delivery
 * @notice Replies on the originating Reddit comment when the event comes true.
 * @dev Comment first, private message when the thread is locked or archived.
 */
import { getPublicAppUrl } from "@/lib/billing/stripe";
import { softTruncate, type WatchFindings } from "@/lib/findings";
import {
  deliverRedditReply,
  isRedditWriteConfigured,
} from "@/lib/reddit/client";
import { normalizeRedditUsername } from "@/lib/reddit/format";
import { sharePath } from "@/lib/share";

/**
 * @notice Format the Reddit reply posted when a comment-originated alert triggers.
 */
export function formatWatchTriggeredRedditReply(params: {
  redditUsername?: string | null;
  shareToken?: string | null;
  findings: WatchFindings;
  appUrl?: string;
}): string {
  const baseUrl = params.appUrl ?? getPublicAppUrl();
  const link = params.shareToken
    ? `${baseUrl}${sharePath(params.shareToken)}`
    : `${baseUrl}/watches/${params.findings.watchId}`;

  const mention = params.redditUsername
    ? `u/${normalizeRedditUsername(params.redditUsername)} `
    : "";
  const topDomain = params.findings.sources[0]?.domain;
  const sourceTag = topDomain ? ` (${topDomain})` : "";
  const summary = softTruncate(params.findings.summary, 500);

  return `${mention}Alert triggered${sourceTag}: ${summary}\n\n${link}`;
}

/**
 * @notice Notify on Reddit when a watch with `sourceRedditCommentId` triggers.
 * @dev Missing write credentials are a skip, not a thrown error.
 */
export async function sendWatchTriggeredRedditReply(params: {
  sourceRedditCommentId: string;
  redditUsername?: string | null;
  shareToken?: string | null;
  findings: WatchFindings;
}): Promise<void> {
  if (!isRedditWriteConfigured()) {
    console.warn(
      "[notify] Reddit write credentials missing; skip watch triggered reply",
      {
        watchId: params.findings.watchId,
        sourceRedditCommentId: params.sourceRedditCommentId,
      },
    );
    return;
  }

  const text = formatWatchTriggeredRedditReply({
    redditUsername: params.redditUsername,
    shareToken: params.shareToken,
    findings: params.findings,
  });

  await deliverRedditReply({
    parentFullname: params.sourceRedditCommentId,
    toUsername: params.redditUsername
      ? normalizeRedditUsername(params.redditUsername)
      : "",
    text,
  });
}
