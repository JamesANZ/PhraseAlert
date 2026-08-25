/**
 * @title Shared search groups
 * @notice Copies of the same shared alert share one retrieval/judgment pass.
 * @dev Each user still owns a watch row (quota + notifications). Cron groups by
 *      searchGroupId and fans the same decision out to every watching member.
 */
import type { Plan } from "@/lib/billing/entitlements";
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
  options: { id: string; userId: string; status: WatchSpec["status"] },
): WatchSpec {
  return {
    ...source,
    id: options.id,
    user_id: options.userId,
    status: options.status,
  };
}
