/**
 * @title Watch persistence
 * @notice CRUD and quota enforcement for user watches stored in Postgres via Drizzle.
 * @dev Phase 2 product layer. Active watch count is `watching` only; triggered and paused do not count toward limits.
 */
import { getWatchLimit } from "@/lib/billing/entitlements";
import { listSearchGroupIdsWithTriggeredChecks } from "@/lib/checks";
import { applyAllowedSources } from "@/lib/compiler";
import { sanitizeFindingsActivity } from "@/lib/watch-filter";
import { db } from "@/lib/db";
import { checks, watches } from "@/lib/db/schema";
import { cloneWatchSpecForCopy, searchGroupIdOf } from "@/lib/search-group";
import { extractShareToken, generateShareToken } from "@/lib/share";
import type { PlanRuntimeState, WatchSpec } from "@/types";
import { and, desc, eq, gt, isNotNull, isNull, or, sql } from "drizzle-orm";

/** @dev Application-level watch record with camelCase fields and embedded WatchSpec JSON. */
export interface WatchRow {
  id: string;
  userId: string;
  rawInput: string;
  spec: WatchSpec;
  status: "watching" | "triggered" | "paused";
  createdAt: string;
  triggeredAt: string | null;
  lastActivityAt: string | null;
  lastViewedAt: string | null;
  shareToken: string | null;
  searchGroupId: string;
  starred: boolean;
  sourceTweetId?: string | null;
  sourceTweetUrl?: string | null;
  sourceTwitterHandle?: string | null;
  sourceRedditCommentId?: string | null;
  sourceRedditUrl?: string | null;
  sourceRedditUsername?: string | null;
}

/** @dev Maps Drizzle row to WatchRow. */
function mapWatch(row: typeof watches.$inferSelect): WatchRow {
  return {
    id: row.id,
    userId: row.userId,
    rawInput: row.rawInput,
    spec: row.spec,
    status: row.status,
    createdAt: row.createdAt,
    triggeredAt: row.triggeredAt,
    lastActivityAt: row.lastActivityAt ?? null,
    lastViewedAt: row.lastViewedAt ?? null,
    shareToken: row.shareToken ?? null,
    searchGroupId: row.searchGroupId || row.id,
    starred: row.starred,
    sourceTweetId: row.sourceTweetId ?? null,
    sourceTweetUrl: row.sourceTweetUrl ?? null,
    sourceTwitterHandle: row.sourceTwitterHandle ?? null,
    sourceRedditCommentId: row.sourceRedditCommentId ?? null,
    sourceRedditUrl: row.sourceRedditUrl ?? null,
    sourceRedditUsername: row.sourceRedditUsername ?? null,
  };
}

/**
 * @notice Count watches still being monitored (`watching`) for quota checks.
 * @dev Triggered and paused watches do not consume an active slot.
 * @param userId Authenticated user id.
 */
export async function countActiveWatches(userId: string): Promise<number> {
  const rows = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(watches)
    .where(and(eq(watches.userId, userId), eq(watches.status, "watching")));
  return rows[0]?.value ?? 0;
}

/**
 * @notice List all watches for a user, newest first.
 * @param userId Owner id.
 */
export async function listWatches(userId: string): Promise<WatchRow[]> {
  const rows = await db
    .select()
    .from(watches)
    .where(eq(watches.userId, userId))
    .orderBy(desc(watches.createdAt));
  const mapped = rows.map(mapWatch);
  const triggeredGroups = await listSearchGroupIdsWithTriggeredChecks([
    ...new Set(mapped.map((watch) => watch.searchGroupId)),
  ]);
  return mapped.map((watch) =>
    sanitizeFindingsActivity(watch, triggeredGroups.has(watch.searchGroupId)),
  );
}

/** @notice Existing category labels without loading watch rows or check history. */
export async function listWatchCategories(userId: string): Promise<string[]> {
  const category = sql<string | null>`${watches.spec}->>'category'`;
  const rows = await db
    .select({ category })
    .from(watches)
    .where(eq(watches.userId, userId));
  return [
    ...new Set(
      rows
        .map((row) => row.category)
        .filter((value): value is string => Boolean(value?.trim())),
    ),
  ];
}

