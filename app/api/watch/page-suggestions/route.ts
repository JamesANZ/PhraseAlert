/**
 * @title POST /api/watch/page-suggestions
 * @notice Read a pasted web page and return specific alert suggestions from its content.
 * @dev Does not persist a watch. Pre-filters generated candidates through the Jev specificity gate.
 * @custom:auth Required session
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUserId } from "@/lib/auth/session";
import { initDb } from "@/lib/db";
import { suggestAlertsFromPage } from "@/lib/page-suggestions";
import { singlePublicPageUrl } from "@/lib/page-url";
import { listWatches } from "@/lib/watches";

const BodySchema = z.object({
  url: z.string().trim().min(8).max(500),
});

export async function POST(request: Request) {
  try {
    await initDb();
    const userId = await requireUserId();
    const body = BodySchema.parse(await request.json());
    const canonicalUrl = singlePublicPageUrl(body.url);
    if (!canonicalUrl) {
      return NextResponse.json(
        { error: "Please provide a valid public http(s) link." },
        { status: 400 },
      );
    }

    const watches = await listWatches(userId);
    const result = await suggestAlertsFromPage({
      url: canonicalUrl,
      existingRawInputs: watches.map((w) => w.rawInput),
    });

    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    if (message === "Unauthorized") {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
