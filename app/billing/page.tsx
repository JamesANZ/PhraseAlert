import Link from "next/link";
import { redirect } from "next/navigation";
import { BillingActions } from "@/components/BillingActions";
import { SmsPhoneForm } from "@/components/SmsPhoneForm";
import { RedditConnectCard } from "@/components/RedditConnectCard";
import { TwitterConnectCard } from "@/components/TwitterConnectCard";
import { WebhookUrlForm } from "@/components/WebhookUrlForm";
import { WeeklyDigestToggle } from "@/components/WeeklyDigestToggle";
import { auth } from "@/lib/auth";
import { getBillingStatus } from "@/lib/billing/entitlements";
import {
  FREE_TIER_MAX_WATCHES,
  isUnlimitedWatchLimit,
  MAX_MONTHLY_PRICE_CENTS,
  MAX_TIER_MAX_WATCHES,
  PLUS_MONTHLY_PRICE_CENTS,
  PLUS_TIER_MAX_WATCHES,
} from "@/lib/constants";
import { initDb } from "@/lib/db";
import { countActiveWatches } from "@/lib/watches";

function dollars(cents: number): string {
  return (cents / 100).toFixed(2).replace(/\.00$/, "");
}

function planTitle(plan: string): string {
  if (plan === "max") return "Max";
  if (plan === "plus") return "Plus";
  return "Free";
}

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{
    success?: string;
    canceled?: string;
    twitter?: string;
    synced?: string;
    twitter_error?: string;
    reddit?: string;
    reddit_error?: string;
  }>;
}) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login?callbackUrl=/billing");
  }

  await initDb();
  const params = await searchParams;
  const status = await getBillingStatus(session.user.id);
  if (!status) {
    redirect("/login?callbackUrl=/billing");
  }

  const activeWatches = await countActiveWatches(session.user.id);
  const periodLabel = status.planPeriodEnd
    ? status.planPeriodEnd.toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : null;

  const isPaid =
    status.effectivePlan === "plus" || status.effectivePlan === "max";
  const modeLabel = isPaid
    ? status.billingMode === "subscription"
      ? "Monthly subscription"
      : status.billingMode === "prepaid"
        ? "Prepaid month"
        : planTitle(status.effectivePlan)
    : "Free";

  return (
    <main className="page-shell page-shell-app billing-page">
      <div className="app-page app-page-wide">
        <div className="page-header">
          <p className="eyebrow">Subscription</p>
          <h1>
            {isPaid ? "Manage your subscription" : "Watch more phrases at once"}
          </h1>
          <p>
            {isPaid
              ? status.effectivePlan === "max"
                ? "Update your plan, add a phone for SMS, save a webhook URL, connect X, or change how you pay."
                : "Update your plan, add a phone for SMS alerts, connect X, or change how you pay."
              : "Choose a plan, then subscribe monthly or pay one month at a time by card. Connect X to sync alerts created from your posts."}
          </p>
        </div>

        {params.success && (
          <p className="billing-banner billing-banner-success" role="status">
            Payment received. Your plan will update shortly. Refresh if you
            still see Free.
          </p>
        )}
        {params.canceled && (
          <p className="billing-banner" role="status">
            Checkout canceled. No charge was made.
          </p>
        )}
        {params.twitter === "linked" && (
          <p className="billing-banner billing-banner-success" role="status">
            X account connected
            {status.twitterHandle ? ` (@${status.twitterHandle})` : ""}.
            {params.synced && Number(params.synced) > 0
              ? ` Synced ${params.synced} alert${Number(params.synced) === 1 ? "" : "s"} from X into your account.`
              : " Any alerts created for you on X will automatically sync here."}
          </p>
        )}
        {params.twitter_error && (
          <p className="billing-banner" role="status">
            {params.twitter_error === "already_linked"
              ? "That X account is already linked to another PhraseAlert account."
              : params.twitter_error === "unconfigured"
                ? "X OAuth is not configured on this server yet."
                : "Could not link your X account. Please try again."}
          </p>
        )}
        {params.reddit === "linked" && (
          <p className="billing-banner billing-banner-success" role="status">
            Reddit account connected
            {status.redditUsername ? ` (u/${status.redditUsername})` : ""}.
            {params.synced && Number(params.synced) > 0
              ? ` Synced ${params.synced} alert${Number(params.synced) === 1 ? "" : "s"} from Reddit into your account.`
              : " Alerts created for you on Reddit will sync here."}
          </p>
        )}
        {params.reddit_error && (
          <p className="billing-banner" role="status">
            {params.reddit_error === "already_linked"
              ? "That Reddit account is already linked to another PhraseAlert account."
              : params.reddit_error === "unconfigured"
                ? "Reddit OAuth is not configured on this server yet."
                : "Could not link your Reddit account. Please try again."}
          </p>
        )}

        <section className="billing-status">
          <div>
            <p className="billing-label">Current plan</p>
            <p className="billing-value">
              {planTitle(status.effectivePlan)}
              <span className="billing-meta"> · {modeLabel}</span>
            </p>
          </div>
          <div>
            <p className="billing-label">Active alerts</p>
            <p className="billing-value">
              {isUnlimitedWatchLimit(status.watchLimit)
                ? `${activeWatches} / unlimited`
                : `${activeWatches} / ${status.watchLimit}`}
            </p>
          </div>
          {periodLabel && isPaid && (
            <div>
              <p className="billing-label">
                {status.billingMode === "prepaid" ? "Expires" : "Renews / ends"}
              </p>
              <p className="billing-value">{periodLabel}</p>
            </div>
          )}
          <div>
            <p className="billing-label">SMS</p>
            <p className="billing-value">
              {status.phoneE164 ?? (isPaid ? "Not set" : "Plus and Max")}
            </p>
          </div>
          <div>
            <p className="billing-label">Webhook</p>
            <p className="billing-value">
              {status.effectivePlan === "max"
                ? status.webhookUrl
                  ? "Set"
                  : "Not set"
                : "Max only"}
            </p>
          </div>
          <div>
            <p className="billing-label">Weekly digest</p>
            <p className="billing-value">
              {status.weeklyDigestEnabled ? "Enabled" : "Paused"}
            </p>
          </div>
          <div>
            <p className="billing-label">X (Twitter)</p>
            <p className="billing-value">
              {status.twitterHandle ? `@${status.twitterHandle}` : "Not linked"}
            </p>
          </div>
          <div>
            <p className="billing-label">Reddit</p>
            <p className="billing-value">
              {status.redditUsername
                ? `u/${status.redditUsername}`
                : "Not linked"}
            </p>
          </div>
        </section>

        <div className="billing-sms-block">
          <TwitterConnectCard
            twitterHandle={status.twitterHandle}
            returnTo="/billing"
          />
        </div>

        <div className="billing-sms-block">
          <RedditConnectCard
            redditUsername={status.redditUsername}
            returnTo="/billing"
          />
        </div>

        <div className="billing-sms-block">
          <WeeklyDigestToggle initialEnabled={status.weeklyDigestEnabled} />
        </div>

        {isPaid && (
          <div className="billing-sms-block">
            <SmsPhoneForm phoneE164={status.phoneE164} />
          </div>
        )}

        {status.effectivePlan === "max" && (
          <div className="billing-sms-block">
            <WebhookUrlForm webhookUrl={status.webhookUrl} />
          </div>
        )}

        <div className="pricing-grid billing-plans">
          <div className="plan plan-muted">
            <h3 className="plan-name">Free</h3>
            <p className="plan-price">
              <span className="plan-amount">$0</span>
            </p>
            <ul className="plan-features">
              <li>{FREE_TIER_MAX_WATCHES} active alerts</li>
              <li>Daily checks</li>
              <li>Email notifications &amp; weekly digest</li>
            </ul>
            {status.effectivePlan === "free" && (
              <p className="billing-plan-current">Your plan</p>
            )}
          </div>
          <div className="plan plan-featured">
            <h3 className="plan-name">Plus</h3>
            <p className="plan-price">
              <span className="plan-amount">
                ${dollars(PLUS_MONTHLY_PRICE_CENTS)}
              </span>
              <span className="plan-period">/month</span>
            </p>
            <ul className="plan-features">
              <li>{PLUS_TIER_MAX_WATCHES} active alerts</li>
              <li>Checks every 6 hours, up to hourly</li>
              <li>Email, SMS &amp; weekly digest</li>
            </ul>
            {status.effectivePlan === "plus" ? (
              <p className="billing-plan-current">Your plan</p>
            ) : (
              <p className="billing-plan-tag">Most popular</p>
            )}
          </div>
          <div className="plan plan-featured plan-max">
            <h3 className="plan-name">Max</h3>
            <p className="plan-price">
              <span className="plan-amount">
                ${dollars(MAX_MONTHLY_PRICE_CENTS)}
              </span>
              <span className="plan-period">/month</span>
            </p>
            <ul className="plan-features">
              <li>{MAX_TIER_MAX_WATCHES} active alerts</li>
              <li>Hourly checks, up to every 15 minutes</li>
              <li>Email, SMS &amp; weekly digest</li>
              <li>Signed outbound webhooks</li>
            </ul>
            {status.effectivePlan === "max" ? (
              <p className="billing-plan-current">Your plan</p>
            ) : (
              <p className="billing-plan-tag">Fastest checks</p>
            )}
          </div>
        </div>

        <p className="billing-note">
          Card checkout is a monthly subscription or one prepaid month. If a
          paid plan ends, we pause your newest alerts down to{" "}
          {FREE_TIER_MAX_WATCHES} and keep the oldest ones active. SMS sends
          after you save a phone number. Webhooks are on Max.
        </p>
        {isPaid && status.billingMode === "prepaid" && (
          <p className="billing-note">
            Prepaid access must be topped up before it expires.
          </p>
        )}

        <BillingActions
          effectivePlan={status.effectivePlan}
          billingMode={status.billingMode}
          hasStripeCustomer={Boolean(status.stripeCustomerId)}
        />

        <p style={{ marginTop: 32 }}>
          <Link href="/watches">Back to my alerts</Link>
        </p>
      </div>
    </main>
  );
}
