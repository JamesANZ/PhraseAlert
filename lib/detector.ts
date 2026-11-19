/**
 * @title Event detector
 * @notice Judges whether web sources show the watched event actually occurred.
 * @dev Phase 1 judgment layer. Not keyword matching — requires credible evidence of the event post-watch.
 *      Each candidate is judged independently by TypeSafe Jev; calls for one watch run in parallel.
 * @custom:pipeline step 3 — detect
 */
import { choice, noul } from "@typesafe-ai/sdk";
import { askJev } from "./jev";
import type {
  DetectionResult,
  RetrievalCandidate,
  Verdict,
  WatchSpec,
} from "@/types";

/** @dev Minimum Jev probability that the source reports the event on/after watch creation. */
export const POST_WATCH_MIN_PROBABILITY = 0.6;

/** @dev Per-candidate questions. The state carries the watch and exactly one source. */
const DETECT_QUESTIONS = {
  verdict: choice(
    "Does the source show that the watched event (watch.statement, judged by watch.trigger_conditions) ACTUALLY occurred on or after watch.created_at? This is not keyword matching: the event must have happened per the source, not merely be discussed.",
    {
      TRIGGERED:
        "Credible confirmation in the source (official announcement, reported outcome, threshold crossed, recorded measurement, a before/after change on the watched page whose changed text is the watched outcome, or a major news organisation calling a result after the vote count or game has finished) that the watched event occurred on or after watch.created_at",
      NOT_TRIGGERED:
        "Related coverage where the event has not happened; speculation, prediction, polls, guides, or a current number with no before/after change; a page edit that is not the watched outcome; anything matching watch.non_triggers; or the event happened before watch.created_at, including fresh recaps of older events",
      AMBIGUOUS:
        "A plausible post-watch occurrence of the event, but this source alone is not certain enough",
    },
  ),
  post_watch: noul(
    "Does the source report the watched event occurring on or after watch.created_at?",
    {
      true: "The event timing stated or clearly implied by the source is on or after watch.created_at",
      false:
        "The event happened before watch.created_at, has not happened, or the source gives no timing",
    },
  ),
};

/** @dev Publish time from the page itself. A fetch clock is not a publish time. */
export function observedPublishedAt(
  candidate: Pick<RetrievalCandidate, "published_at" | "published_at_kind">,
): string | null {
  if (candidate.published_at_kind === "retrieved") return null;
  return candidate.published_at;
}

function detectionState(spec: WatchSpec, candidate: RetrievalCandidate) {
  const passage = candidate.quote?.trim() || candidate.snippet;
  return {
    watch: {
      created_at: spec.created_at,
      statement: spec.clarified_statement,
      trigger_conditions: spec.trigger_conditions,
      non_triggers: spec.non_triggers,
    },
    source: {
      domain: candidate.domain,
      published_at: observedPublishedAt(candidate),
      title: candidate.title,
      snippet: passage,
      claimed_value: candidate.claimed_value ?? null,
      claimed_event_date: candidate.claimed_event_date ?? null,
      url: candidate.url,
    },
  };
}

function percent(p: number): string {
  return `${Math.round(p * 100)}%`;
}

/**
 * @notice Map Jev answers onto the DetectionResult the decide layer expects.
 * @dev An extracted event date wins over published_at, including when it is
 *      older than the article. That stops a recap from notifying. With no
 *      extracted date, a post-watch TRIGGERED source is dated by an observed
 *      published_at. A fetch-time fallback is not an observed date.
 */
export function detectionFromJev(
  candidate: RetrievalCandidate,
  answers: {
    verdict: Verdict;
    probabilities: Record<Verdict, number>;
    postWatch: number;
  },
): DetectionResult {
  const { verdict, probabilities, postWatch } = answers;
  const confidence = probabilities[verdict];
  const claimedDate = candidate.claimed_event_date?.trim() || null;
  const postWatchConfirmed =
    verdict === "TRIGGERED" && postWatch >= POST_WATCH_MIN_PROBABILITY;

  let reasoning: string;
  if (verdict === "TRIGGERED" && claimedDate) {
    reasoning = `Confirms the watched event occurred (${percent(confidence)} likely). The source dates the event ${claimedDate.slice(0, 10)}.`;
  } else if (verdict === "TRIGGERED") {
    reasoning = postWatchConfirmed
      ? `Confirms the watched event occurred (${percent(confidence)} likely), on or after the watch started.`
      : `Confirms the watched event occurred (${percent(confidence)} likely), but not clearly on or after the watch started (${percent(postWatch)}).`;
  } else if (verdict === "AMBIGUOUS") {
    reasoning = `Possibly the watched event, but this source alone is not conclusive (${percent(confidence)} likely).`;
  } else {
    reasoning = `Does not confirm the watched event occurred after the watch started (${percent(confidence)} likely).`;
  }

  return {
    verdict,
    confidence,
    reasoning,
    event_date_claimed:
      verdict === "TRIGGERED"
        ? claimedDate ||
          (postWatchConfirmed ? observedPublishedAt(candidate) : null)
        : null,
  };
}

/**
 * @notice Deterministic verdict for a primary-source measurement.
 * @dev Skips Jev. A confirmed fact still has to clear the post-watch date lock.
 */
export function detectionFromPrimary(
  candidate: RetrievalCandidate,
): DetectionResult & { model: string } {
  const fact = candidate.primary_fact;
  if (!fact) {
    throw new Error("detectionFromPrimary requires primary_fact");
  }
  if (fact.outcome === "met" || fact.outcome === "recorded") {
    return {
      verdict: "TRIGGERED",
      confidence: 0.99,
      reasoning: `Primary source reports ${fact.value}.`,
      event_date_claimed: fact.event_date,
      model: "primary",
    };
  }
  return {
    verdict: "NOT_TRIGGERED",
    confidence: 0.99,
    reasoning: `Primary source reports ${fact.value}, which does not meet the watch.`,
    event_date_claimed: null,
    model: "primary",
  };
}

/**
 * @notice Run detection for one retrieval candidate against a WatchSpec.
 * @param spec Compiled watch specification.
 * @param candidate Filtered web source to evaluate.
 * @return DetectionResult plus the Jev model id used for this call.
 */
export async function detectEvent(
  spec: WatchSpec,
  candidate: RetrievalCandidate,
): Promise<DetectionResult & { model: string }> {
  const { answers, model } = await askJev(
    detectionState(spec, candidate),
    DETECT_QUESTIONS,
  );
  return {
    ...detectionFromJev(candidate, {
      verdict: answers.verdict.choice,
      probabilities: answers.verdict.probabilities,
      postWatch: answers.post_watch.noul,
    }),
    model,
  };
}

/**
 * @notice Judge every candidate for one watch, one Jev call per source in parallel.
 * @dev Results align with `candidates` by index. Any failed call rejects the batch so
 *      unjudged sources are not fingerprinted as evaluated.
 */
export async function detectEvents(
  spec: WatchSpec,
  candidates: RetrievalCandidate[],
): Promise<Array<DetectionResult & { model: string }>> {
  return Promise.all(
    candidates.map((candidate) =>
      candidate.primary_fact
        ? detectionFromPrimary(candidate)
        : detectEvent(spec, candidate),
    ),
  );
}
