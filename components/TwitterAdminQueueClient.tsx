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
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setErrorMsg("");
    setStatusMsg("");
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
      setStatusMsg(
        `Created shared alert for @${next.authorHandle}: "${next.extractedPhrase}"`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to queue tweet");
    } finally {
      setLoading(false);
    }
  }

  async function handleCrawlFamous() {
    setLoading(true);
    setErrorMsg("");
    setStatusMsg("");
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
      setStatusMsg(
        `Scanned ${data.searched ?? 0} tweets: ${newlyQueued.length} queued, ${(data.skipped ?? []).length} skipped (vague or no intent).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Crawl failed");
    } finally {
      setLoading(false);
    }
  }

  async function handlePollMentions() {
    setLoading(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const res = await fetch("/api/twitter/mentions", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Failed to poll mentions");
      }
      setStatusMsg(
        `Polled @PhraseAlert mentions: ${(data.processed ?? []).length} processed.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Mention poll failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleCandidateAction(
    candidate: TwitterCandidateRow,
    action: "post" | "dismiss",
  ) {
    setLoading(true);
    setErrorMsg("");
    setStatusMsg("");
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
      setStatusMsg(
        action === "post"
          ? `Posted reply to @${updated.authorHandle}!`
          : `Dismissed @${updated.authorHandle} candidate.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Action failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 24 }}>
      {statusMsg && (
        <p className="billing-banner billing-banner-success" role="status">
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <div className="error-banner" role="alert">
          {errorMsg}
        </div>
      )}

      <section className="sms-phone-card">
        <h3 className="sms-phone-title">1. Paste a Tweet URL or Text</h3>
        <p className="sms-phone-sub">
          Fetches the full thread context, verifies specificity via Jev, creates
          a shadow alert for the author, runs the first check, and prepares the
          reply link.
        </p>
        <form
          onSubmit={handleManualSubmit}
          style={{ display: "grid", gap: 12, marginTop: 14 }}
        >
          <input
            className="watch-input"
            placeholder="Tweet URL (e.g. https://x.com/naval/status/189...)"
            value={tweetUrlOrId}
            onChange={(e) => setTweetUrlOrId(e.target.value)}
          />
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 2fr",
              gap: 12,
            }}
          >
            <input
              className="watch-input"
              placeholder="@handle (optional if URL set)"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
            />
            <input
              className="watch-input"
              placeholder="Tweet text (optional if X Bearer Token is configured)"
              value={tweetText}
              onChange={(e) => setTweetText(e.target.value)}
            />
          </div>
          <input
            className="watch-input"
            placeholder="Optional explicit watch phrase override"
            value={phraseOverride}
            onChange={(e) => setPhraseOverride(e.target.value)}
          />
          <div>
            <button
              className="btn btn-primary btn-small"
              type="submit"
              disabled={loading}
            >
              {loading ? "Processing…" : "Create Shadow Alert & Queue Reply"}
            </button>
          </div>
        </form>
      </section>

      <section className="sms-phone-card">
        <h3 className="sms-phone-title">
          2. Crawl Famous Profiles &amp; @PhraseAlert Mentions
        </h3>
        <p className="sms-phone-sub">
          Scans curated accounts for future-event wishes (&ldquo;wonder
          when&rdquo;, &ldquo;waiting for&rdquo;, &ldquo;wake me up
          when&rdquo;). Only tweets that pass Jev as CLEAR on the first pass are
          queued.
        </p>
        <div style={{ display: "grid", gap: 12, marginTop: 12 }}>
          <input
            className="watch-input"
            value={handlesInput}
            onChange={(e) => setHandlesInput(e.target.value)}
            placeholder="Comma-separated @handles"
          />
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              className="btn btn-primary btn-small"
              type="button"
              disabled={loading}
              onClick={() => void handleCrawlFamous()}
            >
              Crawl Famous Profiles Now
            </button>
            <button
              className="btn btn-ghost btn-small"
              type="button"
              disabled={loading}
              onClick={() => void handlePollMentions()}
            >
              Poll @PhraseAlert Mentions Now
            </button>
          </div>
        </div>
      </section>

      <section style={{ display: "grid", gap: 14 }}>
        <h2>Queued Replies ({candidates.length})</h2>
        {candidates.length === 0 ? (
          <div className="findings-empty">
            <p className="findings-empty-title">No queued tweets yet</p>
            <p>
              Paste a tweet above or run the famous-profile crawler to populate
              the 1-click outreach queue.
            </p>
          </div>
        ) : (
          candidates.map((c) => {
            const draft = draftEdits[c.id] ?? c.draftReply;
            return (
              <div key={c.id} className="sms-phone-card">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <strong>@{c.authorHandle}</strong>{" "}
                    <span className="mono" style={{ color: "var(--muted)" }}>
                      · {c.status.toUpperCase()}
                    </span>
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
                      Open Tweet on X ↗
                    </a>
                  </div>
                </div>

                <p style={{ marginTop: 10, color: "var(--muted)" }}>
                  &ldquo;{c.tweetText}&rdquo;
                </p>
                <p style={{ marginTop: 6 }}>
                  <strong>Compiled Watch:</strong> {c.extractedPhrase}
                </p>

                <textarea
                  className="clarify-custom"
                  style={{ marginTop: 10, minHeight: 88 }}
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
                    marginTop: 12,
                    flexWrap: "wrap",
                  }}
                >
                  {c.status !== "posted" && (
                    <button
                      className="btn btn-primary btn-small"
                      type="button"
                      disabled={loading}
                      onClick={() => void handleCandidateAction(c, "post")}
                    >
                      Post Reply via @PhraseAlert
                    </button>
                  )}
                  <button
                    className="btn btn-ghost btn-small"
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(draft);
                      setStatusMsg("Copied draft reply to clipboard.");
                    }}
                  >
                    Copy Reply Text
                  </button>
                  {c.status === "pending" && (
                    <button
                      className="btn btn-ghost btn-small"
                      type="button"
                      disabled={loading}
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
