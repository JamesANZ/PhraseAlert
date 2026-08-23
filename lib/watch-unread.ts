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

export interface WatchDashboardGroup<T> {
  category: string;
  watches: T[];
  unread: boolean;
}

/**
 * @notice Pin unread watches to a New findings group, then keep the rest in category groups.
 */
export function groupWatchesForDashboard<
  T extends WatchUnreadFields & { category?: string | null },
>(
  watches: T[],
  groupByCategory: (items: T[]) => { category: string; watches: T[] }[],
): WatchDashboardGroup<T>[] {
  const unread = sortWatchesByRecency(watches.filter(isWatchUnread));
  const rest = watches.filter((watch) => !isWatchUnread(watch));
  const groups: WatchDashboardGroup<T>[] = [];

  if (unread.length > 0) {
    groups.push({
      category: NEW_FINDINGS_GROUP,
      watches: unread,
      unread: true,
    });
  }

  for (const group of groupByCategory(rest)) {
    groups.push({
      category: group.category,
      watches: sortWatchesByRecency(group.watches),
      unread: false,
    });
  }

  return groups;
}
