/**
 * @title Primary-source retrieval
 * @notice Queries a structured source before web search when the watch matches one.
 * @dev Failures return no candidates. Crypto prices can veto a web-only notify.
 *      Congress is skipped when CONGRESS_API_KEY is unset.
 * @custom:env CONGRESS_API_KEY
 */
import type { EvidenceRecord } from "@/lib/decide";
import { matchesAllowedSources } from "@/lib/source-restriction";
import type { PrimaryFact, RetrievalCandidate, WatchSpec } from "@/types";
import type { RetrievalTrace } from "./trace";

export type PrimaryKind =
  | "crypto_price"
  | "sports_result"
  | "clinical_trial"
  | "openfda"
  | "federal_register"
  | "congress";

const FETCH_TIMEOUT_MS = 8_000;
const STOP_TOKENS = new Set([
  "tell",
  "notify",
  "when",
  "winner",
  "official",
  "formula",
  "grand",
  "prix",
  "result",
  "results",
  "race",
  "about",
  "after",
  "before",
  "there",
  "their",
  "which",
  "watch",
]);

interface CryptoWatch {
  coinId: string;
  coinName: string;
  direction: "above" | "below";
  amount: number;
}

/** @notice Which structured sources this watch should query, most specific first. */
export function classifyPrimarySources(spec: WatchSpec): PrimaryKind[] {
  const text = watchText(spec);
  const domains = spec.authoritative_domains
    .map((d) => d.toLowerCase())
    .join(" ");
  const kinds: PrimaryKind[] = [];

  if (parseCryptoThreshold(text)) kinds.push("crypto_price");
  if (/formula\s*1|\bf1\b|grand prix/i.test(text)) kinds.push("sports_result");
  if (/clinical trial|clinicaltrials|phase [1-4]|\bnct\d+/i.test(text)) {
    kinds.push("clinical_trial");
  }
  if (
    /\bfda\b|drug approval|new drug application/i.test(text) ||
    domains.includes("fda.gov")
  ) {
    kinds.push("openfda");
  }
  if (
    /federal register|rulemaking|final rule|regulatory/i.test(text) ||
    domains.includes("federalregister.gov")
  ) {
    kinds.push("federal_register");
  }
  if (
    /\b(bill|congress|senate)\b/i.test(text) ||
    domains.includes("congress.gov")
  ) {
    kinds.push("congress");
  }

  return kinds.slice(0, 2);
}

/**
 * @notice Parse a coin threshold from a watch sentence.
 * @dev Requires a direction word so a bare price mention is not a threshold.
 */
export function parseCryptoThreshold(text: string): CryptoWatch | null {
  const patterns = [
    /\b(bitcoin|btc|ethereum|ether|eth)\b[\s\S]{0,48}?\b(above|over|past|passes|pass|exceeds?|surpass(?:es)?|hits?|reaches?|tops?|below|under|drops?)\b\s*\$?\s*([0-9][0-9,]*(?:\.\d+)?)(?:\s*([kKmM]))?/i,
    /\b(above|over|past|below|under)\b\s*\$?\s*([0-9][0-9,]*(?:\.\d+)?)(?:\s*([kKmM]))?\s*(bitcoin|btc|ethereum|ether|eth)\b/i,
  ];

  const forward = text.match(patterns[0]);
  if (forward) {
    const coin = coinFromName(forward[1]!);
    const amount = parseAmount(forward[3]!, forward[4]);
    if (!coin || amount == null) return null;
    return {
      ...coin,
      direction: directionFromWord(forward[2]!),
      amount,
    };
  }

  const reversed = text.match(patterns[1]);
  if (!reversed) return null;
  const coin = coinFromName(reversed[4]!);
  const amount = parseAmount(reversed[2]!, reversed[3]);
  if (!coin || amount == null) return null;
  return {
    ...coin,
    direction: directionFromWord(reversed[1]!),
    amount,
  };
}

