/**
 * @title Trends
 * @notice Public daily board of suggested alerts from worldwide Google Trends.
 * @dev Reads the cached board only. Category and country views share that board.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { BellIcon } from "@/components/BellIcons";
import { readTrendBoard } from "@/lib/trends-cache";
import {
  resolveTrendView,
  trendCategories,
  trendCountries,
  visibleTrendGroups,
} from "@/lib/trends";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Trends | PhraseAlert",
  description:
    "Suggested alerts from what people are searching today, by category or by country.",
};

export default async function TrendsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; category?: string; country?: string }>;
}) {
  const params = await searchParams;
  const board = await readTrendBoard();
  const items = board?.items ?? [];
  const view = resolveTrendView(items, params);
  const groups = visibleTrendGroups(items, view);
  const categories = trendCategories(items);
  const countries = trendCountries(items);
  const updated = board
    ? new Date(board.fetchedAt).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      })
    : null;

  return (
    <main className="page-shell page-shell-app">
      <div className="app-page app-page-wide">
        <header className="app-page-head">
          <h1>
            <BellIcon size={24} ringing />
            Trends
          </h1>
          <p className="app-page-lede">
            {`Suggested alerts from what people are searching today. The same board for everyone${updated ? `, updated ${updated}` : ""}.`}
          </p>
        </header>

        {items.length === 0 ? (
          <p className="trend-empty">Today&apos;s trends are not ready yet.</p>
        ) : (
          <>
            <div className="trend-controls">
              <nav className="watch-keywords" aria-label="Trend view">
                <Link
                  href="/trends"
                  className={`watch-keyword-btn${view.mode === "category" ? " is-active" : ""}`}
                  aria-current={view.mode === "category" ? "page" : undefined}
                >
                  By category
                </Link>
                <Link
                  href={countryHref(countries[0]?.code)}
                  className={`watch-keyword-btn${view.mode === "country" ? " is-active" : ""}`}
                  aria-current={view.mode === "country" ? "page" : undefined}
                >
                  By country
                </Link>
              </nav>
              {view.mode === "category" ? (
                <nav className="watch-keywords" aria-label="Categories">
                  <Link
                    href="/trends"
                    className={`watch-keyword-btn${view.category === null ? " is-active" : ""}`}
                    aria-current={view.category === null ? "page" : undefined}
                  >
                    All
                  </Link>
                  {categories.map((category) => (
                    <Link
                      key={category}
                      href={`/trends?category=${encodeURIComponent(category)}`}
                      className={`watch-keyword-btn${view.category === category ? " is-active" : ""}`}
                      aria-current={
                        view.category === category ? "page" : undefined
                      }
                    >
                      {category}
                    </Link>
                  ))}
                </nav>
              ) : (
                <nav className="watch-keywords" aria-label="Countries">
                  {countries.map((country) => (
                    <Link
                      key={country.code}
                      href={countryHref(country.code)}
                      className={`watch-keyword-btn${view.countryCode === country.code ? " is-active" : ""}`}
                      aria-current={
                        view.countryCode === country.code ? "page" : undefined
                      }
                    >
                      {country.name}
                    </Link>
                  ))}
                </nav>
              )}
            </div>

            <div className="trend-groups">
              {groups.map((group) => (
                <section
                  key={group.category}
                  aria-labelledby={headingId(group.category)}
                >
                  <h2 id={headingId(group.category)} className="trend-category">
                    {group.category}
                  </h2>
                  <ul className="trend-list">
                    {group.items.map((item) => (
                      <li
                        key={`${item.countryCode}-${item.category}-${item.query}`}
                      >
                        <Link
                          href={`/watches/new?input=${encodeURIComponent(item.suggestion)}`}
                        >
                          <span className="trend-query">
                            {item.query}
                            {view.mode === "category" ? (
                              <span className="trend-country">
                                {item.countryName}
                              </span>
                            ) : null}
                          </span>
                          <span className="trend-suggestion">
                            <BellIcon size={13} />
                            {item.suggestion}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </>
        )}
      </div>
    </main>
  );
}

function countryHref(code: string | undefined): string {
  if (!code) return "/trends?view=country";
  return `/trends?view=country&country=${encodeURIComponent(code)}`;
}

function headingId(category: string): string {
  return `trend-${category.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}
