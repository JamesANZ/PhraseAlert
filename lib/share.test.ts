import { describe, expect, it } from "vitest";
import {
  createAlertHref,
  extractShareToken,
  generateShareToken,
  isShareToken,
  loginToCreateHref,
  loginToShareHref,
  sharedAlertDescription,
  sharePath,
  toPublicWatch,
} from "./share";
import type { WatchRow } from "./watches";
import type { WatchSpec } from "@/types";

function watch(overrides: Partial<WatchRow> = {}): WatchRow {
  const spec = {
    clarified_statement: "Tell me if Australian partner visa fees increase",
    category: "immigration",
  } as WatchSpec;

  return {
    id: "w_secret1",
    userId: "user_owner",
    rawInput: "Tell me if Australian partner visa fees increase",
    spec,
    status: "watching",
    createdAt: "2026-08-01T00:00:00.000Z",
    triggeredAt: null,
    lastActivityAt: "2026-08-20T00:00:00.000Z",
    lastViewedAt: "2026-08-20T00:00:00.000Z",
    shareToken: "aabbccddeeff00112233445566778899",
    searchGroupId: "w_secret1",
    starred: false,
    ...overrides,
  };
}

describe("share tokens", () => {
  it("generates 32-char lowercase hex tokens", () => {
    const token = generateShareToken();
    expect(token).toHaveLength(32);
    expect(isShareToken(token)).toBe(true);
  });

  it("rejects watch ids and junk as share tokens", () => {
    expect(isShareToken("w_abc12345")).toBe(false);
    expect(isShareToken("not-a-token")).toBe(false);
    expect(isShareToken("AABBCCDDEEFF00112233445566778899")).toBe(false);
    expect(isShareToken("")).toBe(false);
  });

  it("builds the public path from the token", () => {
    expect(sharePath("aabbccddeeff00112233445566778899")).toBe(
      "/a/aabbccddeeff00112233445566778899",
    );
  });

  it("strips native-share caption junk from a copied URL path", () => {
    expect(
      extractShareToken(
        "573e9bf6fef44ad59ed38a65ec6f2065 See the latest findings on this PhraseAlert.",
      ),
    ).toBe("573e9bf6fef44ad59ed38a65ec6f2065");
    expect(
      extractShareToken(
        "573e9bf6fef44ad59ed38a65ec6f2065%20See%20the%20latest%20findings%20on%20this%20PhraseAlert.",
      ),
    ).toBe("573e9bf6fef44ad59ed38a65ec6f2065");
    expect(extractShareToken("not-a-token")).toBeNull();
  });
});

describe("public watch payload", () => {
  it("strips owner id, spec internals, and share token", () => {
    const view = toPublicWatch(watch());
    expect(view).toEqual({
      rawInput: "Tell me if Australian partner visa fees increase",
      clarifiedStatement: "Tell me if Australian partner visa fees increase",
      category: "Immigration",
      status: "watching",
      createdAt: "2026-08-01T00:00:00.000Z",
      triggeredAt: null,
      lastActivityAt: "2026-08-20T00:00:00.000Z",
    });
    expect(view).not.toHaveProperty("userId");
    expect(view).not.toHaveProperty("shareToken");
    expect(view).not.toHaveProperty("spec");
  });

  it("explains that viewing a watching alert does not notify", () => {
    expect(sharedAlertDescription(toPublicWatch(watch()))).toMatch(
      /sign in and copy it/i,
    );
  });

  it("uses triggered copy when the phrase already came true", () => {
    expect(
      sharedAlertDescription(toPublicWatch(watch({ status: "triggered" }))),
    ).toMatch(/came true/i);
  });
});

describe("clone hrefs", () => {
  it("pre-fills create and login callback with the shared phrase", () => {
    const phrase = "Notify me when Bitcoin passes $100,000";
    const create = createAlertHref(phrase);
    expect(create).toBe(`/watches/new?input=${encodeURIComponent(phrase)}`);
    expect(loginToCreateHref(phrase)).toBe(
      `/login?callbackUrl=${encodeURIComponent(create)}`,
    );
  });

  it("sends signed-out visitors back to the share page after login", () => {
    const token = "573e9bf6fef44ad59ed38a65ec6f2065";
    expect(loginToShareHref(token)).toBe(
      `/login?callbackUrl=${encodeURIComponent(`/a/${token}`)}`,
    );
  });
});