/** @notice Build the price candidate. Exported for unit tests. */
export function cryptoCandidate(
  watch: CryptoWatch,
  priceUsd: number,
  retrievedAt: string,
): RetrievalCandidate {
  const crossed =
    watch.direction === "above"
      ? priceUsd >= watch.amount
      : priceUsd <= watch.amount;
  const value = `${watch.coinName} ${formatUsd(priceUsd)}`;
  const quote = crossed
    ? `${watch.coinName} is ${formatUsd(priceUsd)}, ${watch.direction} ${formatUsd(watch.amount)} as of ${retrievedAt}.`
    : `${watch.coinName} is ${formatUsd(priceUsd)}, which is not ${watch.direction} ${formatUsd(watch.amount)} as of ${retrievedAt}.`;
  const fact: PrimaryFact = {
    confirmed: crossed,
    veto: true,
    event_date: retrievedAt,
    quote,
    value,
  };
  return candidate({
    url: `https://www.coingecko.com/en/coins/${watch.coinId}`,
    title: `${watch.coinName} price`,
    snippet: quote,
    publishedAt: retrievedAt,
    quote,
    claimedValue: value,
    claimedEventDate: retrievedAt,
    fact,
  });
}

/** @notice Map a Federal Register search payload into candidates. */
export function federalRegisterCandidates(
  payload: unknown,
  retrievedAt: string,
): RetrievalCandidate[] {
  const results = arrayAt(payload, "results");
  const out: RetrievalCandidate[] = [];
  for (const row of results) {
    const title = stringAt(row, "title");
    const url = stringAt(row, "html_url");
    if (!title || !url) continue;
    const abstract = stringAt(row, "abstract") ?? title;
    const published = isoDay(stringAt(row, "publication_date")) ?? retrievedAt;
    out.push(
      candidate({
        url,
        title,
        snippet: abstract,
        publishedAt: published,
        quote: abstract.slice(0, 600),
        claimedEventDate: isoDay(stringAt(row, "publication_date")),
      }),
    );
  }
  return out.slice(0, 3);
}

/** @notice Map Congress.gov bill search JSON into candidates. */
export function congressCandidates(
  payload: unknown,
  retrievedAt: string,
): RetrievalCandidate[] {
  const bills = arrayAt(payload, "bills");
  const out: RetrievalCandidate[] = [];
  for (const bill of bills) {
    const title = stringAt(bill, "title");
    const page = stringAt(bill, "url") ?? congressPage(bill);
    if (!title || !page) continue;
    const action = objectAt(bill, "latestAction");
    const actionText = action ? stringAt(action, "text") : null;
    const actionDate = action ? isoDay(stringAt(action, "actionDate")) : null;
    const snippet = actionText
      ? `${title}. Latest action: ${actionText}.`
      : title;
    const becameLaw = /became public law/i.test(actionText ?? "");
    out.push(
      candidate({
        url: page.startsWith("http") ? page : `https://www.congress.gov${page}`,
        title,
        snippet,
        publishedAt: actionDate ?? retrievedAt,
        quote: snippet.slice(0, 600),
        claimedEventDate: actionDate,
        fact:
          becameLaw && actionDate
            ? {
                confirmed: true,
                veto: false,
                event_date: actionDate,
                quote: snippet.slice(0, 600),
                value: actionText ?? "Became Public Law",
              }
            : undefined,
      }),
    );
  }
  return out.slice(0, 3);
}

/** @notice Map ClinicalTrials.gov studies into candidates. Does not auto-confirm. */
export function clinicalTrialCandidates(
  payload: unknown,
  retrievedAt: string,
): RetrievalCandidate[] {
  const studies = arrayAt(payload, "studies");
  const out: RetrievalCandidate[] = [];
  for (const study of studies) {
    const protocol = objectAt(study, "protocolSection");
    if (!protocol) continue;
    const idModule = objectAt(protocol, "identificationModule");
    const statusModule = objectAt(protocol, "statusModule");
    const description = objectAt(protocol, "descriptionModule");
    const nctId = idModule ? stringAt(idModule, "nctId") : null;
    const title = idModule ? stringAt(idModule, "briefTitle") : null;
    if (!nctId || !title) continue;
    const status = statusModule
      ? stringAt(statusModule, "overallStatus")
      : null;
    const updated = statusModule
      ? isoDay(stringAt(statusModule, "lastUpdateSubmitDate"))
      : null;
    const summary = description ? stringAt(description, "briefSummary") : null;
    const snippet = [title, status ? `Status: ${status}.` : null, summary]
      .filter(Boolean)
      .join(" ");
    out.push(
      candidate({
        url: `https://clinicaltrials.gov/study/${nctId}`,
        title,
        snippet,
        publishedAt: updated ?? retrievedAt,
        quote: snippet.slice(0, 600),
        claimedValue: status,
        claimedEventDate: updated,
      }),
    );
  }
  return out.slice(0, 3);
}

