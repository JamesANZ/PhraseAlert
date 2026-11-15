/**
 * @title GET|POST /api/twitter/discover/run
 * @notice Cron that searches curated famous accounts and posts new specific replies.
 * @dev Protected by `CRON_SECRET` Bearer token or master-account session.
 *      Posts at most 2 replies per run and 8 per UTC day. Production Vercel Cron
 *      calls this every 2 hours.
 */
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isMasterAccount } from "@/lib/constants";
import { initDb } from "@/lib/db";
import { runFamousDiscoveryAutopost } from "@/lib/twitter/discover";

export const maxDuration = 300;

async function isAuthorized(request: Request): Promise<boolean> {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    return true;
  }
  const session = await auth();
  if (isMasterAccount(session?.user?.email)) {
    return true;
  }
  return !cronSecret;
}

async function handle(request: Request) {
  if (!(await isAuthorized(request))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await initDb();
  try {
    const summary = await runFamousDiscoveryAutopost();
    return NextResponse.json({
      ok: true,
      searched: summary.searched,
      newlyQueued: summary.newlyQueued,
      posted: summary.posted.length,
      skippedForCap: summary.skippedForCap,
      skipped: summary.skipped,
      errors: summary.errors,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to post famous-account replies",
      },
      { status: 500 },
    );
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
