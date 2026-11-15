/**
 * @title Reddit shadow accounts and account merging
 * @notice Manages unclaimed Reddit shadow accounts
 *         (`reddit_<username>@unclaimed.phrasealert.internal`) and merges their watches
 *         into a web user when the user signs in with Reddit or links Reddit on
 *         `/billing` or `/watches`.
 */
import { eq } from "drizzle-orm";
import { pauseExcessWatches } from "@/lib/billing/enforce-limits";
import { getWatchLimitForUser } from "@/lib/billing/entitlements";
import { db } from "@/lib/db";
import { authUsers, watches, type DbUser } from "@/lib/db/schema";
import { isUnclaimedTwitterEmail } from "@/lib/twitter/format";
import {
  buildUnclaimedRedditEmail,
  isUnclaimedRedditEmail,
  normalizeRedditUsername,
  UNCLAIMED_REDDIT_EMAIL_DOMAIN,
} from "./format";

export {
  buildUnclaimedRedditEmail,
  isUnclaimedRedditEmail,
  normalizeRedditUsername,
  UNCLAIMED_REDDIT_EMAIL_DOMAIN,
};

/**
 * @notice Look up a user by Reddit account id (the unique merge key).
 */
export async function getUserByRedditId(
  redditId: string,
): Promise<DbUser | null> {
  const cleanId = redditId.trim();
  if (!cleanId) return null;
  const rows = await db
    .select()
    .from(authUsers)
    .where(eq(authUsers.redditId, cleanId))
    .limit(1);
  return rows[0] ?? null;
}

export interface RedditProfileInput {
  redditId: string;
  redditUsername: string;
  name?: string | null;
  image?: string | null;
}

/**
 * @notice Find an existing user by `redditId`, then by the username shadow email, or create a Free shadow user.
 * @dev Username is only the email key. A rename updates `redditUsername` on the id match and does not insert a second user.
 */
export async function getOrCreateRedditUser(
  profile: RedditProfileInput,
): Promise<DbUser> {
  const redditId = profile.redditId.trim();
  const redditUsername = normalizeRedditUsername(profile.redditUsername);
  if (!redditId || !redditUsername) {
    throw new Error("redditId and redditUsername are required");
  }

  const byId = await getUserByRedditId(redditId);
  if (byId) {
    if (byId.redditUsername !== redditUsername) {
      const updated = await db
        .update(authUsers)
        .set({
          redditUsername,
          ...(profile.name && !byId.name ? { name: profile.name } : {}),
          ...(profile.image && !byId.image ? { image: profile.image } : {}),
        })
        .where(eq(authUsers.id, byId.id))
        .returning();
      return updated[0] ?? byId;
    }
    return byId;
  }

  const syntheticEmail = buildUnclaimedRedditEmail(redditUsername);
  const byEmail = await db
    .select()
    .from(authUsers)
    .where(eq(authUsers.email, syntheticEmail))
    .limit(1);
  if (byEmail[0]) {
    const updated = await db
      .update(authUsers)
      .set({
        redditId,
        redditUsername,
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
      name: profile.name ?? `u/${redditUsername}`,
      image: profile.image ?? null,
      plan: "free",
      billingMode: "none",
      redditId,
      redditUsername,
      weeklyDigestEnabled: false,
    })
    .returning();

  const created = inserted[0];
  if (!created) {
    throw new Error("Failed to create Reddit shadow user");
  }
  return created;
}

export interface MergeRedditResult {
  userId: string;
  redditId: string;
  redditUsername: string;
  movedWatches: number;
  pausedExcess: number;
}

/**
 * @notice Link a Reddit account to `targetUserId` and merge watches from a prior shadow user.
 * @dev Refuses when another claimed account already owns this `redditId`. On a search-group
 *      collision, deletes the shadow watch and backfills Reddit source columns onto the target
 *      when the target has none. Clears `redditId` before deleting the shadow user.
 */
export async function mergeRedditIntoUser(params: {
  targetUserId: string;
  redditId: string;
  redditUsername: string;
}): Promise<MergeRedditResult> {
  const redditId = params.redditId.trim();
  const redditUsername = normalizeRedditUsername(params.redditUsername);
  if (!params.targetUserId || !redditId || !redditUsername) {
    throw new Error("targetUserId, redditId, and redditUsername are required");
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

  const existingOwner = await getUserByRedditId(redditId);
  let movedWatches = 0;

  if (existingOwner && existingOwner.id !== targetUser.id) {
    const ownerEmailIsUnclaimed =
      isUnclaimedTwitterEmail(existingOwner.email) ||
      isUnclaimedRedditEmail(existingOwner.email);
    if (!ownerEmailIsUnclaimed && existingOwner.redditLinkedAt) {
      throw new Error(
        "This Reddit account is already linked to another PhraseAlert account.",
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
        const matchingTarget = targetWatches.find(
          (w) => (w.searchGroupId || w.id) === groupKey,
        );
        await db.delete(watches).where(eq(watches.id, shadowWatch.id));
        if (
          matchingTarget &&
          !matchingTarget.sourceRedditCommentId &&
          shadowWatch.sourceRedditCommentId
        ) {
          await db
            .update(watches)
            .set({
              sourceRedditCommentId: shadowWatch.sourceRedditCommentId,
              sourceRedditUrl: shadowWatch.sourceRedditUrl,
              sourceRedditUsername: shadowWatch.sourceRedditUsername,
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

    await db
      .update(authUsers)
      .set({ redditId: null })
      .where(eq(authUsers.id, existingOwner.id));

    await db.delete(authUsers).where(eq(authUsers.id, existingOwner.id));
  }

  const redditLinkedAt = new Date();
  await db
    .update(authUsers)
    .set({
      redditId,
      redditUsername,
      redditLinkedAt,
    })
    .where(eq(authUsers.id, targetUser.id));

  const limit = getWatchLimitForUser({
    ...targetUser,
    redditId,
    redditUsername,
    redditLinkedAt,
  });
  const paused = await pauseExcessWatches(targetUser.id, limit);

  return {
    userId: targetUser.id,
    redditId,
    redditUsername,
    movedWatches,
    pausedExcess: paused.length,
  };
}
