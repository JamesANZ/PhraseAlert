import { afterEach, describe, expect, it, vi } from "vitest";
import type { WatchFindings } from "@/lib/findings";
import {
  MAX_WEBHOOK_URL_LENGTH,
  WEBHOOK_TIMEOUT_MS,
  WEBHOOK_USER_AGENT,
  WebhookPutBodySchema,
  buildWebhookEnvelope,
  generateWebhookSecret,
  maskWebhookSecret,
  normalizeWebhookUrl,
  resolveWebhookSave,
  sendTestWebhook,
  sendWatchTriggeredWebhook,
  signWebhookPayload,
  verifyWebhookSignature,
  webhookRequestHeaders,
} from "./webhook";

const findings: WatchFindings = {
  watchId: "w1",
  checkId: "c1",
  rawInput: "Tell me if fees increase",
  clarified: "Partner visa fees increase",
  summary: "Home Affairs confirmed an increase.",
  decideReasoning: "authoritative trigger",
  confidence: 0.95,
  triggeredAt: "2026-09-01T00:00:00.000Z",
  sources: [],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("normalizeWebhookUrl", () => {
  it("accepts a public https URL and trims", () => {
    expect(normalizeWebhookUrl("  https://hooks.example.com/pa  ")).toBe(
      "https://hooks.example.com/pa",
    );
  });

  it("rejects empty, http, credentials, and overlong input", () => {
    expect(normalizeWebhookUrl("")).toBeNull();
    expect(normalizeWebhookUrl("   ")).toBeNull();
    expect(normalizeWebhookUrl("http://hooks.example.com/pa")).toBeNull();
    expect(
      normalizeWebhookUrl("https://user:pass@hooks.example.com/pa"),
    ).toBeNull();
    expect(normalizeWebhookUrl("not a url")).toBeNull();
    expect(
      normalizeWebhookUrl(
        `https://hooks.example.com/${"a".repeat(MAX_WEBHOOK_URL_LENGTH)}`,
      ),
    ).toBeNull();
  });

  it("rejects localhost and special-use hostnames", () => {
    expect(normalizeWebhookUrl("https://localhost/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://app.localhost/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://printer.local/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://svc.internal/hook")).toBeNull();
    expect(
      normalizeWebhookUrl("https://metadata.google.internal/hook"),
    ).toBeNull();
  });

  it("rejects private, loopback, link-local, and CGNAT IPv4", () => {
    expect(normalizeWebhookUrl("https://127.0.0.1/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://0.0.0.0/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://10.0.0.8/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://172.16.1.1/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://172.31.255.1/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://192.168.1.10/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://169.254.169.254/latest")).toBeNull();
    expect(normalizeWebhookUrl("https://100.64.0.1/hook")).toBeNull();
  });

  it("rejects IPv6 loopback, unique-local, and link-local", () => {
    expect(normalizeWebhookUrl("https://[::1]/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://[fd12::1]/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://[fc00::1]/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://[fe80::1]/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://[::ffff:127.0.0.1]/hook")).toBeNull();
    expect(normalizeWebhookUrl("https://[::ffff:7f00:1]/hook")).toBeNull();
  });

  it("allows a public IPv4 https host", () => {
    expect(normalizeWebhookUrl("https://8.8.8.8/hook")).toBe(
      "https://8.8.8.8/hook",
    );
  });
});

describe("secrets", () => {
  it("generates unique whsec_ secrets and masks last 4", () => {
    const a = generateWebhookSecret();
    const b = generateWebhookSecret();
    expect(a).toMatch(/^whsec_[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
    expect(maskWebhookSecret(a)).toBe(`whsec_••••${a.slice(-4)}`);
    expect(maskWebhookSecret("")).toBe("");
  });
});

describe("payload signing", () => {
  const secret = "whsec_testsecret";
  const timestamp = "1710000000";

  it("builds a stable envelope and signs timestamp.body", () => {
    const envelope = buildWebhookEnvelope(findings, "2026-09-01T00:00:00.000Z");
    expect(envelope).toEqual({
      event: "watch.triggered",
      id: "c1",
      created_at: "2026-09-01T00:00:00.000Z",
      findings,
    });
    const body = JSON.stringify(envelope);
    const header = signWebhookPayload(secret, timestamp, body);
    expect(header.startsWith("sha256=")).toBe(true);
    expect(verifyWebhookSignature(secret, timestamp, body, header)).toBe(true);
  });

  it("rejects a wrong secret, tampered body, or missing header", () => {
    const body = JSON.stringify(buildWebhookEnvelope(findings));
    const header = signWebhookPayload(secret, timestamp, body);
    expect(verifyWebhookSignature("other", timestamp, body, header)).toBe(
      false,
    );
    expect(verifyWebhookSignature(secret, timestamp, `${body} `, header)).toBe(
      false,
    );
    expect(verifyWebhookSignature(secret, timestamp, body, "")).toBe(false);
    expect(verifyWebhookSignature(secret, timestamp, body, "sha256=00")).toBe(
      false,
    );
  });

  it("falls back to watchId when checkId is null", () => {
    expect(buildWebhookEnvelope({ ...findings, checkId: null }, "t").id).toBe(
      "w1",
    );
  });
});

describe("sendWatchTriggeredWebhook", () => {
  it("POSTs signed JSON with the expected headers and 5s abort", async () => {
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const now = new Date("2026-09-01T00:00:00.000Z");

    await sendWatchTriggeredWebhook(
      "https://hooks.example.com/pa",
      "whsec_abc",
      findings,
      now,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const [url, init] = call;
    expect(url).toBe("https://hooks.example.com/pa");
    expect(init.method).toBe("POST");
    const body = String(init.body);
    const timestamp = String(Math.floor(now.getTime() / 1000));
    const headers = webhookRequestHeaders("whsec_abc", timestamp, body);
    expect(init.headers).toMatchObject({
      "Content-Type": "application/json",
      "User-Agent": WEBHOOK_USER_AGENT,
      "X-PhraseAlert-Signature": headers["X-PhraseAlert-Signature"],
      "X-PhraseAlert-Timestamp": timestamp,
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const parsed = JSON.parse(body);
    expect(parsed.event).toBe("watch.triggered");
    expect(parsed.findings.watchId).toBe("w1");
    expect(WEBHOOK_TIMEOUT_MS).toBe(5_000);
  });

  it("throws on non-2xx and network errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status: 500 })),
    );
    await expect(
      sendWatchTriggeredWebhook(
        "https://hooks.example.com/pa",
        "whsec_abc",
        findings,
      ),
    ).rejects.toThrow(/Webhook POST failed: 500/);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    await expect(
      sendWatchTriggeredWebhook(
        "https://hooks.example.com/pa",
        "whsec_abc",
        findings,
      ),
    ).rejects.toThrow("network down");
  });
});

describe("sendTestWebhook", () => {
  it("POSTs dummy findings on the same path", async () => {
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendTestWebhook("https://hooks.example.com/pa", "whsec_abc");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const testCall = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    const body = JSON.parse(String(testCall[1].body));
    expect(body.findings.watchId).toBe("test");
    expect(body.event).toBe("watch.triggered");
  });
});

describe("resolveWebhookSave", () => {
  it("clears the URL and secret", () => {
    expect(
      resolveWebhookSave({
        url: null,
        existingUrl: "https://hooks.example.com/pa",
        existingSecret: "whsec_old",
      }),
    ).toEqual({
      ok: true,
      url: null,
      secret: null,
      generatedSecret: false,
    });
    expect(
      resolveWebhookSave({
        url: "  ",
        existingUrl: "https://hooks.example.com/pa",
        existingSecret: "whsec_old",
      }).ok,
    ).toBe(true);
  });

  it("rejects an invalid URL so a test ping cannot persist it", () => {
    const result = resolveWebhookSave({
      url: "http://hooks.example.com/pa",
      existingUrl: null,
      existingSecret: null,
    });
    expect(result).toEqual({
      ok: false,
      error: "Enter a valid HTTPS webhook URL",
    });
  });

  it("generates a secret on first save and keeps it unless rotated", () => {
    const first = resolveWebhookSave({
      url: "https://hooks.example.com/pa",
      existingUrl: null,
      existingSecret: null,
    });
    expect(first.ok).toBe(true);
    if (!first.ok || !first.url) throw new Error("expected save");
    expect(first.generatedSecret).toBe(true);
    expect(first.secret.startsWith("whsec_")).toBe(true);

    const keep = resolveWebhookSave({
      url: "https://hooks.example.com/pa",
      existingUrl: first.url,
      existingSecret: first.secret,
    });
    expect(keep).toEqual({
      ok: true,
      url: "https://hooks.example.com/pa",
      secret: first.secret,
      generatedSecret: false,
    });

    const rotated = resolveWebhookSave({
      url: "https://hooks.example.com/pa",
      rotateSecret: true,
      existingUrl: first.url,
      existingSecret: first.secret,
    });
    expect(rotated.ok).toBe(true);
    if (!rotated.ok) throw new Error("expected rotate");
    expect(rotated.generatedSecret).toBe(true);
    expect(rotated.secret).not.toBe(first.secret);
  });
});

describe("WebhookPutBodySchema", () => {
  it("accepts a nullable url and optional flags", () => {
    expect(WebhookPutBodySchema.safeParse({ url: null }).success).toBe(true);
    expect(
      WebhookPutBodySchema.safeParse({
        url: "https://hooks.example.com/pa",
        sendTest: true,
        rotateSecret: false,
      }).success,
    ).toBe(true);
  });

  it("rejects a missing url, overlong url, or non-boolean flags", () => {
    expect(WebhookPutBodySchema.safeParse({}).success).toBe(false);
    expect(
      WebhookPutBodySchema.safeParse({
        url: `https://hooks.example.com/${"a".repeat(MAX_WEBHOOK_URL_LENGTH)}`,
      }).success,
    ).toBe(false);
    expect(
      WebhookPutBodySchema.safeParse({ url: "https://x.com", sendTest: "yes" })
        .success,
    ).toBe(false);
  });
});
