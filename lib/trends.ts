/**
 * @title Worldwide trending alerts
 * @notice Turns Google's daily Trending Now lists into shared suggested alerts.
 * @dev One board for every visitor. Country fetches and model calls are injected in tests.
 */
import { z } from "zod";
import { checkSpecificity } from "@/lib/compiler";
import { completeJson } from "@/lib/inference";
import {
  collectPublicTrends,
  mergeSourceHits,
  balanceTopics,
  type CollectedSources,
  type MergedTopic,
  type SourceHit,
  type TrendSourceRef,
} from "@/lib/trend-sources";
import type { VaguenessResult } from "@/types";

/** @notice How many active trends to keep in each category for one country. */
export const TRENDS_PER_CATEGORY = 2;

/** @notice Model batch size for alert sentences. */
export const TREND_SUGGESTION_BATCH = 20;

/** @notice Topics sent to the model after every list is merged. */
export const TREND_TOPIC_CAP = 60;

/** @notice Shared cache key. One worldwide board. */
export const TREND_BOARD_KEY = "world";

/** @notice How long a board stays current past the morning refresh. */
export const TREND_BOARD_TTL_MS = 26 * 60 * 60 * 1000;

/** @notice Look-back window Google actually honors on the trending page. */
const TRENDING_HOURS = 24;

/** @notice Parallel country fetches. The pages are large, so this stays small. */
const COUNTRY_FETCH_CONCURRENCY = 4;

/** @notice Stop starting model batches before the Vercel function is killed. */
const TREND_REFRESH_BUDGET_MS = 240_000;

/**
 * @notice Countries polled each morning. Order is the country-chip order.
 */
export const TREND_COUNTRIES = [
  { code: "US", name: "United States" },
  { code: "GB", name: "United Kingdom" },
  { code: "CN", name: "China" },
  { code: "IN", name: "India" },
  { code: "JP", name: "Japan" },
  { code: "DE", name: "Germany" },
  { code: "FR", name: "France" },
  { code: "BR", name: "Brazil" },
  { code: "AU", name: "Australia" },
  { code: "KR", name: "South Korea" },
  { code: "MX", name: "Mexico" },
  { code: "NG", name: "Nigeria" },
] as const;

export type TrendCountryCode = (typeof TREND_COUNTRIES)[number]["code"];

/** @notice Section order on the trends page. */
export const TREND_CATEGORY_ORDER = [
  "Politics",
  "Finance",
  "Sports",
  "Technology",
  "Science",
  "Health",
  "Travel",
  "Weather",
  "Law",
  "Entertainment",
] as const;

export type TrendCategory = (typeof TREND_CATEGORY_ORDER)[number];

/** @notice Google Trending Now category id to a PhraseAlert label. */
const GOOGLE_CATEGORY_LABELS: Record<number, TrendCategory> = {
  3: "Finance",
  4: "Entertainment",
  7: "Health",
  10: "Law",
  14: "Politics",
  15: "Science",
  17: "Sports",
  18: "Technology",
  19: "Travel",
  20: "Weather",
};

const CATEGORY_IDS = Object.fromEntries(
  Object.entries(GOOGLE_CATEGORY_LABELS).map(([id, label]) => [
    label,
    Number(id),
  ]),
) as Record<TrendCategory, number>;

const TrendSourceSchema = z.object({
  kind: z.enum(["google", "news", "reddit", "x", "weibo", "baidu", "zhihu"]),
  label: z.string().min(1),
  url: z.string().min(1).optional(),
});

const TrendAlertSchema = z.object({
  query: z.string().min(1),
  suggestion: z.string().min(1),
  category: z.string().min(1),
  countryCode: z.string().min(1),
  countryName: z.string().min(1),
  volume: z.number(),
  heat: z.number().optional(),
  imageUrl: z.string().min(1).optional(),
  sources: z.array(TrendSourceSchema).optional(),
});

const TrendBoardSchema = z.object({
  fetchedAt: z.string().min(1),
  items: z.array(TrendAlertSchema),
  failures: z.array(z.string()).optional(),
});

