/**
 * @title Weekly digest builder and matcher
 * @notice Composes a user's personal weekly alert activity ("Your Alerts This Week":
 *         triggered alerts + alerts with new findings) and matches anonymized public
 *         evidence from other users' triggered alerts ("Related Findings Across PhraseAlert").
 * @dev Zero extra Tavily searches and zero per-user LLM spend. Strict privacy rules:
 *      1. Never include page_target watches in the collective pool.
 *      2. Never expose other users' rawInput, clarified_statement, or watch ids.
 *      3. Deduplicate any searchGroupId or evidence URL the recipient already owns.
 */
import { normalizeCategory } from "@/lib/category";
import { normalizeUrl } from "@/lib/filter";
import {
  cleanDisplayText,
  fallbackFindingsSummary,
  isUsefulSnippet,
  softTruncate,
  type FindingsSource,
} from "@/lib/findings";
import { searchGroupIdOf } from "@/lib/search-group";
import { isFindingsWatch } from "@/lib/watch-filter";
import type { WatchRow } from "@/lib/watches";

/** @notice Default lookback window for weekly digest activity (7 days). */
export const DIGEST_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** @notice Minimum interval between two automatic weekly digests for the same user (6.5 days). */
export const DIGEST_MIN_RESEND_GAP_MS = 6.5 * 24 * 60 * 60 * 1000;

/** @notice Maximum collective findings shown in one weekly digest email. */
export const MAX_COLLECTIVE_FINDINGS = 5;

/** @notice Maximum personal activity items per bucket shown in one weekly digest email. */
export const MAX_PERSONAL_BUCKET_ITEMS = 8;

const ENTITY_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "over",
  "under",
  "rate",
  "price",
  "index",
  "news",
  "update",
  "alert",
  "report",
  "official",
]);

/** @notice Stored check metadata paired with its TRIGGERED evidence sources. */
export interface DigestGroupCheck {
  checkId: string;
  searchGroupId: string;
  ranAt: string;
  verdict: string | null;
  confidence: number | null;
  outcome: "notify" | "needs_corroboration" | "quiet" | "vetoed";
  decideReasoning: string | null;
  findingsSummary: string | null;
  sources: FindingsSource[];
}

/** @notice One personal alert that triggered or recorded new findings this week. */
export interface PersonalDigestItem {
  watchId: string;
  rawInput: string;
  clarifiedStatement: string;
  kind: "triggered" | "findings";
  activityAt: string;
  summary: string;
  statusNote: string;
  topSource: {
    url: string;
    domain: string;
    title: string;
    quote: string | null;
    claimedValue: string | null;
    eventDate: string | null;
  } | null;
}

/** @notice Personal weekly activity summary (omits quiet/untriggered watches without findings). */
export interface PersonalWeeklyActivity {
  triggered: PersonalDigestItem[];
  findings: PersonalDigestItem[];
}

/** @notice Sanitized candidate in the collective 7-day pool (no rawInput or clarified_statement). */
export interface CollectiveCandidate {
  searchGroupId: string;
  ranAt: string;
  entities: string[];
  category: string | null;
  sources: FindingsSource[];
}

/** @notice Public, anonymized collective finding rendered in the weekly digest. */
export interface CollectiveDigestItem {
  searchGroupId: string;
  headline: string;
  category: string | null;
  matchedEntities: string[];
  ranAt: string;
  primarySource: {
    url: string;
    domain: string;
    title: string;
    passage: string | null;
    claimedValue: string | null;
    eventDate: string | null;
  };
  corroboratingDomains: string[];
  score: number;
}

/** @notice Full payload for a single user's weekly digest email. */
export interface UserWeeklyDigest {
  userId: string;
  windowStartIso: string;
  windowEndIso: string;
  personal: PersonalWeeklyActivity;
  collective: CollectiveDigestItem[];
}

/**
 * @notice Normalize an entity phrase for exact canonical comparisons.
 */
