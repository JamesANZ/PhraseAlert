/**
 * @title Shared check and evidence persistence
 * @notice Stores one retrieval and judgment run per search group, with per-source evidence.
 * @dev Copies read the same history instead of duplicating checks and evidence.
 */
import { db } from "@/lib/db";
import { checks, evidence } from "@/lib/db/schema";
import { normalizeUrl } from "@/lib/filter";
import {
  cleanDisplayText,
  fallbackFindingsSummary,
  pickFindingsCheck,
  type FindingsSource,
  type WatchFindings,
} from "@/lib/findings";
import type { WatchRow } from "@/lib/watches";
import type { CheckTrace } from "@/types";
import { and, desc, eq, inArray } from "drizzle-orm";

/** @dev Input for inserting one shared check row after decide completes. */
export interface CreateCheckInput {
  /** Original writer; nullable so deleting it does not erase copies' history. */
  watchId?: string | null;
  searchGroupId: string;
  sourcesRetrieved: number;
  sourcesEvaluated: number;
  verdict: string | null;
  confidence: number | null;
  modelUsed: string | null;
  outcome?: "notify" | "needs_corroboration" | "quiet" | "vetoed";
  decideReasoning?: string | null;
  findingsSummary?: string | null;
  costCents?: number;
  checkTrace?: CheckTrace | null;
}

/** @dev One evidence row linked to a check (one evaluated URL). */
export interface CreateEvidenceInput {
  url: string;
  domain: string;
  title?: string | null;
  publishedAt: string | null;
  snippet: string | null;
  verdict: string | null;
  confidence?: number | null;
  reasoning: string | null;
  quote?: string | null;
  claimedValue?: string | null;
  eventDateClaimed?: string | null;
}

/** @notice Insert one search-group check record and return its id. */
export async function createCheck(input: CreateCheckInput): Promise<string> {
  const id = `chk_${crypto.randomUUID().slice(0, 12)}`;
  const confidence =
    input.confidence == null
      ? null
      : Math.round(Math.min(1, Math.max(0, input.confidence)) * 100);

  await db.insert(checks).values({
    id,
    watchId: input.watchId ?? null,
    searchGroupId: input.searchGroupId,
    ranAt: new Date().toISOString(),
    sourcesRetrieved: input.sourcesRetrieved,
    sourcesEvaluated: input.sourcesEvaluated,
    verdict: input.verdict,
    confidence,
    modelUsed: input.modelUsed,
    escalated: input.outcome === "needs_corroboration",
    costCents: input.costCents ?? 0,
    decideReasoning: input.decideReasoning ?? null,
    findingsSummary: input.findingsSummary ?? null,
    checkTrace: input.checkTrace ?? null,
  });

  return id;
}

/** @notice Persist a model-written findings summary onto an existing check. */
export async function updateCheckFindingsSummary(
  checkId: string,
  findingsSummary: string,
): Promise<void> {
  await db
    .update(checks)
    .set({ findingsSummary })
    .where(eq(checks.id, checkId));
}

/** @notice Persist the rounded check cost after late spend (findings LLM). */
export async function updateCheckCostCents(
  checkId: string,
  costCents: number,
): Promise<void> {
  await db.update(checks).set({ costCents }).where(eq(checks.id, checkId));
}

/** @notice Bulk-insert evidence rows for a shared check. */
export async function createEvidence(
  checkId: string,
  rows: CreateEvidenceInput[],
): Promise<void> {
  if (rows.length === 0) return;

  await db.insert(evidence).values(
    rows.map((row) => ({
      id: `ev_${crypto.randomUUID().slice(0, 12)}`,
      checkId,
      url: row.url,
      domain: row.domain,
      title: row.title ?? null,
      publishedAt: row.publishedAt,
      snippet: row.snippet,
      verdict: row.verdict,
      confidence:
        row.confidence == null
          ? null
          : Math.round(Math.min(1, Math.max(0, row.confidence)) * 100),
      reasoning: row.reasoning,
      quote: row.quote ?? null,
      claimedValue: row.claimedValue ?? null,
      eventDateClaimed: row.eventDateClaimed ?? null,
    })),
  );
}

/**
 * @notice Normalized URLs previously stored as evidence for this search group.
 * @dev One join avoids loading every check id before reading evidence.
 */
export async function listEvidenceUrlsForSearchGroup(
  searchGroupId: string,
): Promise<Set<string>> {
  const rows = await db
    .select({ url: evidence.url })
    .from(evidence)
    .innerJoin(checks, eq(evidence.checkId, checks.id))
    .where(eq(checks.searchGroupId, searchGroupId));

  const urls = new Set<string>();
  for (const row of rows) urls.add(normalizeUrl(row.url));
  return urls;
}

