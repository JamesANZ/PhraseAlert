/**
 * @title Postgres trend board
 * @notice Stores the single worldwide daily suggested-alert board.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { trendBoards } from "@/lib/db/schema";
import {
  TREND_BOARD_KEY,
  parseTrendBoard,
  type TrendBoard,
  type TrendBoardStore,
} from "@/lib/trends";

/** @notice Neon implementation of TrendBoardStore. */
export const postgresTrendBoardStore: TrendBoardStore = {
  async get() {
    const rows = await db
      .select()
      .from(trendBoards)
      .where(eq(trendBoards.cacheKey, TREND_BOARD_KEY))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    const board = parseTrendBoard(row.payload);
    if (!board) return null;
    return { board, expiresAt: row.expiresAt };
  },

  async save(board, expiresAt) {
    await db
      .insert(trendBoards)
      .values({
        cacheKey: TREND_BOARD_KEY,
        payload: board,
        fetchedAt: new Date(board.fetchedAt),
        expiresAt,
      })
      .onConflictDoUpdate({
        target: trendBoards.cacheKey,
        set: {
          payload: board,
          fetchedAt: new Date(board.fetchedAt),
          expiresAt,
        },
      });
  },
};

/**
 * @notice Read the cached board. Missing or invalid payloads return null.
 */
export async function readTrendBoard(): Promise<TrendBoard | null> {
  const row = await postgresTrendBoardStore.get();
  return row?.board ?? null;
}
