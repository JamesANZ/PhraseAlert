"use client";

/**
 * @title WatchSourcesEditor
 * @notice Displays and edits restricted source stems on the alert detail page.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SourceRestrictionInput } from "@/components/SourceRestrictionInput";
import { hasSourcePath } from "@/lib/source-restriction";

export function WatchSourcesEditor({
  watchId,
  initialSources = [],
}: {
  watchId: string;
  initialSources?: string[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [sources, setSources] = useState<string[]>(initialSources);
  const [draftSources, setDraftSources] = useState<string[]>(initialSources);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function saveSources(nextSources: string[]) {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/watch/${watchId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_sources",
          allowed_sources: nextSources,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        watch?: { spec?: { allowed_sources?: string[] } };
      };
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to update sources");
      }
      const saved = data.watch?.spec?.allowed_sources ?? [];
      setSources(saved);
      setDraftSources(saved);
      setEditing(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update sources");
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <div className="watch-sources-bar">
        {sources.length > 0 ? (
          <>
            <span className="watch-sources-label">Sources:</span>
            <div className="watch-sources-list">
              {sources.map((stem) => (
                <span
                  key={stem}
                  className={`source-pill source-pill-readonly mono${hasSourcePath(stem) ? " is-path" : ""}`}
                >
                  {stem}
                  {hasSourcePath(stem) && (
                    <span className="source-pill-badge">path only</span>
                  )}
                </span>
              ))}
            </div>
            <button
              type="button"
              className="watch-sources-edit-btn"
              onClick={() => {
                setDraftSources(sources);
                setError("");
                setEditing(true);
              }}
            >
              Edit sources
            </button>
          </>
        ) : (
          <button
            type="button"
            className="watch-sources-edit-btn"
            onClick={() => {
              setDraftSources([]);
              setError("");
              setEditing(true);
            }}
          >
            + Restrict to specific sources
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="watch-sources-editor">
      <SourceRestrictionInput
        sources={draftSources}
        onChange={setDraftSources}
        disabled={saving}
      />
      {error && (
        <p className="source-restrict-feedback error" role="alert">
          {error}
        </p>
      )}
      <div className="watch-sources-editor-actions">
        <button
          type="button"
          className="btn btn-primary btn-small"
          disabled={saving}
          onClick={() => void saveSources(draftSources)}
        >
          {saving ? "Saving…" : "Save sources"}
        </button>
        {sources.length > 0 && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            disabled={saving}
            onClick={() => void saveSources([])}
          >
            Allow all sources
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-small"
          disabled={saving}
          onClick={() => {
            setDraftSources(sources);
            setError("");
            setEditing(false);
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
