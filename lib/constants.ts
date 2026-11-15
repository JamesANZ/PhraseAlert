/**
 * @title Product constants
 * @notice Tier limits, prices, and check-cadence windows shared across entitlements and UI.
 * @dev Single source of truth for free / plus / max caps and prepaid period length.
 */

/** @notice Maximum active (`watching`) watches on the free plan. */
export const FREE_TIER_MAX_WATCHES = 3;

/** @notice Maximum active watches when Plus is active. */
export const PLUS_TIER_MAX_WATCHES = 25;

/** @notice Maximum active watches when Max is active. */
export const MAX_TIER_MAX_WATCHES = 100;

/**
 * @notice Active-alert cap for the master account (no practical limit).
 * @dev Finite so billing JSON stays valid. UI treats this value as unlimited.
 */
export const UNLIMITED_WATCH_LIMIT = 1_000_000;

/** @notice Owner accounts that keep Max features and an unlimited alert cap. */
export const MASTER_ACCOUNT_EMAILS = [
  "j.l.sangalli@gmail.com",
  "x_2120293770780647424@unclaimed.phrasealert.internal",
  "reddit_phrasealertbot@unclaimed.phrasealert.internal",
] as const;

/** @notice Official X handles that keep Max features and an unlimited alert cap. */
export const MASTER_TWITTER_HANDLES = ["phrasealert"] as const;

/** @notice Official X numeric user IDs that keep Max features and an unlimited alert cap. */
export const MASTER_TWITTER_IDS = ["2120293770780647424"] as const;

/** @notice Official Reddit usernames that keep Max features and an unlimited alert cap. */
export const MASTER_REDDIT_USERNAMES = ["phrasealertbot"] as const;

/** @notice True when the email is a comped master account. */
export function isMasterAccount(email: string | null | undefined): boolean {
  if (!email) return false;
  return MASTER_ACCOUNT_EMAILS.some(
    (master) => master.toLowerCase() === email.trim().toLowerCase(),
  );
}

/** @notice True when the X handle or X user ID belongs to the official @PhraseAlert account. */
export function isMasterTwitterAccount(
  account:
    | {
        twitterHandle?: string | null;
        twitterId?: string | null;
      }
    | null
    | undefined,
): boolean {
  if (!account) return false;
  if (account.twitterId) {
    const cleanId = account.twitterId.trim();
    if (MASTER_TWITTER_IDS.some((id) => id === cleanId)) return true;
  }
  if (account.twitterHandle) {
    const cleanHandle = account.twitterHandle
      .trim()
      .replace(/^@+/, "")
      .toLowerCase();
    if (MASTER_TWITTER_HANDLES.some((h) => h === cleanHandle)) return true;
  }
  return false;
}

/** @notice True when the Reddit username belongs to the official u/PhraseAlertBot account. */
export function isMasterRedditAccount(
  account:
    | {
        redditUsername?: string | null;
        redditId?: string | null;
      }
    | null
    | undefined,
): boolean {
  if (!account?.redditUsername) return false;
  const clean = account.redditUsername
    .trim()
    .replace(/^\/?u\//i, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
  return MASTER_REDDIT_USERNAMES.some((name) => name === clean);
}

/** @notice True when a watch cap should be shown as unlimited. */
export function isUnlimitedWatchLimit(limit: number): boolean {
  return limit >= UNLIMITED_WATCH_LIMIT;
}

/** @notice Plus subscription price in US cents ($3.99/month). */
export const PLUS_MONTHLY_PRICE_CENTS = 399;

/** @notice Max subscription price in US cents ($8.99/month). */
export const MAX_MONTHLY_PRICE_CENTS = 899;

/** @dev Prepaid Helio/Stripe period duration in milliseconds (30 days). */
export const PREPAID_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

/** @dev Days-before-expiry offsets for prepaid renewal reminder emails. */
export const EXPIRY_REMINDER_DAYS = [7, 3, 1] as const;

/** @dev Quiet-watch baseline intervals by plan (milliseconds). */
export const PLAN_BASELINE_MS = {
  free: 23 * 3600_000,
  plus: 6 * 3600_000,
  max: 1 * 3600_000,
} as const;

/**
 * @dev Fastest AI-scheduled recheck interval by plan (milliseconds).
 * @notice Follow-ups may not fire sooner than this ceiling.
 */
export const PLAN_CEILING_MS = {
  free: 23 * 3600_000,
  plus: 1 * 3600_000,
  max: 15 * 60_000,
} as const;

/**
 * @dev Wall-clock budget for one /api/checks/run invocation (ms).
 * @notice Must stay under the route maxDuration (300s). Four minutes lets one
 *         tick finish several Max alerts; the 5-minute cron then covers the
 *         hourly cadence instead of stopping after a single search.
 */
export const CHECKS_CRON_TIME_BUDGET_MS = 240_000;

/** @dev Weekly digest stops here so one invocation cannot hang. */
export const DIGEST_CRON_TIME_BUDGET_MS = 50_000;

/**
 * @dev How long a Tavily search/extract may be reused across cron ticks.
 * @notice Short enough that Max 15-minute follow-ups stay fresh; long enough
 *         to collapse deferred ticks and overlapping topic searches.
 */
export const DEFAULT_TAVILY_CACHE_TTL_MS = 30 * 60_000;
