"use client";

/**
 * @title StarAlertButton
 * @notice Toggle the owner's star on an alert.
 * @dev Presentational button plus a control that persists via PATCH /api/watch/[id].
 */
import { useState } from "react";
import { useRouter } from "next/navigation";

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M8 1.6 9.7 5.9l4.6.4-3.5 3 .1 4.6L8 11.6 4.1 13.9l.1-4.6-3.5-3 4.6-.4L8 1.6Z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.2"
      />
    </svg>
  );
}

export function StarAlertButton({
  starred,
  pending = false,
  onToggle,
}: {
  starred: boolean;
  pending?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={`alert-star-btn${starred ? " is-starred" : ""}`}
      aria-pressed={starred}
      aria-label={starred ? "Unstar this alert" : "Star this alert"}
      disabled={pending}
      onClick={onToggle}
    >
      <StarIcon filled={starred} />
    </button>
  );
}

export function StarAlertControl({
  watchId,
  starred,
  onStarredChange,
}: {
  watchId: string;
  starred: boolean;
  onStarredChange?: (starred: boolean) => void;
}) {
  const router = useRouter();
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const isControlled = Boolean(onStarredChange);
  if (!isControlled && optimistic !== null && optimistic === starred) {
    setOptimistic(null);
  }
  const current = isControlled ? starred : (optimistic ?? starred);

  async function toggle() {
    if (pending) return;
    const next = !current;
    if (isControlled) {
      onStarredChange?.(next);
    } else {
      setOptimistic(next);
    }
    setPending(true);
    try {
      const res = await fetch(`/api/watch/${watchId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: next ? "star" : "unstar" }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "Could not update star");
      }
      router.refresh();
    } catch {
      if (isControlled) {
        onStarredChange?.(!next);
      } else {
        setOptimistic(null);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <StarAlertButton
      starred={current}
      pending={pending}
      onToggle={() => void toggle()}
    />
  );
}
