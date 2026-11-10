/**
 * @title Source stem restrictions
 * @notice Pure helpers for normalizing, parsing, and matching allowed source URL stems
 *         (e.g. "sec.gov" or "sec.gov/edgar").
 * @dev Safe to import from client and server modules. Defaults to domain stems
 *      (keepPath: false) unless advanced path prefixes are requested.
 */
import { isPublicHttpUrl } from "@/lib/retrieval/http-fetch";

export const MAX_ALLOWED_SOURCES = 10;
export const MAX_SOURCE_STEM_LENGTH = 200;

export interface NormalizeSourceStemOptions {
  /** @dev When false (default), strips any URL pathname and keeps only the domain stem. */
  keepPath?: boolean;
}

const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function isValidPublicDomain(host: string): boolean {
  if (!host || host.length > 253 || !host.includes(".")) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  const tld = labels[labels.length - 1]!;
  if (tld.length < 2 || /^\d+$/.test(tld)) return false;
  return labels.every((label) => DOMAIN_LABEL_RE.test(label));
}

function parseAsHttpUrl(raw: string): URL | null {
  const trimmed = raw
    .trim()
    .replace(/^[<"'`(\[]+|[>"'`)\],;]+$/g, "")
    .trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  const withoutSitePrefix = trimmed.replace(/^site:/i, "").trim();
  if (!withoutSitePrefix) return null;

  const candidateUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(withoutSitePrefix)
    ? withoutSitePrefix
    : `https://${withoutSitePrefix.replace(/^\/+/, "")}`;

  if (!isPublicHttpUrl(candidateUrl)) return null;

  try {
    const parsed = new URL(candidateUrl);
    if (parsed.port) return null;
    const host = parsed.hostname
      .toLowerCase()
      .replace(/\.$/, "")
      .replace(/^www\./, "");
    if (!isValidPublicDomain(host)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * @notice True when the raw input or normalized stem contains a non-root URL pathname.
 */
export function hasSourcePath(rawOrStem: string): boolean {
  const parsed = parseAsHttpUrl(rawOrStem);
  if (!parsed) return false;
  const cleanedPath = parsed.pathname.replace(/\/+/g, "/").replace(/\/+$/, "");
  return cleanedPath.length > 1;
}

/**
 * @notice Normalize a user-supplied domain or URL into a canonical source stem.
 * @dev By default (`keepPath: false`), strips any pathname and returns `host` (e.g. `sec.gov`).
 *      When `keepPath: true`, preserves a normalized path prefix (e.g. `sec.gov/edgar`).
 */
export function normalizeSourceStem(
  raw: string,
  options: NormalizeSourceStemOptions = {},
): string | null {
  const parsed = parseAsHttpUrl(raw);
  if (!parsed) return null;

  const host = parsed.hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^www\./, "");

  if (!options.keepPath) {
    return host.slice(0, MAX_SOURCE_STEM_LENGTH);
  }

  const cleanedPath = parsed.pathname.replace(/\/+/g, "/").replace(/\/+$/, "");

  const stem =
    cleanedPath && cleanedPath !== "/" ? `${host}${cleanedPath}` : host;

  if (stem.length > MAX_SOURCE_STEM_LENGTH) return null;
  return stem;
}

/**
 * @notice Parse a string or string[] of source stems into a deduplicated canonical list.
 * @dev Defaults `keepPath: true` so route stems already opted into by the user survive
 *      server/query-param round-trips, while callers can pass `{ keepPath: false }` to strip paths.
 */
export function parseSourceStems(
  input: unknown,
  options: NormalizeSourceStemOptions = { keepPath: true },
): string[] {
  const rawItems: string[] = [];
  if (typeof input === "string") {
    rawItems.push(...input.split(/[\s,]+/));
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === "string") {
        rawItems.push(...item.split(/[\s,]+/));
      }
    }
  } else {
    return [];
  }

  const seen = new Set<string>();
  const out: string[] = [];
  const keepPath = options.keepPath ?? true;

  for (const raw of rawItems) {
    if (!raw.trim()) continue;
    const stem = normalizeSourceStem(raw, { keepPath });
    if (!stem) continue;
    const key = stem.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(stem);
    if (out.length >= MAX_ALLOWED_SOURCES) break;
  }

  return out;
}

function splitStem(stem: string): { host: string; path: string | null } | null {
  const normalized = normalizeSourceStem(stem, { keepPath: true });
  if (!normalized) return null;
  const slashIndex = normalized.indexOf("/");
  if (slashIndex === -1) {
    return { host: normalized.toLowerCase(), path: null };
  }
  return {
    host: normalized.slice(0, slashIndex).toLowerCase(),
    path: normalized.slice(slashIndex).toLowerCase(),
  };
}

/**
 * @notice True when `candidateUrl` matches a single source stem (domain + optional path prefix).
 * @dev Subdomains of the stem's host match (e.g. `efts.sec.gov` matches `sec.gov`).
 *      When the stem includes a path (e.g. `sec.gov/edgar`), the URL pathname must equal
 *      `/edgar` or start with `/edgar/`.
 */
export function matchesSourceStem(candidateUrl: string, stem: string): boolean {
  const parts = splitStem(stem);
  if (!parts) return false;

  try {
    const parsed = new URL(candidateUrl);
    const host = parsed.hostname
      .toLowerCase()
      .replace(/\.$/, "")
      .replace(/^www\./, "");
    const hostMatches = host === parts.host || host.endsWith(`.${parts.host}`);
    if (!hostMatches) return false;

    if (!parts.path) return true;

    const candidatePath =
      parsed.pathname.replace(/\/+/g, "/").replace(/\/+$/, "").toLowerCase() ||
      "/";
    return (
      candidatePath === parts.path || candidatePath.startsWith(`${parts.path}/`)
    );
  } catch {
    return false;
  }
}

/**
 * @notice True when `allowedSources` is empty/undefined or `candidateUrl` matches at least one stem.
 */
export function matchesAllowedSources(
  candidateUrl: string,
  allowedSources?: readonly string[] | null,
): boolean {
  if (!allowedSources || allowedSources.length === 0) return true;
  return allowedSources.some((stem) => matchesSourceStem(candidateUrl, stem));
}

/**
 * @notice Unique domain hostnames extracted from source stems (for provider `includeDomains`).
 */
export function domainsFromSourceStems(
  stems?: readonly string[] | null,
): string[] {
  if (!stems || stems.length === 0) return [];
  const seen = new Set<string>();
  const domains: string[] = [];
  for (const stem of stems) {
    const parts = splitStem(stem);
    if (!parts || seen.has(parts.host)) continue;
    seen.add(parts.host);
    domains.push(parts.host);
  }
  return domains;
}
