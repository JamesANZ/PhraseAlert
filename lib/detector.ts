/**
 * @title Event detector
 * @notice Judges whether web sources show the watched event actually occurred.
 * @dev Phase 1 judgment layer. Not keyword matching — requires credible evidence of the event post-watch.
 *      Multiple candidates for one watch are judged in a single Llama 3.3 70B call.
 * @custom:pipeline step 3 — detect
 */
import { completeJson, getModel } from "./inference";
import {
  DetectionResultSchema,
  type DetectionResult,
  type RetrievalCandidate,
  type WatchSpec,
} from "@/types";
import { z } from "zod";

/** @dev System prompt for per-candidate TRIGGERED / NOT_TRIGGERED / AMBIGUOUS classification. */
const DETECT_SYSTEM = `You decide whether a web source shows that a watched event has ACTUALLY occurred AFTER the watch was created.
You are not doing keyword matching. The event must have happened per the source, not merely be discussed.

Return ONLY valid JSON:
{
  "verdict": "TRIGGERED" | "NOT_TRIGGERED" | "AMBIGUOUS",
  "confidence": 0.0 to 1.0,
  "reasoning": "one paragraph",
  "event_date_claimed": "ISO date or datetime if the source states when the event occurred, else null"
}

TRIGGERED only when ALL apply:
- Credible confirmation the watched event actually occurred (official announcement, reported outcome, threshold crossed)
- The occurrence is on or after the watch created timestamp
- Not speculation, prediction, rumor, or related discussion without confirmation

NOT_TRIGGERED when ANY apply:
- Related coverage but the event has not happened
- Speculation, prediction, polls, guides, or live dashboards showing a current number without confirming the discrete event
- The source affirms the event happened BEFORE the watch was created (including fresh recaps of older events)
- The article is new but only restates a pre-watch outcome

AMBIGUOUS: plausible post-watch trigger but insufficient certainty from this source alone.

Always set event_date_claimed when the source states when the event occurred (prefer ISO date or datetime). Use null only when no event date is stated.`;

const DETECT_BATCH_SYSTEM = `${DETECT_SYSTEM}

When given several candidate sources for the SAME watch, return ONLY valid JSON:
{
  "detections": [
    {
      "index": 0,
      "verdict": "TRIGGERED" | "NOT_TRIGGERED" | "AMBIGUOUS",
      "confidence": 0.0 to 1.0,
      "reasoning": "one paragraph",
      "event_date_claimed": "ISO date or datetime if the source states when the event occurred, else null"
    }
  ]
}

Judge each source independently. Include every index from 0 to N-1 exactly once. Do not mix evidence across sources.`;

const BatchDetectionSchema = z.object({
  detections: z.array(
    DetectionResultSchema.extend({
      index: z.number().int().optional(),
    }),
  ),
});

const MISSING_SLOT: DetectionResult = {
  verdict: "AMBIGUOUS",
  confidence: 0,
  reasoning: "Batch detect did not return a verdict for this source.",
  event_date_claimed: null,
};

/**
 * @notice Map model batch output onto candidates by index; missing slots are AMBIGUOUS.
 * @dev Exported for unit tests. Never treats a missing slot as TRIGGERED.
 */
export function alignBatchDetections(
  parsed: unknown,
  count: number,
): DetectionResult[] {
  const body = BatchDetectionSchema.safeParse(parsed);
  if (!body.success) {
    const single = DetectionResultSchema.safeParse(parsed);
    if (single.success && count === 1) return [single.data];
    return Array.from({ length: count }, () => ({ ...MISSING_SLOT }));
  }

  const byIndex = new Map<number, DetectionResult>();
  body.data.detections.forEach((row, position) => {
    const index = row.index ?? position;
    if (index < 0 || index >= count || byIndex.has(index)) return;
    const { index: _ignored, ...detection } = row;
    byIndex.set(index, detection);
  });

  return Array.from(
    { length: count },
    (_, i) => byIndex.get(i) ?? MISSING_SLOT,
  );
}

function watchPreamble(spec: WatchSpec): string {
  return `Watch created at: ${spec.created_at}

Clarified statement:
${spec.clarified_statement}

Trigger conditions:
${spec.trigger_conditions.map((c) => `- ${c}`).join("\n")}

Non-triggers (do NOT fire on these):
${spec.non_triggers.map((c) => `- ${c}`).join("\n")}`;
}

function candidateBlock(candidate: RetrievalCandidate, index?: number): string {
  const heading = index == null ? "Candidate source:" : `Candidate ${index}:`;
  return `${heading}
- Domain: ${candidate.domain}
- Published: ${candidate.published_at}
- Title: ${candidate.title}
- Snippet: ${candidate.snippet}
- URL: ${candidate.url}`;
}

/**
 * @notice Run detection for one retrieval candidate against a WatchSpec.
 * @dev Includes trigger/non-trigger conditions and watch creation timestamp in the user prompt.
 * @param spec Compiled watch specification.
 * @param candidate Filtered web source to evaluate.
 * @return DetectionResult plus the HF model id used for this call.
 */
export async function detectEvent(
  spec: WatchSpec,
  candidate: RetrievalCandidate,
): Promise<DetectionResult & { model: string }> {
  const [result] = await detectEvents(spec, [candidate]);
  return (
    result ?? {
      ...MISSING_SLOT,
      model: getModel(),
    }
  );
}

/**
 * @notice Judge every candidate for one watch. One HF call when there are 2+ sources.
 * @dev Same Llama 3.3 70B model as detectEvent. A single candidate uses the original prompt.
 */
export async function detectEvents(
  spec: WatchSpec,
  candidates: RetrievalCandidate[],
): Promise<Array<DetectionResult & { model: string }>> {
  if (candidates.length === 0) return [];

  if (candidates.length === 1) {
    const userPrompt = `${watchPreamble(spec)}

${candidateBlock(candidates[0]!)}

Did this source confirm the watched event actually occurred on or after watch creation?
If the event happened earlier, verdict must be NOT_TRIGGERED even if the article is recent.`;

    const { parsed, model } = await completeJson<unknown>(
      DETECT_SYSTEM,
      userPrompt,
    );
    const result = DetectionResultSchema.parse(parsed);
    return [{ ...result, model }];
  }

  const userPrompt = `${watchPreamble(spec)}

${candidates.map((c, i) => candidateBlock(c, i)).join("\n\n")}

Did each source confirm the watched event actually occurred on or after watch creation?
If the event happened earlier, that source's verdict must be NOT_TRIGGERED even if the article is recent.`;

  const maxTokens = Math.min(4000, 400 * candidates.length + 400);
  const { parsed, model } = await completeJson<unknown>(
    DETECT_BATCH_SYSTEM,
    userPrompt,
    getModel(),
    maxTokens,
  );
  return alignBatchDetections(parsed, candidates.length).map((detection) => ({
    ...detection,
    model,
  }));
}
