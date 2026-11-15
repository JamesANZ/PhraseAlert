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
}: {
  signedIn: boolean;
  isOwner: boolean;
  alreadyCopied: boolean;
  status: WatchStatus;
  shareToken: string;
  manageHref?: string;
  sourceTwitterHandle?: string | null;
  sourceTweetUrl?: string | null;
}) {
  if (isOwner) {
    return (
      <aside className="share-cta">
        <p className="share-cta-title">This is your alert</p>
        <p>
          Anyone with this link can see the findings and whether it has
          triggered. They will not get email or SMS unless they copy it to their
          own account.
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
            : "You will get email or SMS if it triggers. PhraseAlert runs one search for everyone watching this phrase, and a watching copy counts toward your active alert limit."}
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
        {sourceTwitterHandle
          ? `Created for @${sourceTwitterHandle} on X`
          : triggered
            ? "This phrase already came true"
            : "Viewing does not notify you"}
      </p>
      <p>
        {sourceTwitterHandle
          ? `Sign in with X (or connect @${sourceTwitterHandle} on Billing) to claim and sync this alert, get email/SMS notifications, or unlock up to 100 alerts. Anyone else can also copy this alert onto their own account.`
          : triggered
            ? "You can read the findings here. Add the alert to your account to keep it on My alerts. You will not get a new notification for this past event."
            : "Copy this alert to your account to get email and SMS. PhraseAlert runs one search for everyone watching this phrase; a watching copy counts toward your active alert limit."}
      </p>
      <div className="share-cta-actions">
        {signedIn ? (
          <>
            <CopySharedAlertButton token={shareToken} status={status} />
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
            {sourceTwitterHandle
              ? `Sign in to claim or get notified`
              : triggered
                ? "Sign in to add this alert"
                : "Sign in to get notified"}
          </Link>
        )}
        {sourceTweetUrl ? (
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
