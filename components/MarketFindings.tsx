/**
 * @title MarketFindings
 * @notice Prediction-market odds related to an alert, with a link to each market.
 */
import type { MarketFinding } from "@/lib/markets";
import { formatMarketOdds } from "@/lib/markets";

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return null;
  }
}

export function MarketFindings({ markets }: { markets: MarketFinding[] }) {
  if (markets.length === 0) return null;

  return (
    <section className="findings-section market-findings">
      <h2 className="findings-label">Prediction markets</h2>
      <p className="findings-body">
        Public odds from prediction markets that match this alert. A price is
        not confirmation that it happened.
      </p>
      <ul className="findings-sources">
        {markets.map((market) => {
          const closes = formatDate(market.closesAt);
          return (
            <li key={market.id} className="findings-source">
              <a
                className="findings-source-title"
                href={market.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {market.title}
              </a>
              <p className="findings-source-meta">
                {[
                  market.venue,
                  formatMarketOdds(market),
                  market.volumeLabel,
                  closes ? `Closes ${closes}` : null,
                  !market.open && !market.resolved ? "Closed" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
