"use client";

/**
 * @title Subscription panel
 * @notice Dashboard card for plan, usage, manage/upgrade, SMS phone, and X link.
 */
import Link from "next/link";
import { useState } from "react";
import { RedditConnectCard } from "@/components/RedditConnectCard";
import { SmsPhoneForm } from "@/components/SmsPhoneForm";
import type { BillingMode, Plan } from "@/lib/billing/entitlements";
import { isUnlimitedWatchLimit } from "@/lib/constants";

interface SubscriptionPanelProps {
  effectivePlan: Plan;
  billingMode: BillingMode;
  activeCount: number;
  watchLimit: number;
  email: string | null;
  phoneE164: string | null;
  periodLabel: string | null;
  weeklyDigestEnabled?: boolean;
  twitterHandle?: string | null;
  redditUsername?: string | null;
}

function planTitle(plan: Plan): string {
  if (plan === "max") return "Max";
  if (plan === "plus") return "Plus";
  return "Free";
}

function modeLabel(plan: Plan, mode: BillingMode): string {
  const isPaid = plan === "plus" || plan === "max";
  if (!isPaid) return "Free tier";
  if (mode === "subscription") return "Monthly subscription";
  if (mode === "prepaid") return "Prepaid month";
  return planTitle(plan);
}

export function SubscriptionPanel({
  effectivePlan,
  billingMode,
  activeCount,
  watchLimit,
  email,
  phoneE164,
  periodLabel,
  weeklyDigestEnabled = true,
  twitterHandle = null,
  redditUsername = null,
}: SubscriptionPanelProps) {
  const smsAllowed = effectivePlan === "plus" || effectivePlan === "max";
  const smsNeeded = smsAllowed && !phoneE164;
  const [showSmsForm, setShowSmsForm] = useState(smsNeeded);
  const unlimited = isUnlimitedWatchLimit(watchLimit);
  const usagePct = unlimited
    ? 0
    : Math.min(100, Math.round((activeCount / Math.max(1, watchLimit)) * 100));
  const atLimit = !unlimited && activeCount >= watchLimit;

  return (
    <section
      className={`subscription-panel${smsNeeded ? " subscription-panel-sms-needed" : ""}`}
      aria-labelledby="subscription-heading"
    >
      <div className="subscription-panel-top">
        <div className="subscription-panel-info">
          <div className="subscription-plan-badge-row">
            <span className="subscription-plan-pill" id="subscription-heading">
              {planTitle(effectivePlan)} Plan
            </span>
            <span className="subscription-plan-sub">
              {modeLabel(effectivePlan, billingMode)}
            </span>
          </div>
          <p className="subscription-panel-meta">
            <strong>
              {unlimited
                ? `${activeCount} active`
                : `${activeCount} of ${watchLimit} active`}
            </strong>
            {email ? ` · ${email}` : ""}
            {smsAllowed && phoneE164 ? ` · SMS ${phoneE164}` : ""}
            {twitterHandle ? ` · X @${twitterHandle}` : ""}
            {redditUsername ? ` · Reddit u/${redditUsername}` : ""}
            {` · Weekly digest ${weeklyDigestEnabled ? "on" : "off"}`}
            {periodLabel
              ? ` · ${billingMode === "prepaid" ? "Expires" : "Renews"} ${periodLabel}`
              : ""}
          </p>
          {!unlimited && (
            <div
              className="subscription-usage-track"
              role="progressbar"
              aria-valuenow={activeCount}
              aria-valuemin={0}
              aria-valuemax={watchLimit}
              aria-label="Active alert usage"
            >
              <div
                className={`subscription-usage-fill${atLimit ? " is-full" : ""}`}
                style={{ width: `${usagePct}%` }}
              />
            </div>
          )}
        </div>
        <div className="subscription-panel-actions">
          {!twitterHandle && (
            <Link
              className="btn btn-ghost btn-small"
              href="/api/twitter/connect?returnTo=%2Fwatches"
            >
              Connect X
            </Link>
          )}
          {smsAllowed && !smsNeeded && (
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => setShowSmsForm((v) => !v)}
            >
              {showSmsForm ? "Hide SMS" : "Edit SMS"}
            </button>
          )}
          <Link className="btn btn-ghost btn-small" href="/billing">
            Manage billing
          </Link>
          {effectivePlan !== "max" && (
            <Link className="btn btn-primary btn-small" href="/billing">
              {effectivePlan === "plus" ? "Upgrade to Max" : "Upgrade"}
            </Link>
          )}
        </div>
      </div>
      {smsAllowed && (showSmsForm || smsNeeded) ? (
        <SmsPhoneForm phoneE164={phoneE164} compact />
      ) : !smsAllowed ? (
        <p className="subscription-panel-sms-hint">
          Free includes email notifications.{" "}
          <Link href="/billing">Upgrade to Plus</Link> for faster checks and SMS
          alerts.
        </p>
      ) : null}
      <RedditConnectCard
        redditUsername={redditUsername}
        returnTo="/watches"
        compact
      />
      {effectivePlan === "max" && (
        <p className="subscription-panel-sms-hint">
          Max includes signed outbound webhooks.{" "}
          <Link href="/billing#webhook">Configure webhook on billing →</Link>
        </p>
      )}
    </section>
  );
}
