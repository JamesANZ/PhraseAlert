"use client";

/**
 * @title SourceRestrictionInput
 * @notice Pill input for restricting an alert to specific source URL stems (e.g. sec.gov).
 * @dev Defaults to domain-only normalization (keepPath: false) so pasted URLs safely become
 *      domain stems, with an Advanced toggle to allow URL path prefixes (e.g. sec.gov/edgar).
 */
import { useState } from "react";
import {
  MAX_ALLOWED_SOURCES,
  hasSourcePath,
  normalizeSourceStem,
} from "@/lib/source-restriction";

export interface SourceRestrictionInputProps {
  sources: string[];
  onChange: (sources: string[]) => void;
  disabled?: boolean;
  /** @dev Collapsible trigger button until opened or populated (used in HeroWatchBox). */
  compact?: boolean;
}

export function SourceRestrictionInput({
  sources,
  onChange,
  disabled = false,
  compact = false,
}: SourceRestrictionInputProps) {
  const [expanded, setExpanded] = useState(!compact || sources.length > 0);
  const [draft, setDraft] = useState("");
  const [allowPathPrefix, setAllowPathPrefix] = useState(() =>
    sources.some((s) => hasSourcePath(s)),
  );
  const [showAdvanced, setShowAdvanced] = useState(() =>
    sources.some((s) => hasSourcePath(s)),
  );
  const [feedback, setFeedback] = useState<{
    kind: "error" | "info";
    text: string;
  } | null>(null);

  function addRawTokens(rawText: string, silentOnInvalid = false): boolean {
    const tokens = rawText
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (tokens.length === 0) return true;

    const next = [...sources];
    const seen = new Set(next.map((s) => s.toLowerCase()));
    let trimmedToDomain: string | null = null;

    for (const token of tokens) {
      if (next.length >= MAX_ALLOWED_SOURCES) {
        if (!silentOnInvalid) {
          setFeedback({
            kind: "error",
            text: `You can restrict to at most ${MAX_ALLOWED_SOURCES} sources.`,
          });
        }
        return false;
      }

      const stem = normalizeSourceStem(token, { keepPath: allowPathPrefix });
      if (!stem) {
        if (!silentOnInvalid) {
          setFeedback({
            kind: "error",
            text: `"${token}" is not a valid public domain (try sec.gov or fda.gov).`,
          });
        }
        return false;
      }

      if (!allowPathPrefix && hasSourcePath(token)) {
        trimmedToDomain = stem;
      }

      const key = stem.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        next.push(stem);
      }
    }

    onChange(next);
    setDraft("");
    if (trimmedToDomain) {
      setFeedback({
        kind: "info",
        text: `Trimmed pasted URL to domain "${trimmedToDomain}". Use Advanced to restrict to a URL path prefix.`,
      });
    } else {
      setFeedback(null);
    }
    return true;
  }

  function removeSource(target: string) {
    onChange(sources.filter((item) => item !== target));
    setFeedback(null);
  }

  function convertToWholeDomain(target: string) {
    const domainOnly = normalizeSourceStem(target, { keepPath: false });
    if (!domainOnly) return;
    const seen = new Set<string>();
    const next: string[] = [];
    for (const item of sources) {
      const replacement = item === target ? domainOnly : item;
      const key = replacement.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      next.push(replacement);
    }
    onChange(next);
    setFeedback({
      kind: "info",
      text: `Changed "${target}" to whole domain "${domainOnly}".`,
    });
  }

  if (compact && !expanded && sources.length === 0) {
    return (
      <div className="source-restrict source-restrict-collapsed">
        <button
          type="button"
          className="source-restrict-trigger"
          disabled={disabled}
          onClick={() => setExpanded(true)}
        >
          + Restrict to specific sources (e.g. sec.gov)
        </button>
      </div>
    );
  }

  return (
    <div className="source-restrict">
      <div className="source-restrict-head">
        <label
          className="source-restrict-label"
          htmlFor="source-restrict-input"
        >
          Restrict to sources{" "}
          <span className="source-restrict-optional">(optional)</span>
        </label>
        <div className="source-restrict-head-actions">
          <button
            type="button"
            className="source-restrict-adv-btn"
            disabled={disabled}
            onClick={() => setShowAdvanced((prev) => !prev)}
          >
            {showAdvanced ? "Hide advanced" : "Advanced"}
          </button>
          {compact && sources.length === 0 && (
            <button
              type="button"
              className="source-restrict-adv-btn"
              disabled={disabled}
              onClick={() => {
                setDraft("");
                setFeedback(null);
                setExpanded(false);
              }}
            >
              Close
            </button>
          )}
        </div>
      </div>

      {sources.length > 0 && (
        <div className="source-restrict-pills" role="list">
          {sources.map((stem) => {
            const isPath = hasSourcePath(stem);
            return (
              <span
                key={stem}
                role="listitem"
                className={`source-pill mono${isPath ? " is-path" : ""}`}
              >
                <span className="source-pill-text">{stem}</span>
                {isPath && (
                  <>
                    <span
                      className="source-pill-badge"
                      title="Only pages under this URL path prefix will match"
                    >
                      path only
                    </span>
                    <button
                      type="button"
                      className="source-pill-domain-btn"
                      disabled={disabled}
                      onClick={() => convertToWholeDomain(stem)}
                      title="Switch to whole domain"
                    >
                      use domain
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="source-pill-remove"
                  disabled={disabled}
                  onClick={() => removeSource(stem)}
                  aria-label={`Remove source ${stem}`}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}

      <div className="source-restrict-row">
        <input
          id="source-restrict-input"
          type="text"
          className="source-restrict-input mono"
          disabled={disabled || sources.length >= MAX_ALLOWED_SOURCES}
          value={draft}
          placeholder={
            allowPathPrefix
              ? "sec.gov or sec.gov/edgar"
              : "e.g. sec.gov, fda.gov"
          }
          onChange={(e) => {
            setDraft(e.target.value);
            if (feedback?.kind === "error") setFeedback(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              if (!draft.trim()) return;
              e.preventDefault();
              e.stopPropagation();
              addRawTokens(draft);
            } else if (e.key === "Backspace" && !draft && sources.length > 0) {
              removeSource(sources[sources.length - 1]!);
            }
          }}
          onBlur={() => {
            if (draft.trim()) {
              addRawTokens(draft, true);
            }
          }}
        />
        <button
          type="button"
          className="btn btn-ghost btn-small source-restrict-add"
          disabled={
            disabled || !draft.trim() || sources.length >= MAX_ALLOWED_SOURCES
          }
          onClick={() => addRawTokens(draft)}
        >
          Add
        </button>
      </div>

      {showAdvanced && (
        <label className="source-restrict-adv-toggle">
          <input
            type="checkbox"
            checked={allowPathPrefix}
            disabled={disabled}
            onChange={(e) => {
              setAllowPathPrefix(e.target.checked);
              setFeedback(null);
            }}
          />
          <span>
            Allow a URL path prefix (for example <code>sec.gov/edgar</code>).
            Limits the alert to that path, not the whole domain.
          </span>
        </label>
      )}

      {feedback && (
        <p
          className={`source-restrict-feedback ${feedback.kind}`}
          role={feedback.kind === "error" ? "alert" : "status"}
        >
          {feedback.text}
        </p>
      )}
    </div>
  );
}
