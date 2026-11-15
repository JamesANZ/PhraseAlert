"use client";

/**
 * @title TwitterConnectCard
 * @notice Lets signed-in users link their X (@handle) account to sync alerts created on X.
 */
import Link from "next/link";

export function TwitterConnectCard({
  twitterHandle,
  returnTo = "/billing",
  compact = false,
}: {
  twitterHandle: string | null;
  returnTo?: string;
  compact?: boolean;
}) {
  const connectHref = `/api/twitter/connect?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className={`sms-phone-form${compact ? " compact" : ""}`} id="twitter">
      <h3>{compact ? "X (Twitter)" : "X (Twitter) alert sync"}</h3>
      <p className="sms-phone-hint">
        {twitterHandle
          ? `Connected as @${twitterHandle}. Any alerts created for @${twitterHandle} on X automatically sync to your account.`
          : "Connect your X account to sync any alerts created from your posts or @PhraseAlert mentions into your dashboard."}
      </p>
      <div className="sms-phone-row">
        <Link
          className={`btn ${twitterHandle ? "btn-ghost" : "btn-primary"} btn-small`}
          href={connectHref}
        >
          {twitterHandle ? `Reconnect @${twitterHandle}` : "Connect X"}
        </Link>
      </div>
    </div>
  );
}
