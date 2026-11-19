/**
 * @title Weekly digest database orchestrator
 * @notice Loads eligible users, their watches, and 7-day check/evidence activity in
 *         batched queries, then sends personalized + collective digest emails.
 */
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { authUsers, checks, evidence, watches } from "@/lib/db/schema";
import { cleanDisplayText, type FindingsSource } from "@/lib/findings";
import { sendWeeklyDigestEmail } from "@/lib/notifications/email";
import { pickSearchGroupLeader, searchGroupIdOf } from "@/lib/search-group";
import { isUnclaimedTwitterEmail } from "@/lib/twitter/format";
import type { WatchRow } from "@/lib/watches";
import {
  buildCollectiveCandidate,
  composeUserWeeklyDigest,
  DIGEST_WINDOW_MS,
  hasDigestContent,
  isUserDueForWeeklyDigest,
  type CollectiveCandidate,
  type DigestGroupCheck,
} from "./index";
import { buildUnsubscribeUrl } from "./unsubscribe";

export interface DigestRunSummary {
  evaluatedUsers: number;
  sent: number;
  skippedNoContent: number;
  skippedNotDue: number;
  deferred: number;
  errors: Array<{ userId: string; error: string }>;
}

function mapWatchRow(row: typeof watches.$inferSelect): WatchRow {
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
  };
}

function mapEvidenceToSource(
  row: typeof evidence.$inferSelect,
): FindingsSource {
  return {
    url: row.url,
    domain: row.domain,
    title: cleanDisplayText(row.title || row.domain),
    snippet: cleanDisplayText(row.snippet ?? ""),
    confidence: row.confidence == null ? null : row.confidence / 100,
    reasoning: cleanDisplayText(row.reasoning ?? ""),
    publishedAt: row.publishedAt,
    quote: row.quote ? cleanDisplayText(row.quote) : null,
    claimedValue: row.claimedValue ? cleanDisplayText(row.claimedValue) : null,
    eventDate: row.eventDateClaimed,
  };
}

function storedCheckOutcome(value: string): DigestGroupCheck["outcome"] {
  if (
    value === "notify" ||
    value === "needs_corroboration" ||
    value === "quiet" ||
    value === "vetoed"
  ) {
    return value;
  }
  return "quiet";
}

/**
 * @notice Load the best TRIGGERED check in the past 7 days per searchGroupId, along with TRIGGERED evidence.
 */
async function loadRecentTriggeredChecksByGroup(
  windowStartIso: string,
): Promise<Map<string, DigestGroupCheck>> {
  const checkRows = await db
    .select()
    .from(checks)
    .where(
      and(eq(checks.verdict, "TRIGGERED"), gte(checks.ranAt, windowStartIso)),
    )
    .orderBy(desc(checks.ranAt));

  if (checkRows.length === 0) return new Map();

  // Keep the newest TRIGGERED check, preferring a real notify over a pending one.
  const chosenByGroup = new Map<string, (typeof checkRows)[number]>();
  for (const row of checkRows) {
    const groupId = row.searchGroupId || row.watchId;
    if (!groupId) continue;
    const prev = chosenByGroup.get(groupId);
    if (!prev) {
      chosenByGroup.set(groupId, row);
      continue;
    }
    if (
      prev.outcome === "needs_corroboration" &&
      row.outcome !== "needs_corroboration"
    ) {
      chosenByGroup.set(groupId, row);
    }
  }

  const chosenCheckIds = [...chosenByGroup.values()].map((c) => c.id);
  if (chosenCheckIds.length === 0) return new Map();

  const evidenceRows = await db
    .select()
    .from(evidence)
    .where(
      and(
        inArray(evidence.checkId, chosenCheckIds),
        eq(evidence.verdict, "TRIGGERED"),
      ),
    );

  const sourcesByCheckId = new Map<string, FindingsSource[]>();
  for (const ev of evidenceRows) {
    const list = sourcesByCheckId.get(ev.checkId) ?? [];
    list.push(mapEvidenceToSource(ev));
    sourcesByCheckId.set(ev.checkId, list);
  }

  const result = new Map<string, DigestGroupCheck>();
  for (const [groupId, check] of chosenByGroup.entries()) {
    const sources = (sourcesByCheckId.get(check.id) ?? []).sort(
      (a, b) => (b.confidence ?? 0) - (a.confidence ?? 0),
    );
    result.set(groupId, {
      checkId: check.id,
      searchGroupId: groupId,
      ranAt: check.ranAt,
      verdict: check.verdict,
      confidence: check.confidence == null ? null : check.confidence / 100,
      outcome: storedCheckOutcome(check.outcome),
      decideReasoning: check.decideReasoning,
      findingsSummary: check.findingsSummary,
      sources,
    });
  }

  return result;
}

