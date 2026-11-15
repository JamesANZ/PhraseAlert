/**
 * @title Worldwide trending alerts
 * @notice Turns Google's daily Trending Now lists into shared suggested alerts.
 * @dev One board for every visitor. Country fetches and model calls are injected in tests.
 */
import { z } from "zod";
import { checkSpecificity } from "@/lib/compiler";
import { completeJson } from "@/lib/inference";
import type { VaguenessResult } from "@/types";

/** @notice How many active trends to keep in each category for one country. */
export const TRENDS_PER_CATEGORY = 2;

/** @notice Model batch size for alert sentences. */
export const TREND_SUGGESTION_BATCH = 20;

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

const TrendAlertSchema = z.object({
  query: z.string().min(1),
  suggestion: z.string().min(1),
  category: z.string().min(1),
  countryCode: z.string().min(1),
  countryName: z.string().min(1),
  volume: z.number(),
});

const TrendBoardSchema = z.object({
  fetchedAt: z.string().min(1),
  items: z.array(TrendAlertSchema),
});

const SuggestionBatchSchema = z.object({
  alerts: z.array(
    z.object({
      id: z.string(),
      suggestion: z.string(),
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
  category: TrendCategory;
  countryCode: string;
  countryName: string;
  volume: number;
  breakdown: string[];
}

/** @notice A cached suggested alert. */
export interface TrendAlert {
  query: string;
  suggestion: string;
  category: string;
  countryCode: string;
  countryName: string;
  volume: number;
}

/** @notice The daily board stored for every visitor. */
export interface TrendBoard {
  fetchedAt: string;
  items: TrendAlert[];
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
}

/** @notice Outcome of a daily refresh. */
export interface TrendRefreshResult {
  status: "skipped" | "stored" | "unchanged";
  count: number;
  failures: string[];
}

const SUGGEST_SYSTEM = `You write event-watch sentences for trending searches.
Return ONLY valid JSON with this shape:
{ "alerts": [ { "id": "0", "suggestion": "Notify me when ..." } ] }

Rules:
- Write one suggestion for each id you can turn into a future event. Omit an id when the search cannot become one.
- Each suggestion describes one real-world event a human could mark yes/no after the fact.
- Include the facts that make it specific: who, where, what threshold, or which product.
- Write in English.
- Name the country in the sentence when the event is local to that country.
- Write what to watch for next. Do not summarize a result that has already happened.
- Keep each sentence between 12 and 280 characters.`;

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
          b.volume - a.volume ||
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
        if (!trend || !suggestion) continue;
        drafted.push({
          query: trend.query,
          suggestion,
          category: trend.category,
          countryCode: trend.countryCode,
          countryName: trend.countryName,
          volume: trend.volume,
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
  if (existing && isSameUtcDay(new Date(existing.board.fetchedAt), now)) {
    return {
      status: "skipped",
      count: existing.board.items.length,
      failures: [],
    };
  }

  const failures: string[] = [];
  const picked: PickedTrend[] = [];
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
    picked.push(...pickTrendsForCountry(result.trends, result.country));
  }

  const items = await suggestTrendAlerts(picked, {
    ...deps,
    deadlineAt: now.getTime() + TREND_REFRESH_BUDGET_MS,
  });
  if (items.length === 0) {
    return {
      status: "unchanged",
      count: existing?.board.items.length ?? 0,
      failures,
    };
  }

  const board: TrendBoard = { fetchedAt: now.toISOString(), items };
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
        `  category: ${trend.category}`,
        `  search: ${trend.query}`,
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
  if (trimmed.length < 12 || trimmed.length > 280) return null;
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

function chunks<T>(items: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}
