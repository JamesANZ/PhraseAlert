/**
 * @title Watch unread helpers
 * @notice Pure unread and recency helpers for the dashboard list.
 * @dev Safe to import from client components. Persistence lives in lib/watches.ts.
 */

export const NEW_FINDINGS_GROUP = "New findings";

export interface WatchUnreadFields {
  lastActivityAt?: string | null;
  lastViewedAt?: string | null;
  createdAt: string;
}

/**
 * @notice True when a check wrote findings the user has not opened yet.
 * @dev Legacy rows with no lastActivityAt stay read so existing alerts are not all highlighted.
 */
export function isWatchUnread(watch: WatchUnreadFields): boolean {
  if (!watch.lastActivityAt) return false;
  if (!watch.lastViewedAt) return true;
  return watch.lastActivityAt > watch.lastViewedAt;
}

/**
 * @notice Recency key: last findings write, else created time.
 */
export function watchRecencyKey(watch: WatchUnreadFields): string {
  return watch.lastActivityAt ?? watch.createdAt;
}

/**
 * @notice Newest activity first. Unread is handled separately by grouping.
 */
export function sortWatchesByRecency<T extends WatchUnreadFields>(
  watches: T[],
): T[] {
  return [...watches].sort((a, b) =>
    watchRecencyKey(b).localeCompare(watchRecencyKey(a)),
  );
}

/** @notice Dashboard search sort: when the alert was created. */
export type WatchAddedSort = "newest" | "oldest";

/**
 * @notice Order alerts by when they were added.
 * @dev Newest puts the latest createdAt first. Oldest is the reverse.
 *      Equal timestamps break ties by id so the order stays stable.
 */
export function sortWatchesByAdded<T extends { createdAt: string; id?: string }>(
  watches: T[],
  sort: WatchAddedSort,
): T[] {
  const direction = sort === "newest" ? -1 : 1;
  return [...watches].sort((a, b) => {
    const byAdded = a.createdAt.localeCompare(b.createdAt);
    if (byAdded !== 0) return byAdded * direction;
    return (a.id ?? "").localeCompare(b.id ?? "");
  });
}

/**
 * @notice Starred alerts first, then newest activity.
 * @dev Stars mark the alerts the owner is more keen on, inside each dashboard group.
 */
export function sortWatchesForDashboard<
  T extends WatchUnreadFields & { starred?: boolean },
>(watches: T[]): T[] {
  return [...watches].sort((a, b) => {
    const star = Number(Boolean(b.starred)) - Number(Boolean(a.starred));
    if (star !== 0) return star;
    return watchRecencyKey(b).localeCompare(watchRecencyKey(a));
  });
}

export interface WatchDashboardGroup<T> {
  category: string;
  watches: T[];
  unread: boolean;
}

/**
 * @notice Pin unread watches to a New findings group, then keep the rest in category groups.
 * @dev When `addedSort` is set, every group is ordered by createdAt and category
 *      groups follow that same direction. The New findings group stays on top.
 */
export function groupWatchesForDashboard<
  T extends WatchUnreadFields & {
    category?: string | null;
    starred?: boolean;
    id?: string;
  },
>(
  watches: T[],
  groupByCategory: (items: T[]) => { category: string; watches: T[] }[],
  addedSort?: WatchAddedSort,
): WatchDashboardGroup<T>[] {
  const order = (items: T[]) =>
    addedSort
      ? sortWatchesByAdded(items, addedSort)
      : sortWatchesForDashboard(items);
  const unread = order(watches.filter(isWatchUnread));
  const rest = watches.filter((watch) => !isWatchUnread(watch));
  const groups: WatchDashboardGroup<T>[] = [];

  if (unread.length > 0) {
    groups.push({
      category: NEW_FINDINGS_GROUP,
      watches: unread,
      unread: true,
    });
  }

  const categoryGroups = groupByCategory(rest).map((group) => ({
    category: group.category,
    watches: order(group.watches),
    unread: false,
  }));

  if (addedSort) {
    categoryGroups.sort((a, b) => {
      const byAdded = (a.watches[0]?.createdAt ?? "").localeCompare(
        b.watches[0]?.createdAt ?? "",
      );
      return addedSort === "newest" ? -byAdded : byAdded;
    });
  }

  groups.push(...categoryGroups);
  return groups;
}
