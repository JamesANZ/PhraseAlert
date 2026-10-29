/**
 * @title Postgres suggestion cache
 * @notice Stores generated alert phrases until expires_at.
 * @dev Separate from retrieval_cache so page-search rows stay about URLs.
 */
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/lib/db";
import { suggestionCache } from "@/lib/db/schema";
import type { SuggestionCache } from "@/lib/suggestions";

/** @notice Neon implementation of SuggestionCache. */
export const postgresSuggestionCache: SuggestionCache = {
  async get(key) {
    const rows = await db
      .select()
      .from(suggestionCache)
      .where(
        and(
          eq(suggestionCache.cacheKey, key),
          gt(suggestionCache.expiresAt, new Date()),
        ),
      )
      .limit(1);
    const value = rows[0]?.suggestions;
    if (!Array.isArray(value)) return null;
    const phrases = value.filter(
      (item): item is string =>
        typeof item === "string" && item.trim().length > 0,
    );
    return phrases.length > 0 ? phrases : null;
  },

  async set(key, suggestions, ttlMs) {
    const expiresAt = new Date(Date.now() + ttlMs);
    await db
      .insert(suggestionCache)
      .values({ cacheKey: key, suggestions, expiresAt })
      .onConflictDoUpdate({
        target: suggestionCache.cacheKey,
        set: { suggestions, expiresAt },
      });
  },
};
