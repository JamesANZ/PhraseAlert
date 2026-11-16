/**
 * @title Shared search groups
 * @notice Copies of the same shared alert share one retrieval/judgment pass.
 * @dev Each user still owns a watch row (quota + notifications). Cron groups by
 *      searchGroupId and fans the same decision out to every watching member.
 */
import type { Plan } from "@/lib/billing/entitlements";
import { planStateForSpec } from "@/lib/monitoring-plan";
import type { WatchRow } from "@/lib/watches";
import type { WatchSpec } from "@/types";

/** @notice Group key for a watch; legacy rows with a null column fall back to id. */
export function searchGroupIdOf(watch: {
  id: string;
  searchGroupId?: string | null;
}): string {
  return watch.searchGroupId || watch.id;
}

/**
 * @notice Cluster watching watches that should share one search.
 * @dev Insertion order is preserved within a group (oldest original typically first).
 */
export function groupWatchingBySearchGroup(watches: WatchRow[]): WatchRow[][] {
  const groups = new Map<string, WatchRow[]>();
  for (const watch of watches) {
    const key = searchGroupIdOf(watch);
    const members = groups.get(key);
    if (members) {
      members.push(watch);
    } else {
      groups.set(key, [watch]);
    }
  }
  return [...groups.values()];
}

/**
 * @notice When this group was last checked. Never-checked groups sort as 0.
 * @dev Uses the stalest member so one neglected copy is not hidden behind a
 *      recently checked sibling.
 */
export function groupLastCheckedAt(members: WatchRow[]): number {
  let oldest = Number.POSITIVE_INFINITY;
  for (const watch of members) {
    const raw = planStateForSpec(watch.spec).last_check_at;
    const parsed = raw ? Date.parse(raw) : Number.NaN;
    const at = Number.isNaN(parsed) ? 0 : parsed;
    if (at < oldest) oldest = at;
  }
  return Number.isFinite(oldest) ? oldest : 0;
}

/**
 * @notice Run the most overdue due-groups first.
 * @dev Cron used to walk database order and stop when the time budget ran out,
 *      so the same handful of alerts were checked every hour and the rest never
 *      came up. Oldest last_check_at (never checked first) rotates the queue.
 */
export function sortGroupsByStaleness(groups: WatchRow[][]): WatchRow[][] {
  return [...groups].sort((a, b) => {
    const byAge = groupLastCheckedAt(a) - groupLastCheckedAt(b);
    if (byAge !== 0) return byAge;
    const aId = a[0] ? searchGroupIdOf(a[0]) : "";
    const bId = b[0] ? searchGroupIdOf(b[0]) : "";
    return aId.localeCompare(bId);
  });
}

/**
 * @notice True when any member is due — then one search covers the whole group.
 */
export function searchGroupIsDue(
  members: WatchRow[],
  isDue: (watch: WatchRow) => boolean,
): boolean {
  return members.some(isDue);
}

/**
 * @notice Pick the watch whose spec drives retrieval (oldest created, then id).
 * @dev Originals keep their compile-time created_at; copies are newer rows.
 */
export function pickSearchGroupLeader(members: WatchRow[]): WatchRow {
  if (members.length === 0) {
    throw new Error("Cannot pick a leader from an empty search group");
  }
  return [...members].sort((a, b) => {
    const byCreated = a.createdAt.localeCompare(b.createdAt);
    if (byCreated !== 0) return byCreated;
    return a.id.localeCompare(b.id);
  })[0]!;
}

/**
 * @notice Fastest plan in the group so a Max copier still gets Max cadence.
 * @dev One search still runs; other members ride along on that tick.
 */
export function mostGenerousPlan(plans: Plan[]): Plan {
  if (plans.includes("max")) return "max";
  if (plans.includes("plus")) return "plus";
  return "free";
}

/**
 * @notice Clone a compiled spec onto a new watch id without re-compiling.
 * @dev Keeps created_at so the event window matches the original alert.
 */
export function cloneWatchSpecForCopy(
  source: WatchSpec,
  options: { id: string },
): WatchSpec {
  return {
    ...source,
    id: options.id,
  };
}
