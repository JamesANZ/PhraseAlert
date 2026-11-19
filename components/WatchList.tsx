"use client";

/**
 * @title WatchList
 * @notice Dashboard list of saved watches with search, keyword filter, added-date sort, grouping, pause, resume, delete.
 * @dev Client component; mutates via /api/watch/[id] PATCH/DELETE and POST /api/watch/read-all. Filters by active, inactive (paused), findings (coverage that did not fire), or triggered, plus category keyword. Search results sort by when the alert was added. Unread findings pin to the top.
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BellIcon } from "@/components/BellIcons";
import { ShareAlertButton } from "@/components/ShareAlertButton";
import { StarAlertControl } from "@/components/StarAlertButton";
import {
  categoryHeadingId,
  groupWatchesByCategory,
  listWatchKeywords,
  normalizeCategory,
  watchMatchesKeyword,
  watchMatchesQuery,
} from "@/lib/category";
import { hasSourcePath } from "@/lib/source-restriction";
import {
  initialWatchFilter,
  isActiveWatch,
  isFindingsWatch,
  isInactiveWatch,
  isTriggeredWatch,
  watchFilterLabel,
  watchHasFindings,
  watchStatusLabel,
  type WatchFilter,
} from "@/lib/watch-filter";
import {
  groupWatchesForDashboard,
  isWatchUnread,
  type WatchAddedSort,
} from "@/lib/watch-unread";

export interface WatchListItem {
  id: string;
  rawInput: string;
  clarifiedStatement: string;
  status: "watching" | "triggered" | "paused";
  createdAt: string;
  triggeredAt: string | null;
  lastActivityAt: string | null;
  lastViewedAt: string | null;
  category?: string | null;
  allowedSources?: string[] | null;
  pageTargetSite?: string | null;
  sharePath: string;
  starred: boolean;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function watchDateLabel(watch: WatchListItem): string {
  if (watch.status === "triggered" && watch.triggeredAt) {
    return `Triggered ${formatDate(watch.triggeredAt)}`;
  }
  if (watchHasFindings(watch) && watch.lastActivityAt) {
    return `Updated ${formatDate(watch.lastActivityAt)}`;
  }
  return `Since ${formatDate(watch.createdAt)}`;
}

function watchFilterEmptyCopy(filter: WatchFilter): {
  title: string;
  body: string;
} {
  if (filter === "active") {
    return {
      title: "No active alerts",
      body: "Paused alerts move to Inactive. Create a new alert to keep watching.",
    };
  }
  if (filter === "inactive") {
    return {
      title: "No paused alerts",
      body: "Pause an active alert to stop checking it without deleting it.",
    };
  }
  if (filter === "findings") {
    return {
      title: "No findings yet",
      body: "When a check finds relevant coverage that does not fire the alert, it shows up here. Triggered alerts stay in Triggered.",
    };
  }
  if (filter === "starred") {
    return {
      title: "No starred alerts",
      body: "Star an alert to keep the ones you care about most easy to find.",
    };
  }
  return {
    title: "No triggered alerts yet",
    body: "When an active alert fires, it will show up here with findings.",
  };
}

export function WatchList({ watches }: { watches: WatchListItem[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState(() => initialWatchFilter(watches));
  const [query, setQuery] = useState("");
  const [addedSort, setAddedSort] = useState<WatchAddedSort>("newest");
  const [keyword, setKeyword] = useState<string | null>(null);
  const [markingRead, setMarkingRead] = useState(false);
  const [starredById, setStarredById] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    id: string;
    kind: "pause" | "resume" | "delete";
  } | null>(null);
  const [actionError, setActionError] = useState<{
    message: string;
    upgradeUrl?: string;
  } | null>(null);

  const listedWatches = useMemo(
    () =>
      watches.map((watch) =>
        Object.hasOwn(starredById, watch.id)
          ? { ...watch, starred: starredById[watch.id]! }
          : watch,
      ),
    [watches, starredById],
  );

  const activeWatches = useMemo(
    () => listedWatches.filter(isActiveWatch),
    [listedWatches],
  );
  const inactiveWatches = useMemo(
    () => listedWatches.filter(isInactiveWatch),
    [listedWatches],
  );
  const triggeredWatches = useMemo(
    () => listedWatches.filter(isTriggeredWatch),
    [listedWatches],
  );
  const findingsWatches = useMemo(
    () => listedWatches.filter(isFindingsWatch),
    [listedWatches],
  );
  const starredWatches = useMemo(
    () => listedWatches.filter((watch) => watch.starred),
    [listedWatches],
  );
  const statusWatches =
    filter === "active"
      ? activeWatches
      : filter === "inactive"
        ? inactiveWatches
        : filter === "findings"
          ? findingsWatches
          : filter === "starred"
            ? starredWatches
            : triggeredWatches;
  const keywords = useMemo(
    () => listWatchKeywords(statusWatches),
    [statusWatches],
  );
  const keywordCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const watch of statusWatches) {
      const label = normalizeCategory(watch.category);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return counts;
  }, [statusWatches]);
  const selectedKeyword =
    keyword && keywords.includes(keyword) ? keyword : null;
  const visibleWatches = useMemo(
    () =>
      statusWatches.filter(
        (watch) =>
          watchMatchesKeyword(watch, selectedKeyword) &&
          watchMatchesQuery(watch, query),
      ),
    [statusWatches, selectedKeyword, query],
  );
  const groups = useMemo(
    () =>
      groupWatchesForDashboard(
        visibleWatches,
        groupWatchesByCategory,
        addedSort,
      ),
    [visibleWatches, addedSort],
  );
  const unreadActiveCount = useMemo(
    () => activeWatches.filter(isWatchUnread).length,
    [activeWatches],
  );
  const unreadInactiveCount = useMemo(
    () => inactiveWatches.filter(isWatchUnread).length,
    [inactiveWatches],
  );
  const unreadTriggeredCount = useMemo(
    () => triggeredWatches.filter(isWatchUnread).length,
    [triggeredWatches],
  );
  const unreadFindingsCount = useMemo(
    () => findingsWatches.filter(isWatchUnread).length,
    [findingsWatches],
  );
  const unreadStarredCount = useMemo(
    () => starredWatches.filter(isWatchUnread).length,
    [starredWatches],
  );
  const unreadTotal = useMemo(
    () => listedWatches.filter(isWatchUnread).length,
    [listedWatches],
  );
  const hasQuery = query.trim().length > 0;
  const emptyCopy = watchFilterEmptyCopy(filter);

  async function updateStatus(
    id: string,
    action: "pause" | "resume" | "delete",
  ) {
    setPendingAction({ id, kind: action });
    setActionError(null);
    try {
      const res = await fetch(`/api/watch/${id}`, {
        method: action === "delete" ? "DELETE" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: action === "delete" ? undefined : JSON.stringify({ action }),
      });

      if (!res.ok) {
        const data = (await res.json()) as {
          error?: string;
          upgradeUrl?: string;
        };
        setActionError({
          message: data.error ?? "Action failed",
          upgradeUrl: data.upgradeUrl,
        });
        return;
      }

      setConfirmDeleteId(null);
      router.refresh();
    } finally {
      setPendingAction(null);
    }
  }

  async function markAllRead() {
    if (markingRead || unreadTotal === 0) return;
    setMarkingRead(true);
    setActionError(null);
    try {
      const res = await fetch("/api/watch/read-all", { method: "POST" });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setActionError({
          message: data.error ?? "Could not mark alerts as read",
        });
        return;
      }
      router.refresh();
    } finally {
      setMarkingRead(false);
    }
  }

  if (watches.length === 0) {
    return (
      <div className="empty-state">
        <div className="empty-state-bell" aria-hidden="true">
          <BellIcon size={26} ringing />
        </div>
        <p className="empty-state-title">No alerts yet</p>
        <p>
          Write the thing you&apos;re waiting for. We&apos;ll email you when it
          happens.
        </p>
        <Link className="btn btn-primary btn-small" href="/watches/new">
          <BellIcon size={15} ringing />
          Create your first alert
        </Link>
      </div>
    );
  }

  return (
    <div className="watch-list-wrap">
      {actionError && (
        <div className="error-banner" role="alert">
          <span>
            {actionError.message}
            {actionError.upgradeUrl ? (
              <>
                {" "}
                <Link href={actionError.upgradeUrl}>Upgrade your plan →</Link>
              </>
            ) : null}
          </span>
          <button
            type="button"
            className="error-banner-dismiss"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
          >
            ✕
          </button>
        </div>
      )}
      <div className="watch-list-toolbar">
        <div className="watch-filter" role="tablist" aria-label="Filter alerts">
          <button
            type="button"
            role="tab"
            aria-selected={filter === "active"}
            className={`watch-filter-btn${filter === "active" ? " is-active" : ""}`}
            onClick={() => setFilter("active")}
          >
            Active
            <span className="watch-filter-count">{activeWatches.length}</span>
            {unreadActiveCount > 0 ? (
              <span className="watch-unread-count">{unreadActiveCount}</span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "starred"}
            className={`watch-filter-btn${filter === "starred" ? " is-active" : ""}`}
            onClick={() => setFilter("starred")}
          >
            Starred
            <span className="watch-filter-count">{starredWatches.length}</span>
            {unreadStarredCount > 0 ? (
              <span className="watch-unread-count">{unreadStarredCount}</span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "inactive"}
            className={`watch-filter-btn${filter === "inactive" ? " is-active" : ""}`}
            onClick={() => setFilter("inactive")}
          >
            Inactive
            <span className="watch-filter-count">{inactiveWatches.length}</span>
            {unreadInactiveCount > 0 ? (
              <span className="watch-unread-count">{unreadInactiveCount}</span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "findings"}
            className={`watch-filter-btn${filter === "findings" ? " is-active" : ""}`}
            onClick={() => setFilter("findings")}
          >
            Findings
            <span className="watch-filter-count">{findingsWatches.length}</span>
            {unreadFindingsCount > 0 ? (
              <span className="watch-unread-count">{unreadFindingsCount}</span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "triggered"}
            className={`watch-filter-btn${filter === "triggered" ? " is-active" : ""}`}
            onClick={() => setFilter("triggered")}
          >
            Triggered
            <span className="watch-filter-count">
              {triggeredWatches.length}
            </span>
            {unreadTriggeredCount > 0 ? (
              <span className="watch-unread-count">{unreadTriggeredCount}</span>
            ) : null}
          </button>
        </div>

        <div className="watch-list-toolbar-end">
          {unreadTotal > 0 ? (
            <button
              type="button"
              className="btn btn-ghost btn-small"
              disabled={markingRead}
              onClick={() => void markAllRead()}
              aria-label="Mark all notifications as read"
            >
              {markingRead ? "Marking…" : "Mark all as read"}
            </button>
          ) : null}
          <label className="watch-sort">
            <span className="watch-sort-label">Sort</span>
            <select
              id="watch-added-sort"
              value={addedSort}
              onChange={(event) =>
                setAddedSort(
                  event.target.value === "oldest" ? "oldest" : "newest",
                )
              }
            >
              <option value="newest">Most recently added</option>
              <option value="oldest">Oldest first</option>
            </select>
          </label>
          <div className="watch-search">
            <label className="visually-hidden" htmlFor="watch-search">
              Search alerts
            </label>
            <svg
              className="watch-search-icon"
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <circle cx="7" cy="7" r="4.5" stroke="currentColor" />
              <path
                d="M10.5 10.5 14 14"
                stroke="currentColor"
                strokeLinecap="round"
              />
            </svg>
            <input
              id="watch-search"
              className="watch-search-input"
              type="search"
              placeholder="Search alerts"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              autoComplete="off"
            />
          </div>
        </div>
      </div>

      {keywords.length > 1 ? (
        <div
          className="watch-keywords"
          role="group"
          aria-label="Filter by keyword"
        >
          <button
            type="button"
            className={`watch-keyword-btn${selectedKeyword === null ? " is-active" : ""}`}
            aria-pressed={selectedKeyword === null}
            onClick={() => setKeyword(null)}
          >
            All
            <span className="watch-filter-count">{statusWatches.length}</span>
          </button>
          {keywords.map((label) => (
            <button
              key={label}
              type="button"
              className={`watch-keyword-btn${selectedKeyword === label ? " is-active" : ""}`}
              aria-pressed={selectedKeyword === label}
              onClick={() =>
                setKeyword((current) => (current === label ? null : label))
              }
            >
              {label}
              <span className="watch-filter-count">
                {keywordCounts.get(label) ?? 0}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {statusWatches.length === 0 ? (
        <div className="empty-state watch-filter-empty">
          <p className="empty-state-title">{emptyCopy.title}</p>
          <p>{emptyCopy.body}</p>
        </div>
      ) : visibleWatches.length === 0 ? (
        <div className="empty-state watch-filter-empty">
          <p className="empty-state-title">No matching alerts</p>
          <p>
            Nothing in {watchFilterLabel(filter)}
            {selectedKeyword ? ` / ${selectedKeyword}` : ""} matches
            {hasQuery ? ` "${query.trim()}".` : "."} Try another phrase or
            keyword.
          </p>
        </div>
      ) : (
        <div className="watch-groups">
          {groups.map((group) => (
            <section
              key={group.unread ? "new-findings" : group.category}
              className={`watch-group${group.unread ? " is-unread" : ""}`}
              aria-labelledby={categoryHeadingId(group.category)}
            >
              <header className="watch-group-head">
                <h2
                  id={categoryHeadingId(group.category)}
                  className="watch-group-title"
                >
                  {group.category}
                </h2>
                <span className="watch-group-count">
                  {group.watches.length}
                </span>
                {group.unread ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small watch-group-mark-read"
                    disabled={markingRead}
                    onClick={() => void markAllRead()}
                    aria-label="Mark all notifications as read"
                  >
                    {markingRead ? "Marking…" : "Mark all as read"}
                  </button>
                ) : null}
              </header>
              <div className="alert-panel watch-list">
                {group.watches.map((watch) => {
                  const unread = isWatchUnread(watch);
                  return (
                    <article
                      key={watch.id}
                      className={`alert-row${unread ? " is-unread" : ""}${watch.starred ? " is-starred" : ""}`}
                    >
                      <Link
                        href={`/watches/${watch.id}`}
                        className="alert-row-main"
                      >
                        <div className="alert-row-top">
                          <p className="alert-row-title">
                            {unread ? (
                              <span
                                className="alert-unread-dot"
                                aria-hidden="true"
                              />
                            ) : null}
                            &quot;{watch.rawInput}&quot;
                          </p>
                          <div className="alert-row-badges">
                            {unread ? (
                              <span className="watch-unread-badge">
                                <BellIcon size={11} ringing />
                                New
                              </span>
                            ) : null}
                            <span className={`watch-status ${watch.status}`}>
                              {watchStatusLabel(watch.status)}
                            </span>
                          </div>
                        </div>
                        {watch.clarifiedStatement &&
                        watch.clarifiedStatement.trim() !==
                          watch.rawInput.trim() ? (
                          <p className="alert-row-desc">
                            {watch.clarifiedStatement}
                          </p>
                        ) : null}
                        {watch.pageTargetSite ||
                        (watch.allowedSources &&
                          watch.allowedSources.length > 0) ? (
                          <div className="alert-row-sources">
                            {watch.pageTargetSite ? (
                              <span className="source-pill source-pill-readonly source-pill-sm is-path mono">
                                {watch.pageTargetSite}
                                <span className="source-pill-badge">
                                  pinned page
                                </span>
                              </span>
                            ) : null}
                            {(watch.allowedSources ?? []).map((stem) => (
                              <span
                                key={stem}
                                className={`source-pill source-pill-readonly source-pill-sm mono${hasSourcePath(stem) ? " is-path" : ""}`}
                              >
                                {stem}
                                {hasSourcePath(stem) ? (
                                  <span className="source-pill-badge">
                                    path only
                                  </span>
                                ) : null}
                              </span>
                            ))}
                          </div>
                        ) : null}
                        <span className="alert-row-date">
                          {watchDateLabel(watch)}
                          {unread
                            ? " · New findings"
                            : watchHasFindings(watch) ||
                                watch.status === "triggered"
                              ? " · View findings"
                              : ""}
                        </span>
                      </Link>
                      <div className="alert-row-foot">
                        <button
                          type="button"
                          className="alert-row-category"
                          onClick={() =>
                            setKeyword(normalizeCategory(watch.category))
                          }
                        >
                          {normalizeCategory(watch.category)}
                        </button>
                        <div className="alert-row-actions">
                          <StarAlertControl
                            watchId={watch.id}
                            starred={watch.starred}
                            onStarredChange={(starred) =>
                              setStarredById((current) => ({
                                ...current,
                                [watch.id]: starred,
                              }))
                            }
                          />
                          {watch.sharePath ? (
                            <ShareAlertButton
                              sharePath={watch.sharePath}
                              rawInput={watch.rawInput}
                            />
                          ) : null}
                          {watch.status === "paused" ? (
                            <button
                              className="btn btn-ghost btn-small"
                              type="button"
                              disabled={pendingAction?.id === watch.id}
                              onClick={() =>
                                void updateStatus(watch.id, "resume")
                              }
                            >
                              {pendingAction?.id === watch.id &&
                              pendingAction.kind === "resume"
                                ? "Resuming…"
                                : "Resume"}
                            </button>
                          ) : watch.status === "watching" ? (
                            <button
                              className="btn btn-ghost btn-small"
                              type="button"
                              disabled={pendingAction?.id === watch.id}
                              onClick={() =>
                                void updateStatus(watch.id, "pause")
                              }
                            >
                              {pendingAction?.id === watch.id &&
                              pendingAction.kind === "pause"
                                ? "Pausing…"
                                : "Pause"}
                            </button>
                          ) : (
                            <Link
                              className="btn btn-ghost btn-small"
                              href={`/watches/${watch.id}`}
                            >
                              Findings
                            </Link>
                          )}
                          {(unread || watchHasFindings(watch)) &&
                          watch.status !== "triggered" ? (
                            <Link
                              className="btn btn-ghost btn-small"
                              href={`/watches/${watch.id}`}
                            >
                              Findings
                            </Link>
                          ) : null}
                          {confirmDeleteId === watch.id ? (
                            <span className="inline-confirm-delete">
                              <button
                                className="btn btn-danger btn-small"
                                type="button"
                                disabled={pendingAction?.id === watch.id}
                                onClick={() =>
                                  void updateStatus(watch.id, "delete")
                                }
                              >
                                {pendingAction?.id === watch.id &&
                                pendingAction.kind === "delete"
                                  ? "Deleting…"
                                  : "Confirm"}
                              </button>
                              <button
                                className="btn btn-ghost btn-small"
                                type="button"
                                disabled={pendingAction?.id === watch.id}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              className="btn btn-danger btn-small"
                              type="button"
                              disabled={pendingAction?.id === watch.id}
                              onClick={() => setConfirmDeleteId(watch.id)}
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