const SuggestionBatchSchema = z.object({
  alerts: z.array(
    z.object({
      id: z.string(),
      suggestion: z.string(),
      category: z.string().optional(),
    }),
  ),
});

/** @notice One trending search before it becomes an alert sentence. */
export interface RawTrend {
  title: string;
  volume: number;
  active: boolean;
  categoryIds: number[];
  breakdown: string[];
}

/** @notice A search kept for one country and one category. */
export interface PickedTrend {
  query: string;
  category: TrendCategory | null;
  countryCode: string;
  countryName: string;
  volume: number;
  breakdown: string[];
  heat?: number;
  sources?: TrendSourceRef[];
  detail?: string;
  imageUrl?: string;
}

/**
 * @notice A card title. Raw search fragments are replaced with the alert's subject.
 */
export function trendCardTitle(item: Pick<TrendAlert, "query" | "suggestion">): string {
  const query = item.query.trim();
  if (isReadableTitle(query)) return query;
  const fromSuggestion = titleFromSuggestion(item.suggestion);
  return fromSuggestion || query;
}

function isReadableTitle(query: string): boolean {
  if (/[\u3400-\u9fff]/.test(query) && query.length >= 4) return true;
  if (query.length >= 48) return true;
  const words = query.split(/\s+/).filter(Boolean);
  if (words.length >= 6) return true;
  const capitalWords = words.filter((word) => /^[A-Z0-9]/.test(word)).length;
  return words.length >= 3 && capitalWords >= Math.ceil(words.length / 2);
}

function titleFromSuggestion(suggestion: string): string {
  const stripped = suggestion
    .replace(/^Notify me when\s+/i, "")
    .replace(/[.。]+$/g, "")
    .trim();
  const clause = stripped.split(/\s+and\s+(?:the|a|an|both)\s+/i)[0]?.trim() ?? "";
  const words = clause.split(/\s+/).filter(Boolean).slice(0, 12);
  if (words.length < 2) return "";
  const title = words.join(" ");
  return title.charAt(0).toUpperCase() + title.slice(1);
}

/** @notice A cached suggested alert. */
export interface TrendAlert {
  query: string;
  suggestion: string;
  category: string;
  countryCode: string;
  countryName: string;
  volume: number;
  heat?: number;
  imageUrl?: string;
  sources?: TrendSourceRef[];
}

/** @notice The daily board stored for every visitor. */
export interface TrendBoard {
  fetchedAt: string;
  items: TrendAlert[];
  failures?: string[];
}

/** @notice One category section on the page. */
export interface TrendGroup {
  category: string;
  items: TrendAlert[];
}

/** @notice Which slice of the board the page is showing. */
export interface TrendView {
  mode: "category" | "country";
  category: string | null;
  countryCode: string | null;
}

/** @notice TTL store for the single worldwide board. */
export interface TrendBoardStore {
  get(): Promise<{ board: TrendBoard; expiresAt: Date } | null>;
  save(board: TrendBoard, expiresAt: Date): Promise<void>;
}

/** @notice Injected by the cron route and by tests. */
export interface TrendRefreshDeps {
  now?: Date;
  store: TrendBoardStore;
  fetchHtml?: (url: string) => Promise<string>;
  completeJson?: (
    systemPrompt: string,
    userPrompt: string,
    model?: string,
    maxTokens?: number,
  ) => Promise<{ parsed: unknown }>;
  checkSpecificity?: (rawInput: string) => Promise<{
    classification: VaguenessResult["classification"];
    gaps: string[];
  }>;
  /** @notice News, Reddit, X, and Chinese hot lists. Tests inject an empty result. */
  fetchSources?: () => Promise<CollectedSources>;
  /** @notice Manual rerun. The daily cron leaves this unset and skips a board stored today. */
  force?: boolean;
}

/** @notice Outcome of a daily refresh. */
export interface TrendRefreshResult {
  status: "skipped" | "stored" | "unchanged";
  count: number;
  failures: string[];
}

