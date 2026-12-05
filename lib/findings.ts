/**
 * @title Watch findings
 * @notice Shared findings payload for trigger emails and the dashboard detail view.
 * @dev Summary is model-written at notify time and stored on the check; evidence comes from the check trail.
 */
import { z } from "zod";
import { completeJson } from "@/lib/inference";
import type { DecideResult, EvidenceRecord } from "@/lib/decide";

/** @dev One source shown in email and on the findings page. */
export interface FindingsSource {
  url: string;
  domain: string;
  title: string;
  snippet: string;
  confidence: number | null;
  reasoning: string;
  publishedAt: string | null;
  /** @dev Cited passage. Shown instead of the page snippet when present. */
  quote?: string | null;
  /** @dev Figure or outcome named in the quote. */
  claimedValue?: string | null;
  /** @dev When the source says the event happened. */
  eventDate?: string | null;
}

/** @dev Canonical findings object shared by email + UI. */
export interface WatchFindings {
  watchId: string;
  checkId: string | null;
  rawInput: string;
  clarified: string;
  decideReasoning: string;
  summary: string;
  confidence: number | null;
  triggeredAt: string | null;
  /** @dev ISO time of the check these findings came from (may be unset on notify-time payloads). */
  checkedAt?: string | null;
  sources: FindingsSource[];
}

const FindingsSummarySchema = z.object({
  summary: z.string().min(1),
});

/** @dev Common page-chrome / nav noise that slips into extracted snippets. */
const SNIPPET_NOISE_RE =
  /always light|always dark|follow system|berita bahasa|tok pisin|advertisement|maximum number of saved items|new intelligent search|abc iview|abc listen|中文新闻|breakingworld|you have reached your maximum/i;

/**
 * @notice Normalize text for display: strip markdown chrome and collapse whitespace.
 */
