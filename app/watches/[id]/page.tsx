/**
 * @title Alert detail / findings page
 * @notice Shows the same findings content that would be (or was) emailed on trigger.
 */
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ShareAlertButton } from "@/components/ShareAlertButton";
import { StarAlertControl } from "@/components/StarAlertButton";
import { WatchFindingsView } from "@/components/WatchFindingsView";
import { auth } from "@/lib/auth";
import { getWatchFindings } from "@/lib/checks";
import { initDb } from "@/lib/db";
import { normalizeCategory } from "@/lib/category";
import { watchStatusLabel } from "@/lib/watch-filter";
import { getWatch, markWatchViewed, ensureShareToken } from "@/lib/watches";
import { sharePath } from "@/lib/share";

export default async function WatchDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login?callbackUrl=/watches");
  }

  const { id } = await params;
  await initDb();
  const watch = await getWatch(id, session.user.id);
  if (!watch) notFound();

  const token = await ensureShareToken(watch.id, session.user.id);
  if (!token) notFound();

  const findings = await getWatchFindings(watch);
  await markWatchViewed(watch.id, session.user.id);

  return (
    <main className="page-shell page-shell-app">
      <div className="app-page app-page-wide">
        <div className="findings-nav">
          <Link className="findings-back" href="/watches">
            ← My alerts
          </Link>
        </div>

        <header className="app-page-head">
          <div className="findings-head-top">
            <h1 className="findings-watch-title">
              &quot;{watch.rawInput}&quot;
            </h1>
            <span className={`watch-status ${watch.status}`}>
              {watchStatusLabel(watch.status)}
            </span>
          </div>
          {watch.spec.clarified_statement ? (
            <p className="app-page-lede">{watch.spec.clarified_statement}</p>
          ) : null}
          {watch.spec.category ? (
            <p className="app-page-stat findings-category">
              {normalizeCategory(watch.spec.category)}
            </p>
          ) : null}
          <div className="app-page-actions">
            <StarAlertControl watchId={watch.id} starred={watch.starred} />
            <ShareAlertButton
              sharePath={sharePath(token)}
              rawInput={watch.rawInput}
            />
          </div>
        </header>

        {findings &&
        (watch.status === "triggered" || findings.sources.length > 0) ? (
          <WatchFindingsView findings={findings} />
        ) : (
          <div className="findings-empty">
            <p className="findings-empty-title">No findings yet</p>
            <p>
              {watch.status === "watching"
                ? "We're still watching the web for this phrase. New findings show up here and on My alerts. If it triggers, we'll email or text you too."
                : watch.status === "paused"
                  ? "This alert is paused. Resume it from My alerts to keep checking."
                  : "This alert is marked triggered, but no check evidence was stored."}
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
