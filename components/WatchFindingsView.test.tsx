import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { WatchFindingsView } from "./WatchFindingsView";

describe("WatchFindingsView", () => {
  it("renders the cited passage instead of the raw page snippet", () => {
    const html = renderToStaticMarkup(
      <WatchFindingsView
        findings={{
          watchId: "w",
          checkId: "c",
          rawInput: "Tell me if partner visa fees increase",
          clarified: "Partner visa fees increase",
          decideReasoning: "Official page.",
          summary: "The charge increased.",
          confidence: 0.9,
          triggeredAt: null,
          sources: [
            {
              url: "https://immi.homeaffairs.gov.au/fees",
              domain: "homeaffairs.gov.au",
              title: "Visa pricing",
              snippet: "Navigation chrome that should stay off the page.",
              quote:
                "From 1 July 2026 the partner visa application charge increases for new applications.",
              claimedValue: "charge increases",
              eventDate: "2026-07-01T00:00:00.000Z",
              confidence: 0.9,
              reasoning: "The page states the new charge.",
              publishedAt: "2026-07-02T00:00:00.000Z",
            },
          ],
        }}
      />,
    );
    expect(html).toContain("findings-source-quote");
    expect(html).toContain("partner visa application charge increases");
    expect(html).toContain("charge increases");
    expect(html).not.toContain("Navigation chrome");
  });
});
