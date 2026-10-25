/**
 * @title Check and evidence persistence
 * @notice Records each check run and per-source evidence for audit trails and URL deduplication.
 * @dev Phase 2. Confidence stored as 0–100 integer; evidence snippets truncated at insert.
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

/** @dev Input for inserting one check row after decide completes. */
export interface CreateCheckInput {
  watchId: string;
  sourcesRetrieved: number;
  sourcesEvaluated: number;
  verdict: string | null;
  confidence: number | null;
  modelUsed: string | null;
  escalated?: boolean;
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

/**
 * @notice Insert a check record and return its id.
 * @dev Id format: `chk_<uuid12>`. Confidence clamped to [0,1] then stored as percent.
 * @param input Aggregated check metadata.
 * @return New check id.
 */
export async function createCheck(input: CreateCheckInput): Promise<string> {
  const id = `chk_${crypto.randomUUID().slice(0, 12)}`;
  const confidence =
    input.confidence == null
      ? null
      : Math.round(Math.min(1, Math.max(0, input.confidence)) * 100);

  await db.insert(checks).values({
    id,
    watchId: input.watchId,
    ranAt: new Date().toISOString(),
    sourcesRetrieved: input.sourcesRetrieved,
    sourcesEvaluated: input.sourcesEvaluated,
    verdict: input.verdict,
    confidence,
    modelUsed: input.modelUsed,
    escalated: input.escalated ?? false,
    costCents: input.costCents ?? 0,
    decideReasoning: input.decideReasoning ?? null,
    findingsSummary: input.findingsSummary ?? null,
    checkTrace: input.checkTrace ?? null,
  });

  return id;
}

/**
 * @notice Persist a model-written findings summary onto an existing check.
 */
export async function updateCheckFindingsSummary(
  checkId: string,
  findingsSummary: string,
): Promise<void> {
  await db
    .update(checks)
    .set({ findingsSummary })
    .where(eq(checks.id, checkId));
}

/**
 * @notice Persist the rounded check cost after late spend (findings LLM).
 */
export async function updateCheckCostCents(
  checkId: string,
  costCents: number,
): Promise<void> {
  await db.update(checks).set({ costCents }).where(eq(checks.id, checkId));
}

/**
 * @notice Bulk-insert evidence rows for a check.
 * @param checkId Parent check id from createCheck.
 * @param rows Per-candidate detection outcomes.
 */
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
 * @notice Normalized URLs previously stored as evidence for any check on this watch.
 * @dev Used by applyRetrievalFilters to skip re-judging the same article.
 * @param watchId Watch id.
 * @return Set of normalized URLs.
 */
export async function listEvidenceUrlsForWatch(
  watchId: string,
): Promise<Set<string>> {
  const checkIds = (
    await db
      .select({ id: checks.id })
      .from(checks)
      .where(eq(checks.watchId, watchId))
  ).map((r) => r.id);

  const urls = new Set<string>();
  if (checkIds.length === 0) return urls;

  const rows = await db
    .select({ url: evidence.url })
    .from(evidence)
    .where(inArray(evidence.checkId, checkIds));

  for (const row of rows) {
    urls.add(normalizeUrl(row.url));
  }
  return urls;
}

/**
 * @notice Duplicate every check + evidence row onto another watch.
 * @dev Used when copying a shared alert so the new owner sees the same findings
 *      without running a second search.
 */
export async function copyChecksToWatch(
  fromWatchId: string,
  toWatchId: string,
): Promise<void> {
  if (fromWatchId === toWatchId) return;

  const sourceChecks = await db
    .select()
    .from(checks)
    .where(eq(checks.watchId, fromWatchId))
    .orderBy(checks.ranAt);

  for (const check of sourceChecks) {
    const newCheckId = `chk_${crypto.randomUUID().slice(0, 12)}`;
    await db.insert(checks).values({
      id: newCheckId,
      watchId: toWatchId,
      ranAt: check.ranAt,
      sourcesRetrieved: check.sourcesRetrieved,
      sourcesEvaluated: check.sourcesEvaluated,
      verdict: check.verdict,
      confidence: check.confidence,
      modelUsed: check.modelUsed,
      escalated: check.escalated,
      costCents: check.costCents,
      decideReasoning: check.decideReasoning,
      findingsSummary: check.findingsSummary,
      checkTrace: check.checkTrace,
    });

    const evidenceRows = await db
      .select()
      .from(evidence)
      .where(eq(evidence.checkId, check.id));
    if (evidenceRows.length === 0) continue;

    await db.insert(evidence).values(
      evidenceRows.map((row) => ({
        id: `ev_${crypto.randomUUID().slice(0, 12)}`,
        checkId: newCheckId,
        url: row.url,
        domain: row.domain,
        title: row.title,
        publishedAt: row.publishedAt,
        snippet: row.snippet,
        verdict: row.verdict,
        confidence: row.confidence,
        reasoning: row.reasoning,
        quote: row.quote,
        claimedValue: row.claimedValue,
        eventDateClaimed: row.eventDateClaimed,
      })),
    );
  }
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

/**
 * @notice Watch ids that have at least one decide-layer TRIGGERED check.
 * @dev Used to hide leftover lastActivityAt stamps from negative checks.
 */
export async function listWatchIdsWithTriggeredChecks(
  watchIds: string[],
): Promise<Set<string>> {
  if (watchIds.length === 0) return new Set();

  const rows = await db
    .select({ watchId: checks.watchId })
    .from(checks)
    .where(
      and(inArray(checks.watchId, watchIds), eq(checks.verdict, "TRIGGERED")),
    );

  return new Set(rows.map((row) => row.watchId));
}

/**
 * @notice True when this watch already has a decide-layer TRIGGERED check.
 */
export async function watchHasTriggeredCheck(
  watchId: string,
): Promise<boolean> {
  const ids = await listWatchIdsWithTriggeredChecks([watchId]);
  return ids.has(watchId);
}

/**
 * @notice Load the latest triggered check and its TRIGGERED evidence for the UI/email.
 * @dev Non-matches are not findings. Falls back to a composed summary when
 *      findings_summary was never stored (pre-feature checks).
 */
export async function getWatchFindings(
  watch: WatchRow,
): Promise<WatchFindings | null> {
  const triggeredChecks = await db
    .select()
    .from(checks)
    .where(and(eq(checks.watchId, watch.id), eq(checks.verdict, "TRIGGERED")))
    .orderBy(desc(checks.ranAt))
    .limit(1);

  let latestCheck: (typeof triggeredChecks)[number] | undefined;
  if (!triggeredChecks[0] && watch.status === "triggered") {
    const latest = await db
      .select()
      .from(checks)
      .where(eq(checks.watchId, watch.id))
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
