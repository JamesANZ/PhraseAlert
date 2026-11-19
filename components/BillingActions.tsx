"use client";

import { useState } from "react";
import type { Plan } from "@/lib/billing/entitlements";
import {
  MAX_MONTHLY_PRICE_CENTS,
  PLUS_MONTHLY_PRICE_CENTS,
} from "@/lib/constants";

type Method = "stripe_sub" | "stripe_prepaid";
type PaidPlan = "plus" | "max";

interface BillingActionsProps {
  effectivePlan: Plan;
  billingMode: "none" | "subscription" | "prepaid";
  hasStripeCustomer: boolean;
}

function dollars(cents: number): string {
  return (cents / 100).toFixed(2).replace(/\.00$/, "");
}

export function BillingActions({
  effectivePlan,
  billingMode,
  hasStripeCustomer,
}: BillingActionsProps) {
  const [request, setRequest] = useState<
    | { phase: "idle" }
    | { phase: "redirecting"; which: string }
    | { phase: "error"; message: string }
  >({ phase: "idle" });

  const isPaid = effectivePlan === "plus" || effectivePlan === "max";
  const isSubscription = billingMode === "subscription" && isPaid;
  const isPrepaid = billingMode === "prepaid" && isPaid;

  async function startCheckout(method: Method, plan: PaidPlan) {
    setRequest({ phase: "redirecting", which: `${method}:${plan}` });
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, plan }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Checkout failed");
      window.location.href = data.url;
    } catch (err) {
      setRequest({
        phase: "error",
        message: err instanceof Error ? err.message : "Checkout failed",
      });
    }
  }

  async function openPortal() {
    setRequest({ phase: "redirecting", which: "portal" });
    try {
      const res = await fetch("/api/billing/portal", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Portal failed");
      window.location.href = data.url;
    } catch (err) {
      setRequest({
        phase: "error",
        message: err instanceof Error ? err.message : "Portal failed",
      });
    }
  }

  return (
    <div className="billing-actions">
      {request.phase === "error" && (
        <p className="form-error">{request.message}</p>
      )}

      {effectivePlan !== "max" && (
        <>
          {!isSubscription && (
            <div className="billing-action-group">
              <h3>
                {effectivePlan === "plus" ? "Upgrade to Max" : "Subscribe"}
              </h3>
              <p>
                Card subscription. Plus ${dollars(PLUS_MONTHLY_PRICE_CENTS)}
                /mo · Max ${dollars(MAX_MONTHLY_PRICE_CENTS)}/mo.
              </p>
              <div className="billing-btn-row">
                {effectivePlan === "free" && (
                  <button
                    className="btn btn-primary"
                    type="button"
                    disabled={request.phase === "redirecting"}
                    onClick={() => void startCheckout("stripe_sub", "plus")}
                  >
                    {request.phase === "redirecting" &&
                    request.which === "stripe_sub:plus"
                      ? "Redirecting…"
                      : `Subscribe Plus ($${dollars(PLUS_MONTHLY_PRICE_CENTS)}/mo)`}
                  </button>
                )}
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={request.phase === "redirecting"}
                  onClick={() => void startCheckout("stripe_sub", "max")}
                >
                  {request.phase === "redirecting" &&
                  request.which === "stripe_sub:max"
                    ? "Redirecting…"
                    : `Subscribe Max ($${dollars(MAX_MONTHLY_PRICE_CENTS)}/mo)`}
                </button>
              </div>
            </div>
          )}

          <div className="billing-action-group">
            <h3>{isPrepaid ? "Extend another month" : "Pay one month"}</h3>
            <p>
              One-time card payment. Top up before it expires. We email
              reminders at 7, 3, and 1 days out.
            </p>
            <div className="billing-btn-row">
              <button
                className="btn btn-primary"
                type="button"
                disabled={request.phase === "redirecting"}
                onClick={() => void startCheckout("stripe_prepaid", "plus")}
              >
                {request.phase === "redirecting" &&
                request.which === "stripe_prepaid:plus"
                  ? "Redirecting…"
                  : `Plus ($${dollars(PLUS_MONTHLY_PRICE_CENTS)})`}
              </button>
              <button
                className="btn btn-primary"
                type="button"
                disabled={request.phase === "redirecting"}
                onClick={() => void startCheckout("stripe_prepaid", "max")}
              >
                {request.phase === "redirecting" &&
                request.which === "stripe_prepaid:max"
                  ? "Redirecting…"
                  : `Max ($${dollars(MAX_MONTHLY_PRICE_CENTS)})`}
              </button>
            </div>
          </div>
        </>
      )}

      {effectivePlan === "max" && isPrepaid && (
        <div className="billing-action-group">
          <h3>Extend Max another month</h3>
          <div className="billing-btn-row">
            <button
              className="btn btn-primary"
              type="button"
              disabled={request.phase === "redirecting"}
              onClick={() => void startCheckout("stripe_prepaid", "max")}
            >
              {request.phase === "redirecting" &&
              request.which === "stripe_prepaid:max"
                ? "Redirecting…"
                : `Max ($${dollars(MAX_MONTHLY_PRICE_CENTS)})`}
            </button>
          </div>
        </div>
      )}

      {(isSubscription || hasStripeCustomer) && (
        <div className="billing-action-group">
          <h3>Update payment</h3>
          <p>Change your card or cancel auto-renew in Stripe.</p>
          <div className="billing-btn-row">
            <button
              className="btn btn-ghost"
              type="button"
              disabled={request.phase === "redirecting"}
              onClick={() => void openPortal()}
            >
              {request.phase === "redirecting" && request.which === "portal"
                ? "Opening…"
                : "Open billing portal"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
