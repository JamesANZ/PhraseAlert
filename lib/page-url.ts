/**
 * @title Pinned-page URL helpers
 * @notice Pure parsing for one pasted page: site domain, added text, and the
 *         sentence the vagueness check should see.
 * @dev Safe to import from client components. No retrieval or model calls.
 */
import { normalizeUrl } from "@/lib/filter";
import { isPublicHttpUrl } from "@/lib/retrieval/http-fetch";
import type { WatchSpec } from "@/types";

const HTTP_URL = /https?:\/\/[^\s<>"'`)\]]+/gi;

/** @dev Second-level suffixes that are not themselves a registrable site. */
const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  "ac.in",
  "ac.nz",
  "ac.uk",
  "asn.au",
  "co.in",
  "co.jp",
  "co.nz",
  "co.uk",
  "co.za",
  "com.au",
  "com.br",
  "com.cn",
  "com.hk",
  "com.mx",
  "com.sg",
  "edu.au",
  "edu.cn",
  "edu.hk",
  "edu.sg",
  "geek.nz",
  "gen.nz",
  "gov.au",
  "gov.uk",
  "govt.nz",
  "id.au",
  "ltd.uk",
  "me.uk",
  "net.au",
  "net.nz",
  "net.uk",
  "org.au",
  "org.nz",
  "org.uk",
  "school.nz",
]);

/**
 * @notice Public http(s) URLs in a sentence, one entry per canonical URL.
 * @dev Strips a trailing punctuation mark and ignores private or local hosts.
 */
export function extractPublicPageUrls(text: string): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const match of text.matchAll(HTTP_URL)) {
    const cleaned = match[0].replace(/[.,;:!?]+$/g, "");
    if (!isPublicHttpUrl(cleaned)) continue;
    let canonical: string;
    try {
      const parsed = new URL(cleaned);
      parsed.hash = "";
      canonical = parsed.toString();
    } catch {
      continue;
    }
    const key = normalizeUrl(canonical);
    if (seen.has(key)) continue;
    seen.add(key);
    urls.push(canonical);
  }
  return urls;
}

/**
 * @notice The one public page URL in a sentence, or null when there isn't exactly one.
 * @dev Several links stay a normal web alert.
 */
export function singlePublicPageUrl(text: string): string | null {
  const urls = extractPublicPageUrls(text);
  return urls.length === 1 ? urls[0]! : null;
}

/**
 * @notice The canonical URL when the user pasted only a link with no watch condition.
 * @dev Returns null when a sentence accompanies the URL or when there isn't a single public URL.
 */
export function barePublicPageUrl(text: string): string | null {
  const url = singlePublicPageUrl(text);
  if (!url) return null;
  const remainder = text
    .replace(HTTP_URL, " ")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();
  return remainder.length < 3 ? url : null;
}

/**
 * @notice Page URL to pin, preferring the clarified sentence when it still has one.
 * @dev A clarified sentence with no URL keeps the single URL from the original phrase.
 */
export function pageUrlFromInputs(
  raw: string,
  clarified?: string,
): string | null {
  if (clarified) {
    const fromClarified = extractPublicPageUrls(clarified);
    if (fromClarified.length > 1) return null;
    if (fromClarified.length === 1) return fromClarified[0]!;
  }
  const fromRaw = extractPublicPageUrls(raw);
  return fromRaw.length === 1 ? fromRaw[0]! : null;
}

/**
 * @notice Registrable site for a hostname, so www and subdomains share one scope.
 * @dev `news.unsw.edu.au` and `www.unsw.edu.au` both become `unsw.edu.au`.
 */
export function registrableSiteDomain(hostname: string): string {
  const host = hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^www\./, "");
  const labels = host.split(".").filter(Boolean);
  if (labels.length <= 2) return host;
  const suffix = labels.slice(-2).join(".");
  if (MULTI_PART_PUBLIC_SUFFIXES.has(suffix)) {
    return labels.slice(-3).join(".");
  }
  return labels.slice(-2).join(".");
}

/** @notice Registrable site for a page URL. */
export function siteDomainFromUrl(rawUrl: string): string {
  return registrableSiteDomain(new URL(rawUrl).hostname);
}

/**
 * @notice True when the URL's host is the site or one of its subdomains.
 */
export function isSameSiteUrl(rawUrl: string, siteDomain: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
    const site = siteDomain.toLowerCase().replace(/^www\./, "");
    return host === site || host.endsWith(`.${site}`);
  } catch {
    return false;
  }
}

/** @notice Sentence with the pinned URL removed, for display and the model. */
export function conditionFromSentence(sentence: string, url: string): string {
  const stripped = sentence
    .replace(url, " ")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || sentence.trim();
}

