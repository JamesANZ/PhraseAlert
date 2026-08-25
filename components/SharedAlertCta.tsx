/**
 * @title SharedAlertCta
 * @notice Conversion banner on public share pages: view freely, notify only after sign-up + create.
 */
import Link from "next/link";
import { createAlertHref, loginToCreateHref } from "@/lib/share";
import type { WatchStatus } from "@/lib/watch-filter";

export function SharedAlertCta({
  signedIn,
  isOwner,
  status,
  rawInput,
  manageHref,
}: {
  signedIn: boolean;
  isOwner: boolean;
  status: WatchStatus;
  rawInput: string;
  manageHref?: string;
}) {
  if (isOwner) {
    return (
      <aside className="share-cta">
        <p className="share-cta-title">This is your alert</p>
        <p>
          Anyone with this link can see the findings and whether it has
          triggered. They will not get email or SMS — only you do.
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

  const createHref = createAlertHref(rawInput);
  const notifyHref = signedIn ? createHref : loginToCreateHref(rawInput);
  const triggered = status === "triggered";

  return (
    <aside className="share-cta">
      <p className="share-cta-title">
        {triggered
          ? "This phrase already came true"
          : "Viewing does not notify you"}
      </p>
      <p>
        {triggered
          ? "You can read the findings here, but you will not get email or SMS unless you sign up and create your own alert for the next event you care about."
          : "Anyone with this link can check the latest findings. Email and SMS only go to people who sign up and create the alert themselves."}
      </p>
      <div className="share-cta-actions">
        <Link className="btn btn-primary btn-small" href={notifyHref}>
          {signedIn ? "Create this alert" : "Sign in to get notified"}
        </Link>
        <Link
          className="btn btn-ghost btn-small"
          href={signedIn ? "/watches/new" : "/"}
        >
          Write a different alert
        </Link>
      </div>
    </aside>
  );
}