export function cleanDisplayText(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#*_`>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @notice Truncate at a sentence or word boundary instead of mid-word.
 */
export function softTruncate(text: string, max: number): string {
  const cleaned = cleanDisplayText(text);
  if (cleaned.length <= max) return cleaned;

  const slice = cleaned.slice(0, max);
  const sentenceEnd = Math.max(
    slice.lastIndexOf(". "),
    slice.lastIndexOf("? "),
    slice.lastIndexOf("! "),
  );
  if (sentenceEnd >= Math.floor(max * 0.45)) {
    return slice.slice(0, sentenceEnd + 1).trim();
  }
  const wordEnd = slice.lastIndexOf(" ");
  const clipped = (wordEnd > 40 ? slice.slice(0, wordEnd) : slice).trim();
  return `${clipped.replace(/[.,;:]+$/, "")}…`;
}

/**
 * @notice Remove detector asides the summary model sometimes copies into the email.
 * @dev "The source confirms the watched event occurred with 70% confidence" is a verdict, not a finding.
 */
const STATED_OUTCOME =
  /\b(repeal(?:ed|s|ing)?|delay(?:ed|s|ing)?|amend(?:ed|s|ing)?|abolish(?:ed|es|ing)?|scrap(?:ped|s|ping)?|cancel(?:led|ed|s|ling|ing)?|revers(?:e|ed|es|al|ing)|overturn(?:ed|s|ing)?|ax(?:e|ed|es|ing))\b/gi;

function outcomeStem(word: string): string {
  return word.toLowerCase().replace(/(ing|ed|es|s)$/i, "");
}

function evidenceStatesOutcome(evidence: string, word: string): boolean {
  const stem = outcomeStem(word);
  if (stem.length < 4) {
    return new RegExp(`\\b${stem}\\w*`, "i").test(evidence);
  }
  return evidence.toLowerCase().includes(stem);
}

/**
 * @notice Drop summary sentences that assert an outcome no source passage states.
 */
export function omitUngroundedOutcomes(
  summary: string,
  passages: string[],
): string {
  const evidence = passages.join(" ").toLowerCase();
  const kept = summary
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .filter((sentence) => {
      const outcomes = sentence.match(new RegExp(STATED_OUTCOME.source, "gi")) ?? [];
      return outcomes.every((word) => evidenceStatesOutcome(evidence, word));
    });
  return kept.join(" ").trim();
}

export function omitJudgementAsides(summary: string): string {
  const kept = summary
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .filter(
      (sentence) =>
        !/\b\d{1,3}%\s*(confidence|likely)\b/i.test(sentence) &&
        !/\bwatched event occurred\b/i.test(sentence) &&
        !/\bconfirms the watched event\b/i.test(sentence),
    );
  return kept.join(" ").trim();
}

/**
 * @notice True when a snippet looks like real article text rather than site chrome.
 */
export function isUsefulSnippet(text: string): boolean {
  const cleaned = cleanDisplayText(text);
  if (cleaned.length < 48) return false;
  return !SNIPPET_NOISE_RE.test(cleaned);
}

/**
 * @notice Pick the check the findings page should render.
 * @dev Only a decide-layer TRIGGERED check is a finding. Fall back to the
 *      latest check solely when the watch already fired (legacy rows).
 */
export function pickFindingsCheck<T extends { verdict: string | null }>(
  triggeredCheck: T | undefined,
  latestCheck: T | undefined,
  watchStatus: string,
): T | undefined {
  if (triggeredCheck) return triggeredCheck;
  if (watchStatus === "triggered") return latestCheck;
  return undefined;
}

/**
 * @notice Map TRIGGERED evidence records into FindingsSource rows.
 */
export function sourcesFromEvidence(
  evidence: EvidenceRecord[],
): FindingsSource[] {
  return evidence
    .filter((e) => e.detection.verdict === "TRIGGERED")
    .sort((a, b) => b.detection.confidence - a.detection.confidence)
    .map((e) => ({
      url: e.candidate.url,
      domain: e.candidate.domain,
      title: cleanDisplayText(e.candidate.title || e.candidate.domain),
      snippet: cleanDisplayText(e.candidate.snippet),
      confidence: e.detection.confidence,
      reasoning: cleanDisplayText(e.detection.reasoning),
      publishedAt: e.candidate.published_at,
      quote: e.candidate.quote ? cleanDisplayText(e.candidate.quote) : null,
      claimedValue: e.candidate.claimed_value
        ? cleanDisplayText(e.candidate.claimed_value)
        : null,
      eventDate:
        e.detection.event_date_claimed ?? e.candidate.claimed_event_date,
    }));
}

/**
 * @notice Deterministic fallback when the model summary call fails.
 */
export function fallbackFindingsSummary(
  decideReasoning: string,
  sources: FindingsSource[],
): string {
  if (sources.length === 0) {
    return (
      decideReasoning || "No confirming sources were stored for this check."
    );
  }
  const top = sources[0];
  const extras =
    sources.length > 1
      ? ` Additional confirming coverage appeared on ${sources
          .slice(1, 3)
          .map((s) => s.domain)
          .join(" and ")}.`
      : "";
  const detail = top.reasoning ? ` ${softTruncate(top.reasoning, 220)}` : "";
  return `We found confirming coverage on ${top.domain}.${detail}${extras}`.trim();
}

/**
 * @notice Ask the model to write a concise user-facing findings summary.
 * @dev Soft-fails to fallbackFindingsSummary on inference or parse errors.
 */
export async function generateFindingsSummary(input: {
  rawInput: string;
  clarified: string;
  decideReasoning: string;
  sources: FindingsSource[];
}): Promise<string> {
  const sourceBlock = input.sources
    .slice(0, 5)
    .map(
      (s, i) =>
        `${i + 1}. ${s.title} (${s.domain})\nURL: ${s.url}\nQuoted passage: ${softTruncate(citedPassage(s), 400)}${s.claimedValue ? `\nClaimed: ${s.claimedValue}` : ""}${s.eventDate ? `\nEvent date: ${s.eventDate.slice(0, 10)}` : ""}\nJudgement: ${softTruncate(s.reasoning, 240)}`,
    )
    .join("\n\n");

  try {
    const { parsed } = await completeJson<{ summary: string }>(
      `You write brief alert emails for PhraseAlert.
Return JSON only: { "summary": string }
The summary must be 2-4 complete sentences, concrete, and grounded only in the quoted passages, claimed values, and event dates.
Mention domains by name. Do not invent facts, dates, or URLs. No greeting or sign-off.
Never cut a sentence off mid-word.
Do not mention confidence, percentages, or whether a source "confirms the watched event".`,
      `Watch: ${input.rawInput}
Clarified: ${input.clarified || "(none)"}
Decision: ${input.decideReasoning}

Sources:
${sourceBlock || "(none)"}`,
    );
    const summary = omitUngroundedOutcomes(
      omitJudgementAsides(FindingsSummarySchema.parse(parsed).summary.trim()),
      input.sources.map((source) => citedPassage(source)),
    );
    return (
      softTruncate(summary, 520) ||
      fallbackFindingsSummary(input.decideReasoning, input.sources)
    );
  } catch (err) {
    console.warn("[findings] summary generation failed; using fallback", err);
    return fallbackFindingsSummary(input.decideReasoning, input.sources);
  }
}

/**
 * @notice Build findings at notify time from the decide result + model summary.
 */
export async function buildFindingsForNotify(input: {
  watchId: string;
  checkId: string;
  rawInput: string;
  clarified: string;
  decision: DecideResult;
}): Promise<WatchFindings> {
  const sources = sourcesFromEvidence(input.decision.evidence);
  const summary = await generateFindingsSummary({
    rawInput: input.rawInput,
    clarified: input.clarified,
    decideReasoning: input.decision.reasoning,
    sources,
  });

  return {
    watchId: input.watchId,
    checkId: input.checkId,
    rawInput: input.rawInput,
    clarified: input.clarified,
    decideReasoning: input.decision.reasoning,
    summary,
    confidence: input.decision.top_confidence,
    triggeredAt: new Date().toISOString(),
    sources,
  };
}

function citedPassage(source: FindingsSource): string {
  return source.quote?.trim() || source.snippet;
}

function citationLines(source: FindingsSource): string[] {
  const lines: string[] = [];
  const passage = citedPassage(source);
  if (isUsefulSnippet(passage)) lines.push(softTruncate(passage, 400));
  if (source.claimedValue) lines.push(`Claimed: ${source.claimedValue}`);
  if (source.eventDate)
    lines.push(`Event date: ${source.eventDate.slice(0, 10)}`);
  return lines;
}

function clarifiedDiffers(rawInput: string, clarified: string): boolean {
  return (
    Boolean(clarified.trim()) &&
    clarified.trim().toLowerCase() !== rawInput.trim().toLowerCase()
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * @notice Format the shared findings payload as plain-text email body.
 */
export function formatFindingsEmailText(
  findings: WatchFindings,
  detailUrl: string,
): string {
  const sourceLines =
    findings.sources.length === 0
      ? ["(no evidence links)"]
      : findings.sources.slice(0, 5).flatMap((s, i) => {
          const lines = [
            `${i + 1}. ${s.title}`,
            `   ${s.domain}`,
            `   ${s.url}`,
          ];
          const cited = citationLines(s);
          if (cited.length > 0) {
            for (const line of cited) lines.push(`   ${line}`);
          }
          if (s.reasoning) {
            lines.push(`   ${softTruncate(s.reasoning, 240)}`);
          }
          lines.push("");
          return lines;
        });

  return [
    "PhraseAlert found evidence that matches your watch.",
    "",
    `Watch: ${findings.rawInput}`,
    ...(clarifiedDiffers(findings.rawInput, findings.clarified)
      ? [`Clarified: ${findings.clarified}`, ""]
      : [""]),
    "What we found",
    findings.summary,
    "",
    "Why it matched",
    findings.decideReasoning,
    "",
    "Sources",
    ...sourceLines,
    `View full findings: ${detailUrl}`,
  ].join("\n");
}

/**
 * @notice HTML version of the trigger email — same content as plain text, easier to scan.
 */
export function formatFindingsEmailHtml(
  findings: WatchFindings,
  detailUrl: string,
): string {
  const sourcesHtml =
    findings.sources.length === 0
      ? '<p style="margin:0;color:#6b7280;">(no evidence links)</p>'
      : `<ol style="margin:0;padding-left:20px;">${findings.sources
          .slice(0, 5)
          .map((s) => {
            const detail = [
              ...citationLines(s).map((line) => softTruncate(line, 220)),
              s.reasoning ? softTruncate(s.reasoning, 240) : "",
            ]
              .filter(Boolean)
              .join(" ");
            return `<li style="margin:0 0 16px;">
  <a href="${escapeHtml(s.url)}" style="color:#111827;font-weight:600;text-decoration:none;">${escapeHtml(s.title)}</a>
  <div style="margin-top:4px;color:#6b7280;font-size:13px;">${escapeHtml(s.domain)}</div>
  <div style="margin-top:2px;"><a href="${escapeHtml(s.url)}" style="color:#2563eb;font-size:13px;word-break:break-all;">${escapeHtml(s.url)}</a></div>
  ${
    detail
      ? `<div style="margin-top:8px;color:#374151;font-size:14px;line-height:1.5;">${escapeHtml(detail)}</div>`
      : ""
  }
</li>`;
          })
          .join("")}</ol>`;

  const clarifiedBlock = clarifiedDiffers(findings.rawInput, findings.clarified)
    ? `<p style="margin:8px 0 0;color:#6b7280;font-size:14px;"><strong>Clarified:</strong> ${escapeHtml(findings.clarified)}</p>`
    : "";

  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
  <div style="max-width:560px;margin:24px auto;padding:28px 24px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
    <p style="margin:0 0 20px;color:#111827;font-size:15px;line-height:1.5;">PhraseAlert found evidence that matches your watch.</p>

    <p style="margin:0;color:#111827;font-size:15px;line-height:1.5;"><strong>Watch:</strong> ${escapeHtml(findings.rawInput)}</p>
    ${clarifiedBlock}

    <h2 style="margin:24px 0 8px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#6b7280;">What we found</h2>
    <p style="margin:0;color:#111827;font-size:15px;line-height:1.6;">${escapeHtml(findings.summary)}</p>

    <h2 style="margin:24px 0 8px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#6b7280;">Why it matched</h2>
    <p style="margin:0;color:#111827;font-size:15px;line-height:1.6;">${escapeHtml(findings.decideReasoning)}</p>

    <h2 style="margin:24px 0 12px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#6b7280;">Sources</h2>
    ${sourcesHtml}

    <p style="margin:28px 0 0;">
      <a href="${escapeHtml(detailUrl)}" style="display:inline-block;padding:10px 16px;background:#111827;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">View full findings</a>
    </p>
    <p style="margin:12px 0 0;color:#9ca3af;font-size:12px;word-break:break-all;">${escapeHtml(detailUrl)}</p>
  </div>
</body>
</html>`;
}
