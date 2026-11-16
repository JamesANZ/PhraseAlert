/**
 * @title Check orchestrator
 * @notice Runs a retrieval → filter → detect → decide cycle for a watch,
 *         with up to one extra AI-directed round (backup searches and/or page
 *         re-checks) when the first round is inconclusive.
 * @dev Copies of a shared alert share one judgment, check row, and evidence set;
 *      each member still gets its own notifications and status. Change gate:
 *      unchanged revisit extracts skip detectEvent; rounds with zero judged
 *      candidates skip the dig-deeper planner LLM.
 * @custom:pipeline step 5 — check (orchestrates retrieve, filter, detect, decide, plan)
 */
import {
  getEffectivePlan,
  getEffectivePlansForUsers,
  getUser,
  planAllowsSms,
  shouldDeliverWebhook,
  type Plan,
} from "@/lib/billing/entitlements";
import {
  estimateCheckCostCents,
  getCostMeter,
  runWithCostMeter,
} from "@/lib/billing/check-cost";
import {
  hashExtractContent,
  isUnchangedFingerprint,
  recordFingerprint,
} from "@/lib/change-gate";
import {
  createCheck,
  createEvidence,
  listEvidenceUrlsForSearchGroup,
  searchGroupHasTriggeredCheck,
  updateCheckFindingsSummary,
  updateCheckCostCents,
} from "@/lib/checks";
import {
  decideFromEvidence,
  hasPostWatchTriggerEvidence,
  type DecideResult,
  type EvidenceRecord,
} from "@/lib/decide";
import { detectionFromPrimary, detectEvents } from "@/lib/detector";
import { attachClaims } from "@/lib/claim";
import { partitionRetrievalFilters, normalizeUrl } from "@/lib/filter";
import { buildFindingsForNotify, type WatchFindings } from "@/lib/findings";
import {
  isSameSiteUrl,
  meaningfulAddedText,
  siteSearchSeed,
  socialCountChange,
  socialCountRiseQuote,
  watchedSocialCounter,
} from "@/lib/page-url";
import {
  clampRecheckHours,
  decideNextAction,
  filterRevisitUrls,
  planForSpec,
  planStateForSpec,
  recordRevisits,
} from "@/lib/monitoring-plan";
import { sendWatchTriggeredEmail } from "@/lib/notifications/email";
import { sendWatchTriggeredSms } from "@/lib/notifications/sms";
import { sendWatchTriggeredTweetReply } from "@/lib/notifications/twitter";
import { sendWatchTriggeredWebhook } from "@/lib/notifications/webhook";
import { isUnclaimedTwitterEmail } from "@/lib/twitter/format";
import { primaryVetoesNotify } from "@/lib/retrieval/primary";
import { getRetrievalProvider } from "@/lib/retrieval/provider";
import { emptyRetrievalTrace } from "@/lib/retrieval/trace";
import {
  retrieveByUrls,
  retrieveCandidates,
  retrieveSameSite,
  type RetrievalMode,
} from "@/lib/retrieval";
import { mostGenerousPlan, pickSearchGroupLeader } from "@/lib/search-group";
import {
  markWatchActivity,
  resetWatchActivity,
  updateWatchPlanState,
  updateWatchStatus,
  type WatchRow,
} from "@/lib/watches";
import { watchHasFindings } from "@/lib/watch-filter";
import type {
  CheckTrace,
  NextAction,
  PlanRuntimeState,
  RetrievalCandidate,
} from "@/types";

/** @dev Cap on candidates judged in the first round, to control latency and inference cost. */
const MAX_CANDIDATES_TO_EVALUATE = 8;
/** @dev Cap on extra candidates judged in the AI-requested follow-up round. */
const MAX_FOLLOW_UP_CANDIDATES = 4;

/** @dev Cheap exit when round 1 found nothing worth judging or escalating. */
const CHANGE_GATE_QUIET_ACTION: NextAction = {
  action: "done",
  use_follow_up_queries: false,
  revisit_urls: [],
  recheck_after_hours: null,
  reasoning: "change_gate: no new or changed candidates",
};

/** @dev Cheap exit when every judged source clearly says the event has not happened. */
const CLEAR_NEGATIVE_ACTION: NextAction = {
  action: "done",
  use_follow_up_queries: false,
  revisit_urls: [],
  recheck_after_hours: null,
  reasoning: "planner_skip: all judged sources were NOT_TRIGGERED",
};

