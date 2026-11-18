/**
 * @title Public trend lists
 * @notice Reads news, Reddit, X, and Chinese hot lists into one shared shape.
 * @dev Called only from the daily board refresh. A failed list is skipped.
 */
/** @notice Platforms that can appear on a trending card. */
export const TREND_SOURCE_KINDS = [
  "google",
  "news",
  "reddit",
  "x",
  "weibo",
  "baidu",
  "zhihu",
] as const;

export type TrendSourceKind = (typeof TREND_SOURCE_KINDS)[number];

/** @notice One list a topic was seen on. */
export interface TrendSourceRef {
  kind: TrendSourceKind;
  label: string;
  url?: string;
}

/** @notice One row from a public list, before topics are merged. */
export interface SourceHit {
  title: string;
  kind: TrendSourceKind;
  label: string;
  url?: string;
  rank: number;
  countryCode: string;
  countryName: string;
  category?: string;
  volume?: number;
  breakdown?: string[];
  detail?: string;
  imageUrl?: string;
}

/** @notice A topic after lists that mention it have been folded together. */
export interface MergedTopic {
  query: string;
  category: string | null;
  countryCode: string;
  countryName: string;
  volume: number;
  heat: number;
  breakdown: string[];
  sources: TrendSourceRef[];
  detail?: string;
  imageUrl?: string;
}

/** @notice Lists collected beside Google Trends. */
export interface CollectedSources {
  trends: SourceHit[];
  failures: string[];
}

const FETCH_TIMEOUT_MS = 12_000;
const PER_SOURCE_CAP = 15;
const USER_AGENT =
  "Mozilla/5.0 (compatible; PhraseAlert/1.0; +https://phrasealert.com)";
const BROWSER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/**
 * @notice Fold the same topic from several lists into one row.
 * @dev Heat is the best rank on any list, plus a bonus for each extra platform.
 */
export function mergeSourceHits(hits: SourceHit[]): MergedTopic[] {
  const groups = new Map<string, SourceHit[]>();
  for (const hit of hits) {
    const key = normalizeTopic(hit.title);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(hit);
    else groups.set(key, [hit]);
  }

  const merged: MergedTopic[] = [];
  for (const group of groups.values()) {
    const ranked = [...group].sort(
      (a, b) => a.rank - b.rank || a.title.localeCompare(b.title),
    );
    const lead = ranked[0];
    if (!lead) continue;
    const sources = uniqueSources(ranked);
    const countries = uniqueCountries(ranked);
    const country = countries.length === 1 ? countries[0]! : worldwide();
    const category =
      ranked.find((hit) => hit.category)?.category ?? null;
    const volume = ranked.reduce(
      (max, hit) => Math.max(max, hit.volume ?? 0),
      0,
    );
    const bestRank = ranked.reduce(
      (best, hit) => Math.max(best, rankHeat(hit.rank)),
      0,
    );
    const detail = ranked
      .map((hit) => hit.detail?.trim() ?? "")
      .filter((text) => text.length > 0)
      .sort((a, b) => b.length - a.length)[0];
    const imageUrl = ranked.find((hit) => hit.imageUrl)?.imageUrl;
    merged.push({
      query: lead.title.trim(),
      category,
      countryCode: country.code,
      countryName: country.name,
      volume,
      heat: bestRank + (sources.length - 1) * 35,
      breakdown: lead.breakdown ?? [],
      sources,
      ...(detail ? { detail } : {}),
      ...(imageUrl ? { imageUrl } : {}),
    });
  }

  return merged.sort(
    (a, b) => b.heat - a.heat || a.query.localeCompare(b.query),
  );
}

/**
 * @notice Interleave platforms so one list cannot fill the whole board.
 * @dev Topics must already be sorted by heat. The first source on a topic is its bucket.
 */
export function balanceTopics(topics: MergedTopic[], cap: number): MergedTopic[] {
  const buckets = new Map<TrendSourceKind, MergedTopic[]>();
  for (const topic of topics) {
    const primary = topic.sources[0]?.kind ?? "google";
    const bucket = buckets.get(primary);
    if (bucket) bucket.push(topic);
    else buckets.set(primary, [topic]);
  }
  const keys = TREND_SOURCE_KINDS.filter((kind) => buckets.has(kind));
  const picked: MergedTopic[] = [];
  while (picked.length < cap) {
    let added = false;
    for (const key of keys) {
      const next = buckets.get(key)?.shift();
      if (!next) continue;
      picked.push(next);
      added = true;
      if (picked.length >= cap) break;
    }
    if (!added) break;
  }
  return picked;
}

