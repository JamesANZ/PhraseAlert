import { describe, expect, it } from "vitest";
import {
  cleanDisplayText,
  fallbackFindingsSummary,
  isUsefulSnippet,
  pickFindingsCheck,
  softTruncate,
} from "@/lib/findings";

describe("findings display helpers", () => {
  it("softTruncates on sentence boundaries", () => {
    const text =
      "The US confirmed a 12.5% tariff on Australian exports. Extra detail follows here.";
    expect(softTruncate(text, 70)).toBe(
      "The US confirmed a 12.5% tariff on Australian exports.",
    );
  });

  it("rejects chrome-heavy snippets", () => {
    expect(
      isUsefulSnippet(
        "中文新闻 BERITA BAHASA INDONESIA Always light Always dark Follow system settings ABC iView",
      ),
    ).toBe(false);
  });

  it("accepts real article snippets", () => {
    expect(
      isUsefulSnippet(
        "Donald Trump has hit Australian exports with new trade tariffs, claiming the country is not doing enough to combat forced labour.",
      ),
    ).toBe(true);
  });

  it("strips markdown image chrome", () => {
    expect(
      cleanDisplayText(
        "**New search** ![Michael](https://example.com/x.jpg) Trump slapped a tariff",
      ),
    ).toBe("New search Trump slapped a tariff");
  });
});

describe("pickFindingsCheck", () => {
  it("prefers a decide-TRIGGERED check", () => {
    expect(
      pickFindingsCheck(
        { verdict: "TRIGGERED" },
        { verdict: "NOT_TRIGGERED" },
        "watching",
      ),
    ).toEqual({ verdict: "TRIGGERED" });
  });

  it("does not use a negative check on a watching alert", () => {
    expect(
      pickFindingsCheck(undefined, { verdict: "NOT_TRIGGERED" }, "watching"),
    ).toBeUndefined();
  });

  it("falls back to the latest check only after the watch fired", () => {
    expect(
      pickFindingsCheck(undefined, { verdict: "NOT_TRIGGERED" }, "triggered"),
    ).toEqual({ verdict: "NOT_TRIGGERED" });
  });
});

describe("fallbackFindingsSummary", () => {
  it("does not claim a match when there are no sources", () => {
    expect(fallbackFindingsSummary("", [])).toBe(
      "No confirming sources were stored for this check.",
    );
    expect(fallbackFindingsSummary("No triggered evidence.", [])).toBe(
      "No triggered evidence.",
    );
  });
});
