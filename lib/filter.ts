/**
 * @title Retrieval filters
 * @notice Drops candidates that are too old, already evaluated, or on a denylist before detection.
 * @dev Phase 1 judgment layer. Enforces the post-watch-only rule central to PhraseAlert's value prop.
 * @custom:pipeline step 2 — filter
 */
import { matchesAllowedSources } from "@/lib/source-restriction";
import type { RetrievalCandidate } from "@/types";

/**
 * @notice Canonicalize a URL for deduplication across check runs.
 * @dev Strips hash fragments, trailing slashes, and tracking query params
 *      (utm_*, click ids) so the same article is not extracted twice.
 * @param url Raw candidate URL.
 * @return Normalized URL string.
 */
export function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    if (parsed.pathname.endsWith("/")) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    for (const key of [...parsed.searchParams.keys()]) {
      if (isTrackingQueryParam(key)) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

/** @dev Click-id / campaign params that do not change the article. */
const TRACKING_QUERY_PARAMS = new Set([
  "fbclid",
  "gclid",
  "gclsrc",
  "dclid",
  "msclkid",
  "twclid",
  "ttclid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "igsh",
  "si",
  "ncid",
  "_hsenc",
  "_hsmi",
  "ref",
  "ref_src",
  "referrer",
]);

function isTrackingQueryParam(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(lower);
}

/**
 * @notice True when published_at is a usable timestamp on or after watch creation.
 * @dev Pre-watch articles and undated/invalid dates must not trigger alerts.
 * @param candidate Retrieval candidate with published_at.
 * @param watchCreatedAt ISO datetime from watch creation.
 */
export function isPublishedAfterWatch(
  candidate: RetrievalCandidate,
  watchCreatedAt: string,
): boolean {
  const published = new Date(candidate.published_at);
  const created = new Date(watchCreatedAt);
  if (Number.isNaN(published.getTime()) || Number.isNaN(created.getTime())) {
    return false;
  }
  return published >= created;
}

/** @dev Why applyRetrievalFilters removed a URL. */
export type FilterDropReason =
  "pre_watch" | "already_seen" | "denylist" | "source_mismatch";

/** @dev One URL removed before detection, with the reason. */
export interface FilterDrop {
  url: string;
  reason: FilterDropReason;
}

/**
 * @notice Split candidates into those eligible for detection and those dropped.
 * @dev Same rules as applyRetrievalFilters. Dropped URLs are capped by the caller.
 */
export function partitionRetrievalFilters(
  candidates: RetrievalCandidate[],
  watchCreatedAt: string,
  seenUrls: Set<string> = new Set(),
  denylistDomains: string[] = [],
  allowSeenUrls: Set<string> = new Set(),
  allowedSources: string[] = [],
): { kept: RetrievalCandidate[]; dropped: FilterDrop[] } {
  const deny = new Set(denylistDomains.map((d) => d.toLowerCase()));
  const kept: RetrievalCandidate[] = [];
  const dropped: FilterDrop[] = [];

  for (const candidate of candidates) {
    if (!matchesAllowedSources(candidate.url, allowedSources)) {
      dropped.push({ url: candidate.url, reason: "source_mismatch" });
      continue;
    }

    if (!isPublishedAfterWatch(candidate, watchCreatedAt)) {
      dropped.push({ url: candidate.url, reason: "pre_watch" });
      continue;
    }

    const normalized = normalizeUrl(candidate.url);
    if (seenUrls.has(normalized) && !allowSeenUrls.has(normalized)) {
      dropped.push({ url: candidate.url, reason: "already_seen" });
      continue;
    }

    if (deny.has(candidate.domain.toLowerCase())) {
      dropped.push({ url: candidate.url, reason: "denylist" });
      continue;
    }

    kept.push(candidate);
  }

  return { kept, dropped };
}

/**
 * @notice Apply post-watch, dedup, and domain deny filters to a candidate list.
 * @dev Called after Tavily retrieval and before detection. Order preserved from input.
 *      Seen URLs are excluded by default; the monitoring plan can exempt specific
 *      URLs it approved for a re-check (pages that update in place).
 * @param candidates Raw retrieval results.
 * @param watchCreatedAt Watch creation timestamp for temporal filter.
 * @param seenUrls Normalized URLs from prior checks on this watch (default empty).
 * @param denylistDomains Hostnames to exclude (default empty).
 * @param allowSeenUrls Normalized URLs exempt from the seen-URL exclusion (default empty).
 * @param allowedSources Source stems (domain or domain/path) that candidates must match when non-empty.
 * @return Filtered candidates eligible for detection.
 */
export function applyRetrievalFilters(
  candidates: RetrievalCandidate[],
  watchCreatedAt: string,
  seenUrls: Set<string> = new Set(),
  denylistDomains: string[] = [],
  allowSeenUrls: Set<string> = new Set(),
  allowedSources: string[] = [],
): RetrievalCandidate[] {
  return partitionRetrievalFilters(
    candidates,
    watchCreatedAt,
    seenUrls,
    denylistDomains,
    allowSeenUrls,
    allowedSources,
  ).kept;
}
