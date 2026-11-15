/**
 * @title Public alert sharing
 * @notice Unlisted share links: anyone with the URL can view findings, not receive notifications
 *         until they copy the alert onto their own account.
 * @dev Tokens are 32 hex chars. Watch ids are short and must never be used as public URLs.
 */
import { normalizeCategory } from "@/lib/category";
import type { WatchStatus } from "@/lib/watch-filter";
import type { WatchRow } from "@/lib/watches";

/** @dev 32 lowercase hex chars (UUID without dashes). */
export const SHARE_TOKEN_RE = /^[a-f0-9]{32}$/;

/** @notice Public, owner-stripped view of a shared alert. */
export interface PublicWatchView {
  rawInput: string;
  clarifiedStatement: string;
  category: string | null;
  status: WatchStatus;
  createdAt: string;
  triggeredAt: string | null;
  lastActivityAt: string | null;
  allowedSources?: string[];
  pageTargetSite?: string;
  sourceTwitterHandle?: string | null;
  sourceTweetUrl?: string | null;
  sourceRedditUsername?: string | null;
  sourceRedditUrl?: string | null;
}

/**
 * @notice Cryptographically random share token.
 * @dev UUID v4 without dashes — unguessable, URL-safe, unique-index friendly.
 */
export function generateShareToken(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

/**
 * @notice Pull a 32-hex share token out of a path segment.
 * @dev Native share on some browsers appends caption text to the URL; ignore that junk.
 */
export function extractShareToken(value: string): string | null {
  let decoded = value.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Already decoded or malformed percent-encoding — use the trimmed value.
  }
  const match = decoded.toLowerCase().match(/^[a-f0-9]{32}/);
  return match?.[0] ?? null;
}

/** @notice True when the value is exactly a share token (skip DB for junk paths). */
export function isShareToken(value: string): boolean {
  return SHARE_TOKEN_RE.test(value);
}

/** @notice Relative path for a public share page. */
export function sharePath(token: string): string {
  return `/a/${token}`;
}

/**
 * @notice Create-alert URL with a phrase pre-filled.
 * @dev Used when someone wants a different alert, not a copy of the shared one.
 */
export function createAlertHref(rawInput: string): string {
  return `/watches/new?input=${encodeURIComponent(rawInput)}`;
}

/**
 * @notice Sign-in, then land back on the shared alert so they can copy it.
 */
export function loginToShareHref(token: string): string {
  return `/login?callbackUrl=${encodeURIComponent(sharePath(token))}`;
}

/**
 * @notice Sign-in, then land on the create flow with the shared phrase.
 */
export function loginToCreateHref(rawInput: string): string {
  return `/login?callbackUrl=${encodeURIComponent(createAlertHref(rawInput))}`;
}

/**
 * @notice Strip owner id, spec internals, and share token from a watch for the public page.
 */
export function toPublicWatch(watch: WatchRow): PublicWatchView {
  const clarified = watch.spec.clarified_statement?.trim() ?? "";
  return {
    rawInput: watch.rawInput,
    clarifiedStatement: clarified,
    category: watch.spec.category
      ? normalizeCategory(watch.spec.category)
      : null,
    status: watch.status,
    createdAt: watch.createdAt,
    triggeredAt: watch.triggeredAt,
    lastActivityAt: watch.lastActivityAt,
    ...(watch.spec.allowed_sources?.length
      ? { allowedSources: watch.spec.allowed_sources }
      : {}),
    ...(watch.spec.page_target?.site_domain
      ? { pageTargetSite: watch.spec.page_target.site_domain }
      : {}),
    ...(watch.sourceTwitterHandle
      ? { sourceTwitterHandle: watch.sourceTwitterHandle }
      : {}),
    ...(watch.sourceTweetUrl ? { sourceTweetUrl: watch.sourceTweetUrl } : {}),
    ...(watch.sourceRedditUsername
      ? { sourceRedditUsername: watch.sourceRedditUsername }
      : {}),
    ...(watch.sourceRedditUrl
      ? { sourceRedditUrl: watch.sourceRedditUrl }
      : {}),
  };
}

/**
 * @notice Open Graph / page description for a shared alert.
 */
export function sharedAlertDescription(watch: PublicWatchView): string {
  if (watch.status === "triggered") {
    return "This phrase came true. See the findings — sign in to copy the alert onto your account.";
  }
  if (watch.status === "paused") {
    return "This shared alert is paused. You can still see the latest findings. Sign in to copy it and get notified.";
  }
  return "See the latest findings on this shared alert. Viewing the link will not email or text you — sign in and copy it to your account to get notified.";
}
