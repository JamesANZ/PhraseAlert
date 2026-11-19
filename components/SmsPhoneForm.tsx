"use client";

/**
 * @title SMS phone form
 * @notice Save or test the E.164 number used for Plus/Max SMS alerts.
 */
import { useState } from "react";

interface SmsPhoneFormProps {
  phoneE164: string | null;
  compact?: boolean;
}

export function SmsPhoneForm({
  phoneE164,
  compact = false,
}: SmsPhoneFormProps) {
  const [phone, setPhone] = useState(phoneE164 ?? "");
  const [savedPhone, setSavedPhone] = useState(phoneE164 ?? "");
  const [request, setRequest] = useState<
    | { phase: "idle" }
    | { phase: "saving"; which: "phone" | "phone-test" }
    | { phase: "saved"; message: string }
    | { phase: "error"; message: string }
  >({ phase: "idle" });

  async function savePhone(sendTest: boolean) {
    setRequest({ phase: "saving", which: sendTest ? "phone-test" : "phone" });
    try {
      const res = await fetch("/api/billing/phone", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phone.trim() || null,
          sendTest,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not save phone");
      setPhone(data.phoneE164 ?? "");
      setSavedPhone(data.phoneE164 ?? "");
      setRequest({
        phase: "saved",
        message: sendTest
          ? "Saved and sent a test SMS."
          : data.phoneE164
            ? "Phone saved for SMS alerts."
            : "Phone removed.",
      });
    } catch (err) {
      setRequest({
        phase: "error",
        message: err instanceof Error ? err.message : "Could not save phone",
      });
    }
  }

  return (
    <div className={`sms-phone-form${compact ? " compact" : ""}`} id="sms">
      <h3>{compact ? "SMS" : "SMS alerts"}</h3>
      <p className="sms-phone-hint">
        {savedPhone
          ? "We text this number when an alert triggers."
          : "Add a number to get a text when an alert triggers. Use an international format with country code (e.g. +14155552671)."}
      </p>
      {request.phase === "error" && (
        <p className="form-error">{request.message}</p>
      )}
      <div className="sms-phone-row">
        <input
          className="sms-phone-input"
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="+14155552671"
          autoComplete="tel"
          aria-label="Phone number for SMS"
        />
        <button
          className="btn btn-primary btn-small"
          type="button"
          disabled={request.phase === "saving"}
          onClick={() => void savePhone(false)}
        >
          {request.phase === "saving" && request.which === "phone"
            ? "Saving…"
            : "Save phone"}
        </button>
        <button
          className="btn btn-ghost btn-small"
          type="button"
          disabled={request.phase === "saving" || !phone.trim()}
          onClick={() => void savePhone(true)}
        >
          {request.phase === "saving" && request.which === "phone-test"
            ? "Sending…"
            : "Save & test SMS"}
        </button>
      </div>
      {request.phase === "saved" && (
        <p className="billing-note">{request.message}</p>
      )}
    </div>
  );
}
