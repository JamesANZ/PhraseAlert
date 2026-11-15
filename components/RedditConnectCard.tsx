"use client";

/**
 * @title RedditConnectCard
 * @notice Lets signed-in users link Reddit so shadow alerts from u/PhraseAlertBot sync into their account.
 */
import Link from "next/link";

export function RedditConnectCard({
  redditUsername,
  returnTo = "/billing",
  compact = false,
}: {
  redditUsername: string | null;
  returnTo?: string;
  compact?: boolean;
}) {
  const connectHref = `/api/reddit/connect?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className={`sms-phone-form${compact ? " compact" : ""}`} id="reddit">
      <h3>{compact ? "Reddit" : "Reddit alert sync"}</h3>
      <p className="sms-phone-hint">
        {redditUsername
          ? `Connected as u/${redditUsername}. Alerts created for u/${redditUsername} on Reddit sync to your account.`
          : "Connect Reddit to claim alerts created when you summon u/PhraseAlertBot and sync them into your dashboard."}
      </p>
      <div className="sms-phone-row">
        <Link
          className={`btn ${redditUsername ? "btn-ghost" : "btn-primary"} btn-small`}
          href={connectHref}
        >
          {redditUsername ? `Reconnect u/${redditUsername}` : "Connect Reddit"}
        </Link>
      </div>
    </div>
  );
}
