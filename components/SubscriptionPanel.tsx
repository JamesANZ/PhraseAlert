"use client";

/**
 * @title Subscription panel
 * @notice Dashboard card for plan, usage, manage/upgrade, and SMS phone.
 */
import Link from "next/link";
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
}

function planTitle(plan: Plan): string {
  if (plan === "max") return "Max";
  if (plan === "plus") return "Plus";
  return "Free";
}

function modeLabel(plan: Plan, mode: BillingMode): string {
  const isPaid = plan === "plus" || plan === "max";
  if (!isPaid) return "Free";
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
}: SubscriptionPanelProps) {
  const smsAllowed = effectivePlan === "plus" || effectivePlan === "max";
  const smsNeeded = smsAllowed && !phoneE164;

  return (
    <section
      className={`subscription-panel${smsNeeded ? " subscription-panel-sms-needed" : ""}`}
      aria-labelledby="subscription-heading"
    >
      <div className="subscription-panel-top">
        <div>
          <p className="billing-label" id="subscription-heading">
            Your subscription
          </p>
          <p className="billing-value">
            {planTitle(effectivePlan)}
            <span className="billing-meta">
              {" "}
              · {modeLabel(effectivePlan, billingMode)}
            </span>
          </p>
          <p className="subscription-panel-meta">
            {isUnlimitedWatchLimit(watchLimit)
              ? `${activeCount} active · unlimited`
              : `${activeCount} of ${watchLimit} active`}
            {email ? ` · ${email}` : ""}
            {periodLabel
              ? ` · ${billingMode === "prepaid" ? "Expires" : "Renews"} ${periodLabel}`
              : ""}
          </p>
        </div>
        <div className="subscription-panel-actions">
          <Link className="btn btn-primary btn-small" href="/billing">
            Manage subscription
          </Link>
          {effectivePlan !== "max" && (
            <Link className="btn btn-ghost btn-small" href="/billing">
              {effectivePlan === "plus" ? "Upgrade to Max" : "Upgrade"}
            </Link>
          )}
        </div>
      </div>
      {smsAllowed ? (
        <SmsPhoneForm phoneE164={phoneE164} compact />
      ) : (
        <p className="subscription-panel-sms-hint">
          Free includes email only. <Link href="/billing">Upgrade to Plus</Link>{" "}
          to add SMS alerts.
        </p>
      )}
      {effectivePlan === "max" && (
        <p className="subscription-panel-sms-hint">
          Max includes signed outbound webhooks.{" "}
          <Link href="/billing#webhook">Save a URL on billing</Link>.
        </p>
      )}
    </section>
  );
}
