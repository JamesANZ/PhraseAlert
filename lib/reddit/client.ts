/**
 * @title Reddit API client and thread context assembler
 * @notice Reads submissions and parent comments via public `.json` (no keys required) and,
 *         when bot OAuth is configured, comments or private-messages as u/PhraseAlertBot.
 */
import { redditUserAgent } from "./format";

export interface RedditThingNode {
  fullname: string;
  kind: "t1" | "t3" | "t4";
  id: string;
  author: string;
  authorId: string;
  body: string;
  title?: string;
  selftext?: string;
  externalUrl?: string;
  subreddit?: string;
  parentId?: string;
  linkId?: string;
  permalink?: string;
  createdUtc?: number;
}

export interface AssembledRedditContext {
  target: RedditThingNode;
  submission: RedditThingNode;
  parentChain: RedditThingNode[];
  formattedContext: string;
}

const OAUTH_BASE = "https://oauth.reddit.com";
const TOKEN_URL = "https://www.reddit.com/api/v1/access_token";

export function isRedditBotConfigured(): boolean {
  return Boolean(
    process.env.REDDIT_CLIENT_ID &&
    process.env.REDDIT_CLIENT_SECRET &&
    process.env.REDDIT_BOT_REFRESH_TOKEN,
  );
}

export function isRedditWriteConfigured(): boolean {
  return isRedditBotConfigured();
}

/**
 * @notice True when a comment POST failed because the thread cannot accept a public reply.
 * @dev Callers fall back to a private message for locked, archived, deleted, or blocked threads.
 */
export function shouldFallbackRedditCommentToPm(errorText: string): boolean {
  const upper = errorText.toUpperCase();
  if (!upper.trim()) return false;
  const markers = [
    "TOO_OLD",
    "THREAD_LOCKED",
    "ARCHIVED",
    "SUBREDDIT_NOTALLOWED",
    "SUBREDDIT_NOEXIST",
    "NOT ALLOWED TO POST",
    "DELETED_COMMENT",
    "DELETED_LINK",
    "COMMENT_GUIDANCE",
    "USER_BLOCKED",
  ];
  if (markers.some((marker) => upper.includes(marker))) return true;
  return /\bHTTP 403\b/.test(upper) || /\bHTTP 404\b/.test(upper);
}

export interface ParsedRedditThing {
  fullname: string | null;
  kind: "t1" | "t3" | null;
  id: string | null;
  permalink: string | null;
}

/**
 * @notice Parse a comment/post URL or a `t1_` / `t3_` fullname.
 */
export function parseRedditThingFromInput(input: string): ParsedRedditThing {
  const trimmed = input.trim();
  const fullname = trimmed.match(/^(t[13])_([a-z0-9]+)$/i);
  if (fullname) {
    const kind = fullname[1]!.toLowerCase() as "t1" | "t3";
    const id = fullname[2]!.toLowerCase();
    return { fullname: `${kind}_${id}`, kind, id, permalink: null };
  }

  let url: URL | null = null;
  try {
    url = new URL(trimmed);
  } catch {
    url = null;
  }
  if (!url || !/(^|\.)reddit\.com$/i.test(url.hostname)) {
    return { fullname: null, kind: null, id: null, permalink: null };
  }

  const comment = url.pathname.match(
    /\/r\/([A-Za-z0-9_]+)\/comments\/([a-z0-9]+)\/[^/]+\/([a-z0-9]+)/i,
  );
  if (comment) {
    const id = comment[3]!.toLowerCase();
    return {
      fullname: `t1_${id}`,
      kind: "t1",
      id,
      permalink: url.pathname,
    };
  }

  const post = url.pathname.match(
    /\/(?:r\/[A-Za-z0-9_]+\/)?comments\/([a-z0-9]+)/i,
  );
  if (post) {
    const id = post[1]!.toLowerCase();
    return {
      fullname: `t3_${id}`,
      kind: "t3",
      id,
      permalink: url.pathname,
    };
  }

  return { fullname: null, kind: null, id: null, permalink: null };
}

