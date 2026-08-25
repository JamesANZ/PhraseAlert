/**
 * @title POST /api/watch/[id]/share
 * @notice Create or return the unlisted public share path for an owned alert.
 * @custom:auth Required session
 */
import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth/session";
import { initDb } from "@/lib/db";
import { sharePath } from "@/lib/share";
import { ensureShareToken } from "@/lib/watches";

/**
 * @notice Ensure a share token exists and return the public path.
 * @return 200 { token, path } | 401 | 404
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await requireUserId();
    const { id } = await params;
    await initDb();
    const token = await ensureShareToken(id, userId);
    if (!token) {
      return NextResponse.json({ error: "Alert not found" }, { status: 404 });
    }
    return NextResponse.json({ token, path: sharePath(token) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    if (message === "Unauthorized") {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