/** @dev Summary returned to API routes and cron after a check completes. */
export interface CheckRunResult {
  watchId: string;
  checkId: string;
  sourcesRetrieved: number;
  sourcesEvaluated: number;
  decision: DecideResult;
  triggered: boolean;
  modelUsed: string | null;
  /** @dev True when the AI ran a second retrieval round within this check. */
  followUpRan: boolean;
}

interface CheckJudgment {
  now: string;
  seenUrls: Set<string>;
  sourcesRetrieved: number;
  evidenceRecords: EvidenceRecord[];
  decision: DecideResult;
  modelUsed: string | null;
  followUpRan: boolean;
  nextAction: NextAction | null;
  planState: PlanRuntimeState;
  checkTrace: CheckTrace;
}

interface SharedCheck {
  checkId: string;
  decision: DecideResult;
  findings: WatchFindings | null;
}

/**
 * @notice Execute a scheduled or manual check for one watch.
 * @dev Round 1 runs baseline queries in cheap "baseline" retrieval mode, or
 *      pending follow-up queries alone in "deep" mode (lists are never merged).
 *      If inconclusive, the AI may run one bounded deep round and/or schedule a
 *      recheck. Notification rules in decideFromEvidence are unchanged.
 * @param watch WatchRow with embedded WatchSpec.
 * @return CheckRunResult with persisted check id and decision summary.
 */
export async function runCheckForWatch(
  watch: WatchRow,
): Promise<CheckRunResult> {
  const [result] = await runCheckForSearchGroup([watch]);
  if (!result) {
    throw new Error("Check produced no result");
  }
  return result;
}

/**
 * @notice Persist one group judgment, then fan out delivery and member state.
 * @dev Leader spec (oldest row) drives search. Event window is spec.created_at
 *      so copies keep the original watch's start time.
 */
export interface CheckRunOptions {
  /** Effective plans already loaded by cron, keyed by user id. */
  plansByUser?: Map<string, Plan>;
  /** Cooperative wall-clock deadline. Expiry defers the group before persistence. */
  deadlineAt?: number;
}

export class CheckDeadlineError extends Error {
  constructor() {
    super("Check deferred because the cron time budget was exhausted");
    this.name = "CheckDeadlineError";
  }
}

export function isCheckDeadlineError(
  error: unknown,
): error is CheckDeadlineError {
  return error instanceof CheckDeadlineError;
}

function assertCheckDeadline(deadlineAt?: number): void {
  if (deadlineAt !== undefined && Date.now() >= deadlineAt) {
    throw new CheckDeadlineError();
  }
}

export async function runCheckForSearchGroup(
  watches: WatchRow[],
  options: CheckRunOptions = {},
): Promise<CheckRunResult[]> {
  if (watches.length === 0) return [];

  return runWithCostMeter(async () => {
    assertCheckDeadline(options.deadlineAt);
    const leader = pickSearchGroupLeader(watches);
    const judged = await judgeWatch(leader, options.deadlineAt);
    const groupPlan = await planForSearchGroup(watches, options.plansByUser);
    assertCheckDeadline(options.deadlineAt);
    const newState = buildSharedPlanState(leader, judged, groupPlan);
    const shared = await persistSharedJudgment(
      leader,
      judged,
      watches.some((watch) => watch.status === "watching"),
    );

    const results: CheckRunResult[] = [];
    for (const watch of watches) {
      results.push(await persistMemberOutcome(watch, judged, newState, shared));
    }
    return results;
  });
}

async function planForSearchGroup(
  watches: WatchRow[],
  preloaded?: Map<string, Plan>,
): Promise<Plan> {
  const plansByUser =
    preloaded ??
    (await getEffectivePlansForUsers(watches.map((watch) => watch.userId)));
  return mostGenerousPlan(
    watches.map((watch) => plansByUser.get(watch.userId) ?? "free"),
  );
}

/**
 * @notice Judge a pinned page and new pages on its site. Skips the open web.
 * @dev An unchanged hash skips the model. Added text on the pinned page uses
 *      this check's time as the event date. Same-site hits keep the normal date lock.
 */
