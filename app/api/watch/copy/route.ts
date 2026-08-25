/**
 * @title POST /api/watch/copy
 * @notice Copy a shared alert onto the session user's account.
 * @dev Joins the source search group so cron only retrieves once for all copies.
 * @custom:auth Required session
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUserId } from "@/lib/auth/session";
import { initDb } from "@/lib/db";
import { extractShareToken } from "@/lib/share";
import { copySharedWatch } from "@/lib/watches";

const BodySchema = z.object({
  token: z.string().trim().min(1),
});

/**
 * @notice Duplicate a public share onto this user.
 * @return 200 { watch, alreadyHad } | 401 | 403 limit | 404
 */
export async function POST(request: Request) {
  try {
    await initDb();
    const userId = await requireUserId();
    const body = BodySchema.parse(await request.json());
    const token = extractShareToken(body.token);
    if (!token) {
      return NextResponse.json({ error: "Alert not found" }, { status: 404 });
    }

    const result = await copySharedWatch(token, userId);
    return NextResponse.json({
      watch: result.watch,
      alreadyHad: result.alreadyHad,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    if (message === "Unauthorized") {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    if (message === "Alert not found") {
      return NextResponse.json({ error: message }, { status: 404 });
    }
    const status =
      message.includes("Alert limit") || message.includes("Watch limit")
        ? 403
        : 400;
    return NextResponse.json(
      {
        error: message,
        upgradeUrl: status === 403 ? "/billing" : undefined,
      },
      { status },
    );
  }
}
