/**
 * @title Alerts dashboard
 * @notice Server-rendered list of the user's alerts with plan/limit banner.
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { AlertSuggestions } from "@/components/AlertSuggestions";
import { BellIcon } from "@/components/BellIcons";
import { DatabaseQuotaPage } from "@/components/DatabaseQuota";
import { SubscriptionPanel } from "@/components/SubscriptionPanel";
import { WatchList } from "@/components/WatchList";
import { auth } from "@/lib/auth";
import { getBillingStatus } from "@/lib/billing/entitlements";
import { ensureWatchCategories } from "@/lib/categorize";
import { initDb } from "@/lib/db";
import { isDatabaseQuotaError } from "@/lib/db/quota";
import { sharePath } from "@/lib/share";
import { ensureMissingShareTokens, listWatches } from "@/lib/watches";

export default async function WatchesPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login?callbackUrl=/watches");
  }

  try {
    return await renderWatches(session.user.id, session.user.email ?? null);
  } catch (err) {
    if (isDatabaseQuotaError(err)) return <DatabaseQuotaPage />;
    throw err;
  }
}

async function renderWatches(userId: string, sessionEmail: string | null) {
  await initDb();
  const listedWatches = await listWatches(userId);
  after(async () => {
    await ensureWatchCategories(listedWatches, userId);
  });
  const watches = await ensureMissingShareTokens(listedWatches, userId);
  const activeCount = watches.filter(
    (watch) => watch.status === "watching",
  ).length;
  const billing = await getBillingStatus(userId);
  const limit = billing?.watchLimit ?? 3;

  const periodLabel = billing?.planPeriodEnd
    ? billing.planPeriodEnd.toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : null;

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
    allowedSources: w.spec.allowed_sources,
    pageTargetSite: w.spec.page_target?.site_domain ?? null,
    sharePath: w.shareToken ? sharePath(w.shareToken) : "",
    starred: w.starred,
  }));

  return (
    <main className="page-shell page-shell-app">
      <div className="app-page app-page-wide">
        <header className="app-page-head">
          <div className="app-page-head-row">
            <div>
              <h1>
                <BellIcon size={24} ringing />
                My alerts
              </h1>
              <p className="app-page-lede">
                Future outcomes we&apos;re watching for you.
              </p>
            </div>
            <Link className="btn btn-primary" href="/watches/new">
              <BellIcon size={16} ringing />
              New alert
            </Link>
          </div>
          <SubscriptionPanel
            effectivePlan={billing?.effectivePlan ?? "free"}
            billingMode={billing?.billingMode ?? "none"}
            activeCount={activeCount}
            watchLimit={limit}
            email={sessionEmail ?? billing?.email ?? null}
            phoneE164={billing?.phoneE164 ?? null}
            periodLabel={periodLabel}
            weeklyDigestEnabled={billing?.weeklyDigestEnabled ?? true}
            twitterHandle={billing?.twitterHandle ?? null}
          />
        </header>
        <AlertSuggestions />
        <WatchList watches={items} />
      </div>
    </main>
  );
}
