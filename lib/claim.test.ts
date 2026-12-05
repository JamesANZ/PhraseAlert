import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { scoreClaimCase, type ClaimScoreCase } from "@/lib/claim-score";
import { applyClaim, normalizeClaimDate } from "@/lib/claim";

vi.mock("@/lib/inference", () => ({
  completeJson: vi.fn(),
}));

import { completeJson } from "@/lib/inference";
import { attachClaims } from "@/lib/claim";
import type { RetrievalCandidate, WatchSpec } from "@/types";

const cases = (
  JSON.parse(
    readFileSync(new URL("../evals/claims.json", import.meta.url), "utf-8"),
  ) as {
    cases: ClaimScoreCase[];
  }
).cases;

describe("claim dates", () => {
  it("normalizes a calendar day to UTC midnight", () => {
    expect(normalizeClaimDate("2024-07-01")).toBe("2024-07-01T00:00:00.000Z");
    expect(normalizeClaimDate("not a date")).toBeNull();
  });

  it("copies a verbatim quote onto the candidate and keeps the page snippet", () => {
    const next = applyClaim(
      {
        url: "https://example.com/a",
        domain: "example.com",
        title: "A",
        snippet:
          "Guide. Home Affairs raised the fee in July 2024. More background follows.",
        published_at: "2026-07-20T00:00:00.000Z",
        retrieval_source: "tavily",
      },
      {
        quote: "Home Affairs raised the fee in July 2024.",
        event_date: "2024-07-01",
        claimed_value: "fee increase",
      },
    );
    expect(next.snippet).toContain("More background");
    expect(next.quote).toMatch(/July 2024/);
    expect(next.claimed_event_date).toBe("2024-07-01T00:00:00.000Z");
    expect(next.claimed_value).toBe("fee increase");
  });

  it("drops a paraphrase so an invented claim cannot be judged or dated", () => {
    const page =
      "Subsection 110-36(1) Repeal the subsection, substitute: Indexation for working out capital gains of Australian resident individuals or trusts for CGT events happening on or after 1 July 2027.";
    const next = applyClaim(
      {
        url: "https://www.ato.gov.au/law/view/pdf/acts/20260049.pdf",
        domain: "ato.gov.au",
        title: "Treasury Laws Amendment (Tax Reform No. 1) Act 2026",
        snippet: page,
        published_at: "2026-10-13T00:00:00.000Z",
        retrieval_source: "tavily",
      },
      {
        quote:
          "The Act repeals a subsection and substitutes a new indexation method, so the CGT rules have been repealed.",
        event_date: "2027-07-01",
        claimed_value: "CGT rules repealed",
      },
    );
    expect(next.quote).toBeUndefined();
    expect(next.claimed_value).toBeUndefined();
    expect(next.claimed_event_date).toBeUndefined();
    expect(next.snippet).toBe(page);
  });

  it("scores the missed-alert and false-trigger fixtures", () => {
    expect(cases.map((claimCase) => scoreClaimCase(claimCase))).toEqual([
      true,
      true,
    ]);
  });

  it("leaves a candidate unchanged when extraction fails", async () => {
    vi.mocked(completeJson).mockRejectedValueOnce(new Error("down"));
    const candidate: RetrievalCandidate = {
      url: "https://example.com/a",
      domain: "example.com",
      title: "A",
      snippet: "A long enough page body to send to the extractor for a claim.",
      published_at: "2026-07-20T00:00:00.000Z",
      retrieval_source: "tavily",
    };
    const spec = {
      created_at: "2026-07-01T00:00:00.000Z",
      clarified_statement: "Fees increase",
    } as WatchSpec;
    await expect(attachClaims(spec, [candidate])).resolves.toEqual([candidate]);
  });
});