async function judgePinnedPage(
  watch: WatchRow,
  deadlineAt?: number,
): Promise<CheckJudgment> {
  assertCheckDeadline(deadlineAt);
  const spec = watch.spec;
  const target = spec.page_target;
  if (!target) {
    throw new Error("judgePinnedPage requires page_target");
  }

  const now = new Date().toISOString();
  const watchCreatedAt = spec.created_at || watch.createdAt;
  let planState = planStateForSpec(spec);
  const seenUrls = await listEvidenceUrlsForSearchGroup(watch.searchGroupId);
  const retrievalTrace = emptyRetrievalTrace(getRetrievalProvider());
  const dropped: CheckTrace["dropped"] = [];
  const evidenceRecords: EvidenceRecord[] = [];
  let changeGateSkipped = false;
  let sourcesRetrieved = 0;
  let modelUsed: string | null = null;

  const pinnedKey = normalizeUrl(target.url);
  const toJudge: RetrievalCandidate[] = [];

  const pages = await retrieveByUrls(spec, [target.url], retrievalTrace);
  assertCheckDeadline(deadlineAt);
  sourcesRetrieved += pages.length;
  const pinned = pages[0];
  if (pinned) {
    const currentText = pinned.text || pinned.candidate.snippet;
    const counter = watchedSocialCounter([
      spec.clarified_statement,
      ...spec.trigger_conditions,
    ]);
    const countChange = counter
      ? socialCountChange(target.baseline_excerpt, currentText, counter)
      : null;
    if (countChange?.direction === "up") {
      const quote = socialCountRiseQuote(countChange);
      planState = recordFingerprint(
        planState,
        pinned.candidate.url,
        pinned.contentHash,
        now,
      );
      toJudge.push({
        ...pinned.candidate,
        snippet: quote,
        quote,
        published_at: now,
        claimed_value: quote,
        claimed_event_date: now,
        primary_fact: {
          confirmed: true,
          veto: false,
          event_date: now,
          quote,
          value: quote,
        },
      });
    } else if (
      countChange?.direction === "down" ||
      pinned.contentHash === target.baseline_hash ||
      isUnchangedFingerprint(
        planState,
        pinned.candidate.url,
        pinned.contentHash,
      )
    ) {
      planState = recordFingerprint(
        planState,
        pinned.candidate.url,
        pinned.contentHash,
        now,
      );
      changeGateSkipped = true;
    } else {
      const added = meaningfulAddedText(target.baseline_excerpt, currentText);
      if (!added) {
        planState = recordFingerprint(
          planState,
          pinned.candidate.url,
          pinned.contentHash,
          now,
        );
        changeGateSkipped = true;
      } else {
        toJudge.push({
          ...pinned.candidate,
          snippet: `Text added to the pinned page since the alert was created: ${added}`,
          published_at: now,
        });
      }
    }
  }

  const siteCandidates = await retrieveSameSite(
    spec,
    target.site_domain,
    siteSearchSeed(spec),
    { retrievedAt: now, trace: retrievalTrace },
  );
  assertCheckDeadline(deadlineAt);
  sourcesRetrieved += siteCandidates.length;

  const onSite = siteCandidates.filter((candidate) => {
    if (normalizeUrl(candidate.url) === pinnedKey) return false;
    if (isSameSiteUrl(candidate.url, target.site_domain)) return true;
    if (dropped.length < 25) {
      dropped.push({ url: candidate.url, reason: "denylist" });
    }
    return false;
  });

  const { kept, dropped: roundDropped } = partitionRetrievalFilters(
    onSite,
    watchCreatedAt,
    seenUrls,
    [],
    new Set(),
    spec.allowed_sources ?? [],
  );
  for (const drop of roundDropped) {
    if (dropped.length < 25) dropped.push(drop);
  }
  toJudge.push(...kept.slice(0, 5));

  if (toJudge.length > 0) {
    assertCheckDeadline(deadlineAt);
    const measured = toJudge.filter((candidate) => candidate.primary_fact);
    const open = toJudge.filter((candidate) => !candidate.primary_fact);
    const detections = [
      ...measured.map((candidate) => detectionFromPrimary(candidate)),
      ...(open.length > 0 ? await detectEvents(spec, open) : []),
    ];
    const judged = [...measured, ...open];
    assertCheckDeadline(deadlineAt);
    for (let i = 0; i < judged.length; i++) {
      const candidate = judged[i]!;
      const detection = detections[i];
      if (!detection) continue;
      modelUsed = detection.model;
      const pinnedHit = normalizeUrl(candidate.url) === pinnedKey;
      if (pinnedHit && pinned) {
        planState = recordFingerprint(
          planState,
          pinned.candidate.url,
          pinned.contentHash,
          now,
        );
      }
      evidenceRecords.push({
        candidate,
        detection: {
          verdict: detection.verdict,
          confidence: detection.confidence,
          reasoning: detection.reasoning,
          event_date_claimed:
            pinnedHit && detection.verdict === "TRIGGERED"
              ? now
              : detection.event_date_claimed,
        },
      });
    }
  }

  const decision = decideFromEvidence(spec, evidenceRecords);
  const nextAction: NextAction = {
    action: "done",
    use_follow_up_queries: false,
    revisit_urls: [],
    recheck_after_hours: null,
    reasoning: decision.should_notify
      ? "page watch: matched the pinned page or a new page on the site"
      : evidenceRecords.length === 0
        ? "change_gate: no new or changed candidates"
        : "page watch: same-site check finished",
  };

  return {
    now,
    seenUrls,
    sourcesRetrieved,
    evidenceRecords,
    decision,
    modelUsed,
    followUpRan: false,
    nextAction,
    planState,
    checkTrace: {
      provider: retrievalTrace.provider,
      queries: retrievalTrace.queries.slice(0, 20),
      primary_sources: retrievalTrace.primarySources.slice(0, 4),
      extract_fallbacks: retrievalTrace.extractFallbacks.slice(0, 10),
      dropped,
      change_gate_skipped: changeGateSkipped,
      quiet_reason: decision.should_notify
        ? null
        : nextAction.reasoning.slice(0, 500),
    },
  };
}

