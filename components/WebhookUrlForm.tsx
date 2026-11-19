"use client";

/**
 * @title Webhook URL form
 * @notice Save, test, or rotate the Max outbound trigger webhook.
 */
import { useState } from "react";

interface WebhookUrlFormProps {
  webhookUrl: string | null;
}

export function WebhookUrlForm({ webhookUrl }: WebhookUrlFormProps) {
  const [url, setUrl] = useState(webhookUrl ?? "");
  const [savedUrl, setSavedUrl] = useState(webhookUrl ?? "");
  const [secret, setSecret] = useState<string | null>(null);
  const [secretMasked, setSecretMasked] = useState<string | null>(null);
  const [request, setRequest] = useState<
    | { phase: "idle" }
    | { phase: "saving"; which: "save" | "test" | "rotate" }
    | { phase: "saved"; message: string }
    | { phase: "error"; message: string }
  >({ phase: "idle" });

  async function save(opts: { sendTest?: boolean; rotateSecret?: boolean }) {
    setRequest({
      phase: "saving",
      which: opts.rotateSecret ? "rotate" : opts.sendTest ? "test" : "save",
    });
    try {
      const res = await fetch("/api/billing/webhook", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: url.trim() || null,
          sendTest: opts.sendTest,
          rotateSecret: opts.rotateSecret,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not save webhook");
      setUrl(data.webhookUrl ?? "");
      setSavedUrl(data.webhookUrl ?? "");
      setSecret(data.webhookSecret ?? null);
      setSecretMasked(data.webhookSecretMasked ?? null);
      if (!data.webhookUrl) {
        setRequest({ phase: "saved", message: "Webhook removed." });
      } else if (opts.sendTest) {
        setRequest({ phase: "saved", message: "Saved and sent a test POST." });
      } else if (opts.rotateSecret || data.generatedSecret) {
        setRequest({
          phase: "saved",
          message:
            "Saved. Copy the signing secret now, as it is shown in full once.",
        });
      } else {
        setRequest({
          phase: "saved",
          message: "Webhook URL saved for Max alerts.",
        });
      }
    } catch (err) {
      setRequest({
        phase: "error",
        message: err instanceof Error ? err.message : "Could not save webhook",
      });
    }
  }

  return (
    <div className="sms-phone-form" id="webhook">
      <h3>Webhook alerts</h3>
      <p className="sms-phone-hint">
        {savedUrl
          ? "We POST signed JSON here when an alert triggers. Verify with X-PhraseAlert-Signature (HMAC-SHA256 over timestamp.body)."
          : "Add an HTTPS URL to receive a signed POST when an alert triggers."}
      </p>
      {request.phase === "error" && (
        <p className="form-error">{request.message}</p>
      )}
      <div className="sms-phone-row">
        <input
          className="sms-phone-input"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com/phrasealert"
          autoComplete="off"
          aria-label="Webhook URL for Max alerts"
        />
        <button
          className="btn btn-primary btn-small"
          type="button"
          disabled={request.phase === "saving"}
          onClick={() => void save({})}
        >
          {request.phase === "saving" && request.which === "save"
            ? "Saving…"
            : "Save URL"}
        </button>
        <button
          className="btn btn-ghost btn-small"
          type="button"
          disabled={request.phase === "saving" || !url.trim()}
          onClick={() => void save({ sendTest: true })}
        >
          {request.phase === "saving" && request.which === "test"
            ? "Sending…"
            : "Save & test"}
        </button>
        <button
          className="btn btn-ghost btn-small"
          type="button"
          disabled={request.phase === "saving" || !savedUrl}
          onClick={() => void save({ rotateSecret: true })}
        >
          {request.phase === "saving" && request.which === "rotate"
            ? "Rotating…"
            : "Rotate secret"}
        </button>
      </div>
      {secret && (
        <p className="billing-note">
          Signing secret: <code>{secret}</code>
        </p>
      )}
      {!secret && secretMasked && (
        <p className="billing-note">Signing secret: {secretMasked}</p>
      )}
      {request.phase === "saved" && (
        <p className="billing-note">{request.message}</p>
      )}
    </div>
  );
}