/**
 * @notice Parse a Google News RSS document into headlines.
 */
export function parseNewsRss(
  xml: string,
): Array<{ title: string; url: string; detail?: string; imageUrl?: string }> {
  const items: Array<{
    title: string;
    url: string;
    detail?: string;
    imageUrl?: string;
  }> = [];
  for (const block of xml.split(/<item\b/i).slice(1)) {
    const rawTitle = decodeXml(readTag(block, "title"));
    const title = cleanNewsTitle(rawTitle);
    const url = decodeXml(readTag(block, "link"));
    if (!title) continue;
    const publisher = newsPublisher(rawTitle);
    const imageUrl = imageFromHtml(decodeXml(readTag(block, "description")));
    items.push({
      title,
      url,
      ...(publisher ? { detail: publisher } : {}),
      ...(imageUrl ? { imageUrl } : {}),
    });
  }
  return items;
}

/**
 * @notice Parse recent Reddit posts from an Arctic Shift search payload.
 * @dev Reddit's own hot JSON returns 403 from this host. The archive is the fallback.
 */
export function parseRedditArchive(
  payload: unknown,
): Array<{
  title: string;
  score: number;
  url: string;
  imageUrl?: string;
  createdAt: number;
}> {
  const rows = asRecord(payload).data;
  if (!Array.isArray(rows)) return [];
  const posts: Array<{
    title: string;
    score: number;
    url: string;
    imageUrl?: string;
    createdAt: number;
  }> = [];
  for (const row of rows) {
    const record = asRecord(row);
    if (record.stickied === true || record.removed_by_category) continue;
    const title = typeof record.title === "string" ? record.title.trim() : "";
    if (!title) continue;
    const permalink = typeof record.permalink === "string" ? record.permalink : "";
    const imageUrl = redditImage(record);
    posts.push({
      title,
      score: typeof record.score === "number" ? record.score : 0,
      url: permalink
        ? permalink.startsWith("http")
          ? permalink
          : `https://www.reddit.com${permalink}`
        : "",
      createdAt: typeof record.created_utc === "number" ? record.created_utc : 0,
      ...(imageUrl ? { imageUrl } : {}),
    });
  }
  return posts;
}
export function parseRedditListing(
  payload: unknown,
): Array<{ title: string; score: number; url: string }> {
  const children = asRecord(asRecord(payload).data).children;
  if (!Array.isArray(children)) return [];
  const posts: Array<{ title: string; score: number; url: string }> = [];
  for (const child of children) {
    const data = asRecord(asRecord(child).data);
    if (data.stickied === true) continue;
    const title = typeof data.title === "string" ? data.title.trim() : "";
    if (!title) continue;
    const score = typeof data.score === "number" ? data.score : 0;
    const permalink = typeof data.permalink === "string" ? data.permalink : "";
    posts.push({
      title,
      score,
      url: permalink ? `https://www.reddit.com${permalink}` : "",
    });
  }
  return posts;
}

/**
 * @notice Parse an X trends payload. Accepts the v2 trend_name list and a nested trends array.
 */
export function parseXTrends(
  payload: unknown,
): Array<{ title: string; volume: number }> {
  const data = asRecord(payload).data;
  const rows = Array.isArray(data) ? data : [payload];
  const trends: Array<{ title: string; volume: number }> = [];
  for (const row of rows) {
    collectXRow(row, trends);
  }
  return trends;
}

/**
 * @notice Parse the Weibo hot-search sidebar payload.
 */
export function parseWeiboHot(
  payload: unknown,
): Array<{ title: string; volume: number }> {
  const data = asRecord(asRecord(payload).data);
  const rows = Array.isArray(data.realtime) ? data.realtime : [];
  return titledRows(rows, ["word", "note"], ["num", "raw_hot"]);
}

/**
 * @notice Parse the Baidu realtime hot board.
 */
export function parseBaiduHot(
  payload: unknown,
): Array<{ title: string; url: string; detail?: string; imageUrl?: string }> {
  const cards = asRecord(asRecord(payload).data).cards;
  if (!Array.isArray(cards)) return [];
  const items: Array<{
    title: string;
    url: string;
    detail?: string;
    imageUrl?: string;
  }> = [];
  for (const card of cards) {
    const content = asRecord(card).content;
    if (!Array.isArray(content)) continue;
    for (const row of content) {
      const record = asRecord(row);
      const title = firstString(record, ["word", "query"]);
      if (!title) continue;
      const detail = firstString(record, ["desc"]);
      const imageUrl = httpUrl(firstString(record, ["img", "image"]) ?? undefined);
      items.push({
        title,
        url: firstString(record, ["url", "appUrl"]) ?? "",
        ...(detail ? { detail } : {}),
        ...(imageUrl ? { imageUrl } : {}),
      });
    }
  }
  return items;
}