/** @notice Public `.json` URL for a reddit.com or old.reddit.com permalink. */
export function toPublicRedditJsonUrl(permalinkOrUrl: string): string {
  const trimmed = permalinkOrUrl.trim();
  const url = trimmed.startsWith("/")
    ? new URL(`https://www.reddit.com${trimmed}`)
    : new URL(trimmed);
  url.protocol = "https:";
  url.hostname = "www.reddit.com";
  url.search = "";
  url.hash = "";
  if (!url.pathname.endsWith(".json")) {
    url.pathname = `${url.pathname.replace(/\/$/, "")}.json`;
  }
  return url.toString();
}

export function absoluteRedditPermalink(
  permalink: string | null | undefined,
  fullname: string,
): string {
  if (permalink) {
    if (permalink.startsWith("http")) return permalink.split("?")[0] ?? permalink;
    const path = permalink.startsWith("/") ? permalink : `/${permalink}`;
    return `https://www.reddit.com${path.split("?")[0]}`;
  }
  return `https://www.reddit.com/api/info?id=${encodeURIComponent(fullname)}`;
}

interface RawRedditThing {
  kind?: string;
  data?: {
    id?: string;
    name?: string;
    author?: string;
    author_fullname?: string;
    body?: string;
    title?: string;
    selftext?: string;
    url?: string;
    subreddit?: string;
    parent_id?: string;
    link_id?: string;
    permalink?: string;
    created_utc?: number;
    is_self?: boolean;
  };
}

function stripThingPrefix(value: string | undefined, prefix: string): string {
  if (!value) return "";
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

export function rawThingToNode(raw: RawRedditThing): RedditThingNode | null {
  const data = raw.data;
  const kind = (raw.kind ?? data?.name?.slice(0, 2) ?? "") as string;
  if (!data || (kind !== "t1" && kind !== "t3" && kind !== "t4")) return null;
  const id = (data.id ?? stripThingPrefix(data.name, `${kind}_`)).toLowerCase();
  if (!id) return null;
  const fullname = data.name?.toLowerCase() || `${kind}_${id}`;
  const external =
    kind === "t3" && data.url && data.is_self === false ? data.url : undefined;
  return {
    fullname,
    kind,
    id,
    author: data.author ?? "[deleted]",
    authorId: stripThingPrefix(data.author_fullname, "t2_"),
    body: (kind === "t3" ? data.selftext : data.body) ?? "",
    title: data.title,
    selftext: data.selftext,
    externalUrl: external,
    subreddit: data.subreddit,
    parentId: data.parent_id?.toLowerCase(),
    linkId: data.link_id?.toLowerCase(),
    permalink: data.permalink,
    createdUtc: data.created_utc,
  };
}

async function redditFetch(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has("User-Agent")) {
    headers.set("User-Agent", redditUserAgent());
  }
  return fetch(url, { ...init, headers });
}

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getBotAccessToken(): Promise<string> {
  if (!isRedditBotConfigured()) {
    throw new Error(
      "Reddit bot is not configured (REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET, REDDIT_BOT_REFRESH_TOKEN).",
    );
  }
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) {
    return cachedToken.token;
  }

  const clientId = process.env.REDDIT_CLIENT_ID!;
  const clientSecret = process.env.REDDIT_CLIENT_SECRET!;
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await redditFetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: process.env.REDDIT_BOT_REFRESH_TOKEN!,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Reddit token refresh failed (${res.status}): ${body.slice(0, 200)}`,
    );
  }
  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) {
    throw new Error("Reddit token refresh returned no access_token");
  }
  cachedToken = {
    token: json.access_token,
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
  return json.access_token;
}

async function oauthGet<T>(pathWithQuery: string): Promise<T> {
  const token = await getBotAccessToken();
  const res = await redditFetch(`${OAUTH_BASE}${pathWithQuery}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Reddit OAuth request failed (${res.status}): ${body.slice(0, 200)}`,
    );
  }
  return (await res.json()) as T;
}

function listingChildren(payload: unknown): RawRedditThing[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as {
    kind?: string;
    data?: { children?: RawRedditThing[] };
  };
  if (record.kind === "Listing" && Array.isArray(record.data?.children)) {
    return record.data.children;
  }
  if (Array.isArray(payload)) {
    return payload.flatMap((entry) => listingChildren(entry));
  }
  return [];
}

async function fetchPublicJson(url: string): Promise<unknown | null> {
  try {
    const res = await redditFetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchThingsByFullname(
  fullnames: string[],
): Promise<RedditThingNode[]> {
  const ids = fullnames.map((id) => id.trim().toLowerCase()).filter(Boolean);
  if (ids.length === 0) return [];
  const query = encodeURIComponent(ids.join(","));
  const publicPayload = await fetchPublicJson(
    `https://www.reddit.com/api/info.json?id=${query}`,
  );
  let children = listingChildren(publicPayload);
  if (children.length === 0 && isRedditBotConfigured()) {
    try {
      const oauthPayload = await oauthGet<unknown>(`/api/info?id=${query}`);
      children = listingChildren(oauthPayload);
    } catch {
      children = [];
    }
  }
  return children
    .map((child) => rawThingToNode(child))
    .filter((node): node is RedditThingNode => Boolean(node));
}

