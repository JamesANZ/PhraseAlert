"use client";

/**
 * @title AlertSuggestions
 * @notice Suggested watch phrases on My alerts. Loads after the list paints.
 * @dev Each phrase opens the existing composer. An empty response hides the strip.
 */
import Link from "next/link";
import { useEffect, useState } from "react";

interface SuggestionsResponse {
  suggestions?: unknown;
}

export function AlertSuggestions() {
  const [loading, setLoading] = useState(true);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/watch/suggestions")
      .then(async (response) => {
        if (!response.ok) return [];
        const body = (await response.json()) as SuggestionsResponse;
        return phrasesFrom(body.suggestions);
      })
      .then((phrases) => {
        if (!cancelled) setSuggestions(phrases);
      })
      .catch(() => {
        if (!cancelled) setSuggestions([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!loading && suggestions.length === 0) return null;

  return (
    <section
      className="alert-suggestions"
      aria-labelledby="suggested-alerts"
      aria-busy={loading}
    >
      <h2 id="suggested-alerts" className="alert-suggestions-title">
        Suggested alerts
      </h2>
      {loading ? (
        <div className="alert-suggestions-skeleton" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      ) : (
        <ul className="alert-suggestions-list">
          {suggestions.map((phrase) => (
            <li key={phrase}>
              <Link href={`/watches/new?input=${encodeURIComponent(phrase)}`}>
                {phrase}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function phrasesFrom(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is string => typeof item === "string" && item.trim().length > 0,
  );
}