/**
 * @notice Parse the Zhihu total hot list.
 */
export function parseZhihuHot(
  payload: unknown,
): Array<{ title: string; url: string; detail?: string; imageUrl?: string }> {
  const rows = asRecord(payload).data;
  if (!Array.isArray(rows)) return [];
  const items: Array<{
    title: string;
    url: string;
    detail?: string;
    imageUrl?: string;
  }> = [];
  for (const row of rows) {
    const target = asRecord(asRecord(row).target);
    const titleArea = asRecord(target.title_area);
    const title = firstString(target, ["title"]) ?? firstString(titleArea, ["text"]);
    if (!title) continue;
    const link = asRecord(target.link);
    const id = target.id;
    const url =
      firstString(target, ["url"]) ??
      firstString(link, ["url"]) ??
      (typeof id === "number" || typeof id === "string"
        ? `https://www.zhihu.com/question/${id}`
        : "");
    const detail = firstString(asRecord(target.excerpt_area), ["text"]);
    const imageUrl = httpUrl(
      firstString(asRecord(target.image_area), ["url"]) ?? undefined,
    );
    items.push({
      title,
      url,
      ...(detail ? { detail } : {}),
      ...(imageUrl ? { imageUrl } : {}),
    });
  }
  return items;
}

/**
 * @notice Fetch every non-Google list used by the daily board.
 */
export async function collectPublicTrends(): Promise<CollectedSources> {
  const jobs: Array<{ id: string; run: () => Promise<SourceHit[]> }> = [
    { id: "news", run: fetchNews },
    { id: "reddit", run: fetchReddit },
    { id: "x", run: fetchX },
    { id: "weibo", run: fetchWeibo },
    { id: "baidu", run: fetchBaidu },
    { id: "zhihu", run: fetchZhihu },
  ];
  const settled = await Promise.all(
    jobs.map(async (job) => {
      try {
        return { id: job.id, trends: await job.run(), failed: false };
      } catch (err) {
        console.warn(`[trends] ${job.id} fetch failed`, err);
        return { id: job.id, trends: [] as SourceHit[], failed: true };
      }
    }),
  );
  const trends: SourceHit[] = [];
  const failures: string[] = [];
  for (const result of settled) {
    if (result.failed || result.trends.length === 0) {
      failures.push(result.id);
      continue;
    }
    trends.push(...result.trends);
  }
  return { trends, failures };
}

async function fetchNews(): Promise<SourceHit[]> {
  const feeds = [
    {
      url: "https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en",
      countryCode: "US",
      countryName: "United States",
    },
    {
      url: "https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-US&gl=US&ceid=US:en",
      countryCode: "WW",
      countryName: "Worldwide",
    },
  ];
  const hits: SourceHit[] = [];
  let any = false;
  for (const feed of feeds) {
    try {
      const xml = await fetchText(feed.url);
      const items = parseNewsRss(xml).slice(0, 10);
      if (items.length === 0) continue;
      any = true;
      items.forEach((item, index) => {
        hits.push({
          title: item.title,
          kind: "news",
          label: "News",
          url: item.url || undefined,
          rank: index + 1,
          countryCode: feed.countryCode,
          countryName: feed.countryName,
          ...(item.detail ? { detail: item.detail } : {}),
          ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
        });
      });
    } catch (err) {
      console.warn("[trends] news feed failed", err);
    }
  }
  if (!any) throw new Error("Google News returned no headlines");
  await attachPageImages(hits.filter((hit) => !hit.imageUrl).slice(0, 8));
  return hits;
}