async function judgeWatch(
  watch: WatchRow,
  deadlineAt?: number,
): Promise<CheckJudgment> {
  if (watch.spec.page_target) {
    return judgePinnedPage(watch, deadlineAt);
  }

  assertCheckDeadline(deadlineAt);
  const spec = watch.spec;
  const now = new Date().toISOString();
  const watchCreatedAt = spec.created_at || watch.createdAt;

  const plan = planForSpec(spec);
  let planState = planStateForSpec(spec);
  const pending = planState.scheduled_follow_up;

  const seenUrls = await listEvidenceUrlsForSearchGroup(watch.searchGroupId);
  const evaluatedThisRun = new Set<string>();
  const evidenceRecords: EvidenceRecord[] = [];
  const retrievalTrace = emptyRetrievalTrace(getRetrievalProvider());
  const dropped: CheckTrace["dropped"] = [];
  let changeGateSkipped = false;
  let sourcesRetrieved = 0;
  let modelUsed: string | null = null;

  /** Retrieve, filter, and judge one round; appends to evidenceRecords. */
  async function runRound(
    queries: string[],
    revisitUrls: string[],
    maxCandidates: number,
    mode: RetrievalMode,
  ): Promise<void> {
    assertCheckDeadline(deadlineAt);
    const [searched, revisitedPages] = await Promise.all([
      queries.length > 0
        ? retrieveCandidates(spec, {
            queries,
            retrievedAt: now,
            mode,
            trace: retrievalTrace,
          })
        : Promise.resolve([]),
      retrieveByUrls(spec, revisitUrls, retrievalTrace),
    ]);
    assertCheckDeadline(deadlineAt);
    sourcesRetrieved += searched.length + revisitedPages.length;

    const revisitByUrl = new Map(
      revisitedPages.map((p) => [normalizeUrl(p.candidate.url), p]),
    );

    // Seen URLs from prior checks (and earlier this run) are excluded, except
    // the specific pages the plan approved for a re-check.
    const alreadySeen = new Set([...seenUrls, ...evaluatedThisRun]);
    const allowSeen = new Set(revisitUrls.map((u) => normalizeUrl(u)));
    for (const url of evaluatedThisRun) allowSeen.delete(url);

    const merged: RetrievalCandidate[] = [
      ...revisitedPages.map((p) => p.candidate),
      ...searched,
    ];

    const { kept, dropped: roundDropped } = partitionRetrievalFilters(
      merged,
      watchCreatedAt,
      alreadySeen,
      [],
      allowSeen,
      spec.allowed_sources ?? [],
    );
    for (const drop of roundDropped) {
      if (dropped.length < 25) dropped.push(drop);
    }
    const filtered = kept.slice(0, maxCandidates);

    const toJudge: Array<{
      candidate: RetrievalCandidate;
      key: string;
      contentHash: string;
    }> = [];

    for (const candidate of filtered) {
      const key = normalizeUrl(candidate.url);
      const revisited = revisitByUrl.get(key);
      const contentHash =
        revisited?.contentHash ?? hashExtractContent(candidate.snippet);

      // Change gate: skip judgment when a re-fetched page matches its fingerprint.
      if (
        revisited &&
        isUnchangedFingerprint(planState, candidate.url, contentHash)
      ) {
        planState = recordFingerprint(
          planState,
          candidate.url,
          contentHash,
          now,
        );
        changeGateSkipped = true;
        continue;
      }

      toJudge.push({ candidate, key, contentHash });
    }

    if (toJudge.length === 0) return;

    assertCheckDeadline(deadlineAt);
    const claimed = await attachClaims(
      spec,
      toJudge.map((item) => item.candidate),
    );
    assertCheckDeadline(deadlineAt);
    for (let i = 0; i < toJudge.length; i++) {
      const next = claimed[i];
      if (next) toJudge[i]!.candidate = next;
    }

    assertCheckDeadline(deadlineAt);
    const detections = await detectEvents(
      spec,
      toJudge.map((item) => item.candidate),
    );
    assertCheckDeadline(deadlineAt);
    for (let i = 0; i < toJudge.length; i++) {
      const item = toJudge[i]!;
      const detection = detections[i];
      if (!detection) continue;
      modelUsed = detection.model;
      evaluatedThisRun.add(item.key);
      planState = recordFingerprint(
        planState,
        item.candidate.url,
        item.contentHash,
        now,
      );
      evidenceRecords.push({
        candidate: item.candidate,
        detection: {
          verdict: detection.verdict,
          confidence: detection.confidence,
          reasoning: detection.reasoning,
          event_date_claimed: detection.event_date_claimed,
        },
      });
    }
  }

  // Round 1: baseline (cheap) OR pending follow-up queries alone (deep) —
  // never merge both lists; that doubled Tavily spend for little gain.
  const followUpsUsedInRound1 =
    Boolean(pending?.use_follow_up_queries) &&
    plan.follow_up_queries.length > 0;
  const round1Queries = followUpsUsedInRound1
    ? plan.follow_up_queries
    : plan.baseline_queries;
  const round1Mode: RetrievalMode = followUpsUsedInRound1 ? "deep" : "baseline";
  const round1Revisits = filterRevisitUrls(
    plan,
    planState,
    pending?.revisit_urls ?? [],
    seenUrls,
  );
  planState = recordRevisits(planState, round1Revisits, now);

  await runRound(
    round1Queries,
    round1Revisits,
    MAX_CANDIDATES_TO_EVALUATE,
    round1Mode,
  );
  let decision = decideFromEvidence(spec, evidenceRecords);

  // Ask the AI what to do next; optionally run one bounded extra round now.
  // Change gate: skip the planner LLM when round 1 judged nothing.
  let nextAction: NextAction | null = null;
  let followUpRan = false;

  if (!decision.should_notify) {
    if (evidenceRecords.length === 0) {
      nextAction = CHANGE_GATE_QUIET_ACTION;
    } else if (!shouldConsultPlanner(decision, evidenceRecords)) {
      nextAction = CLEAR_NEGATIVE_ACTION;
    } else {
      const eligibleRevisitUrls = filterRevisitUrls(
        plan,
        planState,
        [...seenUrls],
        seenUrls,
      );

      assertCheckDeadline(deadlineAt);
      nextAction = await decideNextAction({
        spec,
        plan,
        decision,
        evidence: evidenceRecords,
        eligibleRevisitUrls,
        followUpQueriesAvailable: !followUpsUsedInRound1,
        now,
      });
      assertCheckDeadline(deadlineAt);

      if (nextAction.action === "dig_deeper") {
        const round2Queries = nextAction.use_follow_up_queries
          ? plan.follow_up_queries
          : [];
        const round2Revisits = filterRevisitUrls(
          plan,
          planState,
          nextAction.revisit_urls,
          seenUrls,
        ).filter((u) => !evaluatedThisRun.has(normalizeUrl(u)));

        if (round2Queries.length > 0 || round2Revisits.length > 0) {
          planState = recordRevisits(planState, round2Revisits, now);
          await runRound(
            round2Queries,
            round2Revisits,
            MAX_FOLLOW_UP_CANDIDATES,
            "deep",
          );
          decision = decideFromEvidence(spec, evidenceRecords);
          followUpRan = true;
        }
      }
    }
  }

  return {
    now,
    seenUrls,
    sourcesRetrieved,
    evidenceRecords,
    decision,
    modelUsed,
    followUpRan,
    nextAction,
    planState,
    checkTrace: {
      provider: retrievalTrace.provider,
      queries: retrievalTrace.queries.slice(0, 20),
      primary_sources: retrievalTrace.primarySources.slice(0, 4),
      extract_fallbacks: retrievalTrace.extractFallbacks.slice(0, 10),
      dropped,
      change_gate_skipped: changeGateSkipped,
      quiet_reason: nextAction?.reasoning?.slice(0, 500) ?? null,
    },
  };
}