const SUGGEST_SYSTEM = `You write event-watch sentences for trending topics.
Return ONLY valid JSON with this shape:
{ "alerts": [ { "id": "0", "suggestion": "Notify me when ...", "category": "Politics" } ] }

Rules:
- Write one suggestion for each id you can turn into a future event. Omit an id when the topic cannot become one.
- Each suggestion is one real-world outcome a person could later mark yes or no.
- Use the context. Name the people, teams, companies, places, products, and numbers it actually gives.
- Translate a non-English topic into English. Keep the original names.
- Say what to watch for next. Do not stop at a result that has already happened.
- For a match or election, name both sides and watch for the final result. Do not invent the winner.
- When the context is only a short name, expand it into the specific public event that name refers to.
- Do not invent a score, a date, or a winner.
- Write 80 to 340 characters.
- Example: "Notify me when Argentina and Costa Rica finish their football match and the official final score, including the winner and both goal totals, is published."
- Include "category" as one of: Politics, Finance, Sports, Technology, Science, Health, Travel, Weather, Law, Entertainment.
- Use the category hint when it still fits the topic.`;

/**
 * @notice True when both instants fall on the same UTC calendar day.
 */
export function isSameUtcDay(a: Date, b: Date): boolean {
  return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
}

/**
 * @notice Parse a Trending Now HTML page into raw searches.
 * @dev Missing `ds:0` throws. An error payload (`data:[3]`) returns no rows.
 */
export function parseTrendingNowHtml(html: string): RawTrend[] {
  const data = extractDs0(html);
  if (!Array.isArray(data) || !Array.isArray(data[1])) return [];

  const trends: RawTrend[] = [];
  for (const row of data[1]) {
    if (!Array.isArray(row)) continue;
    const title = typeof row[0] === "string" ? row[0].trim() : "";
    if (!title) continue;
    const volume =
      typeof row[6] === "number" && Number.isFinite(row[6]) ? row[6] : 0;
    const breakdown = Array.isArray(row[9])
      ? row[9].filter(
          (query): query is string =>
            typeof query === "string" && query.trim().length > 0,
        )
      : [];
    const categoryIds = Array.isArray(row[10])
      ? row[10].filter((id): id is number => typeof id === "number")
      : [];
    trends.push({
      title,
      volume,
      active: row[4] == null,
      categoryIds,
      breakdown,
    });
  }
  return trends;
}

/**
 * @notice Keep the highest-volume active trends for each mapped category.
 * @dev A search tagged with two mapped categories can appear in both. Ended trends and unmapped categories are dropped.
 */
export function pickTrendsForCountry(
  trends: RawTrend[],
  country: { code: string; name: string },
): PickedTrend[] {
  const active = trends.filter((trend) => trend.active && trend.title.trim());
  const picked: PickedTrend[] = [];

  for (const category of TREND_CATEGORY_ORDER) {
    const categoryId = CATEGORY_IDS[category];
    const ranked = active
      .filter((trend) => trend.categoryIds.includes(categoryId))
      .sort((a, b) => b.volume - a.volume || a.title.localeCompare(b.title));
    const seen = new Set<string>();
    for (const trend of ranked) {
      const key = trend.title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      picked.push({
        query: trend.title,
        category,
        countryCode: country.code,
        countryName: country.name,
        volume: trend.volume,
        breakdown: trend.breakdown,
      });
      if (seen.size >= TRENDS_PER_CATEGORY) break;
    }
  }

  return picked;
}

/**
 * @notice Categories that have at least one alert, in page order.
 */
export function trendCategories(items: TrendAlert[]): string[] {
  const present = new Set(items.map((item) => item.category));
  return TREND_CATEGORY_ORDER.filter((category) => present.has(category));
}

/**
 * @notice Countries that have at least one alert, in chip order.
 */
export function trendCountries(
  items: TrendAlert[],
): Array<{ code: string; name: string }> {
  const names = new Map(
    items.map((item) => [item.countryCode, item.countryName]),
  );
  return TREND_COUNTRIES.filter((country) => names.has(country.code)).map(
    (country) => ({
      code: country.code,
      name: names.get(country.code) ?? country.name,
    }),
  );
}

