/**
 * @title Trending
 * @notice Public daily board of suggested alerts from news, social, and search lists.
 * @dev Reads the cached board only. Category and source views share that board.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { BellIcon } from "@/components/BellIcons";
import { DatabaseQuotaPage } from "@/components/DatabaseQuota";
import { TrendingImage } from "@/components/TrendingImage";
import { isDatabaseQuotaError } from "@/lib/db/quota";
import { readTrendBoard } from "@/lib/trends-cache";
import {
  TREND_SOURCE_KINDS,
  type TrendSourceKind,
} from "@/lib/trend-sources";
import {
  resolveTrendView,
  trendCardTitle,
  trendCategories,
  visibleTrendGroups,
  type TrendAlert,
} from "@/lib/trends";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Trending | PhraseAlert",
  description:
    "Suggested alerts from the day's biggest topics across news, Reddit, X, and the Chinese internet.",
};

const SOURCE_LABELS: Record<string, string> = {
  news: "News",
  reddit: "Reddit",
  x: "X",
  weibo: "Weibo",
  baidu: "Baidu",
  zhihu: "Zhihu",
  google: "Google",
};

export default async function TrendingPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; source?: string }>;
}) {
  const params = await searchParams;
  let board;
  try {
    board = await readTrendBoard();
  } catch (err) {
    if (isDatabaseQuotaError(err)) return <DatabaseQuotaPage />;
    throw err;
  }
  const items = board?.items ?? [];
  const source = parseSource(params.source);
  const view = resolveTrendView(items, { category: params.category });
  const scoped = items.filter((item) => matchesSource(item, source));
  const groups = visibleTrendGroups(scoped, view);
  const categories = trendCategories(items);
  const sources = presentSources(items);
  const updated = board
    ? new Date(board.fetchedAt).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      })
    : null;
  const missed = failureNote(board?.failures ?? []);

  return (
    <main className="page-shell page-shell-app">
      <div className="app-page app-page-wide trending-page">
        <header className="app-page-head">
          <h1>
            <BellIcon size={24} ringing />
            Trending
          </h1>
          <p className="app-page-lede">
            {`Today's news, written as future outcomes you can alert on. The same board for everyone${updated ? `, updated ${updated}` : ""}.`}
          </p>
          {missed ? <p className="trending-note">{missed}</p> : null}
        </header>

        {items.length === 0 ? (
          <p className="trending-empty">Today&apos;s trending alerts are not ready yet.</p>
        ) : (
          <>
            <div className="trending-filters">
              <nav className="watch-keywords" aria-label="Categories">
                <Link
                  href={filterHref(null, source)}
                  className={`watch-keyword-btn${view.category === null ? " is-active" : ""}`}
                  aria-current={view.category === null ? "page" : undefined}
                >
                  All topics
                </Link>
                {categories.map((category) => (
                  <Link
                    key={category}
                    href={filterHref(category, source)}
                    className={`watch-keyword-btn${view.category === category ? " is-active" : ""}`}
                    aria-current={view.category === category ? "page" : undefined}
                  >
                    {category}
                  </Link>
                ))}
              </nav>
              {sources.length > 1 ? (
                <nav className="watch-keywords" aria-label="Sources">
                  <Link
                    href={filterHref(view.category, null)}
                    className={`watch-keyword-btn${source === null ? " is-active" : ""}`}
                    aria-current={source === null ? "page" : undefined}
                  >
                    All sources
                  </Link>
                  {sources.map((kind) => (
                    <Link
                      key={kind}
                      href={filterHref(view.category, kind)}
                      className={`watch-keyword-btn${source === kind ? " is-active" : ""}`}
                      aria-current={source === kind ? "page" : undefined}
                    >
                      {SOURCE_LABELS[kind]}
                    </Link>
                  ))}
                </nav>
              ) : null}
            </div>

            {groups.length === 0 ? (
              <p className="trending-empty">Nothing in this filter today.</p>
            ) : (
              <div className="trending-groups">
                {groups.map((group) => (
                  <section
                    key={group.category}
                    aria-labelledby={headingId(group.category)}
                  >
                    <h2 id={headingId(group.category)} className="trending-category">
                      {group.category}
                    </h2>
                    <ol className="trending-list">
                      {group.items.map((item) => (
                        <li
                          key={`${item.countryCode}-${item.category}-${item.query}`}
                          className="trending-card"
                        >
                          <div className="trending-media">
                            <TrendingImage
                              src={item.imageUrl}
                              label={item.sources?.[0]?.label ?? item.category}
                              kind={item.sources?.[0]?.kind ?? "google"}
                            />
                            <span className="trending-place">{item.countryName}</span>
                          </div>
                          <div className="trending-body">
                            <h3>{trendCardTitle(item)}</h3>
                            <p className="trending-suggestion">{item.suggestion}</p>
                            <div className="trending-card-foot">
                              <ul className="trending-sources">
                                {(item.sources ?? []).map((entry) => (
                                  <li key={entry.kind}>
                                    {entry.url ? (
                                      <a
                                        href={entry.url}
                                        className={`trending-pill trending-pill-${entry.kind}`}
                                        target="_blank"
                                        rel="noreferrer"
                                      >
                                        {entry.label}
                                      </a>
                                    ) : (
                                      <span
                                        className={`trending-pill trending-pill-${entry.kind}`}
                                      >
                                        {entry.label}
                                      </span>
                                    )}
                                  </li>
                                ))}
                              </ul>
                              <Link
                                className="btn btn-primary trending-create"
                                href={`/watches/new?input=${encodeURIComponent(item.suggestion)}`}
                              >
                                Create alert
                              </Link>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}

function parseSource(value: string | undefined): TrendSourceKind | null {
  const requested = value?.trim().toLowerCase();
  return TREND_SOURCE_KINDS.find((kind) => kind === requested) ?? null;
}

function matchesSource(item: TrendAlert, source: TrendSourceKind | null): boolean {
  if (!source) return true;
  return (item.sources ?? []).some((entry) => entry.kind === source);
}

function presentSources(items: TrendAlert[]): TrendSourceKind[] {
  const present = new Set(
    items.flatMap((item) => (item.sources ?? []).map((entry) => entry.kind)),
  );
  return TREND_SOURCE_KINDS.filter((kind) => present.has(kind));
}

function filterHref(
  category: string | null,
  source: TrendSourceKind | null,
): string {
  const params = new URLSearchParams();
  if (category) params.set("category", category);
  if (source) params.set("source", source);
  const query = params.toString();
  return query ? `/trending?${query}` : "/trending";
}

function failureNote(failures: string[]): string | null {
  if (failures.length === 0) return null;
  const labels: string[] = [];
  const google: string[] = [];
  for (const failure of failures) {
    const label = SOURCE_LABELS[failure];
    if (label && failure !== "google") {
      if (!labels.includes(label)) labels.push(label);
      continue;
    }
    if (/^[A-Z]{2}$/.test(failure)) google.push(failure);
  }
  if (google.length > 0) {
    labels.push(google.length >= 8 ? "Google" : `Google (${google.join(", ")})`);
  }
  if (labels.length === 0) return null;
  return `Some lists did not update: ${labels.join(", ")}.`;
}

function headingId(category: string): string {
  return `trending-${category.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}