/**
 * @notice Run the weekly digest batch across all subscribed users within a wall-clock deadline.
 */
export async function runWeeklyDigests(
  options: {
    now?: Date;
    deadlineAt?: number;
  } = {},
): Promise<DigestRunSummary> {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const windowEndIso = now.toISOString();
  const windowStartIso = new Date(nowMs - DIGEST_WINDOW_MS).toISOString();

  const [users, allWatchRows, checksByGroup] = await Promise.all([
    db.select().from(authUsers).where(eq(authUsers.weeklyDigestEnabled, true)),
    db.select().from(watches),
    loadRecentTriggeredChecksByGroup(windowStartIso),
  ]);

  const allWatches = allWatchRows.map(mapWatchRow);
  const watchesByUser = new Map<string, WatchRow[]>();
  const watchesByGroup = new Map<string, WatchRow[]>();

  for (const watch of allWatches) {
    const userList = watchesByUser.get(watch.userId) ?? [];
    userList.push(watch);
    watchesByUser.set(watch.userId, userList);

    const groupId = searchGroupIdOf(watch);
    const groupList = watchesByGroup.get(groupId) ?? [];
    groupList.push(watch);
    watchesByGroup.set(groupId, groupList);
  }

  // Build the anonymized collective pool from search groups that triggered (and notified) this week.
  const collectivePool: CollectiveCandidate[] = [];
  for (const [groupId, groupCheck] of checksByGroup.entries()) {
    const groupMembers = watchesByGroup.get(groupId);
    if (!groupMembers || groupMembers.length === 0) continue;

    // Confirmed notifications only. A corroboration-pending check counts when
    // the watch already triggered. A primary veto never enters the pool.
    const anyTriggeredWatch = groupMembers.some(
      (w) => w.status === "triggered",
    );
    if (groupCheck.outcome === "vetoed" || groupCheck.outcome === "quiet") {
      continue;
    }
    if (
      groupCheck.outcome === "needs_corroboration" &&
      !anyTriggeredWatch
    ) {
      continue;
    }

    const leader = pickSearchGroupLeader(groupMembers);
    const candidate = buildCollectiveCandidate({
      leaderWatch: leader,
      triggeredCheck: groupCheck,
      windowStartIso,
    });
    if (candidate) {
      collectivePool.push(candidate);
    }
  }

  let evaluatedUsers = 0;
  let sent = 0;
  let skippedNoContent = 0;
  let skippedNotDue = 0;
  let deferred = 0;
  const errors: Array<{ userId: string; error: string }> = [];

  for (const idx of users.keys()) {
    if (options.deadlineAt !== undefined && Date.now() >= options.deadlineAt) {
      deferred = users.length - idx;
      break;
    }

    const user = users[idx]!;
    if (!user.email || isUnclaimedTwitterEmail(user.email)) continue;

    if (!isUserDueForWeeklyDigest(user, nowMs)) {
      skippedNotDue += 1;
      continue;
    }

    const userWatches = watchesByUser.get(user.id) ?? [];
    if (userWatches.length === 0) {
      skippedNoContent += 1;
      continue;
    }

    evaluatedUsers += 1;
    const digest = composeUserWeeklyDigest({
      userId: user.id,
      userWatches,
      checksByGroup,
      collectivePool,
      windowStartIso,
      windowEndIso,
    });

    if (!hasDigestContent(digest)) {
      skippedNoContent += 1;
      continue;
    }

    try {
      const unsubscribeUrl = buildUnsubscribeUrl(user.id);
      await sendWeeklyDigestEmail(user.email, digest, unsubscribeUrl);
      await db
        .update(authUsers)
        .set({ weeklyDigestLastSentAt: now })
        .where(eq(authUsers.id, user.id));
      sent += 1;
    } catch (err) {
      errors.push({
        userId: user.id,
        error: err instanceof Error ? err.message : "Failed to send digest",
      });
    }
  }

  return {
    evaluatedUsers,
    sent,
    skippedNoContent,
    skippedNotDue,
    deferred,
    errors,
  };
}
