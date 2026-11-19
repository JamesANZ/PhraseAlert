"use client";

/**
 * @title CheckNowButton
 * @notice Manually triggers a check for an active watch via POST /api/watch/[id]/check.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BellIcon } from "@/components/BellIcons";

type CheckRequest =
  | { phase: "idle" }
  | { phase: "running" }
  | { phase: "done"; message: string }
  | { phase: "error"; message: string };

export function CheckNowButton({ watchId }: { watchId: string }) {
  const router = useRouter();
  const [request, setRequest] = useState<CheckRequest>({ phase: "idle" });

  async function runCheck() {
    if (request.phase === "running") return;
    setRequest({ phase: "running" });
    try {
      const res = await fetch(`/api/watch/${watchId}/check`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        error?: string;
        triggered?: boolean;
        sources_evaluated?: number;
      };
      if (!res.ok) {
        throw new Error(data.error ?? "Check failed");
      }
      if (data.triggered) {
        setRequest({ phase: "done", message: "Triggered! New match found." });
      } else {
        const count = data.sources_evaluated ?? 0;
        setRequest({
          phase: "done",
          message:
            count > 0
              ? `Checked ${count} source${count === 1 ? "" : "s"} · No trigger yet`
              : "Checked · No new matches yet",
        });
      }
      router.refresh();
    } catch (err) {
      setRequest({
        phase: "error",
        message: err instanceof Error ? err.message : "Could not run check",
      });
    }
  }

  return (
    <div className="check-now-wrap">
      <button
        type="button"
        className="btn btn-ghost btn-small"
        disabled={request.phase === "running"}
        onClick={() => void runCheck()}
      >
        <BellIcon size={14} ringing={request.phase === "running"} />
        {request.phase === "running" ? "Checking web…" : "Check now"}
      </button>
      {request.phase === "done" && (
        <span className="check-now-feedback" role="status">
          {request.message}
        </span>
      )}
      {request.phase === "error" && (
        <span className="check-now-feedback is-error" role="alert">
          {request.message}
        </span>
      )}
    </div>
  );
}
