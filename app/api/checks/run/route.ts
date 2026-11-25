/**
 * @title GET|POST /api/checks/run
 * @notice Cron endpoint: run checks for `watching` watches that are due.
 * @dev Vercel Cron invokes every 15 minutes. Due logic uses plan baseline/ceiling.
 *      Groups run oldest-check-first so a full queue still reaches every alert.
 *      Protected by Authorization: Bearer CRON_SECRET when CRON_SECRET is set.
 * @custom:env TAVILY_API_KEY, MONID_API_KEY, RETRIEVAL_PROVIDER, CRON_SECRET (optional), TAVILY_CACHE_TTL_MS
 */
import { NextResponse } from "next/server";
import { CHECKS_CRON_TIME_BUDGET_MS } from "@/lib/constants";
import { getEffectivePlansForUsers } from "@/lib/billing/entitlements";
import { isCheckDeadlineError, runCheckForSearchGroup } from "@/lib/check";
import { initDb } from "@/lib/db";
import { isWatchDue } from "@/lib/monitoring-plan";
import { pruneExpiredRetrievalCache } from "@/lib/retrieval/persist";
import { runWithRetrievalCache, missingRetrievalApiKey } from "@/lib/retrieval";
import {
  groupWatchingBySearchGroup,
  searchGroupIsDue,
  sortGroupsByStaleness,
} from "@/lib/search-group";
import { listWatchingWatches } from "@/lib/watches";

/**
 * @notice Batch check all due active watches within a time budget.
 * @return 200 { ok, checked, skipped, deferred, triggered, errors, results } | 401 | 503
 */
async function handle(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const missingKey = missingRetrievalApiKey();
  if (missingKey) {
    return NextResponse.json({ error: missingKey }, { status: 503 });
  }

  const started = Date.now();
  const deadlineAt = started + CHECKS_CRON_TIME_BUDGET_MS;
  await initDb();
  void pruneExpiredRetrievalCache();

  return runWithRetrievalCache(
    async () => {
      const allWatching = await listWatchingWatches();
      const now = new Date();
      const plans = await getEffectivePlansForUsers(
        allWatching.map((w) => w.userId),
        now.getTime(),
      );

      const dueGroups = sortGroupsByStaleness(
        groupWatchingBySearchGroup(allWatching).filter((members) =>
          searchGroupIsDue(members, (watch) =>
            isWatchDue(watch, now, plans.get(watch.userId) ?? "free"),
          ),
        ),
      );
      const dueWatchCount = dueGroups.reduce((n, g) => n + g.length, 0);
      const skipped = allWatching.length - dueWatchCount;

      let triggered = 0;
      let deferred = 0;
      const errors: Array<{ watch_id: string; error: string }> = [];
      const results: Array<{
        watch_id: string;
        check_id: string;
        sources_retrieved: number;
        sources_evaluated: number;
        should_notify: boolean;
        top_verdict: string;
      }> = [];

      for (const members of dueGroups) {
        if (Date.now() >= deadlineAt) {
          deferred = dueWatchCount - results.length - errors.length;
          break;
        }
        try {
          const groupResults = await runCheckForSearchGroup(members, {
            plansByUser: plans,
            deadlineAt,
          });
          for (const result of groupResults) {
            if (result.triggered) triggered += 1;
            results.push({
              watch_id: result.watchId,
              check_id: result.checkId,
              sources_retrieved: result.sourcesRetrieved,
              sources_evaluated: result.sourcesEvaluated,
              should_notify: result.decision.outcome === "notify",
              top_verdict: result.decision.top_verdict,
            });
          }
        } catch (err) {
          if (isCheckDeadlineError(err)) {
            deferred = dueWatchCount - results.length - errors.length;
            break;
          }
          for (const watch of members) {
            errors.push({
              watch_id: watch.id,
              error: err instanceof Error ? err.message : "Check failed",
            });
          }
        }
      }

      return NextResponse.json({
        ok: true,
        checked: results.length,
        skipped,
        deferred,
        triggered,
        errors,
        results,
      });
    },
    { persist: true },
  );
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