/** @notice Map an openFDA Drugs@FDA payload. Confirms only a post-watch approval. */
export function openFdaCandidates(
  payload: unknown,
  watchCreatedAt: string,
  retrievedAt: string,
): RetrievalCandidate[] {
  const results = arrayAt(payload, "results");
  const out: RetrievalCandidate[] = [];
  for (const row of results) {
    const application = stringAt(row, "application_number");
    const sponsor = stringAt(row, "sponsor_name");
    const products = arrayAt(row, "products");
    const brand = products
      .map((p) => stringAt(p, "brand_name"))
      .find((name): name is string => Boolean(name));
    const submissions = arrayAt(row, "submissions");
    const approval = submissions.find(
      (s) => stringAt(s, "submission_status") === "AP",
    );
    const approvedOn = approval
      ? isoDay(stringAt(approval, "submission_status_date"))
      : null;
    const title = brand
      ? `${brand} FDA application`
      : (sponsor ?? "FDA drug record");
    const snippet = [
      title,
      application,
      sponsor ? `Sponsor: ${sponsor}.` : null,
      approvedOn ? `Approved ${approvedOn}.` : null,
    ]
      .filter(Boolean)
      .join(" ");
    if (!application) continue;
    const applNo = application.replace(/\D/g, "");
    const created = new Date(watchCreatedAt);
    const approved = approvedOn ? new Date(approvedOn) : null;
    const postWatch =
      approved != null &&
      !Number.isNaN(created.getTime()) &&
      approved >= created;
    out.push(
      candidate({
        url: applNo
          ? `https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo=${applNo}`
          : "https://www.accessdata.fda.gov/scripts/cder/daf/",
        title,
        snippet,
        publishedAt: approvedOn ?? retrievedAt,
        quote: snippet.slice(0, 600),
        claimedValue: brand ?? application,
        claimedEventDate: approvedOn,
        fact:
          postWatch && approvedOn
            ? {
                confirmed: true,
                veto: false,
                event_date: approvedOn,
                quote: snippet.slice(0, 600),
                value: `${brand ?? application} approved`,
              }
            : undefined,
      }),
    );
  }
  return out.slice(0, 3);
}

interface F1Winner {
  eventName: string;
  eventDate: string | null;
  winner: string | null;
  completed: boolean;
}

/** @notice Pull the latest completed F1 event from an ESPN scoreboard payload. */
export function f1Events(payload: unknown): F1Winner[] {
  const events = arrayAt(payload, "events");
  return events.flatMap((event) => {
    const name = stringAt(event, "name");
    if (!name) return [];
    const competitions = arrayAt(event, "competitions");
    const competition = competitions[0];
    const status = competition ? objectAt(competition, "status") : null;
    const statusType = status ? objectAt(status, "type") : null;
    const completed = statusType?.["completed"] === true;
    const competitors = competition ? arrayAt(competition, "competitors") : [];
    const winnerRow = competitors.find((c) => c.winner === true);
    const athlete = winnerRow ? objectAt(winnerRow, "athlete") : null;
    const winner = athlete ? stringAt(athlete, "displayName") : null;
    return [
      {
        eventName: name,
        eventDate: isoDay(stringAt(event, "date")),
        winner,
        completed,
      },
    ];
  });
}

/**
 * @notice Confirm a Formula 1 result only when the watch names that race.
 * @dev A generic "F1 winner" watch is left to web search so the latest race
 *      cannot satisfy a watch about a different round.
 */
