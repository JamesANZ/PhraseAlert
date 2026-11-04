"use client";

/**
 * @title AlertSuggestions
 * @notice Suggested watch phrases. Loads after the surrounding page paints.
 * @dev On My alerts, each phrase opens the composer. On the composer, `onSelect` starts that phrase in place. An empty response hides the strip.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { BellIcon } from "@/components/BellIcons";

interface SuggestionsResponse {
  suggestions?: unknown;
}

export function AlertSuggestions({
  onSelect,
}: {
  onSelect?: (phrase: string) => void;
} = {}) {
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
        <BellIcon size={13} ringing />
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
              {onSelect ? (
                <button type="button" onClick={() => onSelect(phrase)}>
                  <BellIcon size={13} />
                  <span>{phrase}</span>
                </button>
              ) : (
                <Link href={`/watches/new?input=${encodeURIComponent(phrase)}`}>
                  <BellIcon size={13} />
                  <span>{phrase}</span>
                </Link>
              )}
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
    (item): item is string =>
      typeof item === "string" && item.trim().length > 0,
  );
}
