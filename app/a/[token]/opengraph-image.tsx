/**
 * @title Dynamic Open Graph / X summary_large_image Card for Shared Alerts
 * @notice Renders a 1200x630 preview card for `/a/[token]` links shared on X.
 */
import { ImageResponse } from "next/og";
import { getWatchFindings } from "@/lib/checks";
import { initDb } from "@/lib/db";
import { extractShareToken, toPublicWatch } from "@/lib/share";
import { getWatchByShareToken } from "@/lib/watches";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function SharedAlertOpenGraphImage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const shareToken = extractShareToken(token);

  let phrase = "Write a phrase. Get alerted when it's true.";
  let statusLabel = "Watching the web";
  let statusColor = "#fbbf24";
  let handleBadge: string | null = null;
  let sourcesNote = "Live verification across authoritative sources";

  if (shareToken) {
    try {
      await initDb();
      const watch = await getWatchByShareToken(shareToken);
      if (watch) {
        const view = toPublicWatch(watch);
        phrase = view.rawInput;
        if (view.sourceRedditUsername) {
          handleBadge = `Created for u/${view.sourceRedditUsername} on Reddit`;
        } else if (view.sourceTwitterHandle) {
          handleBadge = `For @${view.sourceTwitterHandle}`;
        }
        const findings = await getWatchFindings(watch).catch(() => null);
        const sourceCount = findings?.sources?.length ?? 0;

        if (view.status === "triggered") {
          statusLabel = "Event Confirmed (Triggered)";
          statusColor = "#34d399";
          sourcesNote =
            sourceCount > 0
              ? `Confirmed across ${sourceCount} verified source${sourceCount === 1 ? "" : "s"}`
              : "Confirmed with post-watch evidence";
        } else if (view.status === "paused") {
          statusLabel = "Paused Alert";
          statusColor = "#94a3b8";
        } else {
          statusLabel = "Watching Live";
          statusColor = "#fbbf24";
          if (sourceCount > 0) {
            sourcesNote = `${sourceCount} relevant source${sourceCount === 1 ? "" : "s"} tracked so far`;
          }
        }
      }
    } catch {
      // Fallback to default card if DB is unreachable
    }
  }

  const displayPhrase =
    phrase.length > 140 ? `${phrase.slice(0, 137)}…` : phrase;

  return new ImageResponse(
    <div
      style={{
        width: "1200px",
        height: "630px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "56px 68px",
        background:
          "radial-gradient(circle at 85% 20%, #1e293b 0%, #0f172a 75%)",
        color: "#f8fafc",
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
          <div
            style={{
              width: "48px",
              height: "48px",
              borderRadius: "12px",
              background: "rgba(245, 158, 11, 0.16)",
              border: "1px solid rgba(251, 191, 36, 0.4)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg width="28" height="28" viewBox="0 0 32 32" fill="none">
              <path
                d="M6.4 8.2A11 11 0 0 0 4.5 14M25.6 8.2A11 11 0 0 1 27.5 14"
                stroke="#fbbf24"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M16 5a1.8 1.8 0 0 0-1.8 1.8v.8A7.6 7.6 0 0 0 8.4 15v4.2l-1.9 2.4a.95.95 0 0 0 .75 1.54h17.5a.95.95 0 0 0 .75-1.54L23.6 19.2V15a7.6 7.6 0 0 0-5.8-7.4v-.8A1.8 1.8 0 0 0 16 5Z"
                fill="#f59e0b"
              />
              <path
                d="M13 25.2a3 3 0 0 0 6 0"
                stroke="#ffffff"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <span
            style={{
              fontSize: "28px",
              fontWeight: 700,
              letterSpacing: "-0.02em",
              color: "#ffffff",
            }}
          >
            PhraseAlert
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          {handleBadge && (
            <div
              style={{
                padding: "8px 16px",
                borderRadius: "999px",
                background: "rgba(148, 163, 184, 0.16)",
                color: "#e2e8f0",
                fontSize: "20px",
                fontWeight: 600,
              }}
            >
              {handleBadge}
            </div>
          )}
          <div
            style={{
              padding: "8px 18px",
              borderRadius: "999px",
              background: "rgba(15, 23, 42, 0.75)",
              border: `2px solid ${statusColor}`,
              color: statusColor,
              fontSize: "20px",
              fontWeight: 700,
            }}
          >
            {statusLabel}
          </div>
        </div>
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "18px",
          marginTop: "20px",
          marginBottom: "20px",
        }}
      >
        <div
          style={{
            fontSize: displayPhrase.length > 85 ? "44px" : "54px",
            fontWeight: 700,
            lineHeight: 1.22,
            color: "#ffffff",
            letterSpacing: "-0.02em",
          }}
        >
          &ldquo;{displayPhrase}&rdquo;
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderTop: "1px solid rgba(148, 163, 184, 0.22)",
          paddingTop: "24px",
        }}
      >
        <span style={{ fontSize: "22px", color: "#94a3b8" }}>
          {sourcesNote}
        </span>
        <span
          style={{
            fontSize: "22px",
            fontWeight: 700,
            color: "#fbbf24",
          }}
        >
          Get notified when this comes true →
        </span>
      </div>
    </div>,
    { ...size },
  );
}
