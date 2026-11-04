/**
 * @title Plain HTTP page fetch
 * @notice Last-resort text extract when the search provider returns no page body.
 * @dev Public http(s) URLs only. Script, style, nav, and footer tags are stripped.
 */

const FETCH_TIMEOUT_MS = 8_000;
const MAX_BYTES = 1_000_000;
const MAX_TEXT = 12_000;

/** @notice True for public http(s) URLs. Local and private hosts are refused. */
export function isPublicHttpUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    host === "::1"
  ) {
    return false;
  }
  if (
    /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)
  ) {
    return false;
  }
  return true;
}

/** @notice Strip tags and collapse whitespace. Exported for unit tests. */
export function htmlToText(html: string): string {
  const withoutNoise = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  return decodeEntities(withoutNoise).replace(/\s+/g, " ").trim();
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => {
      const n = Number(code);
      return n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : " ";
    });
}

/** @dev Read at most MAX_BYTES, cancelling the stream as soon as it exceeds the cap. */
async function readBoundedBody(response: Response): Promise<Uint8Array | null> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BYTES) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength <= MAX_BYTES ? bytes : null;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * @notice Fetch a public page and return its visible text, or null on failure.
 * @dev Timeouts, non-text bodies, and oversized responses return null.
 */
export async function fetchPageText(rawUrl: string): Promise<string | null> {
  if (!isPublicHttpUrl(rawUrl)) return null;

  try {
    const response = await fetch(rawUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        accept: "text/html, text/plain, application/xhtml+xml",
        "user-agent": "PhraseAlert/1.0",
      },
    });
    if (!response.ok) return null;

    const type = response.headers.get("content-type") ?? "";
    if (type && !/html|text|xml|json/i.test(type)) return null;

    const bytes = await readBoundedBody(response);
    if (!bytes || bytes.byteLength === 0) return null;

    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const text =
      /html|xml/i.test(type) || decoded.trim().startsWith("<")
        ? htmlToText(decoded)
        : decoded.replace(/\s+/g, " ").trim();
    if (!text) return null;
    return text.slice(0, MAX_TEXT);
  } catch {
    return null;
  }
}