/**
 * @notice Resolve the query string to a category or country slice.
 * @dev An unknown category shows every category. An unknown country falls back to the first country that has alerts.
 */
export function resolveTrendView(
  items: TrendAlert[],
  params: { view?: string; category?: string; country?: string },
): TrendView {
  if (params.view === "country") {
    const available = trendCountries(items);
    const requested = params.country?.trim().toUpperCase();
    const match = available.find((country) => country.code === requested);
    return {
      mode: "country",
      category: null,
      countryCode: match?.code ?? available[0]?.code ?? null,
    };
  }

  const requested = params.category?.trim();
  const category = trendCategories(items).find(
    (label) => label.toLowerCase() === requested?.toLowerCase(),
  );
  return {
    mode: "category",
    category: category ?? null,
    countryCode: null,
  };
}

/**
 * @notice Group the visible alerts. Country view still splits by category.
 */
export function visibleTrendGroups(
  items: TrendAlert[],
  view: TrendView,
): TrendGroup[] {
  const filtered = items.filter((item) => {
    if (view.countryCode && item.countryCode !== view.countryCode) return false;
    if (view.category && item.category !== view.category) return false;
    return true;
  });

  return trendCategories(filtered).map((category) => ({
    category,
    items: filtered
      .filter((item) => item.category === category)
      .sort(
        (a, b) =>
          (b.heat ?? b.volume) - (a.heat ?? a.volume) ||
          a.countryName.localeCompare(b.countryName) ||
          a.query.localeCompare(b.query),
      ),
  }));
}

/**
 * @notice Ask the model for one future-event sentence per picked trend.
 * @dev A failed batch drops only that batch. Invalid or vague sentences are dropped.
 */
export async function suggestTrendAlerts(
  trends: PickedTrend[],
  deps: Pick<TrendRefreshDeps, "completeJson" | "checkSpecificity"> & {
    deadlineAt?: number;
  } = {},
): Promise<TrendAlert[]> {
  const complete = deps.completeJson ?? completeJson;
  const verifySpecificity = deps.checkSpecificity ?? checkSpecificity;
  const indexed = trends.map((trend, index) => ({ trend, id: String(index) }));
  const alerts: TrendAlert[] = [];

  for (const batch of chunks(indexed, TREND_SUGGESTION_BATCH)) {
    if (deps.deadlineAt != null && Date.now() >= deps.deadlineAt) break;
    try {
      const { parsed } = await complete(
        SUGGEST_SYSTEM,
        batchPrompt(batch),
        undefined,
        2048,
      );
      const body = SuggestionBatchSchema.parse(parsed);
      const byId = new Map(batch.map((entry) => [entry.id, entry.trend]));
      const drafted: TrendAlert[] = [];
      for (const row of body.alerts) {
        const trend = byId.get(row.id);
        const suggestion = cleanSuggestion(row.suggestion);
        const category = resolveTrendCategory(row.category) ?? trend?.category;
        if (!trend || !suggestion || !category) continue;
        drafted.push({
          query: trend.query,
          suggestion,
          category,
          countryCode: trend.countryCode,
          countryName: trend.countryName,
          volume: trend.volume,
          ...(trend.heat != null ? { heat: trend.heat } : {}),
          ...(trend.imageUrl ? { imageUrl: trend.imageUrl } : {}),
          ...(trend.sources && trend.sources.length > 0
            ? { sources: trend.sources }
            : {}),
        });
      }
      const kept = await keepSpecificTrendAlerts(drafted, verifySpecificity);
      alerts.push(...kept);
    } catch (err) {
      console.warn("[trends] suggestion batch failed", err);
    }
  }

  return alerts;
}

/**
 * @notice Rebuild today's board. Same-day runs and empty results leave the stored board alone.
 */