function findCommentNode(
  payload: unknown,
  commentId: string | null,
): RedditThingNode | null {
  const nodes = listingChildren(payload)
    .map((child) => rawThingToNode(child))
    .filter((node): node is RedditThingNode => Boolean(node));
  if (commentId) {
    const match = nodes.find(
      (node) => node.kind === "t1" && node.id === commentId.toLowerCase(),
    );
    if (match) return match;
  }
  return nodes.find((node) => node.kind === "t1") ?? null;
}

function findSubmissionNode(payload: unknown): RedditThingNode | null {
  const nodes = listingChildren(payload)
    .map((child) => rawThingToNode(child))
    .filter((node): node is RedditThingNode => Boolean(node));
  return nodes.find((node) => node.kind === "t3") ?? null;
}

/**
 * @notice Format submission title, selftext, external URL, subreddit, and parent comments for the LLM.
 */
export function formatRedditContextForPrompt(ctx: {
  target: RedditThingNode;
  submission: RedditThingNode;
  parentChain: RedditThingNode[];
}): string {
  const lines: string[] = [];
  const sub = ctx.submission.subreddit ? `r/${ctx.submission.subreddit}` : "Reddit";
  lines.push(`SUBMISSION in ${sub}:`);
  if (ctx.submission.title) lines.push(`Title: "${ctx.submission.title}"`);
  if (ctx.submission.selftext?.trim()) {
    lines.push(`Body: "${ctx.submission.selftext.trim()}"`);
  }
  if (ctx.submission.externalUrl) {
    lines.push(`External URL: ${ctx.submission.externalUrl}`);
  }
  lines.push("");

  if (ctx.parentChain.length > 0) {
    lines.push("PARENT COMMENTS (oldest to newest):");
    for (const node of ctx.parentChain) {
      lines.push(`- u/${node.author}: "${node.body}"`);
    }
    lines.push("");
  }

  if (ctx.target.kind === "t3") {
    lines.push(
      `CURRENT POST by u/${ctx.target.author}: "${ctx.target.title ?? ""}"`,
    );
    if (ctx.target.selftext?.trim()) {
      lines.push(`Body: "${ctx.target.selftext.trim()}"`);
    }
  } else {
    lines.push(`CURRENT COMMENT by u/${ctx.target.author}: "${ctx.target.body}"`);
  }
  return lines.join("\n");
}

/**
 * @notice Load a submission or comment, including the parent chain (capped at 8).
 * @dev Uses public `.json` and does not throw when bot credentials are missing.
 */
