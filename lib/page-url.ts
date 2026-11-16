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

/** @dev Ignore footer-sized churn when a pinned page is re-fetched. */
const MIN_ADDED_CHARS = 40;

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

/**
 * @notice Added text worth a model call, or null when the edit is too small.
 */
export function meaningfulAddedText(
  baseline: string,
  current: string,
): string | null {
  const added = addedPageText(baseline, current).replace(/\s+/g, " ").trim();
  if (added.length < MIN_ADDED_CHARS) return null;
  return added;
}

/** @dev Profile header stat this alert is actually about. */
export type SocialCounter = "followers" | "following";

export interface SocialCountChange {
  counter: SocialCounter;
  from: number;
  to: number;
  direction: "up" | "down";
}

const COUNT_TOKEN = String.raw`(\d{1,3}(?:,\d{3})+|\d+)`;

/**
 * @notice Which profile stat the alert is asking about.
 * @dev "Follows a new account" is the following count. "New follower" is the
 *      follower count. Alerts about neither stay on ordinary page diffs.
 */
export function watchedSocialCounter(parts: string[]): SocialCounter | null {
  const text = parts.join(" ").toLowerCase();
  const aboutFollowers = /\bfollowers?\b/.test(text);
  const aboutFollowing =
    /\bfollowing\b/.test(text) ||
    /\bfollows a new account\b/.test(text) ||
    /\bfollowed a new account\b/.test(text) ||
    /\bnew account follow\b/.test(text) ||
    /\bnew follow\b/.test(text);
  if (aboutFollowing && !aboutFollowers) return "following";
  if (aboutFollowers && !aboutFollowing) return "followers";
  return null;
}

function firstCount(text: string, label: "followers" | "following"): number | null {
  const match = text.match(new RegExp(`\\b${COUNT_TOKEN}\\s+${label}\\b`, "i"));
  if (!match?.[1]) return null;
  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

/**
 * @notice Rise or fall in one profile stat between the saved page and the latest fetch.
 * @dev Both sides must show the stat. A missing number is not a change.
 */
export function socialCountChange(
  baseline: string,
  current: string,
  counter: SocialCounter,
): SocialCountChange | null {
  const label = counter === "followers" ? "followers" : "following";
  const from = firstCount(baseline.replace(/\s+/g, " "), label);
  const to = firstCount(current.replace(/\s+/g, " "), label);
  if (from === null || to === null || from === to) return null;
  return {
    counter,
    from,
    to,
    direction: to > from ? "up" : "down",
  };
}

/**
 * @notice Sentence that states a higher profile count as the watched event.
 */
export function socialCountRiseQuote(change: SocialCountChange): string {
  const delta = change.to - change.from;
  if (change.counter === "following") {
    const accounts = delta === 1 ? "1 new account" : `${delta} new accounts`;
    return `The profile's following count increased from ${change.from} to ${change.to} since this alert was created. That is ${accounts} followed.`;
  }
  const people = delta === 1 ? "1 new follower" : `${delta} new followers`;
  return `The profile's follower count increased from ${change.from} to ${change.to} since this alert was created. That is ${people}.`;
}
