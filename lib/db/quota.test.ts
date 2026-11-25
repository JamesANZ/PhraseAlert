import { describe, expect, it } from "vitest";
import { isDatabaseQuotaError } from "@/lib/db/quota";

describe("isDatabaseQuotaError", () => {
  it("matches the Neon quota response", () => {
    const err = new Error(
      'Server error (HTTP status 402): {"message":"Your account or project has exceeded the quota. Upgrade your plan to increase limits."}',
    );
    expect(isDatabaseQuotaError(err)).toBe(true);
  });

  it("ignores other database failures", () => {
    expect(isDatabaseQuotaError(new Error("relation \"watches\" does not exist"))).toBe(
      false,
    );
    expect(isDatabaseQuotaError("connection reset")).toBe(false);
  });
});
