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

  let phrase = "Create an alert for any future outcome.";
  let statusLabel = "Watching";
  let statusColor = "#e7e5e0";
  let handleBadge: string | null = null;
  let sourcesNote = "Live verification across authoritative sources";

  if (shareToken) {
    try {
      await initDb();
      const watch = await getWatchByShareToken(shareToken);
      if (watch) {
        const view = toPublicWatch(watch);
        phrase = view.rawInput;
        if (view.sourceTwitterHandle) {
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
          statusLabel = "Watching";
          statusColor = "#e7e5e0";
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
        background: "#121417",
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
              width: "40px",
              height: "40px",
              borderRadius: "10px",
              background: "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg width="22" height="22" viewBox="0 0 32 32" fill="none">
              <path
                d="M16 6.2a1.35 1.35 0 0 0-1.35 1.35v.7A6.35 6.35 0 0 0 9.3 14.4v3.5l-1.45 1.9a.72.72 0 0 0 .57 1.16h15.16a.72.72 0 0 0 .57-1.16L22.7 17.9v-3.5a6.35 6.35 0 0 0-5.35-6.15v-.7A1.35 1.35 0 0 0 16 6.2Z"
                fill="#14161a"
              />
              <path
                d="M13.2 22.7a2.8 2.8 0 0 0 5.6 0"
                stroke="#14161a"
                strokeWidth="1.8"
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
            color: "#ffffff",
          }}
        >
          Get notified when this comes true →
        </span>
      </div>
    </div>,
    { ...size },
  );
}
