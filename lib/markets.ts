/**
 * @title Prediction-market findings
 * @notice Looks up public odds related to an alert and returns the matches worth showing.
 * @dev Polymarket, Kalshi, and Manifold all expose read-only search without an API key.
 *      A match is a related bet, not evidence that the alert has happened.
 */

const CACHE_TTL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 3_500;
const MAX_FINDINGS = 4;

const POLYMARKET_SEARCH = "https://gamma-api.polymarket.com/public-search";
const KALSHI_SEARCH = "https://api.elections.kalshi.com/v1/search/series";
const MANIFOLD_SEARCH = "https://api.manifold.markets/v0/search-markets";

const LEAD_RE =
  /^(?:please\s+)?(?:tell me|notify me|alert me|let me know|ping me|watch(?:\s+for)?)\s+(?:if|when|whether)\s+/i;

const STOP = new Set([
  "about",
  "after",
  "again",
  "alert",
  "alerts",
  "also",
  "and",
  "any",
  "are",
  "because",
  "been",
  "before",
  "being",
  "between",
  "both",
  "but",
  "can",
  "could",
  "did",
  "does",
  "during",
  "each",
  "else",
  "for",
  "from",
  "had",
  "has",
  "have",
  "having",
  "here",
  "how",
  "into",
  "its",
  "just",
  "know",
  "let",
  "may",
  "more",
  "most",
  "much",
  "new",
  "not",
  "now",
  "off",
  "once",
  "only",
  "onto",
  "our",
  "out",
  "over",
  "please",
  "should",
  "some",
  "such",
  "tell",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "under",
  "until",
  "very",
  "was",
  "were",
  "what",
  "when",
  "where",
  "whether",
  "which",
  "while",
  "who",
  "why",
  "will",
  "with",
  "would",
  "you",
  "your",
  "notify",
  "watch",
  "ping",
  "happen",
  "happens",
  "happened",
  "become",
  "becomes",
  "true",
  "false",
  "news",
  "update",
  "report",
  "official",
  "market",
  "markets",
  "price",
  "prices",
  "year",
  "years",
  "next",
]);

/** @dev Stemmed verbs that prediction markets swap for one another. */
const SYNONYM_GROUPS = [
  ["pass", "reach", "hit", "exceed", "cross", "top", "above"],
  ["cut", "decrease", "lower", "slash", "reduce", "reduction"],
  ["hike", "increase", "raise"],
  ["win", "winner"],
];

/** @dev One public market worth showing on an alert page. */
export interface MarketFinding {
  id: string;
  venue: "Polymarket" | "Kalshi" | "Manifold";
  title: string;
  url: string;
  /** @dev Implied chance of Yes, from 0 to 1. */
  yesPrice: number | null;
  /** @dev Settled outcome when the market has resolved. */
  resolved: "yes" | "no" | null;
  open: boolean;
  closesAt: string | null;
  volumeLabel: string | null;
}

interface Candidate extends MarketFinding {
  score: number;
  volume: number;
}

interface QueryParts {
  content: Set<string>;
  numbers: Set<string>;
}

const cache = new Map<string, { at: number; markets: MarketFinding[] }>();

/**
 * @notice Phrase sent to each market search.
 * @dev Prefers the clarified statement. Otherwise strips "tell me if" style leads.
 */
export function marketSearchText(
  rawInput: string,
  clarified?: string | null,
): string {
  const clarifiedText = clarified?.trim() ?? "";
  const raw = rawInput.trim();
  const base =
    clarifiedText.length >= 8 ? clarifiedText : raw.replace(LEAD_RE, "");
  return base.replace(/\s+/g, " ").trim().slice(0, 180);
}

/**
 * @notice Overlap score between an alert and a market title. Zero means "do not show".
 */
export function marketMatchScore(query: string, marketText: string): number {
  const left = analyze(query);
  const right = analyze(marketText);
  if (left.content.size === 0 || right.content.size === 0) return 0;

  let hits = 0;
  for (const token of left.content) {
    if (right.content.has(token)) hits += 1;
  }
  for (const group of SYNONYM_GROUPS) {
    const queryHas = group.some((token) => left.content.has(token));
    const marketHas = group.some((token) => right.content.has(token));
    const shared = group.some(
      (token) => left.content.has(token) && right.content.has(token),
    );
    if (queryHas && marketHas && !shared) hits += 1;
  }

  let numberHits = 0;
  let yearHits = 0;
  for (const value of left.numbers) {
    if (!right.numbers.has(value)) continue;
    if (isYear(value)) yearHits += 1;
    else numberHits += 1;
  }

  const minHits = left.content.size >= 2 ? 2 : 1;
  if (hits < minHits && numberHits === 0) return 0;
  if (hits === 0) return 0;
  return hits * 3 + numberHits * 5 + yearHits * 2;
}

