"use client";

/**
 * @title WatchCreator
 * @notice Multi-step UI: enter sentence → clarify if vague → confirm and save watch.
 * @dev Calls POST /api/watch/create for vagueness and POST /api/watch/confirm to persist.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AlertSuggestions } from "@/components/AlertSuggestions";
import { BellIcon } from "@/components/BellIcons";
import { SourceRestrictionInput } from "@/components/SourceRestrictionInput";
import { VoiceMicButton } from "@/components/VoiceMicButton";
import type { PagePreview, VaguenessResult } from "@/types";
import { singlePublicPageUrl } from "@/lib/page-url";

type Step = "input" | "clarify" | "page" | "compiling" | "done";

const MAX_CLARIFY_TURNS = 5;

export function WatchCreator({
  initialInput = "",
  initialSources = [],
}: {
  initialInput?: string;
  initialSources?: string[];
}) {
  const router = useRouter();
  const [rawInput, setRawInput] = useState(initialInput);
  const [currentStatement, setCurrentStatement] = useState(initialInput);
  const [allowedSources, setAllowedSources] =
    useState<string[]>(initialSources);
  const [step, setStep] = useState<Step>(initialInput ? "compiling" : "input");
  const [vagueness, setVagueness] = useState<VaguenessResult | null>(null);
  const [clarifyTrail, setClarifyTrail] = useState<string[]>([]);
  const [clarifyTurns, setClarifyTurns] = useState(0);
  const [selectedInterpretation, setSelectedInterpretation] = useState("");
  const [customClarification, setCustomClarification] = useState("");
  const [error, setError] = useState("");
  const [upgradeUrl, setUpgradeUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [started, setStarted] = useState(false);
  const [pagePreview, setPagePreview] = useState<PagePreview | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const clarifyTextareaRef = useRef<HTMLTextAreaElement>(null);

  function appendTranscript(prev: string, text: string): string {
    const trimmedPrev = prev.trim();
    const trimmedNext = text.trim();
    if (!trimmedNext) return prev;
    return trimmedPrev ? `${trimmedPrev} ${trimmedNext}` : trimmedNext;
  }

  function keepPageUrl(next: string, original: string): string {
    if (singlePublicPageUrl(next)) return next;
    const url = singlePublicPageUrl(original);
    if (!url) return next;
    return `${next.trim()} ${url}`;
  }

  useEffect(() => {
    if (initialInput && !started) {
      setStarted(true);
      void assessInput(initialInput, { isOriginal: true });
    }
  }, [initialInput, started]);

  function resetClarifyState() {
    setVagueness(null);
    setClarifyTrail([]);
    setClarifyTurns(0);
    setSelectedInterpretation("");
    setCustomClarification("");
  }

  function buildNewWatchPath(input: string): string {
    const params = new URLSearchParams({ input });
    if (allowedSources.length > 0) {
      params.set("sources", allowedSources.join(","));
    }
    return `/watches/new?${params.toString()}`;
  }

  async function assessInput(
    input: string,
    options: {
      isOriginal?: boolean;
      trail?: string[];
      turns?: number;
      originalInput?: string;
    } = {},
  ) {
    const { isOriginal = false, trail, turns, originalInput } = options;
    const original = isOriginal
      ? input
      : (originalInput ?? (rawInput || input));
    setLoading(true);
    setError("");
    setUpgradeUrl(null);
    try {
      const res = await fetch("/api/watch/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ raw_input: input }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          router.push(
            `/login?callbackUrl=${encodeURIComponent(buildNewWatchPath(input))}`,
          );
          return;
        }
        if (data.upgradeUrl) setUpgradeUrl(data.upgradeUrl);
        throw new Error(data.error ?? "Failed to assess alert");
      }

      if (isOriginal) {
        setRawInput(input);
        setClarifyTrail([]);
        setClarifyTurns(0);
      }

      setCurrentStatement(input);
      setSelectedInterpretation("");
      setCustomClarification("");

      if (data.classification === "VAGUE") {
        const nextTurns = turns ?? (isOriginal ? 1 : clarifyTurns + 1);
        setClarifyTurns(nextTurns);
        if (trail) setClarifyTrail(trail);
        setVagueness(data);
        setPagePreview(null);
        setStep("clarify");
        if (nextTurns >= MAX_CLARIFY_TURNS) {
          setError(
            "Still too vague after several rounds. Write a more specific sentence with entity, outcome, and scope.",
          );
        }
        return;
      }

      if (data.page_preview) {
        setPagePreview(data.page_preview as PagePreview);
        setStep("page");
        return;
      }

      await confirmWatch(original, input);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setStep(vagueness ? "clarify" : "input");
    } finally {
      setLoading(false);
    }
  }

  async function confirmWatch(
    originalInput: string,
    clarified: string,
    options: { ignorePage?: boolean } = {},
  ) {
    setLoading(true);
    setError("");
    setUpgradeUrl(null);
    setStep("compiling");
    try {
      const res = await fetch("/api/watch/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          raw_input: originalInput,
          clarified_statement: clarified,
          ignore_page: options.ignorePage === true,
          ...(allowedSources.length > 0
            ? { allowed_sources: allowedSources }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          router.push(
            `/login?callbackUrl=${encodeURIComponent(buildNewWatchPath(originalInput))}`,
          );
          return;
        }
        if (data.upgradeUrl) setUpgradeUrl(data.upgradeUrl);

        if (data.page_preview) {
          setPagePreview(data.page_preview as PagePreview);
          setError(data.error ?? "That page can't be saved as an alert yet.");
          setStep("page");
          return;
        }

        if (data.classification === "VAGUE") {
          setCurrentStatement(clarified);
          setVagueness({
            classification: "VAGUE",
            interpretations: data.interpretations,
            reasoning: data.reasoning,
          });
          setClarifyTurns((t) => t + 1);
          setError(
            data.error ??
              "That alert is still too vague. Pick a more specific option.",
          );
          setStep("clarify");
          return;
        }

        throw new Error(data.error ?? "Failed to create alert");
      }
      const id = data.watch?.id;
      if (typeof id !== "string" || !id) {
        throw new Error("Failed to create alert");
      }
      setStep("done");
      router.push(`/watches/${id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setStep(pagePreview ? "page" : vagueness ? "clarify" : "input");
    } finally {
      setLoading(false);
    }
  }

  function continueWithClarification() {
    const clarified = customClarification.trim() || selectedInterpretation;
    if (!clarified) {
      setError("Pick an option or write a clarification.");
      return;
    }
    if (clarifyTurns >= MAX_CLARIFY_TURNS && !customClarification.trim()) {
      setError(
        "Write a more specific phrase. A topic name alone is not enough for an alert.",
      );
      return;
    }
    const nextTrail = [...clarifyTrail, currentStatement];
    setClarifyTrail(nextTrail);
    void assessInput(keepPageUrl(clarified, rawInput), {
      trail: nextTrail,
      turns: clarifyTurns + 1,
      originalInput: rawInput,
    });
  }

  if (
    step === "compiling" ||
    step === "done" ||
    (loading && step !== "clarify")
  ) {
    const isSaving = step === "compiling" || step === "done";
    return (
      <div className="clarify-panel">
        <div className="creator-progress-card" role="status" aria-live="polite">
          <div className="creator-bell-loader" aria-hidden="true">
            <span className="creator-bell-ripple" />
            <span className="creator-bell-ripple creator-bell-ripple-delay" />
            <span className="creator-bell-core">
              <BellIcon size={22} ringing />
            </span>
          </div>
          <h2 className="creator-progress-title">
            {isSaving ? "Setting up your alert…" : "Checking your phrase…"}
          </h2>
          {currentStatement ? (
            <p className="creator-progress-quote">
              &quot;{currentStatement}&quot;
            </p>
          ) : null}
          <ol className="creator-steps-list">
            <li className={isSaving ? "is-done" : "is-current"}>
              <span className="creator-step-dot" aria-hidden="true" />
              Checking phrase specificity &amp; target scope
            </li>
            <li className={isSaving ? "is-current" : ""}>
              <span className="creator-step-dot" aria-hidden="true" />
              Compiling search queries &amp; verification rules
            </li>
            <li className={step === "done" ? "is-current" : ""}>
              <span className="creator-step-dot" aria-hidden="true" />
              Saving to your active alerts
            </li>
          </ol>
        </div>
      </div>
    );
  }

  if (step === "clarify" && vagueness) {
    const options = vagueness.interpretations ?? [];
    return (
      <div className="clarify-panel">
        <div className="page-header">
          <h1>Make the phrase more specific</h1>
          <p>
            We need one clear outcome to watch for. Pick the closest match, or
            rewrite the phrase in your own words.
          </p>
        </div>
        {error && (
          <div className="error-banner">
            {error}
            {upgradeUrl && (
              <>
                {" "}
                <Link href={upgradeUrl}>Upgrade your plan</Link>
              </>
            )}
          </div>
        )}
        {clarifyTrail.length > 0 && (
          <ol className="clarify-trail mono">
            {clarifyTrail.map((item) => (
              <li key={item}>&quot;{item}&quot;</li>
            ))}
          </ol>
        )}
        <p className="clarify-current">
          You said: &quot;{currentStatement}&quot;
        </p>
        <div className="clarify-options">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              className={`clarify-option${selectedInterpretation === option ? " selected" : ""}`}
              onClick={() => {
                setSelectedInterpretation(option);
                setCustomClarification("");
              }}
            >
              {option}
            </button>
          ))}
        </div>
        <label className="visually-hidden" htmlFor="custom-clarify">
          Or describe it more specifically
        </label>
        <div className="clarify-custom-wrap">
          <textarea
            ref={clarifyTextareaRef}
            id="custom-clarify"
            className="clarify-custom"
            placeholder="Or write a more specific phrase…"
            value={customClarification}
            onChange={(e) => {
              setCustomClarification(e.target.value);
              setSelectedInterpretation("");
            }}
          />
          <VoiceMicButton
            className="voice-mic-clarify"
            disabled={loading}
            onError={(msg) => setError(msg)}
            onTranscript={(text) => {
              setCustomClarification((prev) => appendTranscript(prev, text));
              setSelectedInterpretation("");
              clarifyTextareaRef.current?.focus();
            }}
          />
        </div>
        <SourceRestrictionInput
          sources={allowedSources}
          onChange={setAllowedSources}
          disabled={loading}
        />
        <div className="form-actions">
          <div className="btn-group">
            <button
              className="btn btn-primary"
              type="button"
              disabled={loading}
              onClick={continueWithClarification}
            >
              Continue
            </button>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                setStep("input");
                resetClarifyState();
                setError("");
              }}
            >
              Start over
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (step === "page" && pagePreview) {
    return (
      <div className="clarify-panel">
        <div className="page-header">
          <h1>Watch this page</h1>
          <p>{pagePreview.scope_line}</p>
        </div>
        {error && (
          <div className="error-banner">
            {error}
            {upgradeUrl && (
              <>
                {" "}
                <Link href={upgradeUrl}>Upgrade your plan</Link>
              </>
            )}
          </div>
        )}
        <p className="clarify-current mono">{pagePreview.url}</p>
        {pagePreview.already_true && !error && (
          <div className="error-banner">
            This page already says that. Rewrite the alert if you are waiting
            for a later change.
          </div>
        )}
        {pagePreview.unreadable && !error && (
          <div className="error-banner">
            We couldn&apos;t read that page. You can watch the open web for this
            phrase instead.
          </div>
        )}
        {pagePreview.excerpt && (
          <blockquote className="page-excerpt">
            {pagePreview.excerpt}
          </blockquote>
        )}
        {pagePreview.already_true && pagePreview.quote && (
          <blockquote className="page-excerpt">{pagePreview.quote}</blockquote>
        )}
        <div className="form-actions">
          <div className="btn-group">
            {pagePreview.unreadable && (
              <button
                className="btn btn-primary"
                type="button"
                disabled={loading}
                onClick={() =>
                  void confirmWatch(rawInput, currentStatement, {
                    ignorePage: true,
                  })
                }
              >
                Watch the web instead
              </button>
            )}
            {!pagePreview.unreadable && !pagePreview.already_true && (
              <button
                className="btn btn-primary"
                type="button"
                disabled={loading}
                onClick={() => void confirmWatch(rawInput, currentStatement)}
              >
                Create alert
              </button>
            )}
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                setStep("input");
                setPagePreview(null);
                resetClarifyState();
                setError("");
              }}
            >
              Start over
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="clarify-panel">
      <div className="page-header">
        <h1>Create an alert</h1>
        <p>
          Describe what you want to be alerted about in plain English, or
          include a link to a page you want us to check.
        </p>
      </div>
      {error && (
        <div className="error-banner">
          {error}
          {upgradeUrl && (
            <>
              {" "}
              <Link href={upgradeUrl}>Upgrade your plan</Link>
            </>
          )}
        </div>
      )}
      <div className={`watch-box${rawInput ? " is-focused" : ""}`}>
        <div className="watch-input-row">
          <span className="watch-input-bell" aria-hidden="true">
            <BellIcon size={19} ringing={Boolean(rawInput.trim())} />
          </span>
          <div className="watch-input-main">
            <input
              ref={inputRef}
              className="watch-input"
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              placeholder="Tell me when mortgage rates drop below 5%"
              onKeyDown={(e) => {
                if (e.key === "Enter" && rawInput.trim()) {
                  void assessInput(rawInput.trim(), { isOriginal: true });
                }
              }}
            />
            <VoiceMicButton
              disabled={loading}
              onError={(msg) => setError(msg)}
              onTranscript={(text) => {
                setRawInput((prev) => appendTranscript(prev, text));
                inputRef.current?.focus();
              }}
            />
          </div>
          <button
            className="btn btn-primary"
            type="button"
            disabled={loading || !rawInput.trim()}
            onClick={() =>
              void assessInput(rawInput.trim(), { isOriginal: true })
            }
          >
            <BellIcon size={16} ringing />
            Continue
          </button>
        </div>
      </div>
      <SourceRestrictionInput
        sources={allowedSources}
        onChange={setAllowedSources}
        disabled={loading}
      />
      <AlertSuggestions
        onSelect={(phrase) => {
          void assessInput(phrase, { isOriginal: true });
        }}
      />
      <p className="hero-note" style={{ marginTop: 16 }}>
        <Link href="/watches">Back to my alerts</Link>
      </p>
    </div>
  );
}
