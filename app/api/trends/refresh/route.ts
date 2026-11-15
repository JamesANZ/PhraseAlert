/**
 * @title GET|POST /api/trends/refresh
 * @notice Daily cron: rebuilds the shared worldwide suggested-alert board.
 * @dev Protected by Authorization: Bearer CRON_SECRET when CRON_SECRET is set.
 *      A board already stored today is left in place.
 */
import { NextResponse } from "next/server";
import { postgresTrendBoardStore } from "@/lib/trends-cache";
import { refreshTrendBoard } from "@/lib/trends";

export const maxDuration = 300;

async function handle(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const summary = await refreshTrendBoard({ store: postgresTrendBoardStore });
  return NextResponse.json({ ok: true, ...summary });
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