export async function refreshTrendBoard(
  deps: TrendRefreshDeps,
): Promise<TrendRefreshResult> {
  const now = deps.now ?? new Date();
  const existing = await deps.store.get();
  if (
    !deps.force &&
    existing &&
    isSameUtcDay(new Date(existing.board.fetchedAt), now)
  ) {
    return {
      status: "skipped",
      count: existing.board.items.length,
      failures: [],
    };
  }

  const failures: string[] = [];
  const hits: SourceHit[] = [];
  const fetchHtml = deps.fetchHtml ?? fetchTrendingHtml;
  const fetched = await mapPool(
    [...TREND_COUNTRIES],
    COUNTRY_FETCH_CONCURRENCY,
    async (country) => {
      try {
        const html = await fetchHtml(trendingUrl(country.code));
        return {
          country,
          trends: parseTrendingNowHtml(html),
          failed: false,
        };
      } catch (err) {
        console.warn(`[trends] ${country.code} fetch failed`, err);
        return { country, trends: [] as RawTrend[], failed: true };
      }
    },
  );
  for (const result of fetched) {
    if (result.failed) {
      failures.push(result.country.code);
      continue;
    }
    hits.push(
      ...googlePicksToHits(
        pickTrendsForCountry(result.trends, result.country),
        trendingUrl(result.country.code),
      ),
    );
  }

  const collect = deps.fetchSources ?? collectPublicTrends;
  try {
    const extra = await collect();
    hits.push(...extra.trends);
    failures.push(...extra.failures);
  } catch (err) {
    console.warn("[trends] source fetch failed", err);
    failures.push("sources");
  }

  const picked = capMergedTopics(mergeSourceHits(hits));
  const items = await suggestTrendAlerts(picked, {
    ...deps,
    deadlineAt: Date.now() + TREND_REFRESH_BUDGET_MS,
  });
  if (items.length === 0) {
    return {
      status: "unchanged",
      count: existing?.board.items.length ?? 0,
      failures,
    };
  }

  const board: TrendBoard = {
    fetchedAt: now.toISOString(),
    items,
    failures,
  };
  await deps.store.save(board, new Date(now.getTime() + TREND_BOARD_TTL_MS));
  return { status: "stored", count: items.length, failures };
}

/**
 * @notice Parse a stored payload. Invalid JSON becomes null.
 */
export function parseTrendBoard(value: unknown): TrendBoard | null {
  const parsed = TrendBoardSchema.safeParse(value);
  if (!parsed.success || parsed.data.items.length === 0) return null;
  return parsed.data;
}

function trendingUrl(countryCode: string): string {
  const params = new URLSearchParams({
    geo: countryCode,
    hl: "en-US",
    hours: String(TRENDING_HOURS),
  });
  return `https://trends.google.com/trending?${params.toString()}`;
}

async function fetchTrendingHtml(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: {
      Accept: "text/html",
      "User-Agent":
        "Mozilla/5.0 (compatible; PhraseAlert/1.0; +https://phrasealert.com)",
    },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Google Trends returned ${response.status}`);
  }
  return response.text();
}

function extractDs0(html: string): unknown {
  const keyAt = html.indexOf("key: 'ds:0'");
  if (keyAt < 0) {
    throw new Error("Google Trends page did not include trending data");
  }
  const dataAt = html.indexOf("data:", keyAt);
  const start = dataAt < 0 ? -1 : html.indexOf("[", dataAt);
  if (start < 0) {
    throw new Error("Google Trends page did not include trending data");
  }

  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        return JSON.parse(html.slice(start, i + 1)) as unknown;
      }
    }
  }
  throw new Error("Google Trends page did not include trending data");
}

function batchPrompt(batch: Array<{ trend: PickedTrend; id: string }>): string {
  const lines = batch
    .map(({ trend, id }) => {
      const related = trend.breakdown
        .filter((query) => query.toLowerCase() !== trend.query.toLowerCase())
        .slice(0, 5);
      return [
        `- id: ${id}`,
        `  country: ${trend.countryName}`,
        trend.category ? `  category: ${trend.category}` : "",
        trend.sources && trend.sources.length > 0
          ? `  sources: ${trend.sources.map((source) => source.label).join(", ")}`
          : "",
        `  search: ${trend.query}`,
        trend.detail ? `  context: ${trend.detail}` : "",
        related.length > 0 ? `  related: ${related.join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");
  return `Write a suggested alert for each trending search:\n${lines}`;
}

async function keepSpecificTrendAlerts(
  drafted: TrendAlert[],
  verifySpecificity: (rawInput: string) => Promise<{
    classification: VaguenessResult["classification"];
    gaps: string[];
  }>,
): Promise<TrendAlert[]> {
  const checks = await Promise.all(
    drafted.map(async (alert) => {
      try {
        const result = await verifySpecificity(alert.suggestion);
        return result.classification === "CLEAR" ? alert : null;
      } catch (err) {
        console.warn("[trends] specificity check failed", err);
        return null;
      }
    }),
  );
  return checks.filter((alert): alert is TrendAlert => alert !== null);
}

function cleanSuggestion(value: string): string | null {
  const trimmed = value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["']+|["']+$/g, "");
  if (trimmed.length < 80 || trimmed.length > 360) return null;
  return trimmed;
}

async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index] as T);
    }
  }
  const workers = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return results;
}

