/**
 * @title Shared Tavily query shaping
 * @notice Canonical topic strings and punctuation-normalized cache keys so
 *         similar watches reuse one search job.
 */
import type { WatchSpec } from "@/types";

/** @dev Baseline/deep query caps — keep in sync with MODE_POLICY in index.ts. */
const MODE_MAX_QUERIES = {
  baseline: 4,
  deep: 4,
} as const;

/**
 * @notice Collapse punctuation and case so "BTC $100,000" and "btc 100000" share a job.
 * @dev Does not stem or paraphrase — that is canonicalTopicQuery's job.
 */
export function normalizeSearchQuery(query: string): string {
  return query
    .toLowerCase()
    .replace(/[$€£¥]/g, "")
    .replace(/,/g, "")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @notice Stable topic string from entities + category (e.g. "bitcoin finance").
 * @dev Watches about the same subject emit the same Tavily query and share cache.
 */
export function canonicalTopicQuery(
  spec: Pick<WatchSpec, "entities" | "category">,
): string | null {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const raw of [...spec.entities, spec.category ?? ""]) {
    const normalized = normalizeSearchQuery(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    parts.push(normalized);
    if (parts.length >= 4) break;
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

/**
 * @notice Query list actually sent for this round.
 * @dev Both modes search the caller's phrases. A generic "entity + category"
 *      topic used to take a baseline slot, so an alert about a specific outcome
 *      searched "binance finance" and never "makes customers whole".
 */
export function resolveSearchQueries(
  _spec: Pick<WatchSpec, "entities" | "category">,
  queries: string[],
  mode: "baseline" | "deep",
): string[] {
  const max = MODE_MAX_QUERIES[mode];
  const merged: string[] = [];
  const seen = new Set<string>();

  for (const raw of queries) {
    const normalized = normalizeSearchQuery(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    merged.push(raw.trim());
    if (merged.length >= max) break;
  }

  return merged;
}