export async function assembleRedditContext(
  thingIdOrUrl: string,
  maxParents = 8,
): Promise<AssembledRedditContext | null> {
  try {
    const parsed = parseRedditThingFromInput(thingIdOrUrl);
    let submission: RedditThingNode | null = null;
    let target: RedditThingNode | null = null;

    const permalinkJson = parsed.permalink
      ? await fetchPublicJson(toPublicRedditJsonUrl(parsed.permalink))
      : thingIdOrUrl.includes("reddit.com")
        ? await fetchPublicJson(toPublicRedditJsonUrl(thingIdOrUrl))
        : null;

    if (permalinkJson) {
      submission = findSubmissionNode(permalinkJson);
      if (parsed.kind === "t1" || (!parsed.kind && thingIdOrUrl.includes("/comments/"))) {
        target = findCommentNode(permalinkJson, parsed.kind === "t1" ? parsed.id : null);
      }
      if (!target && (parsed.kind === "t3" || !parsed.kind)) {
        target = submission;
      }
    }

    if (!target && parsed.fullname) {
      const fetched = await fetchThingsByFullname([parsed.fullname]);
      target = fetched[0] ?? null;
      if (target?.permalink && !submission) {
        const again = await fetchPublicJson(toPublicRedditJsonUrl(target.permalink));
        submission = again ? findSubmissionNode(again) : null;
        if (target.kind === "t1" && again) {
          target = findCommentNode(again, target.id) ?? target;
          submission = findSubmissionNode(again) ?? submission;
        }
      }
    }

    if (!target) return null;
    if (!submission && target.kind === "t3") submission = target;
    if (!submission && target.linkId) {
      const linked = await fetchThingsByFullname([target.linkId]);
      submission = linked.find((node) => node.kind === "t3") ?? null;
    }
    if (!submission) submission = target;

    const parentChainNewestFirst: RedditThingNode[] = [];
    let cursor = target.parentId;
    const seen = new Set<string>([target.fullname]);
    while (
      cursor &&
      cursor.startsWith("t1_") &&
      parentChainNewestFirst.length < maxParents &&
      !seen.has(cursor)
    ) {
      seen.add(cursor);
      const parents = await fetchThingsByFullname([cursor]);
      const parent = parents[0];
      if (!parent) break;
      parentChainNewestFirst.push(parent);
      cursor = parent.parentId;
    }
    const parentChain = parentChainNewestFirst.reverse();

    return {
      target,
      submission,
      parentChain,
      formattedContext: formatRedditContextForPrompt({
        target,
        submission,
        parentChain,
      }),
    };
  } catch {
    return null;
  }
}

interface RedditJsonEnvelope {
  json?: {
    errors?: unknown[];
    data?: {
      things?: RawRedditThing[];
    };
  };
}

function envelopeErrorText(payload: RedditJsonEnvelope, status: number): string {
  const errors = payload.json?.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    return `HTTP ${status} ${JSON.stringify(errors)}`;
  }
  return "";
}

function envelopeThingId(payload: RedditJsonEnvelope): string | null {
  const name = payload.json?.data?.things?.[0]?.data?.name;
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

async function postComment(params: {
  parentFullname: string;
  text: string;
}): Promise<{ id: string } | { error: string }> {
  const token = await getBotAccessToken();
  const res = await redditFetch(`${OAUTH_BASE}/api/comment`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      thing_id: params.parentFullname,
      text: params.text.slice(0, 10000),
      api_type: "json",
    }),
  });
  const raw = await res.text().catch(() => "");
  let payload: RedditJsonEnvelope = {};
  try {
    payload = raw ? (JSON.parse(raw) as RedditJsonEnvelope) : {};
  } catch {
    payload = {};
  }
  const apiError = envelopeErrorText(payload, res.status);
  if (!res.ok || apiError) {
    return { error: apiError || `HTTP ${res.status} ${raw.slice(0, 300)}` };
  }
  const id = envelopeThingId(payload);
  if (!id) return { error: `HTTP ${res.status} Reddit comment returned no id` };
  return { id };
}