export function normalizeEntityKey(entity: string): string {
  return entity
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @notice Extract meaningful word tokens from an entity string for partial overlap scoring.
 */
export function extractEntityTokens(entity: string): string[] {
  const normalized = normalizeEntityKey(entity);
  if (!normalized) return [];
  return normalized
    .split(" ")
    .filter((token) => token.length >= 3 && !ENTITY_STOPWORDS.has(token));
}

/**
 * @notice True when a user is eligible to receive a weekly digest based on last-sent timestamp.
 */
export function isUserDueForWeeklyDigest(
  user: {
    weeklyDigestEnabled?: boolean | null;
    weeklyDigestLastSentAt?: Date | null;
  },
  nowMs: number = Date.now(),
): boolean {
  if (user.weeklyDigestEnabled === false) return false;
  if (!user.weeklyDigestLastSentAt) return true;
  return (
    nowMs - user.weeklyDigestLastSentAt.getTime() >= DIGEST_MIN_RESEND_GAP_MS
  );
}

/**
 * @notice True when a digest has at least one personal activity item or collective match.
 */
export function hasDigestContent(digest: {
  personal: PersonalWeeklyActivity;
  collective: CollectiveDigestItem[];
}): boolean {
  return (
    digest.personal.triggered.length > 0 ||
    digest.personal.findings.length > 0 ||
    digest.collective.length > 0
  );
}

function bestPassage(source: FindingsSource): string | null {
  const candidate = source.quote?.trim() || source.snippet?.trim() || "";
  if (!candidate) return null;
  if (source.quote?.trim()) {
    return softTruncate(cleanDisplayText(source.quote), 280);
  }
  return isUsefulSnippet(candidate) ? softTruncate(candidate, 280) : null;
}

function toTopSource(
  source: FindingsSource | undefined,
): PersonalDigestItem["topSource"] {
  if (!source) return null;
  return {
    url: source.url,
    domain: source.domain,
    title: cleanDisplayText(source.title || source.domain),
    quote: bestPassage(source),
    claimedValue: source.claimedValue
      ? cleanDisplayText(source.claimedValue)
      : null,
    eventDate: source.eventDate ? source.eventDate.slice(0, 10) : null,
  };
}

/**
 * @notice Build the user's personal activity summary for the past 7 days.
 * @dev Only includes watches that triggered in the window or recorded findings
 *      in the window without triggering. Quiet watches are omitted.
 */
export function buildUserWeeklyActivitySummary(input: {
  watches: WatchRow[];
  checksByGroup: ReadonlyMap<string, DigestGroupCheck>;
  windowStartIso: string;
}): PersonalWeeklyActivity {
  const { watches, checksByGroup, windowStartIso } = input;
  const triggered: PersonalDigestItem[] = [];
  const findings: PersonalDigestItem[] = [];

  for (const watch of watches) {
    if (watch.status === "paused") continue;

    const groupId = searchGroupIdOf(watch);
    const groupCheck = checksByGroup.get(groupId);
    const topSource = toTopSource(groupCheck?.sources[0]);

    if (watch.status === "triggered") {
      const firedAt = watch.triggeredAt ?? groupCheck?.ranAt ?? null;
      if (!firedAt || firedAt < windowStartIso) continue;

      const summary =
        groupCheck?.findingsSummary?.trim() ||
        fallbackFindingsSummary(
          groupCheck?.decideReasoning ?? "",
          groupCheck?.sources ?? [],
        );

      triggered.push({
        watchId: watch.id,
        rawInput: watch.rawInput,
        clarifiedStatement: watch.spec.clarified_statement,
        kind: "triggered",
        activityAt: firedAt,
        summary: softTruncate(summary, 360),
        statusNote: "Triggered this week",
        topSource,
      });
      continue;
    }

    // Active watching alert: check if it had findings this week without firing.
    const hasRecentCheckFinding = Boolean(
      groupCheck &&
      groupCheck.ranAt >= windowStartIso &&
      groupCheck.sources.length > 0,
    );
    const hasRecentActivityStamp =
      isFindingsWatch(watch) &&
      Boolean(watch.lastActivityAt && watch.lastActivityAt >= windowStartIso);

    if (!hasRecentCheckFinding && !hasRecentActivityStamp) {
      continue;
    }

    const activityAt =
      (groupCheck && groupCheck.ranAt >= windowStartIso
        ? groupCheck.ranAt
        : watch.lastActivityAt) ?? watch.createdAt;

    const domainLabel = topSource?.domain ?? "a monitored source";
    const statusNote = groupCheck?.outcome === "needs_corroboration"
      ? `Preliminary match on ${domainLabel} — waiting for corroboration`
      : `New coverage on ${domainLabel} — not yet at notification threshold`;

    const summary =
      topSource?.quote ||
      (groupCheck?.decideReasoning
        ? softTruncate(groupCheck.decideReasoning, 280)
        : `We recorded related coverage on ${domainLabel}, but it has not yet met all confirmation rules to trigger your alert.`);

    findings.push({
      watchId: watch.id,
      rawInput: watch.rawInput,
      clarifiedStatement: watch.spec.clarified_statement,
      kind: "findings",
      activityAt,
      summary,
      statusNote,
      topSource,
    });
  }

  triggered.sort((a, b) => b.activityAt.localeCompare(a.activityAt));
  findings.sort((a, b) => b.activityAt.localeCompare(a.activityAt));

  return {
    triggered: triggered.slice(0, MAX_PERSONAL_BUCKET_ITEMS),
    findings: findings.slice(0, MAX_PERSONAL_BUCKET_ITEMS),
  };
}

/**
 * @notice Build a privacy-safe collective candidate from a search group's leader watch and triggered check.
 * @dev Returns null if the watch is a page watch (`spec.page_target`), has no entities,
 *      or has no public confirming evidence sources. Never copies `rawInput` or `clarified_statement`.
 */
export function buildCollectiveCandidate(input: {
  leaderWatch: Pick<WatchRow, "id" | "searchGroupId" | "spec">;
  triggeredCheck: DigestGroupCheck;
  windowStartIso: string;
}): CollectiveCandidate | null {
  const { leaderWatch, triggeredCheck, windowStartIso } = input;

  // Privacy rule 1: Never include page-target watches in the collective pool.
  if (leaderWatch.spec.page_target) return null;

  // Must be a confirmed TRIGGERED check within the weekly window with public sources.
  if (triggeredCheck.verdict !== "TRIGGERED") return null;
  if (triggeredCheck.ranAt < windowStartIso) return null;
  if (triggeredCheck.sources.length === 0) return null;

  const entities = (leaderWatch.spec.entities ?? [])
    .map((e) => cleanDisplayText(e))
    .filter((e) => e.length >= 2);
  if (entities.length === 0) return null;

  const category = leaderWatch.spec.category?.trim()
    ? normalizeCategory(leaderWatch.spec.category)
    : null;

  return {
    searchGroupId: searchGroupIdOf(leaderWatch),
    ranAt: triggeredCheck.ranAt,
    entities,
    category,
    sources: triggeredCheck.sources,
  };
}

/**
 * @notice Turn a matched CollectiveCandidate into a public-evidence-only CollectiveDigestItem.
 * @dev Headline and passage come strictly from public `evidence` rows.
 */
export function toCollectiveDigestItem(
  candidate: CollectiveCandidate,
  matchedEntities: string[],
  score: number,
): CollectiveDigestItem | null {
  const primary = candidate.sources[0];
  if (!primary) return null;

  const headline = cleanDisplayText(primary.title || primary.domain);
  if (!headline) return null;

  const primaryDomain = primary.domain.toLowerCase().replace(/^www\./, "");
  const corroboratingDomains = [
    ...new Set(
      candidate.sources
        .slice(1)
        .map((s) => s.domain.toLowerCase().replace(/^www\./, ""))
        .filter((d) => d && d !== primaryDomain),
    ),
  ].slice(0, 3);

  return {
    searchGroupId: candidate.searchGroupId,
    headline: softTruncate(headline, 140),
    category: candidate.category,
    matchedEntities: matchedEntities.slice(0, 4),
    ranAt: candidate.ranAt,
    primarySource: {
      url: primary.url,
      domain: primary.domain,
      title: headline,
      passage: bestPassage(primary),
      claimedValue: primary.claimedValue
        ? cleanDisplayText(primary.claimedValue)
        : null,
      eventDate: primary.eventDate ? primary.eventDate.slice(0, 10) : null,
    },
    corroboratingDomains,
    score,
  };
}

/**
 * @notice Score and select the most relevant collective findings for a user based on their watches.
 * @dev Matching rules:
 *      - Excludes any searchGroupId the user already owns.
 *      - Excludes any candidate whose primary URL was already shown in the user's personal section.
 *      - Requires >= 1 exact canonical entity match OR (>= 2 shared entity tokens AND same category).
 *      - Starred watches weight 1.5x higher.
 */
export function matchCollectiveFindingsForUser(input: {
  userWatches: WatchRow[];
  candidates: CollectiveCandidate[];
  excludeUrls?: ReadonlySet<string>;
  maxItems?: number;
}): CollectiveDigestItem[] {
  const {
    userWatches,
    candidates,
    excludeUrls = new Set<string>(),
    maxItems = MAX_COLLECTIVE_FINDINGS,
  } = input;

  if (userWatches.length === 0 || candidates.length === 0) return [];

  const ownedGroups = new Set(userWatches.map((w) => searchGroupIdOf(w)));

  // Build user's interest weights from their watches.
  const exactEntityWeights = new Map<
    string,
    { display: string; weight: number }
  >();
  const tokenWeights = new Map<string, { display: string; weight: number }>();
  const userCategories = new Set<string>();

  for (const watch of userWatches) {
    const watchWeight = watch.starred ? 1.5 : 1.0;
    if (watch.spec.category?.trim()) {
      userCategories.add(normalizeCategory(watch.spec.category).toLowerCase());
    }

    for (const rawEntity of watch.spec.entities ?? []) {
      const exactKey = normalizeEntityKey(rawEntity);
      if (!exactKey) continue;

      const prevExact = exactEntityWeights.get(exactKey);
      if (!prevExact || watchWeight > prevExact.weight) {
        exactEntityWeights.set(exactKey, {
          display: rawEntity.trim(),
          weight: watchWeight,
        });
      }

      for (const token of extractEntityTokens(rawEntity)) {
        const prevToken = tokenWeights.get(token);
        if (!prevToken || watchWeight > prevToken.weight) {
          tokenWeights.set(token, {
            display: rawEntity.trim(),
            weight: watchWeight,
          });
        }
      }
    }
  }

  if (exactEntityWeights.size === 0 && tokenWeights.size === 0) return [];

  const scoredItems: CollectiveDigestItem[] = [];
  const seenPrimaryUrls = new Set<string>(excludeUrls);

  for (const candidate of candidates) {
    if (ownedGroups.has(candidate.searchGroupId)) continue;
    const primary = candidate.sources[0];
    if (!primary) continue;

    const normalizedPrimaryUrl = normalizeUrl(primary.url);
    if (seenPrimaryUrls.has(normalizedPrimaryUrl)) continue;

    let exactMatches = 0;
    let score = 0;
    const matchedLabels: string[] = [];
    const matchedTokens = new Set<string>();

    for (const candidateEntity of candidate.entities) {
      const key = normalizeEntityKey(candidateEntity);
      if (!key) continue;

      const exactHit = exactEntityWeights.get(key);
      if (exactHit) {
        exactMatches += 1;
        score += 10 * exactHit.weight;
        if (
          !matchedLabels.some(
            (label) => label.toLowerCase() === candidateEntity.toLowerCase(),
          )
        ) {
          matchedLabels.push(candidateEntity);
        }
        continue;
      }

      for (const token of extractEntityTokens(candidateEntity)) {
        const tokenHit = tokenWeights.get(token);
        if (tokenHit && !matchedTokens.has(token)) {
          matchedTokens.add(token);
          score += 3 * tokenHit.weight;
          if (
            !matchedLabels.some(
              (label) => label.toLowerCase() === candidateEntity.toLowerCase(),
            )
          ) {
            matchedLabels.push(candidateEntity);
          }
        }
      }
    }

    const sameCategory = Boolean(
      candidate.category &&
      userCategories.has(candidate.category.toLowerCase()),
    );
    if (sameCategory) {
      score += 2;
    }

    // Strict relevance gate:
    // Either at least 1 exact canonical entity match, OR at least 2 shared entity tokens within the same category.
    const passesGate =
      exactMatches >= 1 || (matchedTokens.size >= 2 && sameCategory);
    if (!passesGate) continue;

    const item = toCollectiveDigestItem(candidate, matchedLabels, score);
    if (item) {
      scoredItems.push(item);
    }
  }

  scoredItems.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.ranAt.localeCompare(a.ranAt);
  });

  // Deduplicate by primary URL across the final ranked list.
  const deduped: CollectiveDigestItem[] = [];
  for (const item of scoredItems) {
    const key = normalizeUrl(item.primarySource.url);
    if (seenPrimaryUrls.has(key)) continue;
    seenPrimaryUrls.add(key);
    deduped.push(item);
    if (deduped.length >= maxItems) break;
  }

  return deduped;
}

/**
 * @notice Compose the full weekly digest for a single user (personal + collective).
 */
export function composeUserWeeklyDigest(input: {
  userId: string;
  userWatches: WatchRow[];
  checksByGroup: ReadonlyMap<string, DigestGroupCheck>;
  collectivePool: CollectiveCandidate[];
  windowStartIso: string;
  windowEndIso: string;
}): UserWeeklyDigest {
  const personal = buildUserWeeklyActivitySummary({
    watches: input.userWatches,
    checksByGroup: input.checksByGroup,
    windowStartIso: input.windowStartIso,
  });

  const personalUrls = new Set<string>();
  for (const item of [...personal.triggered, ...personal.findings]) {
    if (item.topSource?.url) {
      personalUrls.add(normalizeUrl(item.topSource.url));
    }
  }

  const collective = matchCollectiveFindingsForUser({
    userWatches: input.userWatches,
    candidates: input.collectivePool,
    excludeUrls: personalUrls,
  });

  return {
    userId: input.userId,
    windowStartIso: input.windowStartIso,
    windowEndIso: input.windowEndIso,
    personal,
    collective,
  };
}
