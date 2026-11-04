/**
 * @title Digest unsubscribe token helper
 * @notice Stateless HMAC-SHA256 signing and verification for one-click unsubscribe links.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { getPublicAppUrl } from "@/lib/billing/stripe";

function getUnsubscribeSecret(): string {
  return (
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.CRON_SECRET ||
    "phrasealert-digest-fallback-secret"
  );
}

/**
 * @notice Generate a deterministic HMAC-SHA256 hex signature for a userId.
 */
export function signUnsubscribeUserId(
  userId: string,
  secret: string = getUnsubscribeSecret(),
): string {
  return createHmac("sha256", secret)
    .update(`weekly-digest-unsubscribe:${userId}`)
    .digest("hex");
}

/**
 * @notice Constant-time verification of an unsubscribe signature.
 */
export function verifyUnsubscribeSignature(
  userId: string,
  signature: string,
  secret: string = getUnsubscribeSecret(),
): boolean {
  if (!userId || !signature || !/^[a-f0-9]{64}$/i.test(signature)) {
    return false;
  }
  const expected = signUnsubscribeUserId(userId, secret);
  try {
    return timingSafeEqual(
      Buffer.from(expected, "hex"),
      Buffer.from(signature.toLowerCase(), "hex"),
    );
  } catch {
    return false;
  }
}

/**
 * @notice Full public URL for unsubscribing a user from the weekly digest.
 */
export function buildUnsubscribeUrl(
  userId: string,
  baseUrl: string = getPublicAppUrl(),
  secret?: string,
): string {
  const sig = signUnsubscribeUserId(userId, secret);
  const url = new URL("/api/digest/unsubscribe", baseUrl);
  url.searchParams.set("uid", userId);
  url.searchParams.set("sig", sig);
  return url.toString();
}
