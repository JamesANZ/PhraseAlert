/**
 * @title Alerts dashboard
 * @notice Server-rendered list of the user's alerts with plan/limit banner.
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { WatchList } from "@/components/WatchList";
import { auth } from "@/lib/auth";
import { getBillingStatus } from "@/lib/billing/entitlements";
import { ensureWatchCategories } from "@/lib/categorize";
import { initDb } from "@/lib/db";
import { sharePath } from "@/lib/share";
import {
  countActiveWatches,
  ensureMissingShareTokens,
  listWatches,
} from "@/lib/watches";

export default async function WatchesPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login?callbackUrl=/watches");
  }

  await initDb();
  const userId = session.user.id;
  const watches = await ensureMissingShareTokens(
    await ensureWatchCategories(await listWatches(userId), userId),
    userId,
  );
  const activeCount = await countActiveWatches(userId);
  const billing = await getBillingStatus(userId);
  const limit = billing?.watchLimit ?? 3;
  const planLabel =
    billing?.effectivePlan === "max"
      ? "Max"
      : billing?.effectivePlan === "plus"
        ? "Plus"
        : "Free";

  const items = watches.map((w) => ({
    id: w.id,
    rawInput: w.rawInput,
    clarifiedStatement: w.spec.clarified_statement,
    status: w.status,
    createdAt: w.createdAt,
    triggeredAt: w.triggeredAt,
    lastActivityAt: w.lastActivityAt,
    lastViewedAt: w.lastViewedAt,
    category: w.spec.category,
    sharePath: w.shareToken ? sharePath(w.shareToken) : "",
  }));

  return (
    <main className="page-shell page-shell-app">
      <div className="app-page app-page-wide">
        <header className="app-page-head">
          <h1>My alerts</h1>
          <p className="app-page-lede">
            Phrases we&apos;re watching across the web.
          </p>
          <div className="app-page-stats">
            <span className="app-page-stat">
              {activeCount} of {limit} active
            </span>
            <span className="app-page-stat-sep" aria-hidden="true">
              ·
            </span>
            <span className="app-page-stat">{planLabel} plan</span>
            <span className="app-page-stat-sep" aria-hidden="true">
              ·
            </span>
            <span className="app-page-stat">{session.user.email}</span>
          </div>
          <div className="app-page-actions">
            <Link className="btn btn-primary btn-small" href="/watches/new">
              New alert
            </Link>
            {billing?.effectivePlan !== "max" && (
              <Link className="btn btn-ghost btn-small" href="/billing">
                {billing?.effectivePlan === "plus"
                  ? "Upgrade to Max"
                  : "Upgrade"}
              </Link>
            )}
          </div>
        </header>
        <WatchList watches={items} />
      </div>
    </main>
  );
}
