"use client";

/**
 * @title HeroWatchBox
 * @notice Landing page watch input with rotating examples; routes to /watches/new with the sentence.
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BellIcon } from "@/components/BellIcons";
import { SourceRestrictionInput } from "@/components/SourceRestrictionInput";
import { VoiceMicButton } from "@/components/VoiceMicButton";
import {
  DESKTOP_HERO_EXAMPLES,
  MOBILE_HERO_EXAMPLES,
  heroExamplesThatFit,
} from "@/lib/hero-examples";

const MOBILE_QUERY = "(max-width: 760px)";
const GHOST_PAD = 36;

function measureText(container: HTMLElement, text: string): number {
  const sample = container.querySelector("input") ?? container;
  const font = getComputedStyle(sample).font;
  const probe = document.createElement("span");
  probe.style.cssText = `position:absolute;left:-9999px;white-space:nowrap;font:${font}`;
  probe.textContent = text;
  container.appendChild(probe);
  const width = probe.offsetWidth;
  probe.remove();
  return width;
}

function examplesForInput(wrap: HTMLElement): string[] {
  const pool = window.matchMedia(MOBILE_QUERY).matches
    ? MOBILE_HERO_EXAMPLES
    : DESKTOP_HERO_EXAMPLES;
  const ghost = wrap.querySelector(".type-ghost");
  const maxWidth =
    ghost instanceof HTMLElement
      ? Math.max(0, ghost.clientWidth - 12)
      : Math.max(0, wrap.clientWidth - GHOST_PAD);
  if (maxWidth === 0) return pool;
  return heroExamplesThatFit(pool, maxWidth, (text) => measureText(wrap, text));
}

function sameExamples(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((text, i) => text === b[i]);
}

export function HeroWatchBox({ initialInput = "" }: { initialInput?: string }) {
  const router = useRouter();
  const [value, setValue] = useState(initialInput);
  const [focused, setFocused] = useState(false);
  const [stamp, setStamp] = useState("");
  const [typeText, setTypeText] = useState("");
  const [ghostHidden, setGhostHidden] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [sources, setSources] = useState<string[]>([]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stateRef = useRef({
    index: 0,
    char: 0,
    deleting: false,
    stopped: false,
  });
  const [examples, setExamples] = useState(MOBILE_HERO_EXAMPLES);

  useEffect(() => {
    const now = new Date();
    setStamp(
      `checking from ${now.toLocaleString(undefined, {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })}`,
    );
  }, []);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;

    function update() {
      if (!wrap) return;
      const next = examplesForInput(wrap);
      setExamples((current) => (sameExamples(current, next) ? current : next));
    }

    void document.fonts.ready.then(update);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(wrap);
    const media = window.matchMedia(MOBILE_QUERY);
    media.addEventListener("change", update);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", update);
    };
  }, []);

  useEffect(() => {
    if (initialInput) {
      stateRef.current.stopped = true;
      setGhostHidden(true);
    }
  }, [initialInput]);

  useEffect(() => {
    if (examples.length === 0) return;
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reduceMotion || initialInput || stateRef.current.stopped) {
      setTypeText(examples[0]);
      return;
    }

    stateRef.current.index = 0;
    stateRef.current.char = 0;
    stateRef.current.deleting = false;
    setTypeText("");

    const TYPE_MS = 42;
    const DELETE_MS = 16;
    const HOLD_MS = 2100;
    const GAP_MS = 500;

    function tick() {
      if (stateRef.current.stopped) return;
      const sentence = examples[stateRef.current.index] ?? examples[0];

      if (!stateRef.current.deleting) {
        stateRef.current.char += 1;
        setTypeText(sentence.slice(0, stateRef.current.char));
        if (stateRef.current.char === sentence.length) {
          stateRef.current.deleting = true;
          timerRef.current = setTimeout(tick, HOLD_MS);
          return;
        }
        timerRef.current = setTimeout(tick, TYPE_MS);
      } else {
        stateRef.current.char -= 1;
        setTypeText(sentence.slice(0, stateRef.current.char));
        if (stateRef.current.char === 0) {
          stateRef.current.deleting = false;
          stateRef.current.index =
            (stateRef.current.index + 1) % examples.length;
          timerRef.current = setTimeout(tick, GAP_MS);
          return;
        }
        timerRef.current = setTimeout(tick, DELETE_MS);
      }
    }

    timerRef.current = setTimeout(tick, 600);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [examples, initialInput]);

  function stopTypewriter() {
    stateRef.current.stopped = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    setGhostHidden(true);
  }

  function handleSubmit() {
    const trimmed = value.trim();
    if (!trimmed) return;
    setSubmitting(true);
    const params = new URLSearchParams({ input: trimmed });
    if (sources.length > 0) {
      params.set("sources", sources.join(","));
    }
    router.push(`/watches/new?${params.toString()}`);
  }

  return (
    <div className={`watch-box${focused ? " is-focused" : ""}`}>
      <div className="watch-box-top">
        <span className="status-dot" aria-hidden="true" />
        <span className="watch-box-label">Your alert</span>
        <span className="watch-box-stamp">{stamp}</span>
      </div>
      <div className="watch-input-row">
        <span className="watch-input-bell" aria-hidden="true">
          <BellIcon size={19} ringing={focused || Boolean(value.trim())} />
        </span>
        <label className="visually-hidden" htmlFor="watch-input">
          Write what you&apos;re waiting for
        </label>
        <div className="watch-input-main">
          <div className="watch-input-wrap" ref={wrapRef}>
            <input
              ref={inputRef}
              id="watch-input"
              className="watch-input"
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(e) => {
                stopTypewriter();
                setVoiceError("");
                setValue(e.target.value);
              }}
              onFocus={() => {
                setFocused(true);
                stopTypewriter();
              }}
              onBlur={() => setFocused(false)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSubmit();
              }}
              aria-label="Write what you're waiting for"
            />
            <span
              className={`type-ghost${ghostHidden || value ? " hidden" : ""}`}
              aria-hidden="true"
            >
              <span>{typeText}</span>
              <span className="cursor" />
            </span>
          </div>
          <VoiceMicButton
            disabled={submitting}
            onStart={() => {
              stopTypewriter();
              setVoiceError("");
            }}
            onError={(msg) => setVoiceError(msg)}
            onTranscript={(text) => {
              stopTypewriter();
              setValue((prev) => {
                const trimmedPrev = prev.trim();
                const trimmedNext = text.trim();
                if (!trimmedNext) return prev;
                return trimmedPrev
                  ? `${trimmedPrev} ${trimmedNext}`
                  : trimmedNext;
              });
              inputRef.current?.focus();
            }}
          />
        </div>
        <button
          className="btn btn-primary"
          type="button"
          disabled={submitting}
          onClick={handleSubmit}
        >
          <BellIcon size={17} ringing />
          {submitting ? "Starting…" : "Create an alert"}
        </button>
      </div>
      {voiceError && (
        <p className="voice-error-note" role="alert">
          {voiceError}
        </p>
      )}
      <SourceRestrictionInput
        sources={sources}
        onChange={setSources}
        disabled={submitting}
        compact
      />
    </div>
  );
}
