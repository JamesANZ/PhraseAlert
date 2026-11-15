"use client";

import Link from "next/link";
import { useState } from "react";
import type { RedditCandidateRow } from "@/lib/reddit/discover";

export function RedditAdminQueueClient({
  initialCandidates,
  defaultSubreddits,
}: {
  initialCandidates: RedditCandidateRow[];
  defaultSubreddits: readonly string[];
}) {
  const [candidates, setCandidates] =
    useState<RedditCandidateRow[]>(initialCandidates);
  const [thingUrlOrId, setThingUrlOrId] = useState("");
  const [phraseOverride, setPhraseOverride] = useState("");
  const [subsInput, setSubsInput] = useState(defaultSubreddits.join(", "));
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
      const res = await fetch("/api/reddit/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "manual",
          thingUrlOrId: thingUrlOrId.trim() || undefined,
          phraseOverride: phraseOverride.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Could not ingest Reddit URL");
      }
      const next = data.candidate as RedditCandidateRow;
      setCandidates((prev) => [
        next,
        ...prev.filter((c) => c.id !== next.id),
      ]);
      setThingUrlOrId("");
      setPhraseOverride("");
      setStatusMsg(
        `Created shared alert for u/${next.authorUsername}: "${next.extractedPhrase}"`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to queue Reddit URL",
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleCrawl() {
    setLoading(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const subreddits = subsInput
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);
      const res = await fetch("/api/reddit/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "crawl", subreddits }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Crawl failed");
      }
      const newlyQueued = (data.queued ?? []) as RedditCandidateRow[];
      if (newlyQueued.length > 0) {
        setCandidates((prev) => [
          ...newlyQueued,
          ...prev.filter((c) => !newlyQueued.some((n) => n.id === c.id)),
        ]);
      }
      setStatusMsg(
        `Scanned ${data.searched ?? 0} comments: ${newlyQueued.length} queued, ${(data.skipped ?? []).length} skipped (vague or no intent).`,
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
      const res = await fetch("/api/reddit/mentions", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Failed to poll mentions");
      }
      const configured =
        data.configured === false ? " (bot credentials not configured)" : "";
      setStatusMsg(
        `Polled u/PhraseAlertBot mentions: ${(data.processed ?? []).length} processed${configured}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Mention poll failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleCandidateAction(
    candidate: RedditCandidateRow,
    action: "post" | "dismiss",
  ) {
    setLoading(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const customReplyText = draftEdits[candidate.id] ?? candidate.draftReply;
      const res = await fetch("/api/reddit/discover", {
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
      const updated = data.candidate as RedditCandidateRow;
      setCandidates((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c)),
      );
      setStatusMsg(
        action === "post"
          ? `Posted reply to u/${updated.authorUsername}.`
          : `Dismissed u/${updated.authorUsername} candidate.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Action failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 24, marginTop: 20 }}>
      {statusMsg && (
        <p className="billing-banner billing-banner-success" role="status">
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <div
          className="error-banner"
          role="alert"
          style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
        >
          {errorMsg}
        </div>
      )}

      <section className="subscription-panel" style={{ marginTop: 0 }}>
        <div className="sms-phone-form">
          <h3>1. Paste a Reddit URL (public .json, no API key)</h3>
          <p className="sms-phone-hint">
            Fetches the submission, parent comments, and external link, verifies
            specificity, creates the shadow alert, and prepares the reply.
          </p>
          <form
            onSubmit={handleManualSubmit}
            style={{ display: "grid", gap: 12 }}
          >
            <input
              className="sms-phone-input"
              placeholder="Reddit URL (post or comment permalink)"
              value={thingUrlOrId}
              onChange={(e) => setThingUrlOrId(e.target.value)}
            />
            <input
              className="sms-phone-input"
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
        </div>
      </section>

      <section className="subscription-panel" style={{ marginTop: 0 }}>
        <div className="sms-phone-form">
          <h3>2. Crawl target subreddits and !RemindMe</h3>
          <p className="sms-phone-hint">
            Scans r/AusVisa, r/law, r/SpaceX, r/biotech, r/stocks, and !RemindMe
            comments. Only comments that pass as CLEAR on the first pass, and
            still have free-alert quota, are queued. Vague hits are skipped.
          </p>
          <div style={{ display: "grid", gap: 12 }}>
            <input
              className="sms-phone-input"
              value={subsInput}
              onChange={(e) => setSubsInput(e.target.value)}
              placeholder="Comma-separated subreddits"
            />
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button
                className="btn btn-primary btn-small"
                type="button"
                disabled={loading}
                onClick={() => void handleCrawl()}
              >
                Crawl subreddits now
              </button>
              <button
                className="btn btn-ghost btn-small"
                type="button"
                disabled={loading}
                onClick={() => void handlePollMentions()}
              >
                Poll u/PhraseAlertBot mentions now
              </button>
            </div>
          </div>
        </div>
      </section>

      <section style={{ display: "grid", gap: 14 }}>
        <h2 style={{ fontSize: "1.25rem" }}>
          Queued replies ({candidates.length})
        </h2>
        {candidates.length === 0 ? (
          <div className="findings-empty">
            <p className="findings-empty-title">No queued Reddit posts yet</p>
            <p>
              Paste a Reddit URL above to create a live shared alert and queue a
              1-click reply.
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
                    <strong>u/{c.authorUsername}</strong>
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
                      href={c.permalink}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open on Reddit
                    </a>
                  </div>
                </div>

                <p style={{ color: "var(--muted)", fontSize: "0.95rem" }}>
                  &ldquo;{c.body}&rdquo;
                </p>
                <p style={{ fontSize: "0.95rem" }}>
                  <strong>Compiled watch:</strong> {c.extractedPhrase}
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

                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {c.status !== "posted" && (
                    <button
                      className="btn btn-primary btn-small"
                      type="button"
                      disabled={loading}
                      onClick={() => void handleCandidateAction(c, "post")}
                    >
                      Post reply via u/PhraseAlertBot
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
                    Copy reply text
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
