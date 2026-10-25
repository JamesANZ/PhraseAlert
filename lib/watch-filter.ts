/**
 * @title Watch list filters
 * @notice Status buckets for the dashboard: watching is active, paused is inactive.
 * @dev Triggered is its own tab. Findings is a convenience tab for coverage that
 *      did not fire the alert. Paused must not inflate the Active count.
 */

export type WatchStatus = "watching" | "triggered" | "paused";
export type WatchFilter =
  | "active"
  | "inactive"
  | "findings"
  | "triggered"
  | "starred";

/** @dev Fields used to tell whether a check wrote findings after create. */
export interface WatchFindingsFilterFields {
  status: WatchStatus;
  createdAt: string;
  lastActivityAt?: string | null;
}

/** @notice True when the alert is still being checked. */
export function isActiveWatch(watch: { status: WatchStatus }): boolean {
  return watch.status === "watching";
}

/** @notice True when the alert is paused and does not consume an active slot. */
export function isInactiveWatch(watch: { status: WatchStatus }): boolean {
  return watch.status === "paused";
}

/** @notice True when the alert has already fired. */
export function isTriggeredWatch(watch: { status: WatchStatus }): boolean {
  return watch.status === "triggered";
}

/**
 * @notice True when a check wrote findings after the alert was created.
 * @dev New alerts stamp lastActivityAt = createdAt; later checks overwrite it.
 */
export function watchHasFindings(watch: {
  createdAt: string;
  lastActivityAt?: string | null;
}): boolean {
  return Boolean(
    watch.lastActivityAt && watch.lastActivityAt !== watch.createdAt,
  );
}

/**
 * @notice True when findings exist but the alert did not fire.
 * @dev Triggered alerts stay in the Triggered tab even if they also have findings.
 */
export function isFindingsWatch(watch: WatchFindingsFilterFields): boolean {
  return !isTriggeredWatch(watch) && watchHasFindings(watch);
}

/**
 * @notice Hide leftover activity stamps from checks that only judged non-matches.
 * @dev lastActivityAt used to bump on any judged URL. Until those rows are
 *      healed, treat watches with no decide-TRIGGERED check as having no findings.
 */
export function sanitizeFindingsActivity<
  T extends WatchFindingsFilterFields & { lastViewedAt?: string | null },
>(watch: T, hasTriggeredCheck: boolean): T {
  if (watch.status === "triggered" || hasTriggeredCheck) return watch;
  return {
    ...watch,
    lastActivityAt: watch.createdAt,
    lastViewedAt: watch.lastViewedAt ?? watch.createdAt,
  };
}

/** @notice Human label for a dashboard status tab. */
export function watchFilterLabel(filter: WatchFilter): string {
  if (filter === "active") return "Active";
  if (filter === "inactive") return "Inactive";
  if (filter === "findings") return "Findings";
  if (filter === "starred") return "Starred";
  return "Triggered";
}

/** @notice Human label for a watch lifecycle status. */
export function watchStatusLabel(status: WatchStatus): string {
  if (status === "watching") return "Active";
  if (status === "triggered") return "Triggered";
  return "Paused";
}

/**
 * @notice Default tab: Active if any watching, else Inactive if any paused, else Triggered.
 */
export function initialWatchFilter(
  watches: { status: WatchStatus }[],
): WatchFilter {
  if (watches.some(isActiveWatch)) return "active";
  if (watches.some(isInactiveWatch)) return "inactive";
  if (watches.some(isTriggeredWatch)) return "triggered";
  return "active";
}