/**
 * @notice True when round-1 evidence is thin or mixed enough to spend a planner call.
 * @dev Skip when every judged source is a clear NOT_TRIGGERED — no dig-deeper Tavily.
 */
export function shouldConsultPlanner(
  decision: DecideResult,
  evidence: EvidenceRecord[],
): boolean {
  if (evidence.length === 0) return false;
  if (decision.needs_corroboration) return true;
  return evidence.some(
    (row) =>
      row.detection.verdict === "AMBIGUOUS" ||
      row.detection.verdict === "TRIGGERED",
  );
}

function buildSharedPlanState(
  leader: WatchRow,
  judged: CheckJudgment,
  groupPlan: Plan,
): PlanRuntimeState {
  const plan = planForSpec(leader.spec);
  const newState: PlanRuntimeState = {
    ...judged.planState,
    last_check_at: judged.now,
    scheduled_follow_up: null,
    planner_note: judged.nextAction
      ? judged.nextAction.reasoning.slice(0, 500)
      : null,
  };

  const nextAction = judged.nextAction;
  if (nextAction && nextAction.recheck_after_hours != null) {
    const recheckHours = clampRecheckHours(
      nextAction.recheck_after_hours,
      groupPlan,
    );
    const revisitUrls = filterRevisitUrls(
      plan,
      newState,
      nextAction.revisit_urls,
      judged.seenUrls,
    );
    newState.scheduled_follow_up = {
      eligible_at: new Date(
        Date.parse(judged.now) + recheckHours * 3600_000,
      ).toISOString(),
      use_follow_up_queries:
        nextAction.use_follow_up_queries && plan.follow_up_queries.length > 0,
      revisit_urls: revisitUrls,
    };
  }

  return newState;
}