/**
 * @notice Fetch one watch scoped to owner.
 * @return WatchRow or null if not found / wrong user.
 */
export async function getWatch(
  id: string,
  userId: string,
): Promise<WatchRow | null> {
  const rows = await db
    .select()
    .from(watches)
    .where(and(eq(watches.id, id), eq(watches.userId, userId)))
    .limit(1);
  const row = rows[0];
  return row ? mapWatch(row) : null;
}

/**
 * @notice Fetch one watch by its originating X (Twitter) tweet ID.
 */
export async function getWatchBySourceTweetId(
  sourceTweetId: string,
): Promise<WatchRow | null> {
  const trimmed = sourceTweetId.trim();
  if (!trimmed) return null;
  const rows = await db
    .select()
    .from(watches)
    .where(eq(watches.sourceTweetId, trimmed))
    .limit(1);
  const row = rows[0];
  return row ? mapWatch(row) : null;
}

/**
 * @notice Fetch one watch by its originating Reddit comment or post fullname.
 */
export async function getWatchBySourceRedditCommentId(
  sourceRedditCommentId: string,
): Promise<WatchRow | null> {
  const trimmed = sourceRedditCommentId.trim();
  if (!trimmed) return null;
  const rows = await db
    .select()
    .from(watches)
    .where(eq(watches.sourceRedditCommentId, trimmed))
    .limit(1);
  const row = rows[0];
  return row ? mapWatch(row) : null;
}

/**
 * @notice Fetch one watch by its unlisted share token.
 * @dev Not scoped to owner. Returns null for missing or malformed tokens.
 */
export async function getWatchByShareToken(
  token: string,
): Promise<WatchRow | null> {
  const shareToken = extractShareToken(token);
  if (!shareToken) return null;

  const rows = await db
    .select()
    .from(watches)
    .where(eq(watches.shareToken, shareToken))
    .limit(1);
  const row = rows[0];
  return row ? mapWatch(row) : null;
}

/**
 * @notice Return the existing share token, or create one the first time the owner shares.
 * @return Token string, or null if the watch is missing / not owned by userId.
 */
export async function ensureShareToken(
  id: string,
  userId: string,
): Promise<string | null> {
  const existing = await getWatch(id, userId);
  if (!existing) return null;
  if (existing.shareToken) return existing.shareToken;

  const token = generateShareToken();
  const updated = await db
    .update(watches)
    .set({ shareToken: token })
    .where(
      and(
        eq(watches.id, id),
        eq(watches.userId, userId),
        isNull(watches.shareToken),
      ),
    )
    .returning({ shareToken: watches.shareToken });

  if (updated[0]?.shareToken) return updated[0].shareToken;

  const raced = await getWatch(id, userId);
  return raced?.shareToken ?? null;
}

/**
 * @notice Fill in share tokens for any of the user's watches that don't have one yet.
 * @dev So Share can copy the URL in the click handler without a network round-trip.
 */
export async function ensureMissingShareTokens(
  rows: WatchRow[],
  userId: string,
): Promise<WatchRow[]> {
  const filled: WatchRow[] = [];
  for (const row of rows) {
    if (row.shareToken) {
      filled.push(row);
      continue;
    }
    const token = await ensureShareToken(row.id, userId);
    filled.push({ ...row, shareToken: token });
  }
  return filled;
}

/**
 * @notice Persist a compiled WatchSpec as a new watch.
 * @dev Throws if watch limit exceeded.
 * @param spec Compiled WatchSpec from compiler.
 * @param userId Owner id.
 * @return Created WatchRow.
 */
export interface CreateWatchSourceOptions {
  sourceTweetId?: string | null;
  sourceTweetUrl?: string | null;
  sourceTwitterHandle?: string | null;
  sourceRedditCommentId?: string | null;
  sourceRedditUrl?: string | null;
  sourceRedditUsername?: string | null;
}

