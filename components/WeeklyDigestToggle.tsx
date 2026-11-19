"use client";

/**
 * @title Weekly digest preference toggle
 * @notice Lets the user enable or disable the weekly personal + collective digest email.
 */
import { useState } from "react";

interface WeeklyDigestToggleProps {
  initialEnabled: boolean;
  compact?: boolean;
}

export function WeeklyDigestToggle({
  initialEnabled,
  compact = false,
}: WeeklyDigestToggleProps) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [request, setRequest] = useState<
    | { phase: "idle" }
    | { phase: "saving" }
    | { phase: "saved"; message: string }
    | { phase: "error"; message: string }
  >({ phase: "idle" });

  async function toggleDigest(next: boolean) {
    setRequest({ phase: "saving" });
    try {
      const res = await fetch("/api/digest/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? "Could not update digest preference");
      }
      setEnabled(Boolean(data.weeklyDigestEnabled));
      setRequest({
        phase: "saved",
        message: data.weeklyDigestEnabled
          ? "Weekly digest enabled."
          : "Weekly digest paused.",
      });
    } catch (err) {
      setRequest({
        phase: "error",
        message:
          err instanceof Error ? err.message : "Could not update preference",
      });
    }
  }

  return (
    <div
      className={`sms-phone-form${compact ? " compact" : ""}`}
      id="weekly-digest"
    >
      <h3>{compact ? "Weekly digest" : "Weekly digest email"}</h3>
      <p className="sms-phone-hint">
        {enabled
          ? "Each week you'll get a summary of alerts that triggered or recorded findings, plus related public updates from other alerts that match your topics. Page-specific alerts are not included in those public updates."
          : "Weekly digest emails are turned off. Trigger emails, texts, and webhooks still send when an alert fires."}
      </p>
      {request.phase === "error" && (
        <p className="form-error">{request.message}</p>
      )}
      <div className="sms-phone-row">
        <button
          className={`btn ${enabled ? "btn-ghost" : "btn-primary"} btn-small`}
          type="button"
          disabled={request.phase === "saving"}
          onClick={() => void toggleDigest(!enabled)}
        >
          {request.phase === "saving"
            ? "Saving…"
            : enabled
              ? "Pause weekly digest"
              : "Enable weekly digest"}
        </button>
      </div>
      {request.phase === "saved" && (
        <p className="billing-note">{request.message}</p>
      )}
    </div>
  );
}
