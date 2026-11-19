"use client";

import Link from "next/link";
import { useState } from "react";
import type { TwitterCandidateRow } from "@/lib/twitter/discover";

export function TwitterAdminQueueClient({
  initialCandidates,
  defaultHandles,
}: {
  initialCandidates: TwitterCandidateRow[];
  defaultHandles: readonly string[];
}) {
  const [candidates, setCandidates] =
    useState<TwitterCandidateRow[]>(initialCandidates);
  const [tweetUrlOrId, setTweetUrlOrId] = useState("");
  const [handle, setHandle] = useState("");
  const [tweetText, setTweetText] = useState("");
  const [phraseOverride, setPhraseOverride] = useState("");
  const [handlesInput, setHandlesInput] = useState(defaultHandles.join(", "));
  const [request, setRequest] = useState<
    | { phase: "idle" }
    | { phase: "working" }
    | { phase: "done"; message: string }
    | { phase: "error"; message: string }
  >({ phase: "idle" });
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    setRequest({ phase: "working" });
    try {
      const res = await fetch("/api/twitter/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "manual",
          tweetUrlOrId: tweetUrlOrId.trim() || undefined,
          handle: handle.trim() || undefined,
          tweetText: tweetText.trim() || undefined,
          phraseOverride: phraseOverride.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Could not ingest tweet");
      }
      const next = data.candidate as TwitterCandidateRow;
      setCandidates((prev) => [next, ...prev.filter((c) => c.id !== next.id)]);
      setTweetUrlOrId("");
      setTweetText("");
      setPhraseOverride("");
      setRequest({
        phase: "done",
        message: `Created shared alert for @${next.authorHandle}: "${next.extractedPhrase}"`,
      });
    } catch (err) {
      setRequest({
        phase: "error",
        message: err instanceof Error ? err.message : "Failed to queue tweet",
      });
    }
  }

  async function handleCrawlFamous() {
    setRequest({ phase: "working" });
    try {
      const handles = handlesInput
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean);
      const res = await fetch("/api/twitter/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "crawl", handles }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Crawl failed");
      }
      const newlyQueued = (data.queued ?? []) as TwitterCandidateRow[];
      if (newlyQueued.length > 0) {
        setCandidates((prev) => [
          ...newlyQueued,
          ...prev.filter((c) => !newlyQueued.some((n) => n.id === c.id)),
        ]);
      }
      setRequest({
        phase: "done",
        message: `Scanned ${data.searched ?? 0} tweets: ${newlyQueued.length} queued, ${(data.skipped ?? []).length} skipped (vague or no intent).`,
      });
    } catch (err) {
      setRequest({
        phase: "error",
        message: err instanceof Error ? err.message : "Crawl failed",
      });
    }
  }

  async function handlePollMentions() {
    setRequest({ phase: "working" });
    try {
      const res = await fetch("/api/twitter/mentions", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Failed to poll mentions");
      }
      setRequest({
        phase: "done",
        message: `Polled @PhraseAlert mentions: ${(data.processed ?? []).length} processed.`,
      });
    } catch (err) {
      setRequest({
        phase: "error",
        message: err instanceof Error ? err.message : "Mention poll failed",
      });
    }
  }

  async function handleCandidateAction(
    candidate: TwitterCandidateRow,
    action: "post" | "dismiss",
  ) {
    setRequest({ phase: "working" });
    try {
      const customReplyText = draftEdits[candidate.id] ?? candidate.draftReply;
      const res = await fetch("/api/twitter/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "action",
          id: candidate.id,
          action,
          customReplyText,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? `Failed to ${action} candidate`);
      }
      const updated = data.candidate as TwitterCandidateRow;
      setCandidates((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c)),
      );
      setRequest({
        phase: "done",
        message:
          action === "post"
            ? `Posted on @PhraseAlert about @${updated.authorHandle}.`
            : `Dismissed @${updated.authorHandle} candidate.`,
      });
    } catch (err) {
      setRequest({
        phase: "error",
        message: err instanceof Error ? err.message : "Action failed",
      });
    }
  }

  return (
    <div style={{ display: "grid", gap: 24, marginTop: 20 }}>
      {request.phase === "done" && (
        <p className="billing-banner billing-banner-success" role="status">
          {request.message}
        </p>
      )}
      {request.phase === "error" && (
        <div
          className="error-banner"
          role="alert"
          style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
        >
          {request.message}
        </div>
      )}

      <section className="subscription-panel" style={{ marginTop: 0 }}>
        <div className="sms-phone-form">
          <h3>1. Paste a Tweet URL (Free — No X API Credits Needed)</h3>
          <p className="sms-phone-hint">
            Fetches the post, parent reply chain, and quoted post automatically,
            verifies specificity via Jev, creates the shadow alert, runs the
            first check, and prepares the reply link.
          </p>
          <form
            onSubmit={handleManualSubmit}
            style={{ display: "grid", gap: 12 }}
          >
            <input
              className="sms-phone-input"
              placeholder="Tweet URL (e.g. https://x.com/elonmusk/status/2121493331528056887)"
              value={tweetUrlOrId}
              onChange={(e) => setTweetUrlOrId(e.target.value)}
            />
            <input
              className="sms-phone-input"
              placeholder="Optional explicit watch phrase override (e.g. Notify me when SpaceX launches Starship Flight 16)"
              value={phraseOverride}
              onChange={(e) => setPhraseOverride(e.target.value)}
            />
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 2fr",
                gap: 12,
              }}
            >
              <input
                className="sms-phone-input"
                placeholder="@handle override (optional)"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
              />
              <input
                className="sms-phone-input"
                placeholder="Tweet text override (optional — auto-fetched from URL)"
                value={tweetText}
                onChange={(e) => setTweetText(e.target.value)}
              />
            </div>
            <div>
              <button
                className="btn btn-primary btn-small"
                type="submit"
                disabled={request.phase === "working"}
              >
                {request.phase === "working"
                  ? "Processing…"
                  : "Create Shadow Alert & Queue Reply"}
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="subscription-panel" style={{ marginTop: 0 }}>
        <div className="sms-phone-form">
          <h3>
            2. Bulk Crawl Famous Profiles &amp; @PhraseAlert Mentions (Requires
            X API Credits)
          </h3>
          <p className="sms-phone-hint">
            Scans curated accounts via X Search API for future-event wishes
            (&ldquo;wonder when&rdquo;, &ldquo;waiting for&rdquo;, &ldquo;wake
            me up when&rdquo;). Only tweets that pass Jev as CLEAR on the first
            pass are queued.
          </p>
          <div style={{ display: "grid", gap: 12 }}>
            <input
              className="sms-phone-input"
              value={handlesInput}
              onChange={(e) => setHandlesInput(e.target.value)}
              placeholder="Comma-separated @handles"
            />
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button
                className="btn btn-primary btn-small"
                type="button"
                disabled={request.phase === "working"}
                onClick={() => void handleCrawlFamous()}
              >
                Crawl Famous Profiles Now
              </button>
              <button
                className="btn btn-ghost btn-small"
                type="button"
                disabled={request.phase === "working"}
                onClick={() => void handlePollMentions()}
              >
                Poll @PhraseAlert Mentions Now
              </button>
            </div>
          </div>
        </div>
      </section>

      <section style={{ display: "grid", gap: 14 }}>
        <h2 style={{ fontSize: "1.25rem" }}>
          Queued Replies ({candidates.length})
        </h2>
        {candidates.length === 0 ? (
          <div className="findings-empty">
            <p className="findings-empty-title">No queued tweets yet</p>
            <p>
              Paste any tweet URL in box #1 above to create a live shared alert
              and queue a 1-click reply.
            </p>
          </div>
        ) : (
          candidates.map((c) => {
            const draft = draftEdits[c.id] ?? c.draftReply;
            return (
              <div
                key={c.id}
                className="subscription-panel"
                style={{ marginTop: 0 }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <div className="subscription-plan-badge-row">
                    <span className="subscription-plan-pill">
                      {c.status.toUpperCase()}
                    </span>
                    <strong>@{c.authorHandle}</strong>
                  </div>
                  <div style={{ display: "flex", gap: 10 }}>
                    {c.shareToken && (
                      <Link
                        className="btn btn-ghost btn-small"
                        href={`/a/${c.shareToken}`}
                        target="_blank"
                      >
                        Preview /a/{c.shareToken.slice(0, 8)}…
                      </Link>
                    )}
                    <a
                      className="btn btn-ghost btn-small"
                      href={c.tweetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open Post on X ↗
                    </a>
                  </div>
                </div>

                <p style={{ color: "var(--muted)", fontSize: "0.95rem" }}>
                  &ldquo;{c.tweetText}&rdquo;
                </p>
                <p style={{ fontSize: "0.95rem" }}>
                  <strong>Compiled Watch:</strong> {c.extractedPhrase}
                </p>

                <textarea
                  className="clarify-custom"
                  style={{ minHeight: 92 }}
                  value={draft}
                  onChange={(e) =>
                    setDraftEdits((prev) => ({
                      ...prev,
                      [c.id]: e.target.value,
                    }))
                  }
                />

                <div
                  style={{
                    display: "flex",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  {c.status !== "posted" && (
                    <button
                      className="btn btn-primary btn-small"
                      type="button"
                      disabled={request.phase === "working"}
                      onClick={() => void handleCandidateAction(c, "post")}
                    >
                      Post on @PhraseAlert
                    </button>
                  )}
                  <button
                    className="btn btn-ghost btn-small"
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(draft);
                      setRequest({
                        phase: "done",
                        message: "Copied draft reply to clipboard.",
                      });
                    }}
                  >
                    Copy Reply Text
                  </button>
                  {c.status === "pending" && (
                    <button
                      className="btn btn-ghost btn-small"
                      type="button"
                      disabled={request.phase === "working"}
                      onClick={() => void handleCandidateAction(c, "dismiss")}
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
