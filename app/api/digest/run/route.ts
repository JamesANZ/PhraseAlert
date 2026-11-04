/**
 * @title GET|POST /api/digest/run
 * @notice Weekly cron endpoint: sends personal + collective digest emails to subscribed users.
 * @dev Protected by Authorization: Bearer CRON_SECRET when CRON_SECRET is set.
 */
import { NextResponse } from "next/server";
import { CHECKS_CRON_TIME_BUDGET_MS } from "@/lib/constants";
import { initDb } from "@/lib/db";
import { runWeeklyDigests } from "@/lib/digest/runner";

async function handle(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const deadlineAt = Date.now() + CHECKS_CRON_TIME_BUDGET_MS;
  await initDb();

  const summary = await runWeeklyDigests({ deadlineAt });

  return NextResponse.json({
    ok: true,
    ...summary,
  });
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