export async function createWatch(
  spec: WatchSpec,
  userId: string,
  sourceOptions?: CreateWatchSourceOptions,
): Promise<WatchRow> {
  if (!userId) {
    throw new Error("User ID is required");
  }

  const ownerId = userId;
  const [limit, activeCount] = await Promise.all([
    getWatchLimit(ownerId),
    countActiveWatches(ownerId),
  ]);

  if (activeCount >= limit) {
    throw new Error(
      `Alert limit reached (${limit} active alerts). Upgrade your plan for more.`,
    );
  }

  const inserted = await db
    .insert(watches)
    .values({
      id: spec.id,
      userId: ownerId,
      rawInput: spec.raw_input,
      spec,
      status: "watching",
      createdAt: spec.created_at,
      triggeredAt: null,
      lastActivityAt: spec.created_at,
      lastViewedAt: spec.created_at,
      shareToken: generateShareToken(),
      searchGroupId: spec.id,
      starred: false,
      sourceTweetId: sourceOptions?.sourceTweetId ?? null,
      sourceTweetUrl: sourceOptions?.sourceTweetUrl ?? null,
      sourceTwitterHandle: sourceOptions?.sourceTwitterHandle ?? null,
      sourceRedditCommentId: sourceOptions?.sourceRedditCommentId ?? null,
      sourceRedditUrl: sourceOptions?.sourceRedditUrl ?? null,
      sourceRedditUsername: sourceOptions?.sourceRedditUsername ?? null,
    })
    .returning();

  const created = inserted[0];
  if (!created) throw new Error("Failed to create alert");
  return mapWatch(created);
}

/**
 * @notice Persist searchGroupId = id on a watch that predates the column.
 */
async function ensureSearchGroupId(watch: WatchRow): Promise<string> {
  const groupId = searchGroupIdOf(watch);
  await db
    .update(watches)
    .set({ searchGroupId: groupId })
    .where(and(eq(watches.id, watch.id), isNull(watches.searchGroupId)));
  return groupId;
}

/**
 * @notice The session user's watch in this search group, if they already copied it.
 */
export async function getUserWatchInSearchGroup(
  userId: string,
  searchGroupId: string,
): Promise<WatchRow | null> {
  const rows = await db
    .select()
    .from(watches)
    .where(
      and(eq(watches.userId, userId), eq(watches.searchGroupId, searchGroupId)),
    )
    .limit(1);
  const row = rows[0];
  if (row) return mapWatch(row);

  if (!searchGroupId) return null;
  const legacy = await db
    .select()
    .from(watches)
    .where(
      and(
        eq(watches.userId, userId),
        eq(watches.id, searchGroupId),
        isNull(watches.searchGroupId),
      ),
    )
    .limit(1);
  return legacy[0] ? mapWatch(legacy[0]) : null;
}

/**
 * @notice All currently watching members of a search group (shared retrieval).
 */
export async function listWatchingInSearchGroup(
  searchGroupId: string,
): Promise<WatchRow[]> {
  const rows = await db
    .select()
    .from(watches)
    .where(
      and(
        eq(watches.status, "watching"),
        or(
          eq(watches.searchGroupId, searchGroupId),
          and(eq(watches.id, searchGroupId), isNull(watches.searchGroupId)),
        ),
      ),
    );
  return rows.map(mapWatch);
}

export interface CopySharedWatchResult {
  watch: WatchRow;
  alreadyHad: boolean;
}

/**
 * @notice Copy a shared alert onto the session user's account.
 * @dev Reuses the compiled spec and search group (one retrieval for all copies).
 *      A watching copy consumes an active-alert slot. Triggered copies do not.
 * @return The user's watch in this group (existing or newly created).
 */