function mapEvidenceRow(row: typeof evidence.$inferSelect): FindingsSource {
  return {
    url: row.url,
    domain: row.domain,
    title: cleanDisplayText(row.title || row.domain),
    snippet: cleanDisplayText(row.snippet ?? ""),
    confidence: row.confidence == null ? null : row.confidence / 100,
    reasoning: cleanDisplayText(row.reasoning ?? ""),
    publishedAt: row.publishedAt,
    quote: row.quote ? cleanDisplayText(row.quote) : null,
    claimedValue: row.claimedValue ? cleanDisplayText(row.claimedValue) : null,
    eventDate: row.eventDateClaimed,
  };
}

/** @notice Search groups that have at least one decide-layer TRIGGERED check. */
export async function listSearchGroupIdsWithTriggeredChecks(
  searchGroupIds: string[],
): Promise<Set<string>> {
  if (searchGroupIds.length === 0) return new Set();

  const rows = await db
    .select({ searchGroupId: checks.searchGroupId })
    .from(checks)
    .where(
      and(
        inArray(checks.searchGroupId, searchGroupIds),
        eq(checks.verdict, "TRIGGERED"),
      ),
    );

  return new Set(
    rows.flatMap((row) => (row.searchGroupId ? [row.searchGroupId] : [])),
  );
}

/** @notice True when this search group already has a TRIGGERED check. */
export async function searchGroupHasTriggeredCheck(
  searchGroupId: string,
): Promise<boolean> {
  const ids = await listSearchGroupIdsWithTriggeredChecks([searchGroupId]);
  return ids.has(searchGroupId);
}

/**
 * @notice Load the latest triggered group check and its TRIGGERED evidence.
 * @dev Every copy reads the same stored judgment while retaining its own watch id.
 */
const findingsCheckColumns = {
  id: checks.id,
  ranAt: checks.ranAt,
  verdict: checks.verdict,
  confidence: checks.confidence,
  decideReasoning: checks.decideReasoning,
  findingsSummary: checks.findingsSummary,
};

export async function getWatchFindings(
  watch: WatchRow,
): Promise<WatchFindings | null> {
  const searchGroupId = watch.searchGroupId || watch.id;
  const triggeredChecks = await db
    .select(findingsCheckColumns)
    .from(checks)
    .where(
      and(
        eq(checks.searchGroupId, searchGroupId),
        eq(checks.verdict, "TRIGGERED"),
      ),
    )
    .orderBy(desc(checks.ranAt))
    .limit(1);

  let latestCheck: (typeof triggeredChecks)[number] | undefined;
  if (!triggeredChecks[0] && watch.status === "triggered") {
    const latest = await db
      .select(findingsCheckColumns)
      .from(checks)
      .where(eq(checks.searchGroupId, searchGroupId))
      .orderBy(desc(checks.ranAt))
      .limit(1);
    latestCheck = latest[0];
  }

  const check = pickFindingsCheck(
    triggeredChecks[0],
    latestCheck,
    watch.status,
  );
  if (!check) return null;

  const evidenceRows = await db
    .select()
    .from(evidence)
    .where(eq(evidence.checkId, check.id));

  const sources = evidenceRows
    .filter((row) => row.verdict === "TRIGGERED")
    .map(mapEvidenceRow)
    .sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0));

  if (sources.length === 0 && watch.status !== "triggered") return null;

  const decideReasoning =
    check.decideReasoning?.trim() ||
    (sources.length >= 2
      ? "Corroborated by multiple independent triggered sources."
      : sources[0]
        ? `Evidence from ${sources[0].domain} matched your watch.`
        : check.verdict === "TRIGGERED"
          ? "Confirmed match from stored check evidence."
          : check.verdict
            ? `Latest check verdict: ${check.verdict}.`
            : "No triggered verdict stored for this alert yet.");

  const summary =
    check.findingsSummary?.trim() ||
    fallbackFindingsSummary(decideReasoning, sources);

  return {
    watchId: watch.id,
    checkId: check.id,
    rawInput: watch.rawInput,
    clarified: watch.spec.clarified_statement,
    decideReasoning,
    summary,
    confidence: check.confidence == null ? null : check.confidence / 100,
    triggeredAt: watch.triggeredAt,
    checkedAt: check.ranAt,
    sources,
  };
}
