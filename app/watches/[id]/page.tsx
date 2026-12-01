/**
 * @title Alert detail / findings page
 * @notice Shows the same findings content that would be (or was) emailed on trigger.
 */
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BellIcon } from "@/components/BellIcons";
import { DatabaseQuotaPage } from "@/components/DatabaseQuota";
import { CheckNowButton } from "@/components/CheckNowButton";
import { ShareAlertButton } from "@/components/ShareAlertButton";
import { StarAlertControl } from "@/components/StarAlertButton";
import { MarketFindings } from "@/components/MarketFindings";
import { WatchFindingsView } from "@/components/WatchFindingsView";
import { WatchSourcesEditor } from "@/components/WatchSourcesEditor";
import { auth } from "@/lib/auth";
import { getWatchFindings } from "@/lib/checks";
import { searchMarketFindings } from "@/lib/markets";
import { initDb } from "@/lib/db";
import { isDatabaseQuotaError } from "@/lib/db/quota";
import { normalizeCategory } from "@/lib/category";
import { watchStatusLabel } from "@/lib/watch-filter";
import { getWatch, markWatchViewed, ensureShareToken } from "@/lib/watches";
import { sharePath } from "@/lib/share";

function formatMetaDate(iso: string | null): string | null {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return null;
  }
}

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
  try {
    return await renderWatchDetail(id, session.user.id);
  } catch (err) {
    if (isDatabaseQuotaError(err)) return <DatabaseQuotaPage />;
    throw err;
  }
}

async function renderWatchDetail(id: string, userId: string) {
  await initDb();
  const watch = await getWatch(id, userId);
  if (!watch) notFound();

  const token = await ensureShareToken(watch.id, userId);
  if (!token) notFound();

  const clarified = watch.spec.clarified_statement?.trim() ?? "";
  const [findings, markets] = await Promise.all([
    getWatchFindings(watch),
    searchMarketFindings(watch.rawInput, clarified),
  ]);
  await markWatchViewed(watch.id, userId);

  const createdLabel = formatMetaDate(watch.createdAt);
  const lastCheckedLabel = formatMetaDate(
    watch.spec.plan_state?.last_check_at ?? findings?.checkedAt ?? null,
  );
  const pageTarget = watch.spec.page_target ?? null;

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
          {clarified && clarified !== watch.rawInput.trim() ? (
            <p className="app-page-lede">{clarified}</p>
          ) : null}
          {pageTarget ? (
            <div className="watch-sources-bar">
              <span className="watch-sources-label">Watching page:</span>
              <div className="watch-sources-list">
                <a
                  href={pageTarget.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="source-pill is-path mono"
                >
                  {pageTarget.site_domain}
                  <span className="source-pill-badge">pinned page</span>
                </a>
              </div>
            </div>
          ) : null}
          <div className="app-page-stats">
            {watch.spec.category ? (
              <>
                <span className="app-page-stat findings-category">
                  {normalizeCategory(watch.spec.category)}
                </span>
                <span className="app-page-stat-sep" aria-hidden="true">
                  ·
                </span>
              </>
            ) : null}
            {createdLabel ? (
              <span className="app-page-stat">Created {createdLabel}</span>
            ) : null}
            {lastCheckedLabel ? (
              <>
                <span className="app-page-stat-sep" aria-hidden="true">
                  ·
                </span>
                <span className="app-page-stat">
                  Last checked {lastCheckedLabel}
                </span>
              </>
            ) : null}
          </div>
          <div className="app-page-actions">
            <StarAlertControl watchId={watch.id} starred={watch.starred} />
            <ShareAlertButton
              sharePath={sharePath(token)}
              rawInput={watch.rawInput}
            />
            {watch.status === "watching" && (
              <CheckNowButton watchId={watch.id} />
            )}
          </div>
          <WatchSourcesEditor
            watchId={watch.id}
            initialSources={watch.spec.allowed_sources ?? []}
          />
        </header>

        {findings &&
        (watch.status === "triggered" || findings.sources.length > 0) ? (
          <WatchFindingsView findings={findings} />
        ) : markets.length === 0 ? (
          <div className="findings-empty">
            <div className="findings-empty-icon" aria-hidden="true">
              <BellIcon size={20} ringing={watch.status === "watching"} />
              <span className="findings-radar-dot" />
            </div>
            <p className="findings-empty-title">
              {watch.status === "watching"
                ? "Checking for updates"
                : "No findings yet"}
            </p>
            <p>
              {watch.status === "watching"
                ? pageTarget
                  ? `We're watching ${pageTarget.site_domain} and new pages on that site for changes matching your phrase. New findings show up here and on My alerts. When it happens, we'll email you. Plus and Max can also text you, and Max can send a webhook.`
                  : "We're watching the web for this phrase. New findings show up here and on My alerts. When it happens, we'll email you. Plus and Max can also text you, and Max can send a webhook."
                : watch.status === "paused"
                  ? "This alert is paused. Resume it from My alerts to keep checking."
                  : "This alert is marked triggered, but no check evidence was stored."}
            </p>
          </div>
        ) : null}
        <MarketFindings markets={markets} />
      </div>
    </main>
  );
}
