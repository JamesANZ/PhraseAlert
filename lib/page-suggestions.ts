/**
 * @title Page-based alert suggestions
 * @notice Reads a pasted web page, proposes upcoming event-watch sentences from its content,
 *         and filters them through the Jev specificity gate.
 */
import { z } from "zod";
import { checkSpecificity } from "@/lib/compiler";
import { completeJson } from "@/lib/inference";
import { singlePublicPageUrl, siteDomainFromUrl } from "@/lib/page-url";
import { retrieveByUrls, type RetrievedPage } from "@/lib/retrieval";
import { dropDuplicateSuggestions, SUGGESTION_LIMIT } from "@/lib/suggestions";
import type { VaguenessResult, WatchSpec } from "@/types";

const MIN_PAGE_TEXT = 80;
const PREVIEW_CHARS = 320;
const CANDIDATE_CAP = 5;

const PageSuggestionsSchema = z.object({
  suggestions: z.array(z.string()),
});

const PAGE_SUGGEST_SYSTEM = `You read a web page that a user pasted and propose concrete future-event watch sentences that arise from the page.
Return ONLY valid JSON with this shape:
{ "suggestions": ["concrete watch sentence 1", "..."] }

Rules:
- Return 3 to 5 suggestions.
- Each suggestion must describe ONE specific future event, decision, release, new date/intake, threshold crossing, or official announcement a person reading this page might want to be notified about.
- Each must be a self-contained open-web watch sentence that names the exact organization, product, program, jurisdiction, or subject inside the sentence itself.
- NEVER use relative words like "this page", "this site", "this course", "this company", or "they" without naming the specific entity and subject.
- Include the concrete facts that make it specific (threshold, direction, actor, jurisdiction, locale, program name, or version).
- Do NOT suggest events that the page states have already happened in the past; turn ongoing or upcoming topics on the page into a clear future outcome to wait for.
Examples:
- "Notify me when UNSW opens a new intake date for the AI Industry Training Hackathon"
- "Tell me if Australian onshore partner visa (Subclass 820/801) application fees increase"`;

export type PageSuggestionsResult =
  | {
      status: "unreadable";
      url: string;
      site_domain: string;
    }
  | {
      status: "readable";
      url: string;
      site_domain: string;
      excerpt: string;
      suggestions: string[];
    };

export interface PageSuggestionDeps {
  retrieveByUrls?: (
    spec: WatchSpec,
    urls: string[],
  ) => Promise<RetrievedPage[]>;
  completeJson?: (
    systemPrompt: string,
    userPrompt: string,
  ) => Promise<{ parsed: unknown }>;
  checkSpecificity?: (rawInput: string) => Promise<{
    classification: VaguenessResult["classification"];
    gaps: string[];
  }>;
}

/**
 * @notice Fetch a pasted URL, generate candidate watch phrases from its text,
 *         and keep only those that pass the Jev specificity gate.
 */
export async function suggestAlertsFromPage(
  input: {
    url: string;
    existingRawInputs?: string[];
  },
  deps: PageSuggestionDeps = {},
): Promise<PageSuggestionsResult> {
  const canonicalUrl = singlePublicPageUrl(input.url);
  if (!canonicalUrl) {
    throw new Error("Please provide a valid public http(s) link.");
  }

  const siteDomain = siteDomainFromUrl(canonicalUrl);
  const retrieve = deps.retrieveByUrls ?? retrieveByUrls;

  let text = "";
  try {
    const pages = await retrieve(
      {
        clarified_statement: `Upcoming events, releases, dates, or announcements on ${siteDomain}`,
      } as WatchSpec,
      [canonicalUrl],
    );
    const page = pages[0];
    text = (page?.text || page?.candidate.snippet || "")
      .replace(/\s+/g, " ")
      .trim();
  } catch (err) {
    console.warn("[page-suggestions] page fetch failed", err);
  }

  if (text.length < MIN_PAGE_TEXT) {
    return {
      status: "unreadable",
      url: canonicalUrl,
      site_domain: siteDomain,
    };
  }

  const excerpt = text.slice(0, PREVIEW_CHARS);
  const complete = deps.completeJson ?? completeJson;
  const verifySpecificity = deps.checkSpecificity ?? checkSpecificity;

  let rawCandidates: string[] = [];
  try {
    const { parsed } = await complete(
      PAGE_SUGGEST_SYSTEM,
      `Page URL: ${canonicalUrl}\nSite domain: ${siteDomain}\n\nPage content:\n${text.slice(0, 8000)}\n\nPropose specific future-event alerts someone reading this page might want to set.`,
    );
    rawCandidates = PageSuggestionsSchema.parse(parsed).suggestions;
  } catch (err) {
    console.warn("[page-suggestions] candidate generation failed", err);
    return {
      status: "readable",
      url: canonicalUrl,
      site_domain: siteDomain,
      excerpt,
      suggestions: [],
    };
  }

  // Deduplicate and clean candidate strings (allow up to CANDIDATE_CAP before Jev filtering)
  const deduped = deduplicateCandidates(
    rawCandidates,
    input.existingRawInputs ?? [],
  );

  // Filter every candidate through the Jev specificity check
  const checks = await Promise.all(
    deduped.map(async (phrase) => {
      try {
        const res = await verifySpecificity(phrase);
        return res.classification === "CLEAR" ? phrase : null;
      } catch (err) {
        console.warn("[page-suggestions] specificity check failed", err);
        return null;
      }
    }),
  );

  const verified = checks
    .filter((phrase): phrase is string => phrase !== null)
    .slice(0, SUGGESTION_LIMIT);

  return {
    status: "readable",
    url: canonicalUrl,
    site_domain: siteDomain,
    excerpt,
    suggestions: verified,
  };
}

function deduplicateCandidates(
  candidates: string[],
  existingRawInputs: string[],
): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const cleaned = candidate
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^["']+|["']+$/g, "")
      .replace(/https?:\/\/\S+/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length < 12 || cleaned.length > 280) continue;
    const dropped = dropDuplicateSuggestions(
      [cleaned],
      [...existingRawInputs, ...seen],
    );
    if (dropped.length > 0) {
      seen.add(dropped[0]!);
      unique.push(dropped[0]!);
    }
    if (unique.length >= CANDIDATE_CAP) break;
  }
  return unique;
}