async function postPrivateMessage(params: {
  toUsername: string;
  text: string;
}): Promise<{ id: string }> {
  const token = await getBotAccessToken();
  const res = await redditFetch(`${OAUTH_BASE}/api/compose`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      to: params.toUsername,
      subject: "PhraseAlert",
      text: params.text.slice(0, 10000),
      api_type: "json",
    }),
  });
  const raw = await res.text().catch(() => "");
  let payload: RedditJsonEnvelope = {};
  try {
    payload = raw ? (JSON.parse(raw) as RedditJsonEnvelope) : {};
  } catch {
    payload = {};
  }
  const apiError = envelopeErrorText(payload, res.status);
  if (!res.ok || apiError) {
    throw new Error(apiError || `HTTP ${res.status} ${raw.slice(0, 300)}`);
  }
  const id = envelopeThingId(payload);
  if (!id) throw new Error("Reddit private message returned no id");
  return { id };
}

/**
 * @notice Reply in the thread, or private-message when Reddit rejects the comment.
 * @dev Throws a clear not-configured error when bot write credentials are missing.
 */
export async function deliverRedditReply(params: {
  parentFullname: string;
  toUsername: string;
  text: string;
}): Promise<{ via: "comment" | "pm"; id: string }> {
  if (!isRedditWriteConfigured()) {
    throw new Error(
      "Reddit bot is not configured (REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET, REDDIT_BOT_REFRESH_TOKEN).",
    );
  }

  const commented = await postComment({
    parentFullname: params.parentFullname,
    text: params.text,
  });
  if ("id" in commented) {
    return { via: "comment", id: commented.id };
  }
  if (!shouldFallbackRedditCommentToPm(commented.error)) {
    throw new Error(commented.error);
  }
  const pm = await postPrivateMessage({
    toUsername: params.toUsername,
    text: params.text,
  });
  return { via: "pm", id: pm.id };
}

/**
 * @notice OAuth inbox: comment replies and private messages addressed to the bot.
 */
export async function fetchBotInbox(): Promise<RedditThingNode[]> {
  const paths = ["/message/comments?limit=25", "/message/inbox?limit=25"];
  const nodes: RedditThingNode[] = [];
  const seen = new Set<string>();
  for (const path of paths) {
    const payload = await oauthGet<unknown>(path);
    for (const child of listingChildren(payload)) {
      const node = rawThingToNode(child);
      if (!node || seen.has(node.fullname)) continue;
      seen.add(node.fullname);
      nodes.push(node);
    }
  }
  return nodes;
}

/**
 * @notice Public comment search used when OAuth inbox reads are unavailable.
 */
export async function searchPublicSummonComments(
  queries: string[] = ["u/PhraseAlertBot", "!PhraseAlert"],
): Promise<RedditThingNode[]> {
  const nodes: RedditThingNode[] = [];
  const seen = new Set<string>();
  for (const query of queries) {
    const url = new URL("https://www.reddit.com/search.json");
    url.searchParams.set("q", query);
    url.searchParams.set("sort", "new");
    url.searchParams.set("type", "comment");
    url.searchParams.set("limit", "25");
    const payload = await fetchPublicJson(url.toString());
    for (const child of listingChildren(payload)) {
      const node = rawThingToNode(child);
      if (!node || seen.has(node.fullname)) continue;
      seen.add(node.fullname);
      nodes.push(node);
    }
  }
  return nodes;
}

/**
 * @notice Public subreddit comment search for the discovery crawl (no API keys required).
 */
export async function searchSubredditComments(params: {
  subreddit?: string;
  query: string;
  limit?: number;
}): Promise<RedditThingNode[]> {
  const url = params.subreddit
    ? new URL(
        `https://www.reddit.com/r/${encodeURIComponent(params.subreddit)}/search.json`,
      )
    : new URL("https://www.reddit.com/search.json");
  url.searchParams.set("q", params.query);
  url.searchParams.set("sort", "new");
  url.searchParams.set("type", "comment");
  url.searchParams.set("limit", String(params.limit ?? 15));
  if (params.subreddit) url.searchParams.set("restrict_sr", "on");
  const payload = await fetchPublicJson(url.toString());
  if (!payload) {
    throw new Error(
      `Reddit search failed for ${params.subreddit ? `r/${params.subreddit}` : params.query}`,
    );
  }
  return listingChildren(payload)
    .map((child) => rawThingToNode(child))
    .filter((node): node is RedditThingNode => Boolean(node));
}
