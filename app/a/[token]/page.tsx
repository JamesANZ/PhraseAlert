/**
 * @title Public shared alert page
 * @notice Anyone with the unlisted link can see findings and trigger status.
 * @dev No check-now on this page. Signed-in visitors can copy the alert onto
 *      their account to get email/SMS; copies share one search with the original.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DatabaseQuotaPage } from "@/components/DatabaseQuota";
import { MarketFindings } from "@/components/MarketFindings";
import { SharedAlertCta } from "@/components/SharedAlertCta";
import { WatchFindingsView } from "@/components/WatchFindingsView";
import { auth } from "@/lib/auth";
import { getPublicAppUrl } from "@/lib/billing/stripe";
import { getWatchFindings } from "@/lib/checks";
import { searchMarketFindings } from "@/lib/markets";
import { initDb } from "@/lib/db";
import { isDatabaseQuotaError } from "@/lib/db/quota";
import {
  extractShareToken,
  sharedAlertDescription,
  sharePath,
  toPublicWatch,
} from "@/lib/share";
import { searchGroupIdOf } from "@/lib/search-group";
import { hasSourcePath } from "@/lib/source-restriction";
import { watchStatusLabel } from "@/lib/watch-filter";
import { getUserWatchInSearchGroup, getWatchByShareToken } from "@/lib/watches";

export const dynamic = "force-dynamic";

const noIndex = { index: false, follow: false };

function formatDate(iso: string | null): string | null {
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

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const shareToken = extractShareToken(token);
  if (!shareToken) {
    return { title: "Alert not found | PhraseAlert", robots: noIndex };
  }

  try {
    await initDb();
    const watch = await getWatchByShareToken(shareToken);
    if (!watch) {
      return { title: "Alert not found | PhraseAlert", robots: noIndex };
    }

    const view = toPublicWatch(watch);
    const title = `PhraseAlert: "${view.rawInput}"`;
    const description = sharedAlertDescription(view);
    const url = `${getPublicAppUrl()}${sharePath(shareToken)}`;

    return {
      title,
      description,
      robots: noIndex,
      openGraph: {
        title,
        description,
        url,
        siteName: "PhraseAlert",
        type: "website",
      },
      twitter: {
        card: "summary_large_image",
        title,
        description,
      },
    };
  } catch (err) {
    if (!isDatabaseQuotaError(err)) throw err;
    return { title: "Alerts offline | PhraseAlert", robots: noIndex };
  }
}

export default async function SharedAlertPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!extractShareToken(token)) notFound();

  try {
    return await renderSharedAlert(token);
  } catch (err) {
    if (isDatabaseQuotaError(err)) return <DatabaseQuotaPage />;
    throw err;
  }
}

async function renderSharedAlert(token: string) {
  const session = await auth();
  await initDb();
  const watch = await getWatchByShareToken(token);
  if (!watch) notFound();

  const view = toPublicWatch(watch);
  const [findings, markets] = await Promise.all([
    getWatchFindings(watch),
    searchMarketFindings(watch.rawInput, view.clarifiedStatement),
  ]);
  const isOwner = session?.user?.id === watch.userId;
  const existingCopy =
    session?.user?.id && !isOwner
      ? await getUserWatchInSearchGroup(session.user.id, searchGroupIdOf(watch))
      : null;
  const updatedLabel = formatDate(view.lastActivityAt ?? view.createdAt);

  return (
    <main className="page-shell page-shell-app">
      <div className="app-page app-page-wide">
        <header className="app-page-head">
          <p className="share-kicker">Shared alert</p>
          <div className="findings-head-top">
            <h1 className="findings-watch-title">
              &quot;{view.rawInput}&quot;
            </h1>
            <span className={`watch-status ${view.status}`}>
              {watchStatusLabel(view.status)}
            </span>
          </div>
          {view.clarifiedStatement &&
          view.clarifiedStatement !== view.rawInput ? (
            <p className="app-page-lede">{view.clarifiedStatement}</p>
          ) : null}
          <div className="app-page-stats">
            {view.category ? (
              <span className="app-page-stat findings-category">
                {view.category}
              </span>
            ) : null}
            {view.category ? (
              <span className="app-page-stat-sep" aria-hidden="true">
                ·
              </span>
            ) : null}
            <span className="app-page-stat">
              {view.status === "triggered" && view.triggeredAt
                ? `Triggered ${formatDate(view.triggeredAt)}`
                : updatedLabel
                  ? `Updated ${updatedLabel}`
                  : "Shared PhraseAlert"}
            </span>
          </div>
          {view.pageTargetSite ? (
            <div className="watch-sources-bar">
              <span className="watch-sources-label">Watching page:</span>
              <div className="watch-sources-list">
                <span className="source-pill source-pill-readonly is-path mono">
                  {view.pageTargetSite}
                  <span className="source-pill-badge">pinned page</span>
                </span>
              </div>
            </div>
          ) : null}
          {view.allowedSources && view.allowedSources.length > 0 ? (
            <div className="watch-sources-bar">
              <span className="watch-sources-label">Sources:</span>
              <div className="watch-sources-list">
                {view.allowedSources.map((stem) => (
                  <span
                    key={stem}
                    className={`source-pill source-pill-readonly mono${hasSourcePath(stem) ? " is-path" : ""}`}
                  >
                    {stem}
                    {hasSourcePath(stem) ? (
                      <span className="source-pill-badge">path only</span>
                    ) : null}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </header>

        <SharedAlertCta
          signedIn={Boolean(session?.user)}
          isOwner={isOwner}
          alreadyCopied={Boolean(existingCopy)}
          status={view.status}
          shareToken={watch.shareToken ?? token}
          sourceTwitterHandle={view.sourceTwitterHandle ?? null}
          sourceTweetUrl={view.sourceTweetUrl ?? null}
          manageHref={
            isOwner
              ? `/watches/${watch.id}`
              : existingCopy
                ? `/watches/${existingCopy.id}`
                : undefined
          }
        />

        {findings &&
        (view.status === "triggered" || findings.sources.length > 0) ? (
          <WatchFindingsView findings={findings} />
        ) : markets.length === 0 ? (
          <div className="findings-empty">
            <p className="findings-empty-title">No findings yet</p>
            <p>
              {view.status === "watching"
                ? view.pageTargetSite
                  ? `This alert is watching ${view.pageTargetSite} and its linked page for changes. Refresh this page later to see new findings. Sign in and copy it to your account if you want email or SMS when it triggers.`
                  : "This alert is still watching the web. Refresh this page later to see new findings. Sign in and copy it to your account if you want email or SMS when it triggers."
                : view.status === "paused"
                  ? "This shared alert is paused. Findings from the last check will show here if any were stored."
                  : "This alert is marked triggered, but no check evidence was stored."}
            </p>
          </div>
        ) : null}
        <MarketFindings markets={markets} />
      </div>
    </main>
  );
}
