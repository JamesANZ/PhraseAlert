import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MarketFindings } from "./MarketFindings";

describe("MarketFindings", () => {
  it("renders the market title, odds, and link", () => {
    const html = renderToStaticMarkup(
      <MarketFindings
        markets={[
          {
            id: "polymarket:btc",
            venue: "Polymarket",
            title: "Will Bitcoin reach $100,000 by December 31, 2026?",
            url: "https://polymarket.com/event/what-price-will-bitcoin-hit-before-2027",
            yesPrice: 0.42,
            resolved: null,
            open: true,
            closesAt: "2026-12-31T05:00:00.000Z",
            volumeLabel: "$1.6M",
          },
        ]}
      />,
    );
    expect(html).toContain("Prediction markets");
    expect(html).toContain("Will Bitcoin reach $100,000 by December 31, 2026?");
    expect(html).toContain(
      "https://polymarket.com/event/what-price-will-bitcoin-hit-before-2027",
    );
    expect(html).toContain("Polymarket");
    expect(html).toContain("Yes 42%");
    expect(html).toContain("$1.6M");
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("renders nothing when there is no matching market", () => {
    expect(renderToStaticMarkup(<MarketFindings markets={[]} />)).toBe("");
  });
});
