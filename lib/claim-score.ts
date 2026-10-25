/**
 * @title Claim scoring
 * @notice Applies an extracted claim and the notify lock without calling a model.
 * @dev Used by the eval harness and unit tests for missed alerts and false triggers.
 */
import { applyClaim } from "@/lib/claim";
import { decideFromEvidence } from "@/lib/decide";
import { detectionFromJev } from "@/lib/detector";
import type { RetrievalCandidate, Verdict, WatchSpec } from "@/types";

/** @dev One labeled claim fixture: the page is new, the extracted date decides notify. */
export interface ClaimScoreCase {
  id: string;
  kind: "missed_alert" | "false_trigger";
  created_at: string;
  published_at: string;
  domain: string;
  authoritative: boolean;
  quote: string;
  event_date: string | null;
  claimed_value: string | null;
  jev_verdict: Verdict;
  jev_confidence: number;
  jev_post_watch: number;
  expect_notify: boolean;
}

/** @notice True when the claim plus the notify lock matches expect_notify. */
export function scoreClaimCase(input: ClaimScoreCase): boolean {
  const base: RetrievalCandidate = {
    url: `https://${input.domain}/story`,
    domain: input.domain,
    title: input.id,
    snippet: input.quote,
    published_at: input.published_at,
    retrieval_source: "fixture",
  };
  const candidate = applyClaim(base, {
    quote: input.quote,
    event_date: input.event_date,
    claimed_value: input.claimed_value,
  });
  const confidence = input.jev_confidence;
  const rest = (1 - confidence) / 2;
  const detection = detectionFromJev(candidate, {
    verdict: input.jev_verdict,
    postWatch: input.jev_post_watch,
    probabilities: {
      TRIGGERED: input.jev_verdict === "TRIGGERED" ? confidence : rest,
      NOT_TRIGGERED: input.jev_verdict === "NOT_TRIGGERED" ? confidence : rest,
      AMBIGUOUS: input.jev_verdict === "AMBIGUOUS" ? confidence : rest,
    },
  });
  const spec: WatchSpec = {
    id: `w_${input.id}`,
    raw_input: input.id,
    clarified_statement: input.id,
    trigger_conditions: ["The watched event occurred"],
    non_triggers: ["A recap of an older event"],
    entities: [],
    search_queries: [input.id],
    authoritative_domains: input.authoritative ? [input.domain] : [],
    created_at: input.created_at,
    check_frequency: "daily",
    status: "watching",
  };
  return (
    decideFromEvidence(spec, [{ candidate, detection }]).should_notify ===
    input.expect_notify
  );
}