export function f1CandidateForWatch(
  events: F1Winner[],
  spec: WatchSpec,
  retrievedAt: string,
): RetrievalCandidate | null {
  const tokens = distinctiveTokens(watchText(spec));
  const match = events.find((event) => {
    const name = event.eventName.toLowerCase();
    return tokens.some((token) => name.includes(token));
  });
  if (!match || !match.completed || !match.winner) return null;

  const eventDate = match.eventDate ?? retrievedAt;
  const quote = `${match.winner} is the official winner of the ${match.eventName}.`;
  return candidate({
    url: "https://www.formula1.com/en/results.html",
    title: `${match.eventName} result`,
    snippet: quote,
    publishedAt: eventDate,
    quote,
    claimedValue: match.winner,
    claimedEventDate: eventDate,
    fact: {
      confirmed: true,
      veto: false,
      event_date: eventDate,
      quote,
      value: match.winner,
    },
  });
}

/**
 * @notice True when a definitive primary measurement says the event has not happened.
 * @dev Used to stop a news recap from notifying over a live price that missed the threshold.
 */
export function primaryVetoesNotify(evidence: EvidenceRecord[]): boolean {
  return evidence.some(
    (row) =>
      row.candidate.primary_fact?.veto === true &&
      row.candidate.primary_fact.confirmed === false,
  );
}

/**
 * @notice Query matching primary sources. Network errors become an empty list.
 */
export async function queryPrimarySources(
  spec: WatchSpec,
  retrievedAt: string,
  trace?: RetrievalTrace,
): Promise<RetrievalCandidate[]> {
  const kinds = classifyPrimarySources(spec);
  if (trace) {
    for (const kind of kinds) {
      if (!trace.primarySources.includes(kind)) trace.primarySources.push(kind);
    }
  }
  if (kinds.length === 0) return [];

  const batches = await Promise.all(
    kinds.map((kind) => fetchKind(kind, spec, retrievedAt)),
  );
  return batches
    .flat()
    .filter((c) => matchesAllowedSources(c.url, spec.allowed_sources))
    .slice(0, 5);
}

async function fetchKind(
  kind: PrimaryKind,
  spec: WatchSpec,
  retrievedAt: string,
): Promise<RetrievalCandidate[]> {
  try {
    if (kind === "crypto_price") return fetchCrypto(spec, retrievedAt);
    if (kind === "sports_result") return fetchF1(spec, retrievedAt);
    if (kind === "federal_register")
      return fetchFederalRegister(spec, retrievedAt);
    if (kind === "clinical_trial") return fetchTrials(spec, retrievedAt);
    if (kind === "openfda") return fetchOpenFda(spec, retrievedAt);
    return fetchCongress(spec, retrievedAt);
  } catch {
    return [];
  }
}

async function fetchCrypto(
  spec: WatchSpec,
  retrievedAt: string,
): Promise<RetrievalCandidate[]> {
  const watch = parseCryptoThreshold(watchText(spec));
  if (!watch) return [];
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(watch.coinId)}&vs_currencies=usd`;
  const json = await getJson(url);
  const root =
    json && typeof json === "object" && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : null;
  const price = numberAt(objectAt(root, watch.coinId), "usd");
  if (price == null) return [];
  return [cryptoCandidate(watch, price, retrievedAt)];
}

async function fetchF1(
  spec: WatchSpec,
  retrievedAt: string,
): Promise<RetrievalCandidate[]> {
  const json = await getJson(
    "https://site.api.espn.com/apis/site/v2/sports/racing/f1/scoreboard",
  );
  const match = f1CandidateForWatch(f1Events(json), spec, retrievedAt);
  return match ? [match] : [];
}

async function fetchFederalRegister(
  spec: WatchSpec,
  retrievedAt: string,
): Promise<RetrievalCandidate[]> {
  const term = searchTerm(spec);
  const url = `https://www.federalregister.gov/api/v1/documents.json?per_page=3&order=newest&conditions[term]=${encodeURIComponent(term)}`;
  return federalRegisterCandidates(await getJson(url), retrievedAt);
}

async function fetchTrials(
  spec: WatchSpec,
  retrievedAt: string,
): Promise<RetrievalCandidate[]> {
  const term = searchTerm(spec);
  const url = `https://clinicaltrials.gov/api/v2/studies?pageSize=3&query.term=${encodeURIComponent(term)}`;
  return clinicalTrialCandidates(await getJson(url), retrievedAt);
}

async function fetchOpenFda(
  spec: WatchSpec,
  retrievedAt: string,
): Promise<RetrievalCandidate[]> {
  const term = searchTerm(spec);
  const url = `https://api.fda.gov/drug/drugsfda.json?limit=3&search=${encodeURIComponent(term)}`;
  return openFdaCandidates(await getJson(url), spec.created_at, retrievedAt);
}

