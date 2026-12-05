/**
 * @title Notification decision layer
 * @notice Aggregates per-source detection verdicts and decides whether to notify the user.
 * @dev Phase 1 judgment layer. A high-confidence confirmed source or two independent triggers can notify.
 * @custom:pipeline step 4 — decide
 */
import { matchesAllowedSources } from "@/lib/source-restriction";
import type {
  DetectionResult,
  RetrievalCandidate,
  Verdict,
  WatchSpec,
} from "@/types";

/** @dev Minimum confidence from an authoritative domain required for solo-trigger notification. */
export const TRIGGER_CONFIDENCE_THRESHOLD = 0.75;
/** @dev Higher bar for a solo trigger from a domain not explicitly marked authoritative. */
export const NON_AUTHORITATIVE_TRIGGER_CONFIDENCE_THRESHOLD = 0.9;
/**
 * @dev Each source in a two-domain corroboration must clear this.
 *      A pair of coin-flip verdicts is not independent confirmation.
 */
export const CORROBORATION_CONFIDENCE_THRESHOLD = 0.75;

/** @dev One retrieval candidate paired with its detection result. */
export interface EvidenceRecord {
  candidate: RetrievalCandidate;
  detection: DetectionResult;
}

type DecideBase = {
  top_confidence: number;
  evidence: EvidenceRecord[];
  reasoning: string;
};

/**
 * @notice Final outcome of the decide step for a single check run.
 * @dev Notify, corroboration, quiet, and primary veto are separate states.
 *      A veto keeps the triggered verdict but must not look like a notification.
 */
export type DecideResult =
  | (DecideBase & { outcome: "notify"; top_verdict: "TRIGGERED" })
  | (DecideBase & {
      outcome: "needs_corroboration";
      top_verdict: "TRIGGERED";
    })
  | (DecideBase & { outcome: "vetoed"; top_verdict: "TRIGGERED" })
  | (DecideBase & {
      outcome: "quiet";
      top_verdict: "NOT_TRIGGERED" | "AMBIGUOUS";
    });

export function decisionNotifies(
  decision: Pick<DecideResult, "outcome">,
): boolean {
  return decision.outcome === "notify";
}

export function decisionNeedsCorroboration(
  decision: Pick<DecideResult, "outcome">,
): boolean {
  return decision.outcome === "needs_corroboration";
}

/**
 * @dev True when domain matches an entry in spec.authoritative_domains (supports subdomains).
 * @param domain Candidate hostname.
 * @param spec Watch spec with authoritative_domains list.
 */
function isAuthoritative(domain: string, spec: WatchSpec): boolean {
  const normalized = domain.toLowerCase().replace(/^www\./, "");
  return spec.authoritative_domains.some((d) => {
    const auth = d.toLowerCase().replace(/^www\./, "");
    return normalized === auth || normalized.endsWith(`.${auth}`);
  });
}

/**
 * @notice Parse event_date_claimed into a Date, or null if missing/unparseable.
 * @dev YYYY-MM-DD is treated as UTC midnight.
 */
export function parseEventDateClaimed(
  value: string | null | undefined,
): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T00:00:00.000Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * @notice True when TRIGGERED evidence has a parseable event date on/after watch creation.
 * @dev Hard lock: null/unparseable/pre-watch event dates never count toward notify.
 */
export function isPostWatchConfirmedTrigger(
  detection: DetectionResult,
  watchCreatedAt: string,
): boolean {
  if (detection.verdict !== "TRIGGERED") return false;

  const eventDate = parseEventDateClaimed(detection.event_date_claimed);
  if (!eventDate) return false;

  const created = new Date(watchCreatedAt);
  if (Number.isNaN(created.getTime())) return false;

  return eventDate >= created;
}

/**
 * @notice True when at least one source is a post-watch confirmed TRIGGERED.
 * @dev This is the bar for user-facing "findings" — not merely that a URL was judged.
 */
export function hasPostWatchTriggerEvidence(
  spec: Pick<WatchSpec, "created_at">,
  evidence: EvidenceRecord[],
): boolean {
  return evidence.some((e) =>
    isPostWatchConfirmedTrigger(e.detection, spec.created_at),
  );
}

