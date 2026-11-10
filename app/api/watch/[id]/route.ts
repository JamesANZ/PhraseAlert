/**
 * @title /api/watch/[id]
 * @notice Get, pause/resume, or delete a single watch owned by the session user.
 * @custom:auth Required session
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUserId } from "@/lib/auth/session";
import {
  MAX_ALLOWED_SOURCES,
  normalizeSourceStem,
  parseSourceStems,
} from "@/lib/source-restriction";
import {
  deleteWatch,
  getWatch,
  setWatchStarred,
  updateWatchSources,
  updateWatchStatus,
} from "@/lib/watches";

const PatchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.enum(["pause", "resume", "star", "unstar"]),
  }),
  z.object({
    action: z.literal("set_sources"),
    allowed_sources: z.array(z.string()).max(MAX_ALLOWED_SOURCES),
  }),
]);

/** @notice GET — fetch one watch by id. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await requireUserId();
    const { id } = await params;
    const watch = await getWatch(id, userId);
    if (!watch) {
      return NextResponse.json({ error: "Alert not found" }, { status: 404 });
    }
    return NextResponse.json({ watch });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    if (message === "Unauthorized") {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

/** @notice PATCH — pause, resume, or star a watch. Resume may 403 if at active watch limit. */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await requireUserId();
    const { id } = await params;
    const body = PatchSchema.parse(await request.json());

    if (body.action === "set_sources") {
      const rawSources = body.allowed_sources
        .map((s) => s.trim())
        .filter(Boolean);
      for (const rawSource of rawSources) {
        if (!normalizeSourceStem(rawSource, { keepPath: true })) {
          return NextResponse.json(
            {
              error: `Invalid source "${rawSource}". Enter a public domain like sec.gov or URL stem like sec.gov/edgar.`,
            },
            { status: 400 },
          );
        }
      }
      const allowedSources = parseSourceStems(rawSources, { keepPath: true });
      const watch = await updateWatchSources(id, userId, allowedSources);
      if (!watch) {
        return NextResponse.json({ error: "Alert not found" }, { status: 404 });
      }
      return NextResponse.json({ watch });
    }

    if (body.action === "star" || body.action === "unstar") {
      const watch = await setWatchStarred(id, userId, body.action === "star");
      if (!watch) {
        return NextResponse.json({ error: "Alert not found" }, { status: 404 });
      }
      return NextResponse.json({ watch });
    }

    const status = body.action === "pause" ? "paused" : "watching";
    const watch = await updateWatchStatus(id, userId, status);
    if (!watch) {
      return NextResponse.json({ error: "Alert not found" }, { status: 404 });
    }
    return NextResponse.json({ watch });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    if (message === "Unauthorized") {
      return NextResponse.json({ error: message }, { status: 401 });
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

/** @notice DELETE — permanently remove watch. */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await requireUserId();
    const { id } = await params;
    const deleted = await deleteWatch(id, userId);
    if (!deleted) {
      return NextResponse.json({ error: "Alert not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    if (message === "Unauthorized") {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
