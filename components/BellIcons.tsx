import type { SVGProps } from "react";

/**
 * Classic alert bell with optional ringing sound wave arcs.
 */
export function BellIcon({
  ringing = false,
  size = 18,
  className,
  ...props
}: SVGProps<SVGSVGElement> & { ringing?: boolean; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {ringing && (
        <>
          <path
            d="M4.2 5.2A9 9 0 0 0 2.5 10"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            className="bell-wave bell-wave-left"
          />
          <path
            d="M19.8 5.2A9 9 0 0 1 21.5 10"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            className="bell-wave bell-wave-right"
          />
        </>
      )}
      <path
        d="M12 3a1.5 1.5 0 0 0-1.5 1.5v.7A6.5 6.5 0 0 0 5.5 11.5v3.3l-1.6 2.1a.75.75 0 0 0 .6 1.2h15a.75.75 0 0 0 .6-1.2l-1.6-2.1v-3.3a6.5 6.5 0 0 0-5-6.3V4.5A1.5 1.5 0 0 0 12 3Z"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.75 18.1a2.25 2.25 0 0 0 4.5 0"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Microphone icon for voice alert dictation.
 */
export function MicIcon({
  recording = false,
  size = 18,
  className,
  ...props
}: SVGProps<SVGSVGElement> & { recording?: boolean; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {recording ? (
        <rect
          x="6.5"
          y="6.5"
          width="11"
          height="11"
          rx="2.5"
          fill="currentColor"
        />
      ) : (
        <>
          <rect
            x="9"
            y="3"
            width="6"
            height="11"
            rx="3"
            fill="currentColor"
            fillOpacity="0.16"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M5.5 11a6.5 6.5 0 0 0 13 0"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
          />
          <path
            d="M12 17.5v3.5M8.5 21h7"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}

/**
 * Brand emblem bell for Nav, Footer, and Hero badges.
 */
export function BrandBellMark({ className }: { className?: string }) {
  return (
    <span
      className={`brand-mark${className ? ` ${className}` : ""}`}
      aria-hidden="true"
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        className="brand-bell-svg"
      >
        <path
          d="M4.3 5.4A8.5 8.5 0 0 0 2.7 10"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          opacity="0.75"
        />
        <path
          d="M19.7 5.4A8.5 8.5 0 0 1 21.3 10"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          opacity="0.75"
        />
        <path
          d="M12 2.75a1.4 1.4 0 0 0-1.4 1.4v.65A6.2 6.2 0 0 0 5.8 11v3.4l-1.55 2a.75.75 0 0 0 .6 1.2h14.3a.75.75 0 0 0 .6-1.2L18.2 14.4V11a6.2 6.2 0 0 0-4.8-6.2v-.65c0-.77-.63-1.4-1.4-1.4Z"
          fill="currentColor"
        />
        <path
          d="M9.6 19.2a2.4 2.4 0 0 0 4.8 0"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

/**
 * Decorative hero background with concentric bell chime ripples and bell silhouette.
 */
export function HeroBellBackdrop() {
  return (
    <div className="hero-signal" aria-hidden="true">
      <svg viewBox="0 0 420 420" fill="none">
        <circle
          cx="280"
          cy="190"
          r="64"
          className="hero-chime-ring hero-chime-ring-1"
        />
        <circle
          cx="280"
          cy="190"
          r="112"
          className="hero-chime-ring hero-chime-ring-2"
        />
        <circle
          cx="280"
          cy="190"
          r="164"
          className="hero-chime-ring hero-chime-ring-3"
        />
        <circle
          cx="280"
          cy="190"
          r="218"
          className="hero-chime-ring hero-chime-ring-4"
        />
        {/* Sound wave arcs */}
        <path
          d="M214 142a80 80 0 0 0-16 48M346 142a80 80 0 0 1 16 48"
          stroke="#fbbf24"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeOpacity="0.4"
        />
        {/* Center bell silhouette */}
        <g transform="translate(244, 152)">
          <path
            d="M36 4a4.5 4.5 0 0 0-4.5 4.5v2.1C20.6 12.8 13 22.4 13 34v10.5L8 51a2.4 2.4 0 0 0 1.9 3.9h52.2A2.4 2.4 0 0 0 64 51l-5-6.5V34c0-11.6-7.6-21.2-18.5-23.4V8.5A4.5 4.5 0 0 0 36 4Z"
            fill="#f59e0b"
            fillOpacity="0.14"
            stroke="#fbbf24"
            strokeWidth="2.2"
            strokeOpacity="0.5"
          />
          <path
            d="M28.5 59a7.5 7.5 0 0 0 15 0"
            stroke="#fbbf24"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeOpacity="0.6"
          />
        </g>
      </svg>
    </div>
  );
}
