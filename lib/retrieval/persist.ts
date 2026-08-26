/**
 * @title Neon-backed Tavily result cache
 * @notice Stores search/extract JSON until expires_at so later cron ticks reuse it.
 * @dev Failures are swallowed by RetrievalCache. Hits do not add Tavily credits.
 * @custom:env TAVILY_CACHE_TTL_MS
 */
import { and, eq, gt, lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { retrievalCache } from "@/lib/db/schema";
import { tavilyCacheTtlMs } from "./cache";
import type { RetrievalPersist } from "./cache";
import type { TavilyExtractResult, TavilySearchResponse } from "./tavily";

function expiresAt(): Date {
  return new Date(Date.now() + tavilyCacheTtlMs());
}

/** @notice Neon implementation of RetrievalPersist. */
export const neonRetrievalPersist: RetrievalPersist = {
  async getSearch(key) {
    const rows = await db
      .select()
      .from(retrievalCache)
      .where(
        and(
          eq(retrievalCache.cacheKey, key),
          eq(retrievalCache.kind, "search"),
          gt(retrievalCache.expiresAt, new Date()),
        ),
      )
      .limit(1);
    const payload = rows[0]?.payload;
    if (!payload || typeof payload !== "object") return undefined;
    const results = (payload as TavilySearchResponse).results;
    if (!Array.isArray(results)) return undefined;
    return { results };
  },

  async setSearch(key, value) {
    const payload = { results: value.results ?? [] };
    await db
      .insert(retrievalCache)
      .values({
        cacheKey: key,
        kind: "search",
        payload,
        expiresAt: expiresAt(),
      })
      .onConflictDoUpdate({
        target: retrievalCache.cacheKey,
        set: { kind: "search", payload, expiresAt: expiresAt() },
      });
  },

  async getExtract(key) {
    const rows = await db
      .select()
      .from(retrievalCache)
      .where(
        and(
          eq(retrievalCache.cacheKey, key),
          eq(retrievalCache.kind, "extract"),
          gt(retrievalCache.expiresAt, new Date()),
        ),
      )
      .limit(1);
    if (rows.length === 0) return undefined;
    const payload = rows[0]?.payload;
    if (!payload || typeof payload !== "object") return undefined;
    const row = payload as TavilyExtractResult;
    if (!row.url || !row.raw_content) return undefined;
    return row;
  },

  async setExtract(key, value) {
    if (!value) return;
    await db
      .insert(retrievalCache)
      .values({
        cacheKey: key,
        kind: "extract",
        payload: value,
        expiresAt: expiresAt(),
      })
      .onConflictDoUpdate({
        target: retrievalCache.cacheKey,
        set: { kind: "extract", payload: value, expiresAt: expiresAt() },
      });
  },
};

/** @notice Drop expired rows. Best-effort; cron continues if this fails. */
export async function pruneExpiredRetrievalCache(): Promise<void> {
  try {
    await db
      .delete(retrievalCache)
      .where(lt(retrievalCache.expiresAt, new Date()));
  } catch {
    // non-fatal
  }
}
