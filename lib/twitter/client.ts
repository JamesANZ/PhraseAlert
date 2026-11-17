/**
 * @title X (Twitter) API v2 client and thread context assembler
 * @notice Fetches tweets, parent reply chains, quoted tweets, and mentions via Bearer token,
 *         and posts replies via OAuth 1.0a user-context signing for `@PhraseAlert`.
 */
import crypto from "node:crypto";

export interface TwitterTweetNode {
  id: string;
  text: string;
  authorId: string;
  authorHandle: string;
  authorName?: string;
  conversationId: string;
  createdAt?: string;
  inReplyToTweetId?: string;
  quotedTweetId?: string;
  expandedUrls: Array<{ url: string; title?: string }>;
}

export interface AssembledTweetContext {
  targetTweet: TwitterTweetNode;
  rootTweet: TwitterTweetNode;
  parentChain: TwitterTweetNode[];
  quotedTweet: TwitterTweetNode | null;
  formattedContext: string;
}

const X_API_BASE = "https://api.twitter.com/2";

export function isTwitterReadConfigured(): boolean {
  return Boolean(process.env.TWITTER_BEARER_TOKEN);
}

export function isTwitterWriteConfigured(): boolean {
  return Boolean(
    process.env.TWITTER_API_KEY &&
    process.env.TWITTER_API_SECRET &&
    process.env.TWITTER_ACCESS_TOKEN &&
    process.env.TWITTER_ACCESS_TOKEN_SECRET,
  );
}

export function buildTweetUrl(handle: string, tweetId: string): string {
  const cleanHandle = handle.trim().replace(/^@+/, "") || "i";
  return `https://x.com/${cleanHandle}/status/${tweetId}`;
}

/**
 * @notice Parse a tweet ID (and optional handle) from an x.com or twitter.com status URL or raw ID.
 */
export function parseTweetIdFromInput(input: string): {
  tweetId: string | null;
  handle: string | null;
} {
  const trimmed = input.trim();
  if (/^\d{10,25}$/.test(trimmed)) {
    return { tweetId: trimmed, handle: null };
  }
  const match = trimmed.match(
    /(?:twitter\.com|x\.com)\/([A-Za-z0-9_]+)\/status\/(\d{10,25})/i,
  );
  if (match) {
    return {
      handle: match[1]!.toLowerCase() === "i" ? null : match[1]!,
      tweetId: match[2]!,
    };
  }
  return { tweetId: null, handle: null };
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * @notice Generate an OAuth 1.0a Authorization header for X API v2 POST requests.
 */
export function buildOAuth1Header(params: {
  method: string;
  url: string;
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  accessTokenSecret: string;
}): string {
  const oauthParams: Record<string, string> = {
    oauth_consumer_key: params.apiKey,
    oauth_nonce: crypto.randomBytes(16).toString("hex"),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: params.accessToken,
    oauth_version: "1.0",
  };

  const parsedUrl = new URL(params.url);
  const allParams: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(oauthParams)) {
    allParams.push([rfc3986Encode(k), rfc3986Encode(v)]);
  }
  for (const [k, v] of parsedUrl.searchParams.entries()) {
    allParams.push([rfc3986Encode(k), rfc3986Encode(v)]);
  }
  allParams.sort((a, b) =>
    a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0]),
  );

  const normalizedParams = allParams.map(([k, v]) => `${k}=${v}`).join("&");
  const baseUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;
  const baseString = [
    params.method.toUpperCase(),
    rfc3986Encode(baseUrl),
    rfc3986Encode(normalizedParams),
  ].join("&");

  const signingKey = `${rfc3986Encode(params.apiSecret)}&${rfc3986Encode(params.accessTokenSecret)}`;
  const signature = crypto
    .createHmac("sha1", signingKey)
    .update(baseString)
    .digest("base64");

  oauthParams.oauth_signature = signature;

  const headerParts = Object.entries(oauthParams)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${rfc3986Encode(k)}="${rfc3986Encode(v)}"`)
    .join(", ");

  return `OAuth ${headerParts}`;
}

interface RawXApiTweet {
  id: string;
  text: string;
  author_id?: string;
  conversation_id?: string;
  created_at?: string;
  note_tweet?: { text?: string };
  referenced_tweets?: Array<{
    type: "replied_to" | "quoted" | "retweeted";
    id: string;
  }>;
  entities?: {
    urls?: Array<{
      url?: string;
      expanded_url?: string;
      unwound_url?: string;
      title?: string;
    }>;
  };
}

interface RawXApiUser {
  id: string;
  username: string;
  name?: string;
}

interface RawXLookupResponse {
  data?: RawXApiTweet | RawXApiTweet[];
  includes?: {
    users?: RawXApiUser[];
    tweets?: RawXApiTweet[];
  };
}

function toTweetNode(
  raw: RawXApiTweet,
  usersById: Map<string, RawXApiUser>,
): TwitterTweetNode {
  const user = raw.author_id ? usersById.get(raw.author_id) : undefined;
  const fullText = raw.note_tweet?.text?.trim() || raw.text;
  const repliedTo = raw.referenced_tweets?.find(
    (r) => r.type === "replied_to",
  )?.id;
  const quoted = raw.referenced_tweets?.find((r) => r.type === "quoted")?.id;
  const expandedUrls = (raw.entities?.urls ?? [])
    .map((u) => ({
      url: u.unwound_url || u.expanded_url || u.url || "",
      ...(u.title ? { title: u.title } : {}),
    }))
    .filter(
      (u) =>
        Boolean(u.url) &&
        !u.url.includes("twitter.com/") &&
        !u.url.includes("x.com/"),
    );

  return {
    id: raw.id,
    text: fullText,
    authorId: raw.author_id ?? "",
    authorHandle: user?.username ?? "unknown",
    authorName: user?.name,
    conversationId: raw.conversation_id ?? raw.id,
    createdAt: raw.created_at,
    inReplyToTweetId: repliedTo,
    quotedTweetId: quoted,
    expandedUrls,
  };
}

async function xGet<T>(pathWithQuery: string): Promise<T> {
  const token = process.env.TWITTER_BEARER_TOKEN;
  if (!token) {
    throw new Error("TWITTER_BEARER_TOKEN is not configured");
  }
  const res = await fetch(`${X_API_BASE}${pathWithQuery}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (res.status === 402 || body.includes("credits-depleted")) {
      throw new Error(
        "X API search returned 402 (Credits Depleted). Add API credits under Billing -> Credits in console.x.com to use bulk search, or paste any Tweet URL directly above (which works for free without API credits).",
      );
    }
    throw new Error(
      `X API request failed (${res.status}): ${body.slice(0, 200)}`,
    );
  }
  return (await res.json()) as T;
}