async function fetchCongress(
  spec: WatchSpec,
  retrievedAt: string,
): Promise<RetrievalCandidate[]> {
  const key = process.env.CONGRESS_API_KEY?.trim();
  if (!key) return [];
  const term = searchTerm(spec);
  const url = `https://api.congress.gov/v3/bill?limit=3&query=${encodeURIComponent(term)}&api_key=${encodeURIComponent(key)}`;
  return congressCandidates(await getJson(url), retrievedAt);
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { accept: "application/json", "user-agent": "PhraseAlert/1.0" },
  });
  if (!response.ok) return null;
  return response.json();
}

function watchText(spec: WatchSpec): string {
  return `${spec.raw_input} ${spec.clarified_statement} ${spec.entities.join(" ")}`;
}

function searchTerm(spec: WatchSpec): string {
  const entities = spec.entities.map((e) => e.trim()).filter(Boolean);
  if (entities.length > 0) return entities.slice(0, 4).join(" ");
  return spec.search_queries[0] ?? spec.clarified_statement;
}

function coinFromName(
  name: string,
): { coinId: string; coinName: string } | null {
  const key = name.toLowerCase();
  if (key === "bitcoin" || key === "btc") {
    return { coinId: "bitcoin", coinName: "Bitcoin" };
  }
  if (key === "ethereum" || key === "ether" || key === "eth") {
    return { coinId: "ethereum", coinName: "Ethereum" };
  }
  return null;
}

function directionFromWord(word: string): "above" | "below" {
  return /below|under|drop/i.test(word) ? "below" : "above";
}

function parseAmount(raw: string, suffix?: string): number | null {
  const n = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const unit = suffix?.toLowerCase();
  if (unit === "k") return n * 1_000;
  if (unit === "m") return n * 1_000_000;
  return n;
}

function formatUsd(amount: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: amount >= 100 ? 0 : 2,
  }).format(amount);
}

function distinctiveTokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]{5,}/g) ?? []).filter(
    (token) => !STOP_TOKENS.has(token),
  );
}

function isoDay(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
    const day = value.slice(0, 10);
    return `${day}T00:00:00.000Z`;
  }
  if (/^\d{8}$/.test(value)) {
    return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T00:00:00.000Z`;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function candidate(input: {
  url: string;
  title: string;
  snippet: string;
  publishedAt: string;
  quote?: string;
  claimedValue?: string | null;
  claimedEventDate?: string | null;
  fact?: PrimaryFact;
}): RetrievalCandidate {
  let domain = "unknown";
  try {
    domain = new URL(input.url).hostname.replace(/^www\./, "");
  } catch {
    domain = "unknown";
  }
  return {
    url: input.url,
    domain,
    title: input.title,
    snippet: input.snippet,
    published_at: input.publishedAt,
    retrieval_source: "primary",
    quote: input.quote,
    claimed_value: input.claimedValue ?? null,
    claimed_event_date: input.claimedEventDate ?? null,
    ...(input.fact ? { primary_fact: input.fact } : {}),
  };
}

function arrayAt(value: unknown, key: string): Array<Record<string, unknown>> {
  if (!value || typeof value !== "object") return [];
  const raw = (value as Record<string, unknown>)[key];
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === "object",
  );
}

function objectAt(
  value: Record<string, unknown> | null | undefined,
  key: string,
): Record<string, unknown> | null {
  if (!value) return null;
  const raw = value[key];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function stringAt(
  value: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  if (!value) return null;
  const raw = value[key];
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function numberAt(
  value: Record<string, unknown> | null,
  key: string,
): number | null {
  if (!value) return null;
  const raw = value[key];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function congressPage(bill: Record<string, unknown>): string | null {
  const congress = bill.congress;
  const type = stringAt(bill, "type")?.toLowerCase();
  const number = stringAt(bill, "number") ?? bill.number;
  if (!congress || !type || number == null) return null;
  const chamber = type.startsWith("s") ? "senate-bill" : "house-bill";
  return `https://www.congress.gov/bill/${congress}th-congress/${chamber}/${number}`;
}
