/**
 * @title POST /api/watch/confirm
 * @notice Finalize and persist a watch after the user has clarified a CLEAR sentence.
 * @dev Re-runs vagueness on clarified text, compiles WatchSpec, inserts watch row.
 * @custom:auth Required session
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUserId } from "@/lib/auth/session";
import { getEffectivePlan, getUser } from "@/lib/billing/entitlements";
import {
  applyAllowedSources,
  assessVagueness,
  compileWatchSpec,
} from "@/lib/compiler";
import { initDb } from "@/lib/db";
import { checkFrequencyForPlan } from "@/lib/monitoring-plan";
import { applyPageTarget, capturePage } from "@/lib/page-watch";
import {
  MAX_ALLOWED_SOURCES,
  normalizeSourceStem,
  parseSourceStems,
} from "@/lib/source-restriction";
import { createWatch, listWatchCategories } from "@/lib/watches";
import type { PageTarget } from "@/types";

const BodySchema = z.object({
  raw_input: z.string().trim().min(3).max(500),
  clarified_statement: z.string().trim().min(3).max(1000).optional(),
  ignore_page: z.boolean().optional(),
  allowed_sources: z.array(z.string()).max(MAX_ALLOWED_SOURCES).optional(),
});

/**
 * @notice Compile and save watch.
 * @return 200 { watch } | 400 still VAGUE | 403 watch limit | 401 unauthorized
 */
export async function POST(request: Request) {
  try {
    await initDb();
    const userId = await requireUserId();
    const body = BodySchema.parse(await request.json());
    const clarified = body.clarified_statement ?? body.raw_input;

    const rawSources = (body.allowed_sources ?? [])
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

    const vagueness = await assessVagueness(clarified);
    if (vagueness.classification === "VAGUE") {
      return NextResponse.json(
        {
          error:
            "That alert is still too vague. Pick a more specific suggestion or rewrite it.",
          classification: "VAGUE",
          interpretations: vagueness.interpretations ?? [],
          reasoning: vagueness.reasoning,
        },
        { status: 400 },
      );
    }

    let pageTarget: PageTarget | null = null;
    if (!body.ignore_page) {
      const captured = await capturePage(body.raw_input, clarified);
      if (captured.status === "unreadable") {
        return NextResponse.json(
          {
            error:
              "We couldn't read that page. You can watch the open web for this phrase instead.",
            page_unreadable: true,
            page_preview: captured.preview,
          },
          { status: 400 },
        );
      }
      if (captured.status === "already_true") {
        return NextResponse.json(
          {
            error:
              "This page already says that. Rewrite the alert if you are waiting for a later change.",
            already_true: true,
            quote: captured.preview.quote,
            page_preview: captured.preview,
          },
          { status: 400 },
        );
      }
      if (captured.status === "ready") pageTarget = captured.target;
    }

    const user = await getUser(userId);
    const effectivePlan = user ? getEffectivePlan(user) : "free";

    const existingCategories = await listWatchCategories(userId);

    const compiled = await compileWatchSpec(body.raw_input, {
      clarifiedStatement: clarified,
      userId,
      createdAt: new Date().toISOString(),
      checkFrequency: checkFrequencyForPlan(effectivePlan),
      existingCategories,
      allowedSources,
    });
    const withPageTarget = pageTarget
      ? applyPageTarget(compiled, pageTarget)
      : compiled;
    const spec =
      allowedSources.length > 0 && pageTarget
        ? applyAllowedSources(withPageTarget, allowedSources)
        : withPageTarget;

    const watch = await createWatch(spec, userId);
    return NextResponse.json({ watch });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    if (message === "Unauthorized") {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    const status =
      message.includes("Alert limit") ||
      message.includes("Watch limit") ||
      message.includes("Free tier")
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
