/**
 * @title Pure X (Twitter) handle and shadow-email helpers
 * @notice Pure string utilities with zero DB dependencies so callers and tests can import safely.
 */

export const UNCLAIMED_TWITTER_EMAIL_DOMAIN = "@unclaimed.phrasealert.internal";

/**
 * @notice Normalize an X handle by stripping leading `@` and lowercasing.
 */
export function normalizeTwitterHandle(handle: string): string {
  return handle.trim().replace(/^@+/, "").toLowerCase();
}

/**
 * @notice Deterministic synthetic email for an unclaimed X shadow user.
 */
export function buildUnclaimedTwitterEmail(twitterId: string): string {
  const cleanId = twitterId.trim().replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleanId) {
    throw new Error("twitterId is required to build shadow user email");
  }
  return `x_${cleanId}${UNCLAIMED_TWITTER_EMAIL_DOMAIN}`;
}

/**
 * @notice True when the email belongs to an unclaimed X shadow user (no real inbox).
 */
export function isUnclaimedTwitterEmail(
  email: string | null | undefined,
): boolean {
  if (!email) return true;
  const normalized = email.trim().toLowerCase();
  return (
    normalized.endsWith(UNCLAIMED_TWITTER_EMAIL_DOMAIN) ||
    normalized.endsWith("@x.phrasealert.local")
  );
}
