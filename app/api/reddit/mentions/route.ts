/**
 * @title GET|POST /api/reddit/mentions
 * @notice Cron / admin endpoint that polls u/PhraseAlertBot inbox and clarification replies.
 * @dev Protected by `CRON_SECRET` Bearer token or master-account session. Open only when CRON_SECRET is unset.
 */
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isMasterAccount } from "@/lib/constants";
import { initDb } from "@/lib/db";
import { pollAndProcessMentions } from "@/lib/reddit/mentions";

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
    const summary = await pollAndProcessMentions();
    return NextResponse.json({
      ok: true,
      ...summary,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to process Reddit mentions",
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
