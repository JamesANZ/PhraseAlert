/**
 * @title GET|PUT /api/digest/preferences
 * @notice Read or update the authenticated user's weekly digest email preference.
 * @custom:auth Required session
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUserId } from "@/lib/auth/session";
import { getUser, setUserWeeklyDigest } from "@/lib/billing/entitlements";
import { initDb } from "@/lib/db";

const BodySchema = z.object({
  enabled: z.boolean(),
});

export async function GET() {
  try {
    await initDb();
    const userId = await requireUserId();
    const user = await getUser(userId);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({
      weeklyDigestEnabled: user.weeklyDigestEnabled ?? true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed";
    const status = message === "Unauthorized" ? 401 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function PUT(request: Request) {
  try {
    await initDb();
    const userId = await requireUserId();
    const user = await getUser(userId);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = BodySchema.parse(await request.json());
    await setUserWeeklyDigest(userId, body.enabled);

    return NextResponse.json({
      ok: true,
      weeklyDigestEnabled: body.enabled,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed";
    const status = message === "Unauthorized" ? 401 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