export async function copySharedWatch(
  token: string,
  userId: string,
): Promise<CopySharedWatchResult> {
  const source = await getWatchByShareToken(token);
  if (!source) {
    throw new Error("Alert not found");
  }

  const groupId = await ensureSearchGroupId(source);
  const existing = await getUserWatchInSearchGroup(userId, groupId);
  if (existing) {
    return { watch: existing, alreadyHad: true };
  }

  const copyStatus: WatchRow["status"] =
    source.status === "triggered" ? "triggered" : "watching";

  if (copyStatus === "watching") {
    const [limit, activeCount] = await Promise.all([
      getWatchLimit(userId),
      countActiveWatches(userId),
    ]);
    if (activeCount >= limit) {
      throw new Error(
        `Alert limit reached (${limit} active alerts). Upgrade your plan for more.`,
      );
    }
  }

  const id = `w_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const spec = cloneWatchSpecForCopy(source.spec, { id });

  try {
    await db.insert(watches).values({
      id,
      userId,
      rawInput: source.rawInput,
      spec,
      status: copyStatus,
      createdAt: now,
      triggeredAt: copyStatus === "triggered" ? source.triggeredAt : null,
      lastActivityAt: source.lastActivityAt ?? now,
      lastViewedAt: now,
      shareToken: generateShareToken(),
      searchGroupId: groupId,
      starred: false,
      // Copies do not inherit the original X or Reddit source columns.
    });
  } catch (err) {
    const raced = await getUserWatchInSearchGroup(userId, groupId);
    if (raced) return { watch: raced, alreadyHad: true };
    throw err;
  }

  const created = await getWatch(id, userId);
  if (!created) throw new Error("Failed to copy alert");
  return { watch: created, alreadyHad: false };
}

/**
 * @notice Update watch lifecycle status (pause, resume, or mark triggered).
 * @dev Resume enforces active watch limit. Setting triggered records triggeredAt timestamp.
 * @return Updated WatchRow or null if not found.
 */
export async function updateWatchStatus(
  id: string,
  userId: string,
  status: "watching" | "triggered" | "paused",
): Promise<WatchRow | null> {
  const existing = await getWatch(id, userId);
  if (!existing) return null;

  if (
    existing.status === "triggered" &&
    (status === "watching" || status === "paused")
  ) {
    throw new Error("Triggered alerts cannot be paused or resumed.");
  }

  if (status === "watching" && existing.status !== "watching") {
    const [limit, activeCount] = await Promise.all([
      getWatchLimit(userId),
      countActiveWatches(userId),
    ]);
    if (activeCount >= limit) {
      throw new Error(
        `Alert limit reached (${limit} active alerts). Upgrade your plan or pause another alert.`,
      );
    }
  }

  const updated = await db
    .update(watches)
    .set({
      status,
      triggeredAt:
        status === "triggered"
          ? new Date().toISOString()
          : status === "watching"
            ? null
            : existing.triggeredAt,
    })
    .where(and(eq(watches.id, id), eq(watches.userId, userId)))
    .returning();

  return updated[0] ? mapWatch(updated[0]) : null;
}

/**
 * @notice Mark or clear the owner's star on a watch.
 * @return Updated WatchRow or null if not found.
 */
export async function setWatchStarred(
  id: string,
  userId: string,
  starred: boolean,
): Promise<WatchRow | null> {
  const updated = await db
    .update(watches)
    .set({ starred })
    .where(and(eq(watches.id, id), eq(watches.userId, userId)))
    .returning();

  return updated[0] ? mapWatch(updated[0]) : null;
}

/**
 * @notice Update the restricted source stems on a watch's spec.
 * @dev Detaches the watch into its own searchGroupId (`id`) so customized source
 *      restrictions do not collide with shared copies of the original alert.
 * @return Updated WatchRow or null if not found.
 */
export async function updateWatchSources(
  id: string,
  userId: string,
  allowedSources: string[],
): Promise<WatchRow | null> {
  const existing = await getWatch(id, userId);
  if (!existing) return null;

  const nextSpec = applyAllowedSources(existing.spec, allowedSources);
  const updated = await db
    .update(watches)
    .set({
      spec: nextSpec,
      searchGroupId: id,
    })
    .where(and(eq(watches.id, id), eq(watches.userId, userId)))
    .returning();

  return updated[0] ? mapWatch(updated[0]) : null;
}

/**
 * @notice Save the monitoring plan's runtime state after a check.
 * @dev Stored inside the watch's spec JSONB (no schema migration). Drives the
 *      hourly cron guard and per-URL re-check budgets.
 * @return Updated WatchRow or null if not found.
 */
export async function updateWatchPlanState(
  id: string,
  userId: string,
  planState: PlanRuntimeState,
): Promise<WatchRow | null> {
  const existing = await getWatch(id, userId);
  if (!existing) return null;

  const updated = await db
    .update(watches)
    .set({ spec: { ...existing.spec, plan_state: planState } })
    .where(and(eq(watches.id, id), eq(watches.userId, userId)))
    .returning();

  return updated[0] ? mapWatch(updated[0]) : null;
}

/**
 * @notice Record that a check found post-watch confirming coverage so the list can pin it unread.
 */
export async function markWatchActivity(
  id: string,
  userId: string,
  at: string = new Date().toISOString(),
): Promise<WatchRow | null> {
  const updated = await db
    .update(watches)
    .set({ lastActivityAt: at })
    .where(and(eq(watches.id, id), eq(watches.userId, userId)))
    .returning();

  return updated[0] ? mapWatch(updated[0]) : null;
}

/**
 * @notice Clear a false findings stamp so the list no longer treats the watch as having coverage.
 * @dev Sets lastActivityAt back to createdAt, matching a newly created watch.
 */
export async function resetWatchActivity(
  id: string,
  userId: string,
): Promise<WatchRow | null> {
  const updated = await db
    .update(watches)
    .set({ lastActivityAt: sql`${watches.createdAt}` })
    .where(and(eq(watches.id, id), eq(watches.userId, userId)))
    .returning();

  return updated[0] ? mapWatch(updated[0]) : null;
}

/**
 * @notice Clear the unread highlight after the owner opens the findings page.
 */
export async function markWatchViewed(
  id: string,
  userId: string,
  at: string = new Date().toISOString(),
): Promise<WatchRow | null> {
  const updated = await db
    .update(watches)
    .set({ lastViewedAt: at })
    .where(and(eq(watches.id, id), eq(watches.userId, userId)))
    .returning();

  return updated[0] ? mapWatch(updated[0]) : null;
}

/**
 * @notice Clear unread highlights on every owned watch with unseen findings.
 * @return Number of watches marked read.
 */
export async function markAllWatchesViewed(
  userId: string,
  at: string = new Date().toISOString(),
): Promise<number> {
  const updated = await db
    .update(watches)
    .set({ lastViewedAt: at })
    .where(
      and(
        eq(watches.userId, userId),
        isNotNull(watches.lastActivityAt),
        or(
          isNull(watches.lastViewedAt),
          gt(watches.lastActivityAt, watches.lastViewedAt),
        ),
      ),
    )
    .returning({ id: watches.id });

  return updated.length;
}

/**
 * @notice Write category keywords onto owned watch specs.
 * @dev Used after the HF classify pass. Skips unknown ids and unchanged values.
 */
export async function persistWatchCategories(
  userId: string,
  updates: { id: string; category: string }[],
): Promise<void> {
  for (const { id, category } of updates) {
    const existing = await getWatch(id, userId);
    if (!existing || existing.spec.category === category) continue;

    await db
      .update(watches)
      .set({ spec: { ...existing.spec, category } })
      .where(and(eq(watches.id, id), eq(watches.userId, userId)));
  }
}

/**
 * @notice Permanently delete a watch for the owning user.
 * @dev Shared history survives while copies remain; the last member removes it.
 * @return True if a row was deleted.
 */
export async function deleteWatch(
  id: string,
  userId: string,
): Promise<boolean> {
  const owned = await db
    .select({ id: watches.id, searchGroupId: watches.searchGroupId })
    .from(watches)
    .where(and(eq(watches.id, id), eq(watches.userId, userId)))
    .limit(1);
  if (owned.length === 0) return false;

  const groupId = owned[0]!.searchGroupId || id;
  const deleted = await db
    .delete(watches)
    .where(and(eq(watches.id, id), eq(watches.userId, userId)))
    .returning({ id: watches.id });
  if (deleted.length === 0) return false;

  await db.delete(checks).where(
    and(
      eq(checks.searchGroupId, groupId),
      sql`NOT EXISTS (
        SELECT 1 FROM watches
        WHERE search_group_id = ${groupId}
          OR (id = ${groupId} AND search_group_id IS NULL)
      )`,
    ),
  );
  return true;
}

/**
 * @notice All watches in `watching` status — used by the cron check runner.
 * @dev Not scoped to user; internal scheduler only.
 */
export async function listWatchingWatches(): Promise<WatchRow[]> {
  const rows = await db
    .select()
    .from(watches)
    .where(eq(watches.status, "watching"));
  return rows.map(mapWatch);
}
