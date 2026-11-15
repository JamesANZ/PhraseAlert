import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import type { DbUser } from "@/lib/db/schema";
import { UNLIMITED_WATCH_LIMIT } from "@/lib/constants";
import {
  billingStatusFromUser,
  getEffectivePlan,
  getWatchLimitForUser,
  planAllowsSms,
  planAllowsWebhook,
  shouldDeliverWebhook,
} from "./entitlements";

function user(overrides: Partial<DbUser> = {}): DbUser {
  return {
    id: "u1",
    name: "Test",
    email: "t@example.com",
    emailVerified: null,
    image: null,
    plan: "max",
    stripeCustomerId: null,
    planPeriodEnd: new Date("2026-10-01T00:00:00.000Z"),
    billingMode: "subscription",
    phoneE164: null,
    phoneVerifiedAt: null,
    webhookUrl: null,
    webhookSecret: null,
    weeklyDigestEnabled: true,
    weeklyDigestLastSentAt: null,
    twitterId: null,
    twitterHandle: null,
    twitterLinkedAt: null,
    redditId: null,
    redditUsername: null,
    redditLinkedAt: null,
    ...overrides,
  };
}

const NOW = Date.parse("2026-09-01T00:00:00.000Z");

describe("planAllowsWebhook", () => {
  it("is Max-only", () => {
    expect(planAllowsWebhook("max")).toBe(true);
    expect(planAllowsWebhook("plus")).toBe(false);
    expect(planAllowsWebhook("free")).toBe(false);
  });
});

describe("planAllowsSms", () => {
  it("is Plus and Max", () => {
    expect(planAllowsSms("plus")).toBe(true);
    expect(planAllowsSms("max")).toBe(true);
    expect(planAllowsSms("free")).toBe(false);
  });
});

describe("getEffectivePlan", () => {
  it("keeps an active Max subscription or prepaid month", () => {
    expect(
      getEffectivePlan(
        user({ billingMode: "subscription", planPeriodEnd: null }),
        NOW,
      ),
    ).toBe("max");
    expect(
      getEffectivePlan(
        user({
          billingMode: "prepaid",
          planPeriodEnd: new Date("2026-09-02T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toBe("max");
  });

  it("downgrades expired Max so webhooks must not fire", () => {
    expect(
      getEffectivePlan(
        user({
          billingMode: "subscription",
          planPeriodEnd: new Date("2026-08-01T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toBe("free");
    expect(
      getEffectivePlan(
        user({
          billingMode: "prepaid",
          planPeriodEnd: new Date("2026-08-31T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toBe("free");
  });
});

describe("shouldDeliverWebhook", () => {
  const creds = {
    webhookUrl: "https://hooks.example.com/pa",
    webhookSecret: "whsec_abc",
  };

  it("is true only for Max with both url and secret", () => {
    expect(shouldDeliverWebhook("max", creds)).toBe(true);
    expect(shouldDeliverWebhook("plus", creds)).toBe(false);
    expect(shouldDeliverWebhook("free", creds)).toBe(false);
    expect(shouldDeliverWebhook("max", { ...creds, webhookUrl: null })).toBe(
      false,
    );
    expect(shouldDeliverWebhook("max", { ...creds, webhookSecret: null })).toBe(
      false,
    );
    expect(shouldDeliverWebhook("max", null)).toBe(false);
  });

  it("follows effective-plan expiry (expired Max is free)", () => {
    const expired = user({
      ...creds,
      billingMode: "prepaid",
      planPeriodEnd: new Date("2026-08-01T00:00:00.000Z"),
    });
    expect(shouldDeliverWebhook(getEffectivePlan(expired, NOW), expired)).toBe(
      false,
    );
  });
});

describe("master account", () => {
  it("keeps Max features and an unlimited alert cap", () => {
    const master = user({
      email: "j.l.sangalli@gmail.com",
      plan: "free",
      billingMode: "none",
      planPeriodEnd: null,
    });
    expect(getEffectivePlan(master, NOW)).toBe("max");
    expect(getWatchLimitForUser(master, NOW)).toBe(UNLIMITED_WATCH_LIMIT);
    expect(billingStatusFromUser(master, NOW).watchLimit).toBe(
      UNLIMITED_WATCH_LIMIT,
    );
    expect(planAllowsSms(getEffectivePlan(master, NOW))).toBe(true);
    expect(planAllowsWebhook(getEffectivePlan(master, NOW))).toBe(true);
  });

  it("gives @PhraseAlert on X an unlimited alert cap and Max plan while keeping other X users at 3 free alerts", () => {
    const phraseAlertX = user({
      email: "x_2120293770780647424@unclaimed.phrasealert.internal",
      twitterId: "2120293770780647424",
      twitterHandle: "phrasealert",
      plan: "free",
      billingMode: "none",
      planPeriodEnd: null,
    });
    expect(getEffectivePlan(phraseAlertX, NOW)).toBe("max");
    expect(getWatchLimitForUser(phraseAlertX, NOW)).toBe(UNLIMITED_WATCH_LIMIT);

    const regularXUser = user({
      email: "x_999999@unclaimed.phrasealert.internal",
      twitterId: "999999",
      twitterHandle: "someuser",
      plan: "free",
      billingMode: "none",
      planPeriodEnd: null,
    });
    expect(getEffectivePlan(regularXUser, NOW)).toBe("free");
    expect(getWatchLimitForUser(regularXUser, NOW)).toBe(3);
  });

  it("gives u/PhraseAlertBot an unlimited alert cap and Max plan", () => {
    const bot = user({
      email: "reader@example.com",
      redditId: "abc123",
      redditUsername: "PhraseAlertBot",
      plan: "free",
      billingMode: "none",
      planPeriodEnd: null,
    });
    expect(getEffectivePlan(bot, NOW)).toBe("max");
    expect(getWatchLimitForUser(bot, NOW)).toBe(UNLIMITED_WATCH_LIMIT);

    const shadow = user({
      email: "reddit_phrasealertbot@unclaimed.phrasealert.internal",
      redditUsername: "phrasealertbot",
      plan: "free",
      billingMode: "none",
      planPeriodEnd: null,
    });
    expect(getEffectivePlan(shadow, NOW)).toBe("max");
    expect(getWatchLimitForUser(shadow, NOW)).toBe(UNLIMITED_WATCH_LIMIT);
  });
});

describe("billingStatusFromUser", () => {
  it("exposes webhookUrl and Max entitlements", () => {
    const status = billingStatusFromUser(
      user({ webhookUrl: "https://hooks.example.com/pa" }),
      NOW,
    );
    expect(status.effectivePlan).toBe("max");
    expect(status.webhookUrl).toBe("https://hooks.example.com/pa");
    expect(status.watchLimit).toBe(100);
  });

  it("keeps Plus active after downgrading from Max when billingMode and planPeriodEnd are preserved", () => {
    const downgraded = user({
      plan: "plus",
      billingMode: "prepaid",
      planPeriodEnd: new Date("2026-10-01T00:00:00.000Z"),
    });
    expect(getEffectivePlan(downgraded, NOW)).toBe("plus");
    expect(billingStatusFromUser(downgraded, NOW).effectivePlan).toBe("plus");
  });
});