async function persistSharedJudgment(
  leader: WatchRow,
  judged: CheckJudgment,
  hasWatchingMember: boolean,
): Promise<SharedCheck> {
  const { evidenceRecords } = judged;
  let decision = judged.decision;
  if (decision.should_notify && primaryVetoesNotify(evidenceRecords)) {
    decision = {
      ...decision,
      should_notify: false,
      needs_corroboration: false,
      reasoning:
        "A primary measurement does not meet the watch, so other coverage was not enough to notify.",
    };
  }

  const checkId = await createCheck({
    watchId: leader.id,
    searchGroupId: leader.searchGroupId,
    sourcesRetrieved: judged.sourcesRetrieved,
    sourcesEvaluated: evidenceRecords.length,
    verdict: decision.top_verdict,
    confidence: decision.top_confidence,
    modelUsed: judged.modelUsed,
    escalated: decision.needs_corroboration,
    decideReasoning: decision.reasoning,
    costCents: currentCheckCostCents(),
    checkTrace: judged.checkTrace,
  });

  await createEvidence(
    checkId,
    evidenceRecords.map((e) => ({
      url: e.candidate.url,
      domain: e.candidate.domain,
      title: e.candidate.title,
      publishedAt: e.candidate.published_at,
      snippet: e.candidate.snippet.slice(0, 2000),
      verdict: e.detection.verdict,
      confidence: e.detection.confidence,
      reasoning: e.detection.reasoning,
      quote: e.candidate.quote?.slice(0, 500) ?? null,
      claimedValue: e.candidate.claimed_value ?? null,
      eventDateClaimed: e.detection.event_date_claimed ?? null,
    })),
  );

  let findings: WatchFindings | null = null;
  if (decision.should_notify && hasWatchingMember) {
    findings = await buildFindingsForNotify({
      watchId: leader.id,
      checkId,
      rawInput: leader.rawInput,
      clarified: leader.spec.clarified_statement,
      decision,
    });
    await updateCheckFindingsSummary(checkId, findings.summary);
    await updateCheckCostCents(checkId, currentCheckCostCents());
  }

  return { checkId, decision, findings };
}

