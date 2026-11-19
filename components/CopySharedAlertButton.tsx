"use client";

/**
 * @title CopySharedAlertButton
 * @notice Copies a shared alert onto the signed-in user's account.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function CopySharedAlertButton({
  token,
  status,
}: {
  token: string;
  status: "watching" | "triggered" | "paused";
}) {
  const router = useRouter();
  const [request, setRequest] = useState<
    | { phase: "idle" }
    | { phase: "copying" }
    | { phase: "error"; message: string; upgradeUrl: string | null }
  >({ phase: "idle" });

  async function copy() {
    setRequest({ phase: "copying" });
    try {
      const res = await fetch("/api/watch/copy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json()) as {
        watch?: { id?: string };
        error?: string;
        upgradeUrl?: string;
      };
      if (res.status === 401) {
        router.push(`/login?callbackUrl=${encodeURIComponent(`/a/${token}`)}`);
        return;
      }
      if (!res.ok) {
        setRequest({
          phase: "error",
          message: data.error ?? "Failed to copy alert",
          upgradeUrl: data.upgradeUrl ?? null,
        });
        return;
      }
      const id = data.watch?.id;
      if (!id) throw new Error("Failed to copy alert");
      router.push(`/watches/${id}`);
      router.refresh();
    } catch (err) {
      setRequest({
        phase: "error",
        message: err instanceof Error ? err.message : "Failed to copy alert",
        upgradeUrl: null,
      });
    }
  }

  const label =
    status === "triggered" ? "Add to my alerts" : "Copy to my alerts";

  return (
    <div className="share-cta-copy">
      <button
        className="btn btn-primary btn-small"
        type="button"
        disabled={request.phase === "copying"}
        onClick={() => void copy()}
      >
        {request.phase === "copying" ? "Copying…" : label}
      </button>
      {request.phase === "error" ? (
        <p className="error-banner share-cta-error">
          {request.message}
          {request.upgradeUrl ? (
            <>
              {" "}
              <Link href={request.upgradeUrl}>Upgrade your plan</Link>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
