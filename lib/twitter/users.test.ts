import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import {
  buildUnclaimedTwitterEmail,
  isUnclaimedTwitterEmail,
  normalizeTwitterHandle,
} from "./users";

describe("lib/twitter/users helpers", () => {
  it("normalizes X handles by stripping @ and lowercasing", () => {
    expect(normalizeTwitterHandle(" @Naval ")).toBe("naval");
    expect(normalizeTwitterHandle("@@PhraseAlert")).toBe("phrasealert");
    expect(normalizeTwitterHandle("elonmusk")).toBe("elonmusk");
  });

  it("builds deterministic unclaimed shadow emails", () => {
    const email = buildUnclaimedTwitterEmail("123456789");
    expect(email).toBe("x_123456789@unclaimed.phrasealert.internal");
    expect(isUnclaimedTwitterEmail(email)).toBe(true);
  });

  it("identifies unclaimed vs real emails", () => {
    expect(
      isUnclaimedTwitterEmail("x_999@unclaimed.phrasealert.internal"),
    ).toBe(true);
    expect(
      isUnclaimedTwitterEmail("X_999@UNCLAIMED.PHRASEALERT.INTERNAL"),
    ).toBe(true);
    expect(isUnclaimedTwitterEmail(null)).toBe(true);
    expect(isUnclaimedTwitterEmail(undefined)).toBe(true);
    expect(isUnclaimedTwitterEmail("j.l.sangalli@gmail.com")).toBe(false);
    expect(isUnclaimedTwitterEmail("alerts@phrasealert.com")).toBe(false);
  });
});
