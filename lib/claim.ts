/**
 * @title Source claim extraction
 * @notice Pulls the quoted passage, event date, and claimed value before judgment.
 * @dev The event date is when the source says the event happened. A recap keeps
 *      the older date so a fresh article cannot notify on a past event.
 */
import { z } from "zod";
import { parseEventDateClaimed } from "@/lib/decide";
import { observedPublishedAt } from "@/lib/detector";
import { completeJson } from "@/lib/inference";
import type { RetrievalCandidate, WatchSpec } from "@/types";

const ClaimSchema = z.object({
  quote: z.string().default(""),
  event_date: z.string().nullable().default(null),
  claimed_value: z.string().nullable().default(null),
});

const CLAIM_PROMPT = `You extract one claim from a web page for an event watch.
Return JSON only: { "quote": string, "event_date": string | null, "claimed_value": string | null }
quote is a short passage copied verbatim from the source (max 500 characters) that bears on whether the watched event happened. Do not paraphrase.
event_date is when the source says the event itself occurred, as YYYY-MM-DD. Use the event date, not the article's publish date. Recaps of older events must keep the older date. Null if the source gives no event date.
claimed_value is the figure or outcome (a price, fee, winner, or status). Null if none.
If the page does not address the watch, return an empty quote.`;

/**
 * @notice Normalize a model-written event date to ISO, or null when it will not parse.
 */
export function normalizeClaimDate(
  value: string | null | undefined,
): string | null {
  const parsed = parseEventDateClaimed(value);
  return parsed ? parsed.toISOString() : null;
}

/**
 * @notice Compare a quote with the page after case and whitespace folding.
 */
export function normalizeForExcerpt(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @notice True when the quote is a contiguous excerpt of the page, not a paraphrase.
 */
export function quoteIsExcerpt(quote: string, source: string): boolean {
  const excerpt = normalizeForExcerpt(quote);
  const page = normalizeForExcerpt(source);
  if (!excerpt || !page) return false;
  return page.includes(excerpt);
}

/**
 * @notice Attach an extracted claim onto a candidate without dropping the page text.
 * @dev A quote that is not copied from the page is dropped, along with the date and value extracted with it.
 */
export function applyClaim(
  candidate: RetrievalCandidate,
  claim: {
    quote: string;
    event_date: string | null;
    claimed_value: string | null;
  },
): RetrievalCandidate {
  let quote = claim.quote.replace(/\s+/g, " ").trim().slice(0, 500);
  let eventDate = normalizeClaimDate(claim.event_date);
  let value = claim.claimed_value?.replace(/\s+/g, " ").trim() || null;
  const page = candidate.snippet?.trim() ?? "";
  if (quote && page && !quoteIsExcerpt(quote, page)) {
    quote = "";
    eventDate = null;
    value = null;
  }
  if (!quote && !eventDate && !value) return candidate;
  return {
    ...candidate,
    ...(quote ? { quote } : {}),
    claimed_value: value,
    claimed_event_date: eventDate,
  };
}

/**
 * @notice Extract claims for candidates that do not already have a cited passage.
 * @dev Primary-source facts are left as written. A failed model call keeps the candidate.
 */
export async function attachClaims(
  spec: WatchSpec,
  candidates: RetrievalCandidate[],
): Promise<RetrievalCandidate[]> {
  return Promise.all(candidates.map((candidate) => attachOne(spec, candidate)));
}

async function attachOne(
  spec: WatchSpec,
  candidate: RetrievalCandidate,
): Promise<RetrievalCandidate> {
  if (candidate.primary_fact || candidate.quote?.trim()) return candidate;
  const page = candidate.snippet?.trim();
  if (!page) return candidate;

  try {
    const { parsed } = await completeJson<unknown>(
      CLAIM_PROMPT,
      `Watch created: ${spec.created_at}
Watch: ${spec.clarified_statement}
Title: ${candidate.title}
Published: ${observedPublishedAt(candidate) ?? "unknown — do not invent a date from when the page was fetched"}
Source:
${page.slice(0, 4000)}`,
      undefined,
      400,
    );
    return applyClaim(candidate, ClaimSchema.parse(parsed));
  } catch (err) {
    console.warn("[claim] extraction failed; judging the page text", err);
    return candidate;
  }
}