/**
 * @notice Decide whether evidence from a check warrants user notification.
 * @dev Notification paths: (1) authoritative source ≥0.75 confidence TRIGGERED,
 *      (2) any source ≥0.9 confidence TRIGGERED, or (3) ≥2 TRIGGERED from distinct domains.
 *      Only TRIGGERED evidence with event_date_claimed on/after created_at is eligible.
 *      Corroboration counts a source only at confidence ≥0.75, the same bar as one authoritative source.
 *      Lower-confidence single-source triggers require corroboration.
 * @param spec Watch spec (for authoritative domain list and created_at).
 * @param evidence Filtered candidates with detection results from this check.
 * @return DecideResult outcome, top verdict, and human-readable reasoning.
 */
export function decideFromEvidence(
  spec: WatchSpec,
  evidence: EvidenceRecord[],
): DecideResult {
  if (evidence.length === 0) {
    return {
      outcome: "quiet",
      top_verdict: "NOT_TRIGGERED",
      top_confidence: 0,
      evidence,
      reasoning: "No candidates survived filtering.",
    };
  }

  const rawTriggered = evidence.filter(
    (e) => e.detection.verdict === "TRIGGERED",
  );
  const triggered = rawTriggered.filter((e) =>
    isPostWatchConfirmedTrigger(e.detection, spec.created_at),
  );

  const best = [...evidence].sort(
    (a, b) => b.detection.confidence - a.detection.confidence,
  )[0];

  if (rawTriggered.length > 0 && triggered.length === 0) {
    return {
      outcome: "quiet",
      top_verdict: "NOT_TRIGGERED",
      top_confidence: best.detection.confidence,
      evidence,
      reasoning:
        "Triggered sources lacked a confirmed event date on or after watch creation.",
    };
  }

  const authoritativeTriggers = triggered.filter(
    (e) =>
      isAuthoritative(e.candidate.domain, spec) ||
      (Boolean(spec.allowed_sources?.length) &&
        matchesAllowedSources(e.candidate.url, spec.allowed_sources)),
  );
  const highConfidenceAuth = authoritativeTriggers.find(
    (e) => e.detection.confidence >= TRIGGER_CONFIDENCE_THRESHOLD,
  );

  if (highConfidenceAuth) {
    return {
      outcome: "notify",
      top_verdict: "TRIGGERED",
      top_confidence: highConfidenceAuth.detection.confidence,
      evidence,
      reasoning: `Authoritative source ${highConfidenceAuth.candidate.domain} triggered with confidence ${highConfidenceAuth.detection.confidence}.`,
    };
  }

  const highConfidenceTrigger = triggered.find(
    (e) =>
      e.detection.confidence >= NON_AUTHORITATIVE_TRIGGER_CONFIDENCE_THRESHOLD,
  );

  if (highConfidenceTrigger) {
    return {
      outcome: "notify",
      top_verdict: "TRIGGERED",
      top_confidence: highConfidenceTrigger.detection.confidence,
      evidence,
      reasoning: `Source ${highConfidenceTrigger.candidate.domain} confirmed the event with high confidence ${highConfidenceTrigger.detection.confidence}.`,
    };
  }

  const corroborated = triggered.filter(
    (e) => e.detection.confidence >= CORROBORATION_CONFIDENCE_THRESHOLD,
  );
  const independentDomains = new Set(
    corroborated.map((e) => e.candidate.domain),
  );
  if (corroborated.length >= 2 && independentDomains.size >= 2) {
    const top = corroborated.sort(
      (a, b) => b.detection.confidence - a.detection.confidence,
    )[0];
    return {
      outcome: "notify",
      top_verdict: "TRIGGERED",
      top_confidence: top.detection.confidence,
      evidence,
      reasoning: "Corroborated by multiple independent triggered sources.",
    };
  }

  if (triggered.length >= 1) {
    return {
      outcome: "needs_corroboration",
      top_verdict: "TRIGGERED",
      top_confidence: triggered.sort(
        (a, b) => b.detection.confidence - a.detection.confidence,
      )[0].detection.confidence,
      evidence,
      reasoning:
        corroborated.length === 0
          ? "Triggered sources were below the corroboration confidence threshold."
          : "Single trigger below the solo-source confidence threshold; requires corroboration.",
    };
  }

  const topVerdict =
    best.detection.verdict === "AMBIGUOUS" ? "AMBIGUOUS" : "NOT_TRIGGERED";
  return {
    outcome: "quiet",
    top_verdict: topVerdict,
    top_confidence: best.detection.confidence,
    evidence,
    reasoning:
      topVerdict === "AMBIGUOUS"
        ? "Best verdict ambiguous; no notification."
        : "No triggered evidence.",
  };
}
