/**
 * @title POST /api/watch/read-all
 * @notice Mark every unread watch for the session user as viewed.
 * @custom:auth Required session
 */
import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth/session";
import { initDb } from "@/lib/db";
import { markAllWatchesViewed } from "@/lib/watches";

/** @notice POST — stamp lastViewedAt on all unread owned watches. */
export async function POST() {
  try {
    await initDb();
    const userId = await requireUserId();
    const marked = await markAllWatchesViewed(userId);
    return NextResponse.json({ ok: true, marked });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    if (message === "Unauthorized") {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
