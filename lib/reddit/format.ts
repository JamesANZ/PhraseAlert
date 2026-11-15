/**
 * @title Pure Reddit username and shadow-email helpers
 * @notice Pure string utilities with zero DB dependencies so callers and tests can import safely.
 */
import { UNCLAIMED_TWITTER_EMAIL_DOMAIN } from "@/lib/twitter/format";

/** @notice Shared unclaimed-inbox domain. Reddit shadows use it so email and digest skips stay one check. */
export const UNCLAIMED_REDDIT_EMAIL_DOMAIN = UNCLAIMED_TWITTER_EMAIL_DOMAIN;

export const DEFAULT_REDDIT_USER_AGENT =
  "phrasealert:phrasealert-bot:1.0 (by /u/PhraseAlertBot)";

/**
 * @notice Normalize a Reddit username: strip a leading `u/` or `/u/`, lowercase, keep `[a-z0-9_-]`.
 */
export function normalizeRedditUsername(username: string): string {
  const stripped = username.trim().replace(/^\/?u\//i, "");
  return stripped.toLowerCase().replace(/[^a-z0-9_-]/g, "");
}

/**
 * @notice Deterministic synthetic email for an unclaimed Reddit shadow user.
 * @dev Keyed by username. Callers look up `redditId` first so a rename does not fork the row.
 */
export function buildUnclaimedRedditEmail(redditUsername: string): string {
  const clean = normalizeRedditUsername(redditUsername);
  if (!clean) {
    throw new Error("reddit username is required to build shadow user email");
  }
  return `reddit_${clean}${UNCLAIMED_REDDIT_EMAIL_DOMAIN}`;
}

/**
 * @notice True when the email is a Reddit shadow inbox (`reddit_…@unclaimed.phrasealert.internal`).
 * @dev Domain-wide skips already live in `isUnclaimedTwitterEmail`. This helper is the Reddit-shaped check.
 */
export function isUnclaimedRedditEmail(
  email: string | null | undefined,
): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (
    normalized.startsWith("reddit_") &&
    normalized.endsWith(UNCLAIMED_REDDIT_EMAIL_DOMAIN)
  );
}

/** @notice User-Agent sent on every Reddit HTTP request. */
export function redditUserAgent(): string {
  const configured = process.env.REDDIT_USER_AGENT?.trim();
  return configured || DEFAULT_REDDIT_USER_AGENT;
}