const TWEET_LOOKUP_PARAMS =
  "expansions=author_id,referenced_tweets.id,referenced_tweets.id.author_id&tweet.fields=author_id,conversation_id,created_at,entities,note_tweet,referenced_tweets&user.fields=id,name,username";

/**
 * @notice Fetch a single tweet along with its expanded author and immediate referenced tweets.
 */
export async function fetchTweetWithReferences(tweetId: string): Promise<{
  tweet: TwitterTweetNode;
  referencedById: Map<string, TwitterTweetNode>;
} | null> {
  const payload = await xGet<RawXLookupResponse>(
    `/tweets/${encodeURIComponent(tweetId)}?${TWEET_LOOKUP_PARAMS}`,
  );
  const rawTweet =
    payload.data && !Array.isArray(payload.data) ? payload.data : null;
  if (!rawTweet) return null;

  const usersById = new Map<string, RawXApiUser>();
  for (const u of payload.includes?.users ?? []) {
    usersById.set(u.id, u);
  }

  const referencedById = new Map<string, TwitterTweetNode>();
  for (const t of payload.includes?.tweets ?? []) {
    referencedById.set(t.id, toTweetNode(t, usersById));
  }

  return {
    tweet: toTweetNode(rawTweet, usersById),
    referencedById,
  };
}

/**
 * @notice Format an assembled thread + quote + link context into a clean prompt block for the LLM.
 */
export function formatThreadContextForPrompt(ctx: {
  targetTweet: TwitterTweetNode;
  rootTweet: TwitterTweetNode;
  parentChain: TwitterTweetNode[];
  quotedTweet: TwitterTweetNode | null;
}): string {
  const lines: string[] = [];

  if (ctx.parentChain.length > 0) {
    lines.push("THREAD HISTORY (oldest to newest):");
    for (const node of ctx.parentChain) {
      lines.push(`- @${node.authorHandle}: "${node.text}"`);
      for (const link of node.expandedUrls) {
        lines.push(
          `  [Link: ${link.url}${link.title ? ` — "${link.title}"` : ""}]`,
        );
      }
    }
    lines.push("");
  }

  lines.push(
    `CURRENT TWEET by @${ctx.targetTweet.authorHandle}: "${ctx.targetTweet.text}"`,
  );
  for (const link of ctx.targetTweet.expandedUrls) {
    lines.push(
      `  [Link: ${link.url}${link.title ? ` — "${link.title}"` : ""}]`,
    );
  }

  if (ctx.quotedTweet) {
    lines.push("");
    lines.push(
      `QUOTED TWEET by @${ctx.quotedTweet.authorHandle}: "${ctx.quotedTweet.text}"`,
    );
    for (const link of ctx.quotedTweet.expandedUrls) {
      lines.push(
        `  [Link: ${link.url}${link.title ? ` — "${link.title}"` : ""}]`,
      );
    }
  }

  return lines.join("\n");
}

