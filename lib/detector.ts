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
        "Credible confirmation in the source (official announcement, reported outcome, threshold crossed, recorded measurement, or a major news organisation calling a result after the vote count or game has finished) that the watched event occurred on or after watch.created_at",
      NOT_TRIGGERED:
        "Related coverage where the event has not happened; speculation, prediction, polls, guides, or live dashboards showing a current number without confirming the discrete event; anything matching watch.non_triggers; or the event happened before watch.created_at, including fresh recaps of older events",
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

function detectionState(spec: WatchSpec, candidate: RetrievalCandidate) {
  return {
    watch: {
      created_at: spec.created_at,
      statement: spec.clarified_statement,
      trigger_conditions: spec.trigger_conditions,
      non_triggers: spec.non_triggers,
    },
    source: {
      domain: candidate.domain,
      published_at: candidate.published_at,
      title: candidate.title,
      snippet: candidate.snippet,
      url: candidate.url,
    },
  };
}

function percent(p: number): string {
  return `${Math.round(p * 100)}%`;
}

/**
 * @notice Map Jev answers onto the DetectionResult the decide layer expects.
 * @dev Exported for unit tests. Confidence is Jev's probability for the chosen verdict.
 *      Jev does not extract dates, so a TRIGGERED source that Jev places on/after watch
 *      creation is dated by its published_at (retrieval filters already keep that post-watch);
 *      otherwise event_date_claimed is null and decide will not notify on it.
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
  const postWatchConfirmed =
    verdict === "TRIGGERED" && postWatch >= POST_WATCH_MIN_PROBABILITY;

  let reasoning: string;
  if (verdict === "TRIGGERED") {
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
    event_date_claimed: postWatchConfirmed ? candidate.published_at : null,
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
  return Promise.all(candidates.map((c) => detectEvent(spec, c)));
}
