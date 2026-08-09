import { describe, expect, it } from "vitest";
import {
  hashExtractContent,
  isUnchangedFingerprint,
  recordFingerprint,
} from "@/lib/change-gate";
import { PlanRuntimeStateSchema } from "@/types";

describe("change-gate", () => {
  it("hashes normalize whitespace and case", () => {
    const a = hashExtractContent("Hello   World\n");
    const b = hashExtractContent("hello world");
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
  });

  it("detects unchanged fingerprints by normalized URL", () => {
    const hash = hashExtractContent("14mm rain recorded");
    let state = PlanRuntimeStateSchema.parse({});
    state = recordFingerprint(
      state,
      "https://metservice.com/auckland-daily/",
      hash,
      "2026-07-25T10:00:00Z",
    );

    expect(
      isUnchangedFingerprint(
        state,
        "https://metservice.com/auckland-daily",
        hash,
      ),
    ).toBe(true);
    expect(
      isUnchangedFingerprint(
        state,
        "https://metservice.com/auckland-daily",
        hashExtractContent("different"),
      ),
    ).toBe(false);
  });

  it("updates content_hash when the page changes", () => {
    const first = hashExtractContent("no rain");
    const second = hashExtractContent("14mm rain");
    let state = PlanRuntimeStateSchema.parse({});
    state = recordFingerprint(
      state,
      "https://metservice.com/a",
      first,
      "2026-07-25T06:00:00Z",
    );
    state = recordFingerprint(
      state,
      "https://metservice.com/a",
      second,
      "2026-07-25T18:00:00Z",
    );

    const key = Object.keys(state.url_fingerprints)[0]!;
    expect(state.url_fingerprints[key]?.content_hash).toBe(second);
    expect(state.url_fingerprints[key]?.last_seen_at).toBe(
      "2026-07-25T18:00:00Z",
    );
  });
});