/**
 * @notice Sentence Jev should judge, with a pasted URL named as the subject.
 * @dev Without a single URL the original sentence is unchanged. A bare URL stays as-is.
 */
export function sentenceForSpecificity(rawInput: string): string {
  const url = singlePublicPageUrl(rawInput);
  if (!url || barePublicPageUrl(rawInput)) return rawInput.trim();
  const domain = siteDomainFromUrl(url);
  const condition = conditionFromSentence(rawInput, url);
  return `On the page ${url} (${domain}), ${condition}`;
}

/**
 * @notice Scope line shown before a page alert is saved.
 */
export function pageScopeLine(siteDomain: string, condition: string): string {
  const outcome = condition.replace(/\s+/g, " ").trim().replace(/[.]+$/, "");
  return `Watching this page, and new pages on ${siteDomain}. ${outcome}.`;
}

/**
 * @notice Search seed for `site:` retrieval, without a previous site: prefix or URL.
 */
export function siteSearchSeed(
  spec: Pick<WatchSpec, "search_queries" | "clarified_statement">,
): string {
  const first = spec.search_queries[0] ?? spec.clarified_statement;
  const withoutSite = first.replace(/^site:\S+\s*/i, "");
  const withoutUrl = withoutSite
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const fallback = spec.clarified_statement
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (withoutUrl || fallback || "announcement").slice(0, 160);
}

function pieces(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|[•|]\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 20);
}

/**
 * @notice Text present in the latest fetch and absent from the saved baseline.
 * @dev A longer page that still starts with the baseline yields the suffix.
 *      Otherwise only sentences that are not already inside the baseline.
 */
export function addedPageText(baseline: string, current: string): string {
  const base = baseline.replace(/\s+/g, " ").trim();
  const cur = current.replace(/\s+/g, " ").trim();
  if (!cur || cur.toLowerCase() === base.toLowerCase()) return "";
  if (base && cur.toLowerCase().startsWith(base.toLowerCase())) {
    return cur.slice(base.length).trim();
  }
  const haystack = base.toLowerCase();
  return pieces(cur)
    .filter((part) => !haystack.includes(part.toLowerCase()))
    .join(" ");
}

const CHANGE_CONTEXT_WORDS = 8;
const CHANGE_MAX_CHARS = 500;

function words(text: string): string[] {
  return text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
}

function clipChange(value: string): string {
  const flat = value.replace(/\s+/g, " ").trim();
  if (flat.length <= CHANGE_MAX_CHARS) return flat;
  return `${flat.slice(0, CHANGE_MAX_CHARS).trim()}…`;
}

/**
 * @notice Describe any word-level change between the saved page and the latest fetch.
 * @dev A one-number edit is a change. Case-only differences are not. Additions,
 *      removals, and in-place edits each get a before/after the model can judge.
 */
export function pageTextChange(
  baseline: string,
  current: string,
): string | null {
  const beforeWords = words(baseline);
  const afterWords = words(current);
  const beforeKey = beforeWords.map((word) => word.toLowerCase());
  const afterKey = afterWords.map((word) => word.toLowerCase());
  if (beforeKey.join(" ") === afterKey.join(" ")) return null;

  let start = 0;
  const shared = Math.min(beforeKey.length, afterKey.length);
  while (start < shared && beforeKey[start] === afterKey[start]) start++;

  let beforeEnd = beforeWords.length;
  let afterEnd = afterWords.length;
  while (
    beforeEnd > start &&
    afterEnd > start &&
    beforeKey[beforeEnd - 1] === afterKey[afterEnd - 1]
  ) {
    beforeEnd--;
    afterEnd--;
  }

  const removed = beforeWords.slice(start, beforeEnd).join(" ");
  const added = afterWords.slice(start, afterEnd).join(" ");
  if (!removed && added) {
    return `Text added to the pinned page since the alert was created: ${clipChange(added)}`;
  }
  if (removed && !added) {
    return `Text removed from the pinned page since the alert was created: ${clipChange(removed)}`;
  }

  const beforeContext = beforeWords
    .slice(
      Math.max(0, start - CHANGE_CONTEXT_WORDS),
      Math.min(beforeWords.length, beforeEnd + CHANGE_CONTEXT_WORDS),
    )
    .join(" ");
  const afterContext = afterWords
    .slice(
      Math.max(0, start - CHANGE_CONTEXT_WORDS),
      Math.min(afterWords.length, afterEnd + CHANGE_CONTEXT_WORDS),
    )
    .join(" ");
  return `The pinned page text changed since the alert was created. Before: "${clipChange(beforeContext)}". After: "${clipChange(afterContext)}".`;
}

/**
 * @notice Page text worth a model call, or null when the wording is unchanged.
 */
export function meaningfulAddedText(
  baseline: string,
  current: string,
): string | null {
  return pageTextChange(baseline, current);
}
