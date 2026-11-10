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
import type { PageSuggestionsResult } from "@/lib/page-suggestions";
import {
  barePublicPageUrl,
  singlePublicPageUrl,
  siteDomainFromUrl,
} from "@/lib/page-url";
import type { PagePreview, VaguenessResult } from "@/types";

type Step =
  | "input"
  | "assessing"
  | "link_intent"
  | "link_watch"
  | "link_suggestions_loading"
  | "link_suggestions"
  | "clarify"
  | "page"
  | "compiling"
  | "done";

interface ClarificationChoice {
  mode: "preset" | "custom";
  text: string;
}

const EMPTY_CLARIFICATION: ClarificationChoice = { mode: "custom", text: "" };

const MAX_CLARIFY_TURNS = 5;

export function WatchCreator({
  initialInput = "",
  initialSources = [],
}: {
  initialInput?: string;
  initialSources?: string[];
}) {
  const router = useRouter();
  const initialBareUrl = initialInput ? barePublicPageUrl(initialInput) : null;
  const [rawInput, setRawInput] = useState(initialInput);
  const [currentStatement, setCurrentStatement] = useState(initialInput);
  const [allowedSources, setAllowedSources] =
    useState<string[]>(initialSources);
  const [step, setStep] = useState<Step>(
    initialBareUrl ? "link_intent" : initialInput ? "assessing" : "input",
  );
  const [vagueness, setVagueness] = useState<VaguenessResult | null>(null);
  const [clarifyTrail, setClarifyTrail] = useState<string[]>([]);
  const [clarifyTurns, setClarifyTurns] = useState(0);
  const [clarification, setClarification] =
    useState<ClarificationChoice>(EMPTY_CLARIFICATION);
  const [error, setError] = useState("");
  const [upgradeUrl, setUpgradeUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [started, setStarted] = useState(false);
  const [pagePreview, setPagePreview] = useState<PagePreview | null>(null);
  const [linkUrl, setLinkUrl] = useState<string>(initialBareUrl ?? "");
  const [linkCondition, setLinkCondition] = useState("");
  const [pageSuggestions, setPageSuggestions] =
    useState<PageSuggestionsResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const clarifyTextareaRef = useRef<HTMLTextAreaElement>(null);
  const linkWatchTextareaRef = useRef<HTMLTextAreaElement>(null);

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
      const bare = barePublicPageUrl(initialInput);
      if (bare) {
        setLinkUrl(bare);
        setStep("link_intent");
        return;
      }
      void assessInput(initialInput, { isOriginal: true });
    }
  }, [initialInput, started]);

  function resetClarifyState() {
    setVagueness(null);
    setClarifyTrail([]);
    setClarifyTurns(0);
    setClarification(EMPTY_CLARIFICATION);
    setLinkCondition("");
    setPageSuggestions(null);
  }

  function handlePrimarySubmit(input: string) {
    const trimmed = input.trim();
    if (!trimmed) return;
    const bare = barePublicPageUrl(trimmed);
    if (bare) {
      setRawInput(trimmed);
      setLinkUrl(bare);
      setLinkCondition("");
      setPageSuggestions(null);
      setError("");
      setStep("link_intent");
      return;
    }
    void assessInput(trimmed, { isOriginal: true });
  }

  async function loadPageSuggestions(url: string) {
    setLoading(true);
    setError("");
    setClarification(EMPTY_CLARIFICATION);
    setStep("link_suggestions_loading");
    try {
      const res = await fetch("/api/watch/page-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          router.push(
            `/login?callbackUrl=${encodeURIComponent(`/watches/new?input=${encodeURIComponent(url)}`)}`,
          );
          return;
        }
        throw new Error(data.error ?? "Failed to read linked page");
      }
      setPageSuggestions(data as PageSuggestionsResult);
      setStep("link_suggestions");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to read page");
      setStep("link_intent");
    } finally {
      setLoading(false);
    }
  }

  function submitLinkWatchCondition() {
    const condition = linkCondition.trim();
    if (!condition) {
      setError(
        "Describe the specific change on this page you are waiting for.",
      );
      return;
    }
    const combined = keepPageUrl(condition, linkUrl);
    setRawInput(combined);
    void assessInput(combined, { isOriginal: true });
  }

  function continueWithPageSuggestion() {
    const chosen = clarification.text.trim();
    if (!chosen) {
      setError("Pick a suggested alert or write a specific phrase.");
      return;
    }
    setRawInput(chosen);
    void assessInput(chosen, { isOriginal: true });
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
    setStep("assessing");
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
      setClarification(EMPTY_CLARIFICATION);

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
    const clarified = clarification.text.trim();
    if (!clarified) {
      setError("Pick an option or write a clarification.");
      return;
    }
    if (
      clarifyTurns >= MAX_CLARIFY_TURNS &&
      clarification.mode !== "custom"
    ) {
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

  if (step === "link_suggestions_loading") {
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
            Reading linked page for alert ideas…
          </h2>
          {linkUrl ? (
            <p className="creator-progress-quote mono">{linkUrl}</p>
          ) : null}
          <ol className="creator-steps-list">
            <li className="is-current">
              <span className="creator-step-dot" aria-hidden="true" />
              Fetching page content
            </li>
            <li>
              <span className="creator-step-dot" aria-hidden="true" />
              Finding upcoming events &amp; outcomes
            </li>
            <li>
              <span className="creator-step-dot" aria-hidden="true" />
              Verifying alert specificity
            </li>
          </ol>
        </div>
      </div>
    );
  }

  if (step === "assessing" || step === "compiling" || step === "done") {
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

  if (step === "link_intent" && linkUrl) {
    let domain = linkUrl;
    try {
      domain = siteDomainFromUrl(linkUrl);
    } catch {
      // keep raw
    }
    return (
      <div className="clarify-panel">
        <div className="page-header">
          <h1>What would you like to do with this link?</h1>
          <p>
            You pasted a link without a phrase. We can scan the page to suggest
            specific alerts, or watch the page if you tell us the exact change
            you are waiting for.
          </p>
        </div>
        {error && <div className="error-banner">{error}</div>}
        <p className="clarify-current mono">{linkUrl}</p>
        <div className="link-intent-grid">
          <button
            type="button"
            className="link-intent-card"
            disabled={loading}
            onClick={() => void loadPageSuggestions(linkUrl)}
          >
            <div className="link-intent-head">
              <span className="link-intent-badge">
                <BellIcon size={15} ringing />
                Suggest alerts from this page
              </span>
            </div>
            <p className="link-intent-desc">
              We&apos;ll read this page on <strong>{domain}</strong> and suggest
              specific upcoming events, releases, or decisions you can track.
            </p>
          </button>
          <button
            type="button"
            className="link-intent-card"
            disabled={loading}
            onClick={() => {
              setError("");
              setStep("link_watch");
            }}
          >
            <div className="link-intent-head">
              <span className="link-intent-badge">
                <BellIcon size={15} />
                Watch this page for a specific change
              </span>
            </div>
            <p className="link-intent-desc">
              Pin your alert to <strong>{domain}</strong> and tell us the
              specific update or change on this page you are waiting for.
            </p>
          </button>
        </div>
        <div className="form-actions">
          <div className="btn-group">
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

  if (step === "link_watch" && linkUrl) {
    let domain = linkUrl;
    try {
      domain = siteDomainFromUrl(linkUrl);
    } catch {
      // keep raw
    }
    return (
      <div className="clarify-panel">
        <div className="page-header">
          <h1>What change are you looking for on this page?</h1>
          <p>
            To watch a page, specify one clear change or outcome to wait for on{" "}
            <strong>{domain}</strong> (for example, &ldquo;Notify me if they
            open a new course date&rdquo; or &ldquo;Tell me if the application
            fee increases&rdquo;).
          </p>
        </div>
        {error && <div className="error-banner">{error}</div>}
        <p className="clarify-current mono">{linkUrl}</p>
        <label className="visually-hidden" htmlFor="link-watch-condition">
          Describe the specific change to watch for on this page
        </label>
        <div className="clarify-custom-wrap">
          <textarea
            ref={linkWatchTextareaRef}
            id="link-watch-condition"
            className="clarify-custom"
            placeholder="Describe the specific change you're waiting for on this page…"
            value={linkCondition}
            onChange={(e) => setLinkCondition(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && linkCondition.trim()) {
                e.preventDefault();
                submitLinkWatchCondition();
              }
            }}
          />
          <VoiceMicButton
            className="voice-mic-clarify"
            disabled={loading}
            onError={(msg) => setError(msg)}
            onTranscript={(text) => {
              setLinkCondition((prev) => appendTranscript(prev, text));
              linkWatchTextareaRef.current?.focus();
            }}
          />
        </div>
        <div className="form-actions">
          <div className="btn-group">
            <button
              className="btn btn-primary"
              type="button"
              disabled={loading || !linkCondition.trim()}
              onClick={submitLinkWatchCondition}
            >
              Continue
            </button>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                setError("");
                setStep("link_intent");
              }}
            >
              Back
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (step === "link_suggestions" && pageSuggestions) {
    const options = pageSuggestions.suggestions ?? [];
    return (
      <div className="clarify-panel">
        <div className="page-header">
          <h1>Suggested alerts from this page</h1>
          <p>
            Pick a specific alert from{" "}
            <strong>{pageSuggestions.site_domain}</strong> below, or write your
            own specific phrase.
          </p>
        </div>
        {error && <div className="error-banner">{error}</div>}
        <p className="clarify-current mono">{pageSuggestions.url}</p>
        {pageSuggestions.unreadable && (
          <div className="error-banner">
            We couldn&apos;t read enough text on that page to suggest alerts
            automatically. Write a specific phrase below or watch the page for a
            specific change.
          </div>
        )}
        {!pageSuggestions.unreadable && options.length === 0 && (
          <div className="error-banner">
            We couldn&apos;t find clear upcoming events on this page that pass
            our specificity check. Write a specific phrase below or watch the
            page for a specific change.
          </div>
        )}
        {pageSuggestions.excerpt && (
          <blockquote className="page-excerpt">
            {pageSuggestions.excerpt}
          </blockquote>
        )}
        {options.length > 0 && (
          <div className="clarify-options">
            {options.map((option) => (
              <button
                key={option}
                type="button"
                className={`clarify-option${clarification.mode === "preset" && clarification.text === option ? " selected" : ""}`}
                onClick={() => {
                  setClarification({ mode: "preset", text: option });
                }}
              >
                {option}
              </button>
            ))}
          </div>
        )}
        <label className="visually-hidden" htmlFor="custom-page-suggestion">
          Or write your own specific alert phrase
        </label>
        <div className="clarify-custom-wrap">
          <textarea
            ref={clarifyTextareaRef}
            id="custom-page-suggestion"
            className="clarify-custom"
            placeholder="Or write your own specific alert phrase…"
            value={clarification.mode === "custom" ? clarification.text : ""}
            onChange={(e) => {
              setClarification({ mode: "custom", text: e.target.value });
            }}
          />
          <VoiceMicButton
            className="voice-mic-clarify"
            disabled={loading}
            onError={(msg) => setError(msg)}
            onTranscript={(text) => {
              setClarification((prev) => ({
                mode: "custom",
                text: appendTranscript(
                  prev.mode === "custom" ? prev.text : "",
                  text,
                ),
              }));
              clarifyTextareaRef.current?.focus();
            }}
          />
        </div>
        <div className="form-actions">
          <div className="btn-group">
            <button
              className="btn btn-primary"
              type="button"
              disabled={loading || !clarification.text.trim()}
              onClick={continueWithPageSuggestion}
            >
              Continue
            </button>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                setError("");
                setStep("link_watch");
              }}
            >
              Watch this page instead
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
              className={`clarify-option${clarification.mode === "preset" && clarification.text === option ? " selected" : ""}`}
              onClick={() => {
                setClarification({ mode: "preset", text: option });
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
            value={clarification.mode === "custom" ? clarification.text : ""}
            onChange={(e) => {
              setClarification({ mode: "custom", text: e.target.value });
            }}
          />
          <VoiceMicButton
            className="voice-mic-clarify"
            disabled={loading}
            onError={(msg) => setError(msg)}
            onTranscript={(text) => {
              setClarification((prev) => ({
                mode: "custom",
                text: appendTranscript(
                  prev.mode === "custom" ? prev.text : "",
                  text,
                ),
              }));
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
        {pagePreview.status === "already_true" && !error && (
          <div className="error-banner">
            This page already says that. Rewrite the alert if you are waiting
            for a later change.
          </div>
        )}
        {pagePreview.status === "unreadable" && !error && (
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
        {pagePreview.status === "already_true" && pagePreview.quote && (
          <blockquote className="page-excerpt">{pagePreview.quote}</blockquote>
        )}
        <div className="form-actions">
          <div className="btn-group">
            {pagePreview.status === "unreadable" && (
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
            {pagePreview.status === "ready" && (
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
          Describe what you want to be alerted about, paste a link with a
          specific change to watch that page, or paste just a link to get alert
          ideas from it.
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
              placeholder="Write a specific phrase, or paste a link…"
              onKeyDown={(e) => {
                if (e.key === "Enter" && rawInput.trim()) {
                  handlePrimarySubmit(rawInput);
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
            onClick={() => handlePrimarySubmit(rawInput)}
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