async function fetchReddit(): Promise<SourceHit[]> {
  const names = ["worldnews", "news", "politics"];
  const posts: Array<{
    title: string;
    score: number;
    url: string;
    imageUrl?: string;
    createdAt: number;
  }> = [];
  for (const name of names) {
    const json = await fetchJson(
      `https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=${name}&limit=80`,
    );
    posts.push(...parseRedditArchive(json));
  }
  const cutoff = Date.now() / 1000 - 36 * 60 * 60;
  const recent = posts.filter((post) => post.createdAt >= cutoff);
  const pool = recent.length >= 5 ? recent : posts;
  const seen = new Set<string>();
  const unique = pool
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .filter((post) => {
      const key = normalizeTopic(post.title);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, PER_SOURCE_CAP);
  if (unique.length === 0) throw new Error("Reddit returned no posts");
  return unique.map((post, index) => ({
    title: post.title,
    kind: "reddit" as const,
    label: "Reddit",
    url: post.url || undefined,
    rank: index + 1,
    countryCode: "WW",
    countryName: "Worldwide",
    volume: post.score,
    ...(post.imageUrl ? { imageUrl: post.imageUrl } : {}),
  }));
}

async function fetchX(): Promise<SourceHit[]> {
  const token = process.env.TWITTER_BEARER_TOKEN;
  if (!token) throw new Error("TWITTER_BEARER_TOKEN is not configured");
  const places = [
    { id: "1", countryCode: "WW", countryName: "Worldwide" },
    { id: "23424977", countryCode: "US", countryName: "United States" },
    { id: "23424975", countryCode: "GB", countryName: "United Kingdom" },
  ];
  const hits: SourceHit[] = [];
  for (const place of places) {
    try {
      const payload = await fetchJson(
        `https://api.twitter.com/2/trends/by/woeid/${place.id}`,
        { Authorization: `Bearer ${token}` },
      );
      const trends = parseXTrends(payload).slice(0, 10);
      trends.forEach((trend, index) => {
        const title = trend.title.replace(/^#+/, "").trim();
        if (!title) return;
        hits.push({
          title,
          kind: "x",
          label: "X",
          url: `https://x.com/search?q=${encodeURIComponent(title)}`,
          rank: index + 1,
          countryCode: place.countryCode,
          countryName: place.countryName,
          volume: trend.volume,
        });
      });
    } catch (err) {
      console.warn(`[trends] x ${place.countryCode} fetch failed`, err);
    }
  }
  if (hits.length === 0) throw new Error("X returned no trends");
  return hits;
}

async function fetchWeibo(): Promise<SourceHit[]> {
  const payload = await fetchJson("https://weibo.com/ajax/side/hotSearch", {
    Referer: "https://weibo.com",
  });
  const trends = parseWeiboHot(payload).slice(0, PER_SOURCE_CAP);
  if (trends.length === 0) throw new Error("Weibo returned no trends");
  return trends.map((trend, index) => ({
    title: trend.title,
    kind: "weibo" as const,
    label: "Weibo",
    url: `https://s.weibo.com/weibo?q=${encodeURIComponent(trend.title)}`,
    rank: index + 1,
    countryCode: "CN",
    countryName: "China",
    volume: trend.volume,
  }));
}

async function fetchBaidu(): Promise<SourceHit[]> {
  const payload = await fetchJson(
    "https://top.baidu.com/api/board?platform=pc&tab=realtime",
  );
  const trends = parseBaiduHot(payload).slice(0, PER_SOURCE_CAP);
  if (trends.length === 0) throw new Error("Baidu returned no trends");
  return trends.map((trend, index) => ({
    title: trend.title,
    kind: "baidu" as const,
    label: "Baidu",
    url: trend.url || undefined,
    rank: index + 1,
    countryCode: "CN",
    countryName: "China",
    ...(trend.detail ? { detail: trend.detail } : {}),
    ...(trend.imageUrl ? { imageUrl: trend.imageUrl } : {}),
  }));
}

async function fetchZhihu(): Promise<SourceHit[]> {
  const payload = await fetchJson(
    "https://www.zhihu.com/api/v3/feed/topstory/hot-list-web?limit=30",
    {
      Referer: "https://www.zhihu.com/hot",
      "User-Agent": BROWSER_AGENT,
    },
  );
  const trends = parseZhihuHot(payload).slice(0, PER_SOURCE_CAP);
  if (trends.length === 0) throw new Error("Zhihu returned no trends");
  return trends.map((trend, index) => ({
    title: trend.title,
    kind: "zhihu" as const,
    label: "Zhihu",
    url: trend.url || undefined,
    rank: index + 1,
    countryCode: "CN",
    countryName: "China",
    ...(trend.detail ? { detail: trend.detail } : {}),
    ...(trend.imageUrl ? { imageUrl: trend.imageUrl } : {}),
  }));
}

function collectXRow(
  row: unknown,
  trends: Array<{ title: string; volume: number }>,
): void {
  const record = asRecord(row);
  const nested = record.trends;
  if (Array.isArray(nested)) {
    for (const item of nested) collectXRow(item, trends);
  }
  const title = firstString(record, ["trend_name", "name", "title"]);
  if (!title) return;
  trends.push({
    title,
    volume: firstNumber(record, ["tweet_count", "tweet_volume", "volume"]),
  });
}

function titledRows(
  rows: unknown[],
  titleKeys: string[],
  volumeKeys: string[],
): Array<{ title: string; volume: number }> {
  const items: Array<{ title: string; volume: number }> = [];
  for (const row of rows) {
    const record = asRecord(row);
    const title = firstString(record, titleKeys);
    if (!title) continue;
    items.push({ title, volume: firstNumber(record, volumeKeys) });
  }
  return items;
}

function uniqueSources(hits: SourceHit[]): TrendSourceRef[] {
  const seen = new Set<TrendSourceKind>();
  const sources: TrendSourceRef[] = [];
  for (const hit of hits) {
    if (seen.has(hit.kind)) continue;
    seen.add(hit.kind);
    sources.push({
      kind: hit.kind,
      label: hit.label,
      ...(hit.url ? { url: hit.url } : {}),
    });
  }
  return sources;
}

function uniqueCountries(
  hits: SourceHit[],
): Array<{ code: string; name: string }> {
  const seen = new Map<string, string>();
  for (const hit of hits) {
    if (hit.countryCode === "WW") continue;
    if (!seen.has(hit.countryCode)) seen.set(hit.countryCode, hit.countryName);
  }
  if (seen.size === 0) return [worldwide()];
  return [...seen.entries()].map(([code, name]) => ({ code, name }));
}

function worldwide(): { code: string; name: string } {
  return { code: "WW", name: "Worldwide" };
}

function rankHeat(rank: number): number {
  const place = Number.isFinite(rank) && rank > 0 ? rank : PER_SOURCE_CAP;
  return Math.max(8, 100 - (place - 1) * 4);
}

export function normalizeTopic(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanNewsTitle(title: string): string {
  const publisher = newsPublisher(title);
  if (!publisher) return title.trim();
  const parts = title.split(/\s+-\s+/);
  return parts.slice(0, -1).join(" - ").trim();
}

function newsPublisher(title: string): string | null {
  const parts = title.split(/\s+-\s+/);
  if (parts.length < 2) return null;
  const publisher = parts[parts.length - 1]?.trim() ?? "";
  if (!publisher || publisher.length > 40) return null;
  return publisher;
}

/**
 * @notice Read an Open Graph image, or the first image, from an HTML fragment.
 */
export function ogImageFromHtml(html: string): string | null {
  const patterns = [
    /<meta[^>]+property=["']og:image(?::url)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::url)?["']/i,
    /<img[^>]+src=["'](https?:[^"']+)["']/i,
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    const url = httpUrl(match?.[1] ? decodeXml(match[1]) : undefined);
    if (url) return url;
  }
  return null;
}

function imageFromHtml(html: string): string | undefined {
  return ogImageFromHtml(html) ?? undefined;
}

function httpUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function redditImage(record: Record<string, unknown>): string | undefined {
  const images = asRecord(record.preview).images;
  if (Array.isArray(images) && images.length > 0) {
    const source = asRecord(asRecord(images[0]).source);
    const raw = typeof source.url === "string" ? source.url.replace(/&amp;/g, "&") : "";
    const url = httpUrl(raw);
    if (url) return url;
  }
  const thumb = typeof record.thumbnail === "string" ? record.thumbnail : "";
  return httpUrl(thumb);
}

async function attachPageImages(hits: SourceHit[]): Promise<void> {
  let next = 0;
  async function worker() {
    while (next < hits.length) {
      const hit = hits[next];
      next += 1;
      if (!hit?.url) continue;
      try {
        const html = await fetchText(hit.url, { "User-Agent": BROWSER_AGENT });
        const image = ogImageFromHtml(html);
        if (image) hit.imageUrl = image;
      } catch (err) {
        console.warn("[trends] story image failed", err);
      }
    }
  }
  const workers = Math.min(4, hits.length);
  if (workers === 0) return;
  await Promise.all(Array.from({ length: workers }, () => worker()));
}

function readTag(block: string, tag: string): string {
  const cdata = block.match(
    new RegExp(`<${tag}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>`, "i"),
  );
  if (cdata?.[1]) return cdata[1].trim();
  const plain = block.match(
    new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"),
  );
  return plain?.[1]?.replace(/<[^>]+>/g, "").trim() ?? "";
}

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function firstString(
  record: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function firstNumber(record: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return 0;
}

async function fetchText(
  url: string,
  headers: Record<string, string> = {},
): Promise<string> {
  const response = await fetch(url, {
    headers: { Accept: "text/html, application/xml, */*", "User-Agent": USER_AGENT, ...headers },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response.text();
}

async function fetchJson(
  url: string,
  headers: Record<string, string> = {},
): Promise<unknown> {
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
      ...headers,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response.json() as Promise<unknown>;
}
