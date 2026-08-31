/**
 * @title Outbound trigger webhooks (Max)
 * @notice POSTs signed WatchFindings JSON to a user-saved HTTPS URL when a watch fires.
 * @dev Hostname-only SSRF checks (no DNS resolve). Failures throw so the caller can log.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { WatchFindings } from "@/lib/findings";

export const WEBHOOK_TIMEOUT_MS = 5_000;
export const WEBHOOK_USER_AGENT = "PhraseAlert-Webhook/1.0";
export const WEBHOOK_SECRET_PREFIX = "whsec_";
export const MAX_WEBHOOK_URL_LENGTH = 2048;

export const WebhookPutBodySchema = z.object({
  url: z.string().trim().max(MAX_WEBHOOK_URL_LENGTH).nullable(),
  sendTest: z.boolean().optional(),
  rotateSecret: z.boolean().optional(),
});

export type WebhookSaveInput = {
  url: string | null;
  rotateSecret?: boolean;
  existingUrl: string | null;
  existingSecret: string | null;
};

export type WebhookSaveResult =
  | { ok: true; url: null; secret: null; generatedSecret: false }
  | { ok: true; url: string; secret: string; generatedSecret: boolean }
  | { ok: false; error: string };

export interface WebhookEnvelope {
  event: "watch.triggered";
  id: string;
  created_at: string;
  findings: WatchFindings;
}

/** @notice Random HMAC secret (`whsec_` + 32 bytes hex). */
export function generateWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomBytes(32).toString("hex")}`;
}

/** @notice Mask a secret as `whsec_••••last4` (or `••••` when too short). */
export function maskWebhookSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return "";
  const last4 = trimmed.slice(-4);
  return `${WEBHOOK_SECRET_PREFIX}••••${last4}`;
}

function parseIpv4(hostname: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!m) return null;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] as [
    number,
    number,
    number,
    number,
  ];
  if (parts.some((n) => n > 255)) return null;
  return parts;
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = parseIpv4(hostname);
  if (!parts) return false;
  const [a, b] = parts;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function unwrapIpv6(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
}

function isBlockedIpv6(hostname: string): boolean {
  const host = unwrapIpv6(hostname).toLowerCase();
  if (!host.includes(":")) return false;
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
  if (host.startsWith("fe80:")) return true;
  if (host.startsWith("fc") || host.startsWith("fd")) return true;
  const dotted = host.match(/:ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted && isPrivateIpv4(dotted[1]!)) return true;
  const hexMapped = host.match(/:ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hexMapped) {
    const hi = Number.parseInt(hexMapped[1]!, 16);
    const lo = Number.parseInt(hexMapped[2]!, 16);
    const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
    if (isPrivateIpv4(ipv4)) return true;
  }
  return false;
}

/** @notice True when the hostname must not receive an outbound POST. */
export function isBlockedWebhookHostname(hostname: string): boolean {
  const host = unwrapIpv6(hostname).replace(/\.$/, "").toLowerCase();
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host === "metadata.google.internal") return true;
  if (isPrivateIpv4(host) || isBlockedIpv6(host)) return true;
  return false;
}

/**
 * @notice Normalize user input to an https URL, or null if unsafe/invalid.
 */
export function normalizeWebhookUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > MAX_WEBHOOK_URL_LENGTH) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (isBlockedWebhookHostname(parsed.hostname)) return null;

  return parsed.toString();
}

export function buildWebhookEnvelope(
  findings: WatchFindings,
  createdAt = new Date().toISOString(),
): WebhookEnvelope {
  return {
    event: "watch.triggered",
    id: findings.checkId ?? findings.watchId,
    created_at: createdAt,
    findings,
  };
}

/** @notice HMAC-SHA256 over `timestamp.rawBody`, prefixed with `sha256=`. */
export function signWebhookPayload(
  secret: string,
  timestamp: string,
  body: string,
): string {
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
  return `sha256=${digest}`;
}

/** @notice Constant-time check of an `X-PhraseAlert-Signature` header. */
export function verifyWebhookSignature(
  secret: string,
  timestamp: string,
  body: string,
  header: string,
): boolean {
  if (!header) return false;
  const expected = signWebhookPayload(secret, timestamp, body);
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function webhookRequestHeaders(
  secret: string,
  timestamp: string,
  body: string,
): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "User-Agent": WEBHOOK_USER_AGENT,
    "X-PhraseAlert-Signature": signWebhookPayload(secret, timestamp, body),
    "X-PhraseAlert-Timestamp": timestamp,
  };
}

/**
 * @notice Resolve a save/clear/rotate without touching the DB.
 */
export function resolveWebhookSave(input: WebhookSaveInput): WebhookSaveResult {
  if (input.url === null || input.url.trim() === "") {
    return { ok: true, url: null, secret: null, generatedSecret: false };
  }

  const normalized = normalizeWebhookUrl(input.url);
  if (!normalized) {
    return { ok: false, error: "Enter a valid HTTPS webhook URL" };
  }

  const rotate = Boolean(input.rotateSecret) || !input.existingSecret;
  const secret = rotate ? generateWebhookSecret() : input.existingSecret!;
  return { ok: true, url: normalized, secret, generatedSecret: rotate };
}

/**
 * @notice POST the signed trigger envelope. Throws on non-2xx or network error.
 */
export async function sendWatchTriggeredWebhook(
  url: string,
  secret: string,
  findings: WatchFindings,
  now = new Date(),
): Promise<void> {
  const createdAt = now.toISOString();
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const body = JSON.stringify(buildWebhookEnvelope(findings, createdAt));
  const res = await fetch(url, {
    method: "POST",
    headers: webhookRequestHeaders(secret, timestamp, body),
    body,
    signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Webhook POST failed: ${res.status} ${text.slice(0, 200)}`);
  }
}

/** @notice Send a dummy trigger payload so the user can verify the receiver. */
export async function sendTestWebhook(
  url: string,
  secret: string,
): Promise<void> {
  await sendWatchTriggeredWebhook(url, secret, {
    watchId: "test",
    checkId: "test",
    rawInput: "Test alert",
    clarified: "Test alert",
    summary: "This is a PhraseAlert webhook test. Your endpoint is configured.",
    decideReasoning: "test",
    confidence: 1,
    triggeredAt: new Date().toISOString(),
    sources: [],
  });
}
