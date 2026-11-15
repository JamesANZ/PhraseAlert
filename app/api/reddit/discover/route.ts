/**
 * @title GET|POST /api/reddit/discover
 * @notice Master-account admin API for the Reddit discovery queue and 1-click replies.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { isMasterAccount } from "@/lib/constants";
import { initDb } from "@/lib/db";
import {
  actOnRedditCandidate,
  discoverSubredditWishes,
  ingestRedditInputToQueue,
  listRedditCandidates,
} from "@/lib/reddit/discover";

async function requireMaster() {
  const session = await auth();
  if (!session?.user?.email || !isMasterAccount(session.user.email)) {
    throw new Error("Unauthorized");
  }
}

export async function GET() {
  try {
    await requireMaster();
    await initDb();
    const candidates = await listRedditCandidates();
    return NextResponse.json({ candidates });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed";
    return NextResponse.json(
      { error: message },
      { status: message === "Unauthorized" ? 401 : 400 },
    );
  }
}

const PostBodySchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("crawl"),
    subreddits: z.array(z.string()).optional(),
  }),
  z.object({
    mode: z.literal("manual"),
    thingUrlOrId: z.string().optional(),
    phraseOverride: z.string().optional(),
  }),
  z.object({
    mode: z.literal("action"),
    id: z.string().min(1),
    action: z.enum(["post", "dismiss"]),
    customReplyText: z.string().optional(),
  }),
]);

export async function POST(request: Request) {
  try {
    await requireMaster();
    await initDb();
    const body = PostBodySchema.parse(await request.json());

    if (body.mode === "crawl") {
      const result = await discoverSubredditWishes(body.subreddits);
      return NextResponse.json({ ok: true, ...result });
    }

    if (body.mode === "manual") {
      const result = await ingestRedditInputToQueue({
        thingUrlOrId: body.thingUrlOrId,
        phraseOverride: body.phraseOverride,
      });
      if (result.status === "skipped") {
        return NextResponse.json(
          { ok: false, error: result.reason },
          { status: 422 },
        );
      }
      return NextResponse.json({ ok: true, candidate: result.candidate });
    }

    const updated = await actOnRedditCandidate({
      id: body.id,
      action: body.action,
      customReplyText: body.customReplyText,
    });
    if (!updated) {
      return NextResponse.json(
        { error: "Candidate not found" },
        { status: 404 },
      );
    }
    return NextResponse.json({ ok: true, candidate: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    return NextResponse.json(
      { error: message },
      { status: message === "Unauthorized" ? 401 : 400 },
    );
  }
}
