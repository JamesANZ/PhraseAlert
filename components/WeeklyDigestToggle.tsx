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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function toggleDigest(next: boolean) {
    setLoading(true);
    setError("");
    setMessage("");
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
      setMessage(
        data.weeklyDigestEnabled
          ? "Weekly digest enabled."
          : "Weekly digest paused.",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update preference",
      );
    } finally {
      setLoading(false);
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
          ? "You'll receive a weekly summary of your triggered/findings alerts plus related public updates from other alerts matching your topics."
          : "Weekly digest emails are turned off. Instant alert notifications are unchanged."}
      </p>
      {error && <p className="form-error">{error}</p>}
      <div className="sms-phone-row">
        <button
          className={`btn ${enabled ? "btn-ghost" : "btn-primary"} btn-small`}
          type="button"
          disabled={loading}
          onClick={() => void toggleDigest(!enabled)}
        >
          {loading
            ? "Saving…"
            : enabled
              ? "Pause weekly digest"
              : "Enable weekly digest"}
        </button>
      </div>
      {message && <p className="billing-note">{message}</p>}
    </div>
  );
}
