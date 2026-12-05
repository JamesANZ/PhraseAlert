import { describe, expect, it } from "vitest";
import {
  cleanDisplayText,
  fallbackFindingsSummary,
  formatFindingsEmailText,
  isUsefulSnippet,
  omitJudgementAsides,
  omitUngroundedOutcomes,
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

describe("omitJudgementAsides", () => {
  it("drops a copied confidence line and keeps the reported facts", () => {
    expect(
      omitJudgementAsides(
        "The Treasury page describes the indexation method. The source confirms the watched event occurred with 70% confidence.",
      ),
    ).toBe("The Treasury page describes the indexation method.");
  });
});

describe("omitUngroundedOutcomes", () => {
  it("drops an outcome the passages never state", () => {
    expect(
      omitUngroundedOutcomes(
        "The page sets out the indexation method. The CGT changes have been scrapped.",
        [
          "Indexation for working out capital gains applies to events on or after 1 July 2027.",
        ],
      ),
    ).toBe("The page sets out the indexation method.");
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

  it("quotes the passage, the claimed value, and the event date in the email", () => {
    const text = formatFindingsEmailText(
      {
        watchId: "w",
        checkId: "c",
        rawInput: "Tell me if partner visa fees increase",
        clarified: "Partner visa fees increase",
        decideReasoning: "Authoritative source.",
        summary: "Home Affairs confirmed the increase.",
        confidence: 0.9,
        triggeredAt: "2026-07-02T00:00:00.000Z",
        sources: [
          {
            url: "https://immi.homeaffairs.gov.au/fees",
            domain: "homeaffairs.gov.au",
            title: "Visa pricing",
            snippet:
              "Navigation and a much longer page body that should not replace the quote.",
            quote:
              "From 1 July 2026 the partner visa application charge increases for new applications.",
            claimedValue: "partner visa application charge increases",
            eventDate: "2026-07-01T00:00:00.000Z",
            confidence: 0.9,
            reasoning: "Official page states the increase.",
            publishedAt: "2026-07-02T00:00:00.000Z",
          },
        ],
      },
      "https://phrasealert.com/watches/w",
    );
    expect(text).toContain(
      "From 1 July 2026 the partner visa application charge increases",
    );
    expect(text).toContain(
      "Claimed: partner visa application charge increases",
    );
    expect(text).toContain("Event date: 2026-07-01");
  });
});
