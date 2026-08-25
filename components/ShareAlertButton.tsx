"use client";

/**
 * @title ShareAlertButton
 * @notice Copies the public share URL on click. Uses execCommand so Chrome never asks to read the clipboard.
 */
import { useState } from "react";

function copyText(text: string): boolean {
  const input = document.createElement("input");
  input.type = "text";
  input.value = text;
  input.setAttribute("readonly", "");
  input.style.position = "absolute";
  input.style.left = "-9999px";
  input.style.top = "0";
  document.body.appendChild(input);
  input.focus();
  input.select();
  input.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  input.remove();
  return ok;
}

export function ShareAlertButton({
  sharePath,
  rawInput,
  className = "btn btn-ghost btn-small",
}: {
  sharePath: string;
  rawInput?: string;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "done" | "error">("idle");

  function share() {
    const url = `${window.location.origin}${sharePath}`;
    if (!copyText(url)) {
      setState("error");
    } else {
      setState("done");
    }
    window.setTimeout(() => setState("idle"), 2200);
  }

  const label =
    state === "done"
      ? "Link copied!"
      : state === "error"
        ? "Copy failed"
        : "Share";

  return (
    <button
      className={className}
      type="button"
      aria-live="polite"
      aria-label={
        state === "done"
          ? "Link copied!"
          : rawInput
            ? `Copy share link for "${rawInput}"`
            : "Copy share link"
      }
      onClick={share}
    >
      {label}
    </button>
  );
}