async function persistMemberOutcome(
  watch: WatchRow,
  judged: CheckJudgment,
  newState: PlanRuntimeState,
  shared: SharedCheck,
): Promise<CheckRunResult> {
  const spec = watch.spec;
  const { checkId, decision } = shared;
  const { evidenceRecords, now } = judged;
  const findings = shared.findings
    ? {
        ...shared.findings,
        watchId: watch.id,
        rawInput: watch.rawInput,
        clarified: spec.clarified_statement,
      }
    : null;

  let triggered = false;
  if (decision.should_notify && watch.status === "watching" && findings) {
    const user = await getUser(watch.userId);
    const deliveries: Array<{
      channel: "email" | "SMS" | "webhook" | "twitter";
      pending: Promise<void>;
    }> = [];
    if (user?.email && !isUnclaimedTwitterEmail(user.email)) {
      deliveries.push({
        channel: "email",
        pending: sendWatchTriggeredEmail(user.email, findings),
      });
    } else if (!watch.sourceTweetId) {
      console.warn("[notify] no claimable email for user; skip watch email", {
        watchId: watch.id,
        userId: watch.userId,
      });
    }

    if (watch.sourceTweetId) {
      deliveries.push({
        channel: "twitter",
        pending: sendWatchTriggeredTweetReply({
          sourceTweetId: watch.sourceTweetId,
          twitterHandle:
            watch.sourceTwitterHandle ?? user?.twitterHandle ?? null,
          shareToken: watch.shareToken,
          findings,
        }),
      });
    }

    const plan = user ? getEffectivePlan(user) : "free";
    if (user && planAllowsSms(plan) && user.phoneE164) {
      deliveries.push({
        channel: "SMS",
        pending: sendWatchTriggeredSms(user.phoneE164, findings),
      });
    }

    if (user && shouldDeliverWebhook(plan, user)) {
      deliveries.push({
        channel: "webhook",
        pending: sendWatchTriggeredWebhook(
          user.webhookUrl!,
          user.webhookSecret!,
          findings,
        ),
      });
    }

    const deliveryResults = await Promise.allSettled(
      deliveries.map((delivery) => delivery.pending),
    );
    deliveryResults.forEach((result, index) => {
      if (result.status === "fulfilled") return;
      console.error(
        `[notify] failed to send watch ${deliveries[index]!.channel}`,
        {
          watchId: watch.id,
          userId: watch.userId,
          err: result.reason,
        },
      );
    });

    await updateWatchStatus(watch.id, watch.userId, "triggered");
    triggered = true;
  }

  const foundCoverage = hasPostWatchTriggerEvidence(spec, evidenceRecords);
  if (foundCoverage) {
    try {
      await markWatchActivity(watch.id, watch.userId, now);
    } catch (err) {
      console.error("[watch] failed to mark activity", {
        watchId: watch.id,
        err,
      });
    }
  } else if (watchHasFindings(watch)) {
    try {
      if (!(await searchGroupHasTriggeredCheck(watch.searchGroupId))) {
        await resetWatchActivity(watch.id, watch.userId);
      }
    } catch (err) {
      console.error("[watch] failed to reset false findings activity", {
        watchId: watch.id,
        err,
      });
    }
  }

  const stateToStore: PlanRuntimeState = triggered
    ? {
        ...newState,
        scheduled_follow_up: null,
      }
    : newState;

  try {
    await updateWatchPlanState(watch.id, watch.userId, stateToStore);
  } catch (err) {
    console.error("[plan] failed to persist plan state", {
      watchId: watch.id,
      err,
    });
  }

  return {
    watchId: watch.id,
    checkId,
    sourcesRetrieved: judged.sourcesRetrieved,
    sourcesEvaluated: evidenceRecords.length,
    decision,
    triggered,
    modelUsed: judged.modelUsed,
    followUpRan: judged.followUpRan,
  };
}

function currentCheckCostCents(): number {
  return estimateCheckCostCents(
    getCostMeter()?.snapshot() ?? {
      tavilyCredits: 0,
      promptTokens: 0,
      completionTokens: 0,
      jevCalls: 0,
    },
  );
}