/**
 * @notice Short odds label for a market card.
 */
export function formatMarketOdds(market: MarketFinding): string | null {
  if (market.resolved === "yes") return "Resolved Yes";
  if (market.resolved === "no") return "Resolved No";
  if (market.yesPrice == null) return null;
  const pct = market.yesPrice * 100;
  if (pct > 0 && pct < 1) return "Yes <1%";
  if (pct >= 99 && pct < 100) return "Yes >99%";
  const text =
    pct < 10
      ? pct.toFixed(1).replace(/\.0$/, "")
      : String(Math.round(pct));
  return `Yes ${text}%`;
}

/**
 * @notice Search public prediction markets for an alert. Failures return no rows.
 * @dev Successful searches are cached for 10 minutes. A total outage is not cached.
 */
export async function searchMarketFindings(
  rawInput: string,
  clarified?: string | null,
  options?: { fetchImpl?: typeof fetch; now?: number; skipCache?: boolean },
): Promise<MarketFinding[]> {
  const query = marketSearchText(rawInput, clarified);
  if (query.length < 3) return [];

  const now = options?.now ?? Date.now();
  const cacheKey = query.toLowerCase();
  if (!options?.skipCache) {
    const hit = cache.get(cacheKey);
    if (hit && now - hit.at < CACHE_TTL_MS) return hit.markets;
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const [polymarket, kalshi, manifold] = await Promise.all([
    loadSource(() => fetchPolymarket(fetchImpl, query)),
    loadSource(() => fetchKalshi(fetchImpl, query)),
    loadSource(() => fetchManifold(fetchImpl, query)),
  ]);
  const reached = [polymarket, kalshi, manifold].filter(
    (result) => result.ok,
  );
  if (reached.length === 0) return [];

  const markets = selectMarketFindings(
    reached.flatMap((result) => result.markets),
  );
  if (!options?.skipCache) cache.set(cacheKey, { at: now, markets });
  return markets;
}

/** @notice Keep the strongest few matches, with more than one venue when scores allow. */
export function selectMarketFindings(candidates: Candidate[]): MarketFinding[] {
  const sorted = [...candidates].sort(compareCandidates);
  const picked: Candidate[] = [];
  const seenVenue = new Set<string>();
  const seenUrl = new Set<string>();

  const take = (candidate: Candidate) => {
    if (seenUrl.has(candidate.url)) return;
    seenUrl.add(candidate.url);
    seenVenue.add(candidate.venue);
    picked.push(candidate);
  };

  for (const candidate of sorted) {
    if (seenVenue.has(candidate.venue)) continue;
    take(candidate);
    if (picked.length >= MAX_FINDINGS) break;
  }
  for (const candidate of sorted) {
    if (picked.length >= MAX_FINDINGS) break;
    take(candidate);
  }

  return picked.map(({ score: _score, volume: _volume, ...market }) => market);
}

async function loadSource(
  load: () => Promise<Candidate[]>,
): Promise<{ ok: true; markets: Candidate[] } | { ok: false }> {
  try {
    return { ok: true, markets: await load() };
  } catch (err) {
    console.warn("[markets] search failed", err);
    return { ok: false };
  }
}

async function fetchPolymarket(
  fetchImpl: typeof fetch,
  query: string,
): Promise<Candidate[]> {
  const url = new URL(POLYMARKET_SEARCH);
  url.searchParams.set("q", query);
  url.searchParams.set("events_status", "active");
  url.searchParams.set("limit_per_type", "8");
  const payload = await fetchJson(fetchImpl, url);
  return parsePolymarket(payload, query);
}

async function fetchKalshi(
  fetchImpl: typeof fetch,
  query: string,
): Promise<Candidate[]> {
  const url = new URL(KALSHI_SEARCH);
  url.searchParams.set("query", query);
  url.searchParams.set("order_by", "querymatch");
  url.searchParams.set("page_size", "8");
  const payload = await fetchJson(fetchImpl, url);
  return parseKalshi(payload, query);
}

async function fetchManifold(
  fetchImpl: typeof fetch,
  query: string,
): Promise<Candidate[]> {
  const url = new URL(MANIFOLD_SEARCH);
  url.searchParams.set("term", query);
  url.searchParams.set("limit", "8");
  url.searchParams.set("filter", "open");
  url.searchParams.set("sort", "score");
  const payload = await fetchJson(fetchImpl, url);
  return parseManifold(payload, query);
}

/** @notice Turn a Polymarket public-search payload into scored markets. */
export function parsePolymarket(payload: unknown, query: string): Candidate[] {
  const events = arrayOf(asRecord(payload)?.events);
  const bestByEvent = new Map<string, Candidate>();

  for (const event of events) {
    const eventTitle = text(event.title);
    const eventSlug = text(event.slug);
    for (const market of arrayOf(event.markets)) {
      const title = text(market.question) || eventTitle;
      if (!title) continue;
      const score = marketMatchScore(query, `${title} ${eventTitle}`);
      if (score <= 0) continue;

      const outcomes = parseStringList(market.outcomes);
      const prices = parseStringList(market.outcomePrices);
      const yesPrice =
        yesPriceFromOutcomes(outcomes, prices) ??
        unitPrice(market.lastTradePrice) ??
        midpoint(market.bestBid, market.bestAsk);
      const closed = market.closed === true || market.active === false;
      const resolved = closed ? resolvedFromPrice(yesPrice) : null;
      const slug = text(market.slug) || eventSlug;
      const page = safeHttpsUrl(
        eventSlug
          ? `https://polymarket.com/event/${eventSlug}`
          : `https://polymarket.com/event/${slug}`,
        "polymarket.com",
      );
      if (!page) continue;

      const volume = numberValue(market.volumeNum) ?? numberValue(market.volume) ?? 0;
      const candidate: Candidate = {
        id: `polymarket:${text(market.id) || slug}`,
        venue: "Polymarket",
        title,
        url: page,
        yesPrice,
        resolved,
        open: !closed && resolved == null,
        closesAt: isoDate(market.endDate),
        volumeLabel: volume > 0 ? `$${compact(volume)}` : null,
        score,
        volume,
      };
      const key = eventSlug || page;
      const current = bestByEvent.get(key);
      if (!current || compareCandidates(candidate, current) < 0) {
        bestByEvent.set(key, candidate);
      }
    }
  }
  return [...bestByEvent.values()];
}

/** @notice Turn a Kalshi series search payload into scored markets. */
export function parseKalshi(payload: unknown, query: string): Candidate[] {
  const series = arrayOf(asRecord(payload)?.current_page);
  const bestByEvent = new Map<string, Candidate>();

  for (const item of series) {
    const seriesTicker = text(item.series_ticker);
    const eventTicker = text(item.event_ticker);
    const eventTitle = text(item.event_title);
    if (!seriesTicker || !eventTicker) continue;

    for (const market of arrayOf(item.markets)) {
      const title = text(market.title) || eventTitle;
      if (!title) continue;
      const score = marketMatchScore(
        query,
        `${title} ${eventTitle} ${text(market.yes_subtitle)}`,
      );
      if (score <= 0) continue;

      const yesPrice =
        unitPrice(market.last_price_dollars) ?? centsPrice(market.last_price);
      const result = text(market.result).toLowerCase();
      const resolved = result === "yes" || result === "no" ? result : null;
      const page = safeHttpsUrl(
        kalshiUrl(seriesTicker, text(item.series_title), eventTicker),
        "kalshi.com",
      );
      if (!page) continue;

      const volume = numberValue(market.volume) ?? 0;
      const candidate: Candidate = {
        id: `kalshi:${text(market.ticker) || eventTicker}`,
        venue: "Kalshi",
        title,
        url: page,
        yesPrice,
        resolved,
        open: resolved == null,
        closesAt: isoDate(market.close_ts) ?? isoDate(market.expected_expiration_ts),
        volumeLabel: volume > 0 ? `${compact(volume)} contracts` : null,
        score,
        volume,
      };
      const current = bestByEvent.get(eventTicker);
      if (!current || compareCandidates(candidate, current) < 0) {
        bestByEvent.set(eventTicker, candidate);
      }
    }
  }
  return [...bestByEvent.values()];
}

/** @notice Turn a Manifold search payload into scored markets. */
export function parseManifold(payload: unknown, query: string): Candidate[] {
  const markets: Candidate[] = [];
  for (const market of arrayOf(payload)) {
    const title = text(market.question);
    const url = safeHttpsUrl(text(market.url), "manifold.markets");
    if (!title || !url) continue;
    const score = marketMatchScore(query, title);
    if (score <= 0) continue;

    const yesPrice = unitPrice(market.probability);
    const resolution = text(market.resolution).toUpperCase();
    const resolved =
      market.isResolved === true
        ? resolution === "NO"
          ? "no"
          : resolution === "YES" || (yesPrice != null && yesPrice >= 0.99)
            ? "yes"
            : yesPrice != null && yesPrice <= 0.01
              ? "no"
              : null
        : null;
    const volume = numberValue(market.volume) ?? 0;
    markets.push({
      id: `manifold:${text(market.id) || url}`,
      venue: "Manifold",
      title,
      url,
      yesPrice,
      resolved,
      open: market.isResolved !== true,
      closesAt: millisDate(market.closeTime),
      volumeLabel: volume > 0 ? `M$${compact(volume)}` : null,
      score,
      volume,
    });
  }
  return markets;
}

function compareCandidates(a: Candidate, b: Candidate): number {
  if (b.score !== a.score) return b.score - a.score;
  if (a.open !== b.open) return a.open ? -1 : 1;
  return b.volume - a.volume;
}

function analyze(text: string): QueryParts {
  const content = new Set<string>();
  for (const match of text.matchAll(/\p{L}[\p{L}'’]*/gu)) {
    const token = stem(match[0].toLowerCase());
    if (token.length < 3 || STOP.has(token)) continue;
    content.add(token);
  }
  return { content, numbers: expandNumbers(text) };
}

function stem(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && /(s|x|z|ch|sh)es$/.test(token)) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

function expandNumbers(value: string): Set<string> {
  const found = new Set<string>();
  for (const match of value.matchAll(
      /\$?\d[\d,]*(?:\.\d+)?(?:\s*[kmb]\b)?/gi,
    )) {
    const raw = match[0].toLowerCase().replace(/[$,\s]/g, "");
    const suffix = raw.match(/[kmb]$/)?.[0];
    const magnitude = Number(raw.replace(/[kmb]$/, ""));
    if (!Number.isFinite(magnitude)) continue;
    const multiplier = suffix === "k" ? 1e3 : suffix === "m" ? 1e6 : suffix === "b" ? 1e9 : 1;
    const rounded = Math.round(magnitude * multiplier);
    if (rounded >= 10) found.add(String(rounded));
  }
  return found;
}

function isYear(value: string): boolean {
  const year = Number(value);
  return year >= 1900 && year <= 2100;
}

function yesPriceFromOutcomes(outcomes: string[], prices: string[]): number | null {
  if (prices.length === 0) return null;
  const yesIndex = outcomes.findIndex((outcome) => outcome.toLowerCase() === "yes");
  return unitPrice(prices[yesIndex >= 0 ? yesIndex : 0]);
}

function resolvedFromPrice(price: number | null): "yes" | "no" | null {
  if (price == null) return null;
  if (price >= 0.99) return "yes";
  if (price <= 0.01) return "no";
  return null;
}

function unitPrice(value: unknown): number | null {
  const price = typeof value === "string" ? Number(value) : numberValue(value);
  if (price == null || price < 0 || price > 1) return null;
  return price;
}

function centsPrice(value: unknown): number | null {
  const cents = numberValue(value);
  if (cents == null || cents < 0 || cents > 100) return null;
  return cents / 100;
}

function midpoint(bid: unknown, ask: unknown): number | null {
  const left = unitPrice(bid);
  const right = unitPrice(ask);
  if (left == null || right == null) return null;
  return (left + right) / 2;
}

function compact(value: number): string {
  const scaled =
    value >= 1e9 ? [value / 1e9, "B"] : value >= 1e6 ? [value / 1e6, "M"] : value >= 1e3 ? [value / 1e3, "k"] : [value, ""];
  const amount = scaled[0] as number;
  const suffix = scaled[1] as string;
  const text = amount >= 10 || suffix === "" ? String(Math.round(amount)) : amount.toFixed(1).replace(/\.0$/, "");
  return `${text}${suffix}`;
}

function kalshiUrl(seriesTicker: string, seriesTitle: string, eventTicker: string): string {
  const series = seriesTicker.toLowerCase();
  const event = eventTicker.toLowerCase();
  const slug = seriesTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug
    ? `https://kalshi.com/markets/${series}/${slug}/${event}`
    : `https://kalshi.com/markets/${series}/${event}`;
}

function safeHttpsUrl(raw: string, host: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (url.hostname !== host && !url.hostname.endsWith(`.${host}`)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

async function fetchJson(fetchImpl: typeof fetch, url: URL): Promise<unknown> {
  const response = await fetchImpl(url, {
    headers: {
      accept: "application/json",
      "user-agent": "PhraseAlert/1.0",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`market search ${response.status}`);
  return response.json();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function arrayOf(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const record = asRecord(item);
    return record ? [record] : [];
  });
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function numberValue(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
}

function parseStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item));
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
  } catch {
    return [];
  }
}

function isoDate(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const time = Date.parse(raw);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function millisDate(value: unknown): string | null {
  const millis = numberValue(value);
  if (millis == null || millis <= 0) return null;
  return new Date(millis).toISOString();
}
