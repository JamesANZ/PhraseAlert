/**
 * @title Watch list filters
 * @notice Status buckets for the dashboard: watching is active, paused is inactive.
 * @dev Triggered is its own tab. Paused must not inflate the Active count.
 */

export type WatchStatus = "watching" | "triggered" | "paused";
export type WatchFilter = "active" | "inactive" | "triggered";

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

/** @notice Human label for a dashboard status tab. */
export function watchFilterLabel(filter: WatchFilter): string {
  if (filter === "active") return "Active";
  if (filter === "inactive") return "Inactive";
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
