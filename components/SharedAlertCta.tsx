/**
 * @title SharedAlertCta
 * @notice Conversion banner on public share pages: view freely, notify after copy.
 */
import Link from "next/link";
import { CopySharedAlertButton } from "@/components/CopySharedAlertButton";
import { loginToShareHref } from "@/lib/share";
import type { WatchStatus } from "@/lib/watch-filter";

export function SharedAlertCta({
  signedIn,
  isOwner,
  alreadyCopied,
  status,
  shareToken,
  manageHref,
  sourceTwitterHandle,
  sourceTweetUrl,
  sourceRedditUsername,
  sourceRedditUrl,
}: {
  signedIn: boolean;
  isOwner: boolean;
  alreadyCopied: boolean;
  status: WatchStatus;
  shareToken: string;
  manageHref?: string;
  sourceTwitterHandle?: string | null;
  sourceTweetUrl?: string | null;
  sourceRedditUsername?: string | null;
  sourceRedditUrl?: string | null;
}) {
  if (isOwner) {
    return (
      <aside className="share-cta">
        <p className="share-cta-title">This is your alert</p>
        <p>
          Anyone with this link can see the findings and whether it has
          triggered. They are not notified unless they copy it to their own
          account.
        </p>
        {manageHref ? (
          <div className="share-cta-actions">
            <Link className="btn btn-primary btn-small" href={manageHref}>
              Manage alert
            </Link>
          </div>
        ) : null}
      </aside>
    );
  }

  if (alreadyCopied) {
    return (
      <aside className="share-cta">
        <p className="share-cta-title">This alert is on your account</p>
        <p>
          {status === "triggered"
            ? "It's on My alerts with the same findings. This event already came true, so there is no further notification."
            : "You'll get an email if it triggers, and a text on Plus or Max when a phone number is saved. Everyone watching this phrase shares one check, run on the fastest plan in the group. A watching copy counts toward your active alert limit."}
        </p>
        {manageHref ? (
          <div className="share-cta-actions">
            <Link className="btn btn-primary btn-small" href={manageHref}>
              Manage alert
            </Link>
          </div>
        ) : null}
      </aside>
    );
  }

  const triggered = status === "triggered";

  return (
    <aside className="share-cta">
      <p className="share-cta-title">
        {sourceRedditUsername
          ? `Created for u/${sourceRedditUsername} on Reddit`
          : sourceTwitterHandle
            ? `Created for @${sourceTwitterHandle} on X`
            : triggered
              ? "This phrase already came true"
              : "Viewing does not notify you"}
      </p>
      <p>
        {sourceRedditUsername
          ? `Sign in and connect Reddit to claim this alert as u/${sourceRedditUsername}, get email or SMS, or upgrade. Anyone else can also click through and copy it to get notified.`
          : sourceTwitterHandle
            ? triggered
              ? `This alert was created from a post by @${sourceTwitterHandle}. You can read the findings here. Claiming or copying it keeps it on your account and does not send a new notification for this past event.`
              : `Sign in with X, or connect @${sourceTwitterHandle} on Billing, to claim this alert. You'll get an email when it triggers, and a text on Plus or Max after you save a phone number. Anyone else can copy it too. A watching copy counts toward your active alert limit. Everyone watching this phrase shares one check, on the fastest plan in the group.`
            : triggered
              ? "You can read the findings here. Add the alert to your account to keep it on My alerts. You will not get a new notification for this past event."
              : "Copy this alert to your account to get an email when it triggers, and a text on Plus or Max when a phone number is saved. Everyone watching this phrase shares one check, run on the fastest plan in the group. A watching copy counts toward your active alert limit."}
      </p>
      <div className="share-cta-actions">
        {signedIn ? (
          <>
            <CopySharedAlertButton token={shareToken} status={status} />
            {sourceRedditUsername && (
              <Link
                className="btn btn-ghost btn-small"
                href={`/api/reddit/connect?returnTo=${encodeURIComponent(`/a/${shareToken}`)}`}
              >
                Claim as u/{sourceRedditUsername}
              </Link>
            )}
            {sourceTwitterHandle && (
              <Link
                className="btn btn-ghost btn-small"
                href={`/api/twitter/connect?returnTo=${encodeURIComponent(`/a/${shareToken}`)}`}
              >
                Claim as @{sourceTwitterHandle}
              </Link>
            )}
          </>
        ) : (
          <Link
            className="btn btn-primary btn-small"
            href={loginToShareHref(shareToken)}
          >
            {sourceRedditUsername
              ? `Sign in to claim as u/${sourceRedditUsername}`
              : sourceTwitterHandle
                ? `Sign in to claim or get notified`
                : triggered
                  ? "Sign in to add this alert"
                  : "Sign in to get notified"}
          </Link>
        )}
        {sourceRedditUrl ? (
          <a
            className="btn btn-ghost btn-small"
            href={sourceRedditUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            View on Reddit
          </a>
        ) : sourceTweetUrl ? (
          <a
            className="btn btn-ghost btn-small"
            href={sourceTweetUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            View post on X
          </a>
        ) : (
          <Link
            className="btn btn-ghost btn-small"
            href={signedIn ? "/watches/new" : "/"}
          >
            Write a different alert
          </Link>
        )}
      </div>
    </aside>
  );
}
