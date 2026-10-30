/**
 * @title Pinned-page capture
 * @notice Fetches the pasted page, refuses a condition that is already true,
 *         and stamps the watch so later checks stay on that site.
 */
import { z } from "zod";
import { completeJson } from "@/lib/inference";
import {
  conditionFromSentence,
  pageScopeLine,
  pageUrlFromInputs,
  siteDomainFromUrl,
  siteSearchSeed,
} from "@/lib/page-url";
import { retrieveByUrls } from "@/lib/retrieval";
import {
  PLAN_MAX_QUERY_LENGTH,
  PageTargetSchema,
  WatchSpecSchema,
  type PagePreview,
  type PageTarget,
  type WatchSpec,
} from "@/types";

/** @dev Shorter than this is a script shell or a blocked page, not a baseline. */
const MIN_PAGE_TEXT = 80;
const PREVIEW_CHARS = 320;

const BaselineVerdictSchema = z.object({
  already_true: z.boolean(),
  quote: z.string().optional(),
});

const BASELINE_SYSTEM = `You read a web page at the moment someone creates an alert.
Return ONLY valid JSON: {"already_true": true or false, "quote": "short excerpt or empty"}

already_true is true only when the page already states the watched outcome as a current fact.
Guides, menus, navigation, and related topics that do not state the outcome are false.
quote is a short contiguous excerpt from the page that shows the outcome, or "".`;

export type PageCapture =
  | { status: "not_page" }
  | { status: "unreadable"; preview: PagePreview }
  | { status: "already_true"; preview: PagePreview }
  | { status: "ready"; preview: PagePreview; target: PageTarget };

/**
 * @notice Whether the baseline page already states the condition.
 * @dev A model failure does not block the save. The check still requires a later change.
 */
export async function baselineAlreadyTrue(
  condition: string,
  excerpt: string,
): Promise<{ already: boolean; quote: string | null }> {
  try {
    const { parsed } = await completeJson<unknown>(
      BASELINE_SYSTEM,
      `Condition:\n${condition}\n\nPage text:\n${excerpt.slice(0, 8000)}`,
    );
    const body = BaselineVerdictSchema.parse(parsed);
    const quote = body.quote?.replace(/\s+/g, " ").trim().slice(0, 500) || null;
    return { already: body.already_true, quote };
  } catch (err) {
    console.warn("[page-watch] baseline check failed", err);
    return { already: false, quote: null };
  }
}

/**
 * @notice Fetch the pasted page and decide whether it can be saved.
 * @param raw Original sentence, which may hold the only URL.
 * @param clarified Clarified sentence. A URL here wins; otherwise the original URL is kept.
 */
export async function capturePage(
  raw: string,
  clarified?: string,
): Promise<PageCapture> {
  const url = pageUrlFromInputs(raw, clarified);
  if (!url) return { status: "not_page" };

  const siteDomain = siteDomainFromUrl(url);
  const condition = conditionFromSentence(clarified?.trim() || raw, url);
  const basePreview: PagePreview = {
    url,
    site_domain: siteDomain,
    condition,
    excerpt: null,
    scope_line: pageScopeLine(siteDomain, condition),
    already_true: false,
    quote: null,
    unreadable: false,
  };

  let text = "";
  let contentHash = "";
  try {
    const pages = await retrieveByUrls(
      { clarified_statement: condition } as WatchSpec,
      [url],
    );
    const page = pages[0];
    text = (page?.text || page?.candidate.snippet || "")
      .replace(/\s+/g, " ")
      .trim();
    contentHash = page?.contentHash ?? "";
  } catch (err) {
    console.warn("[page-watch] page fetch failed", err);
  }

  if (text.length < MIN_PAGE_TEXT || !contentHash) {
    return {
      status: "unreadable",
      preview: { ...basePreview, unreadable: true },
    };
  }

  const excerpt = text.slice(0, PREVIEW_CHARS);
  const verdict = await baselineAlreadyTrue(condition, text);
  if (verdict.already) {
    return {
      status: "already_true",
      preview: {
        ...basePreview,
        excerpt,
        already_true: true,
        quote: verdict.quote || text.slice(0, PREVIEW_CHARS),
      },
    };
  }

  const target = PageTargetSchema.parse({
    url,
    site_domain: siteDomain,
    baseline_hash: contentHash,
    baseline_excerpt: text.slice(0, 12_000),
    captured_at: new Date().toISOString(),
  });
  return {
    status: "ready",
    preview: { ...basePreview, excerpt },
    target,
  };
}

/**
 * @notice Attach a captured page and point retrieval at that site only.
 * @dev Open-web baseline queries are replaced with one site: query so a news
 *      article cannot become the search this watch runs.
 */
export function applyPageTarget(
  spec: WatchSpec,
  target: PageTarget,
): WatchSpec {
  const seed = siteSearchSeed(spec);
  const query = `site:${target.site_domain} ${seed}`.slice(
    0,
    PLAN_MAX_QUERY_LENGTH,
  );
  return WatchSpecSchema.parse({
    ...spec,
    page_target: target,
    authoritative_domains: [target.site_domain],
    search_queries: [query],
    monitoring_plan: {
      plan_version: 1,
      baseline_queries: [query],
      follow_up_queries: [],
      revisit: {
        allowed: true,
        domains: [target.site_domain],
        max_revisits_per_url: 3,
      },
    },
  });
}