interface RawSyndicationTweet {
  id_str?: string;
  text?: string;
  created_at?: string;
  in_reply_to_status_id_str?: string;
  user?: {
    id_str?: string;
    name?: string;
    screen_name?: string;
  };
  entities?: {
    urls?: Array<{
      url?: string;
      expanded_url?: string;
    }>;
  };
  parent?: RawSyndicationTweet;
  quoted_tweet?: RawSyndicationTweet;
}

function syndicationToNode(raw: RawSyndicationTweet): TwitterTweetNode {
  const id = raw.id_str ?? "";
  const expandedUrls = (raw.entities?.urls ?? [])
    .map((u) => ({ url: u.expanded_url || u.url || "" }))
    .filter(
      (u) =>
        Boolean(u.url) &&
        !u.url.includes("twitter.com/") &&
        !u.url.includes("x.com/"),
    );

  return {
    id,
    text: raw.text ?? "",
    authorId: raw.user?.id_str ?? "",
    authorHandle: raw.user?.screen_name ?? "unknown",
    authorName: raw.user?.name,
    conversationId: raw.parent?.id_str ?? id,
    createdAt: raw.created_at,
    inReplyToTweetId: raw.in_reply_to_status_id_str ?? raw.parent?.id_str,
    quotedTweetId: raw.quoted_tweet?.id_str,
    expandedUrls,
  };
}

/**
 * @notice Free fallback that fetches a tweet, its parent reply chain, and quoted tweet
 *         from X's public syndication endpoint without consuming X API v2 credits.
 */
export async function assembleTweetContextViaSyndication(
  tweetId: string,
  maxAncestors = 5,
): Promise<AssembledTweetContext | null> {
  try {
    const res = await fetch(
      `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(tweetId)}&token=x`,
    );
    if (!res.ok) return null;
    const raw = (await res.json()) as RawSyndicationTweet;
    if (!raw?.id_str || !raw?.text) return null;

    const targetTweet = syndicationToNode(raw);
    const quotedTweet = raw.quoted_tweet?.text
      ? syndicationToNode(raw.quoted_tweet)
      : null;

    const ancestorsNewestFirst: TwitterTweetNode[] = [];
    let cursorParent = raw.parent;
    let cursorId = targetTweet.inReplyToTweetId;

    while (
      (cursorParent || cursorId) &&
      ancestorsNewestFirst.length < maxAncestors
    ) {
      if (cursorParent?.id_str && cursorParent.text) {
        const node = syndicationToNode(cursorParent);
        ancestorsNewestFirst.push(node);
        cursorId = node.inReplyToTweetId;
        cursorParent = cursorParent.parent;
      } else if (cursorId) {
        const parentRes = await fetch(
          `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(cursorId)}&token=x`,
        ).catch(() => null);
        if (!parentRes || !parentRes.ok) break;
        const parentRaw = (await parentRes.json()) as RawSyndicationTweet;
        if (!parentRaw?.id_str || !parentRaw.text) break;
        const node = syndicationToNode(parentRaw);
        ancestorsNewestFirst.push(node);
        cursorId = node.inReplyToTweetId;
        cursorParent = parentRaw.parent;
      } else {
        break;
      }
    }

    const parentChain = ancestorsNewestFirst.reverse();
    const rootTweet = parentChain[0] ?? targetTweet;

    return {
      targetTweet,
      rootTweet,
      parentChain,
      quotedTweet,
      formattedContext: formatThreadContextForPrompt({
        targetTweet,
        rootTweet,
        parentChain,
        quotedTweet,
      }),
    };
  } catch {
    return null;
  }
}

/**
 * @notice Walk up the parent reply chain (up to 5 ancestors + root tweet) and include quoted tweets.
 * @dev Uses X API v2 when available and falls back to X's public syndication endpoint if credits are depleted.
 */
