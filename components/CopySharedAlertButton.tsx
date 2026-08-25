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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [upgradeUrl, setUpgradeUrl] = useState<string | null>(null);

  async function copy() {
    setLoading(true);
    setError("");
    setUpgradeUrl(null);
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
        router.push(
          `/login?callbackUrl=${encodeURIComponent(`/a/${token}`)}`,
        );
        return;
      }
      if (!res.ok) {
        if (data.upgradeUrl) setUpgradeUrl(data.upgradeUrl);
        throw new Error(data.error ?? "Failed to copy alert");
      }
      const id = data.watch?.id;
      if (!id) throw new Error("Failed to copy alert");
      router.push(`/watches/${id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to copy alert");
      setLoading(false);
    }
  }

  const label =
    status === "triggered" ? "Add to my alerts" : "Copy to my alerts";

  return (
    <div className="share-cta-copy">
      <button
        className="btn btn-primary btn-small"
        type="button"
        disabled={loading}
        onClick={() => void copy()}
      >
        {loading ? "Copying…" : label}
      </button>
      {error ? (
        <p className="error-banner share-cta-error">
          {error}
          {upgradeUrl ? (
            <>
              {" "}
              <Link href={upgradeUrl}>Upgrade your plan</Link>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
