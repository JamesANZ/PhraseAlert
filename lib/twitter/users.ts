/**
 * @title X (Twitter) shadow accounts and account merging
 * @notice Manages unclaimed X shadow accounts (`x_<twitterId>@unclaimed.phrasealert.internal`)
 *         and merges their watches into a web user account when the user signs in with X
 *         or links their X account on `/billing` or `/watches`.
 */
import { eq, sql } from "drizzle-orm";
import { pauseExcessWatches } from "@/lib/billing/enforce-limits";
import { getWatchLimitForUser } from "@/lib/billing/entitlements";
import { db } from "@/lib/db";
import { authUsers, watches, type DbUser } from "@/lib/db/schema";
import {
  buildUnclaimedTwitterEmail,
  isUnclaimedTwitterEmail,
  normalizeTwitterHandle,
  UNCLAIMED_TWITTER_EMAIL_DOMAIN,
} from "./format";

export {
  buildUnclaimedTwitterEmail,
  isUnclaimedTwitterEmail,
  normalizeTwitterHandle,
  UNCLAIMED_TWITTER_EMAIL_DOMAIN,
};

/**
 * @notice Look up a user by their numeric X user ID.
 */
export async function getUserByTwitterId(
  twitterId: string,
): Promise<DbUser | null> {
  const cleanId = twitterId.trim();
  if (!cleanId) return null;
  const rows = await db
    .select()
    .from(authUsers)
    .where(eq(authUsers.twitterId, cleanId))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * @notice Look up a user by their X handle (case-insensitive).
 */
export async function getUserByTwitterHandle(
  twitterHandle: string,
): Promise<DbUser | null> {
  const cleanHandle = normalizeTwitterHandle(twitterHandle);
  if (!cleanHandle) return null;
  const rows = await db
    .select()
    .from(authUsers)
    .where(sql`lower(${authUsers.twitterHandle}) = ${cleanHandle}`)
    .limit(1);
  return rows[0] ?? null;
}

export interface TwitterProfileInput {
  twitterId: string;
  twitterHandle: string;
  name?: string | null;
  image?: string | null;
}

/**
 * @notice Find an existing user by `twitterId` (or unclaimed handle) or create a Free-tier shadow user.
 */
export async function getOrCreateTwitterUser(
  profile: TwitterProfileInput,
): Promise<DbUser> {
  const twitterId = profile.twitterId.trim();
  const twitterHandle = normalizeTwitterHandle(profile.twitterHandle);
  if (!twitterId || !twitterHandle) {
    throw new Error("twitterId and twitterHandle are required");
  }

  const byId = await getUserByTwitterId(twitterId);
  if (byId) {
    if (byId.twitterHandle !== twitterHandle) {
      const updated = await db
        .update(authUsers)
        .set({
          twitterHandle,
          ...(profile.name && !byId.name ? { name: profile.name } : {}),
          ...(profile.image && !byId.image ? { image: profile.image } : {}),
        })
        .where(eq(authUsers.id, byId.id))
        .returning();
      return updated[0] ?? byId;
    }
    return byId;
  }

  const syntheticEmail = buildUnclaimedTwitterEmail(twitterId);
  const byEmail = await db
    .select()
    .from(authUsers)
    .where(eq(authUsers.email, syntheticEmail))
    .limit(1);
  if (byEmail[0]) {
    const updated = await db
      .update(authUsers)
      .set({
        twitterId,
        twitterHandle,
      })
      .where(eq(authUsers.id, byEmail[0].id))
      .returning();
    return updated[0] ?? byEmail[0];
  }

  const inserted = await db
    .insert(authUsers)
    .values({
      id: crypto.randomUUID(),
      email: syntheticEmail,
      name: profile.name ?? `@${twitterHandle}`,
      image: profile.image ?? null,
      plan: "free",
      billingMode: "none",
      twitterId,
      twitterHandle,
      weeklyDigestEnabled: false,
    })
    .returning();

  const created = inserted[0];
  if (!created) {
    throw new Error("Failed to create X shadow user");
  }
  return created;
}

export interface MergeTwitterResult {
  userId: string;
  twitterId: string;
  twitterHandle: string;
  movedWatches: number;
  pausedExcess: number;
}

/**
 * @notice Link an X account to `targetUserId` and merge any watches from a prior shadow user.
 * @dev Handles `searchGroupId` collisions safely (if target user already copied a shared alert,
 *      keeps target's copy and deletes the duplicate shadow row). Enforces target user's watch cap.
 */
export async function mergeTwitterIntoUser(params: {
  targetUserId: string;
  twitterId: string;
  twitterHandle: string;
}): Promise<MergeTwitterResult> {
  const twitterId = params.twitterId.trim();
  const twitterHandle = normalizeTwitterHandle(params.twitterHandle);
  if (!params.targetUserId || !twitterId || !twitterHandle) {
    throw new Error("targetUserId, twitterId, and twitterHandle are required");
  }

  const targetRows = await db
    .select()
    .from(authUsers)
    .where(eq(authUsers.id, params.targetUserId))
    .limit(1);
  const targetUser = targetRows[0];
  if (!targetUser) {
    throw new Error("Target user not found");
  }

  const existingOwner = await getUserByTwitterId(twitterId);
  let movedWatches = 0;

  if (existingOwner && existingOwner.id !== targetUser.id) {
    // Only merge automatically if the existing owner is an unclaimed shadow user
    // or has no real email yet. If it's another claimed web account, still move
    // watches if unclaimed; otherwise reject hijacking another claimed user's X link.
    if (
      !isUnclaimedTwitterEmail(existingOwner.email) &&
      existingOwner.twitterLinkedAt
    ) {
      throw new Error(
        "This X account is already linked to another PhraseAlert account.",
      );
    }

    const [shadowWatches, targetWatches] = await Promise.all([
      db.select().from(watches).where(eq(watches.userId, existingOwner.id)),
      db.select().from(watches).where(eq(watches.userId, targetUser.id)),
    ]);

    const targetSearchGroups = new Set(
      targetWatches.map((w) => w.searchGroupId || w.id),
    );

    for (const shadowWatch of shadowWatches) {
      const groupKey = shadowWatch.searchGroupId || shadowWatch.id;
      if (targetSearchGroups.has(groupKey)) {
        // Target user already has a watch in this search group; preserve sourceTweetId if missing
        const matchingTarget = targetWatches.find(
          (w) => (w.searchGroupId || w.id) === groupKey,
        );
        await db.delete(watches).where(eq(watches.id, shadowWatch.id));
        if (
          matchingTarget &&
          !matchingTarget.sourceTweetId &&
          shadowWatch.sourceTweetId
        ) {
          await db
            .update(watches)
            .set({
              sourceTweetId: shadowWatch.sourceTweetId,
              sourceTweetUrl: shadowWatch.sourceTweetUrl,
              sourceTwitterHandle: shadowWatch.sourceTwitterHandle,
            })
            .where(eq(watches.id, matchingTarget.id));
        }
      } else {
        await db
          .update(watches)
          .set({ userId: targetUser.id })
          .where(eq(watches.id, shadowWatch.id));
        targetSearchGroups.add(groupKey);
        movedWatches += 1;
      }
    }

    // Clear twitterId on shadow user first to avoid unique constraint violation, then delete shadow user
    await db
      .update(authUsers)
      .set({ twitterId: null })
      .where(eq(authUsers.id, existingOwner.id));

    await db.delete(authUsers).where(eq(authUsers.id, existingOwner.id));
  }

  await db
    .update(authUsers)
    .set({
      twitterId,
      twitterHandle,
      twitterLinkedAt: new Date(),
    })
    .where(eq(authUsers.id, targetUser.id));

  const limit = getWatchLimitForUser(targetUser);
  const paused = await pauseExcessWatches(targetUser.id, limit);

  return {
    userId: targetUser.id,
    twitterId,
    twitterHandle,
    movedWatches,
    pausedExcess: paused.length,
  };
}