export async function assembleTweetContext(
  tweetId: string,
  maxAncestors = 5,
): Promise<AssembledTweetContext | null> {
  if (!isTwitterReadConfigured()) {
    return assembleTweetContextViaSyndication(tweetId, maxAncestors);
  }
  const initial = await fetchTweetWithReferences(tweetId).catch(() => null);
  if (!initial) {
    return assembleTweetContextViaSyndication(tweetId, maxAncestors);
  }

  const { tweet: targetTweet, referencedById } = initial;
  const quotedTweet = targetTweet.quotedTweetId
    ? (referencedById.get(targetTweet.quotedTweetId) ?? null)
    : null;

  const ancestorsNewestFirst: TwitterTweetNode[] = [];
  let cursorId = targetTweet.inReplyToTweetId;

  while (cursorId && ancestorsNewestFirst.length < maxAncestors) {
    const cached = referencedById.get(cursorId);
    if (cached) {
      ancestorsNewestFirst.push(cached);
      cursorId = cached.inReplyToTweetId;
      if (cursorId && !referencedById.has(cursorId)) {
        const fetched = await fetchTweetWithReferences(cursorId).catch(
          () => null,
        );
        if (fetched) {
          for (const [k, v] of fetched.referencedById) {
            referencedById.set(k, v);
          }
          referencedById.set(fetched.tweet.id, fetched.tweet);
        }
      }
    } else {
      const fetched = await fetchTweetWithReferences(cursorId).catch(
        () => null,
      );
      if (!fetched) break;
      ancestorsNewestFirst.push(fetched.tweet);
      for (const [k, v] of fetched.referencedById) {
        referencedById.set(k, v);
      }
      cursorId = fetched.tweet.inReplyToTweetId;
    }
  }

  // Ensure root conversation tweet is present if not already in ancestors
  const parentChain = ancestorsNewestFirst.reverse();
  let rootTweet = parentChain[0] ?? targetTweet;
  if (
    targetTweet.conversationId &&
    targetTweet.conversationId !== targetTweet.id &&
    !parentChain.some((n) => n.id === targetTweet.conversationId)
  ) {
    const rootFetched = await fetchTweetWithReferences(
      targetTweet.conversationId,
    ).catch(() => null);
    if (rootFetched) {
      rootTweet = rootFetched.tweet;
      parentChain.unshift(rootTweet);
    }
  }

  return {
    targetTweet,
    rootTweet,
    parentChain,
    quotedTweet,
    formattedContext: formatThreadContextForPrompt({
      targetTweet,
      rootTweet,
      parentChain,
      quotedTweet,
    }),
  };
}

async function postTweetBody(body: {
  text: string;
  reply?: { in_reply_to_tweet_id: string };
}): Promise<{ id: string }> {
  const apiKey = process.env.TWITTER_API_KEY;
  const apiSecret = process.env.TWITTER_API_SECRET;
  const accessToken = process.env.TWITTER_ACCESS_TOKEN;
  const accessTokenSecret = process.env.TWITTER_ACCESS_TOKEN_SECRET;

  if (!apiKey || !apiSecret || !accessToken || !accessTokenSecret) {
    throw new Error(
      "X write credentials (TWITTER_API_KEY, TWITTER_API_SECRET, TWITTER_ACCESS_TOKEN, TWITTER_ACCESS_TOKEN_SECRET) are required to post.",
    );
  }

  const url = `${X_API_BASE}/tweets`;
  const authHeader = buildOAuth1Header({
    method: "POST",
    url,
    apiKey,
    apiSecret,
    accessToken,
    accessTokenSecret,
  });

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`X POST /2/tweets failed (${res.status}): ${errText}`);
  }

  const json = (await res.json()) as { data?: { id?: string } };
  if (!json.data?.id) {
    throw new Error("X POST /2/tweets returned no tweet ID");
  }
  return { id: json.data.id };
}

/**
 * @notice Post an original tweet on X as `@PhraseAlert`.
 * @dev Self-serve X API access rejects replies and quote posts unless the other
 *      account mentioned @PhraseAlert. Famous-account alerts use this instead.
 */
export async function postTweet(params: {
  text: string;
}): Promise<{ id: string }> {
  return postTweetBody({ text: params.text.slice(0, 280) });
}

/**
 * @notice Post a reply tweet on X as `@PhraseAlert`.
 * @dev Only succeeds when the target post mentions @PhraseAlert, quotes it, or
 *      was written by this account.
 */
export async function postTweetReply(params: {
  inReplyToTweetId: string;
  text: string;
}): Promise<{ id: string }> {
  return postTweetBody({
    text: params.text.slice(0, 280),
    reply: {
      in_reply_to_tweet_id: params.inReplyToTweetId,
    },
  });
}

/**
 * @notice Search recent tweets (e.g. `@PhraseAlert` mentions or curated famous accounts).
 */
export async function searchRecentTweets(
  query: string,
  maxResults = 20,
): Promise<TwitterTweetNode[]> {
  const clamped = Math.max(10, Math.min(100, maxResults));
  const payload = await xGet<RawXLookupResponse>(
    `/tweets/search/recent?query=${encodeURIComponent(query)}&max_results=${clamped}&${TWEET_LOOKUP_PARAMS}`,
  );
  const rawList = Array.isArray(payload.data) ? payload.data : [];
  const usersById = new Map<string, RawXApiUser>();
  for (const u of payload.includes?.users ?? []) {
    usersById.set(u.id, u);
  }
  return rawList.map((raw) => toTweetNode(raw, usersById));
}
