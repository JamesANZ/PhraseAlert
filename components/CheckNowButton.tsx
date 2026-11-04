"use client";

/**
 * @title CheckNowButton
 * @notice Manually triggers a check for an active watch via POST /api/watch/[id]/check.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BellIcon } from "@/components/BellIcons";

export function CheckNowButton({ watchId }: { watchId: string }) {
  const router = useRouter();
  const [checking, setChecking] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function runCheck() {
    if (checking) return;
    setChecking(true);
    setStatusMsg(null);
    setErrorMsg(null);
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
        setStatusMsg("Triggered! New match found.");
      } else {
        const count = data.sources_evaluated ?? 0;
        setStatusMsg(
          count > 0
            ? `Checked ${count} source${count === 1 ? "" : "s"} · No trigger yet`
            : "Checked · No new matches yet",
        );
      }
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not run check");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="check-now-wrap">
      <button
        type="button"
        className="btn btn-ghost btn-small"
        disabled={checking}
        onClick={() => void runCheck()}
      >
        <BellIcon size={14} ringing={checking} />
        {checking ? "Checking web…" : "Check now"}
      </button>
      {statusMsg && (
        <span className="check-now-feedback" role="status">
          {statusMsg}
        </span>
      )}
      {errorMsg && (
        <span className="check-now-feedback is-error" role="alert">
          {errorMsg}
        </span>
      )}
    </div>
  );
}