function googlePicksToHits(picks: PickedTrend[], url: string): SourceHit[] {
  const best = new Map<string, PickedTrend>();
  for (const pick of picks) {
    const key = pick.query.toLowerCase();
    const prev = best.get(key);
    if (!prev || pick.volume > prev.volume) best.set(key, pick);
  }
  const ranked = [...best.values()].sort(
    (a, b) => b.volume - a.volume || a.query.localeCompare(b.query),
  );
  return ranked.map((pick, index) => ({
    title: pick.query,
    kind: "google",
    label: "Google",
    url,
    rank: index + 1,
    countryCode: pick.countryCode,
    countryName: pick.countryName,
    category: pick.category ?? undefined,
    volume: pick.volume,
    breakdown: pick.breakdown,
  }));
}

function capMergedTopics(topics: MergedTopic[]): PickedTrend[] {
  return balanceTopics(topics, TREND_TOPIC_CAP).map((topic) => ({
    query: topic.query,
    category: resolveTrendCategory(topic.category) ?? guessTrendCategory(topic.query),
    countryCode: topic.countryCode,
    countryName: topic.countryName,
    volume: topic.volume,
    breakdown: topic.breakdown,
    heat: topic.heat,
    sources: topic.sources,
    ...(topic.detail ? { detail: topic.detail } : {}),
    ...(topic.imageUrl ? { imageUrl: topic.imageUrl } : {}),
  }));
}

function resolveTrendCategory(value: string | null | undefined): TrendCategory | null {
  if (!value) return null;
  return (
    TREND_CATEGORY_ORDER.find(
      (category) => category.toLowerCase() === value.trim().toLowerCase(),
    ) ?? null
  );
}

function guessTrendCategory(title: string): TrendCategory | null {
  const hints: Array<[TrendCategory, RegExp]> = [
    ["Sports", /\b(nfl|nba|mlb|nhl|fifa|olympic|premier league|world cup|grand prix)\b/i],
    ["Finance", /\b(stock|shares|bitcoin|nasdaq|fed\b|interest rate|ipo|wall street)\b/i],
    ["Politics", /\b(election|senate|president|parliament|minister|congress|vote)\b/i],
    ["Weather", /\b(hurricane|typhoon|wildfire|earthquake|flood|storm|cyclone)\b/i],
    ["Health", /\b(vaccine|hospital|outbreak|virus|fda|who\b)\b/i],
    ["Technology", /\b(ai\b|apple|google|microsoft|openai|chip|iphone|android)\b/i],
    ["Science", /\b(nasa|spacex|rocket|telescope|climate)\b/i],
    ["Law", /\b(court|lawsuit|verdict|indictment|supreme court)\b/i],
    ["Travel", /\b(airline|airport|flight|visa|cruise)\b/i],
    ["Entertainment", /\b(oscar|album|movie|film|netflix|concert|celebrity)\b/i],
  ];
  return hints.find(([, pattern]) => pattern.test(title))?.[0] ?? null;
}

function chunks<T>(items: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}
