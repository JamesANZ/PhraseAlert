"use client";

import { useState, type ReactNode } from "react";

/**
 * @title Trending card image
 * @notice Shows a story photo, or the source logo when the photo is missing.
 */
export function TrendingImage({
  src,
  label,
  kind,
}: {
  src?: string;
  label: string;
  kind: string;
}) {
  const [failed, setFailed] = useState(!src);

  if (failed || !src) {
    return (
      <div className={`trending-fallback trending-fallback-${kind}`}>
        <SourceLogo kind={kind} label={label} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

function SourceLogo({ kind, label }: { kind: string; label: string }) {
  const logo = LOGOS[kind] ?? LOGOS.news;
  return (
    <svg viewBox="0 0 48 48" role="img" aria-label={label}>
      {logo}
    </svg>
  );
}

const LOGOS: Record<string, ReactNode> = {
  google: (
    <>
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3.1l5.7-5.7C34.2 6.1 29.4 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.7-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="M6.3 14.7l6.6 4.8C14.7 16 19 12 24 12c3.1 0 5.8 1.2 8 3.1l5.7-5.7C34.2 6.1 29.4 4 24 4 16.3 4 9.6 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 10-2 13.6-5.2l-6.3-5.3C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-1.1 3.2-3.5 5.7-6.6 7.1l6.3 5.3C37.4 38.4 44 33 44 24c0-1.3-.1-2.7-.4-3.5z"
      />
    </>
  ),
  news: (
    <>
      <rect x="8" y="8" width="32" height="32" rx="4" fill="#1A73E8" />
      <path fill="#fff" d="M14 16h20v3H14zm0 7h14v2H14zm0 5h20v2H14zm0 5h12v2H14z" />
    </>
  ),
  reddit: (
    <>
      <circle cx="24" cy="26" r="14" fill="#FF4500" />
      <circle cx="18.5" cy="24.5" r="2.2" fill="#fff" />
      <circle cx="29.5" cy="24.5" r="2.2" fill="#fff" />
      <path
        d="M18 30.5c1.6 1.6 3.6 2.2 6 2.2s4.4-.6 6-2.2"
        fill="none"
        stroke="#fff"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="35" cy="14" r="3.2" fill="#FF4500" />
      <path
        d="M33.2 16.2 24 20"
        fill="none"
        stroke="#FF4500"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </>
  ),
  x: (
    <path
      fill="#0F172A"
      d="M33.5 6h5.2l-11.4 13 13.4 17.5h-10.5l-8.2-10.7L12.2 36.5H7L19.2 22.4 6.3 6h10.7l7.4 9.8L33.5 6zm-1.8 27.4h2.9L16.6 8.8h-3.1l18.2 24.6z"
    />
  ),
  weibo: (
    <>
      <path
        fill="#E6162D"
        d="M24 12c8.8 0 16.5 4.6 19 12-2.5 7.4-10.2 12-19 12S7.5 31.4 5 24C7.5 16.6 15.2 12 24 12z"
      />
      <circle cx="24" cy="24" r="5.5" fill="#fff" />
      <circle cx="24" cy="24" r="2.6" fill="#E6162D" />
    </>
  ),
  baidu: (
    <>
      <ellipse cx="24" cy="31" rx="8" ry="7" fill="#2932E1" />
      <circle cx="13" cy="18" r="3.6" fill="#E10600" />
      <circle cx="20.5" cy="12.5" r="3.6" fill="#E10600" />
      <circle cx="28.5" cy="12.5" r="3.6" fill="#2932E1" />
      <circle cx="36" cy="18" r="3.6" fill="#2932E1" />
    </>
  ),
  zhihu: (
    <>
      <rect width="48" height="48" rx="12" fill="#0066FF" />
      <text
        x="24"
        y="33"
        textAnchor="middle"
        fill="#fff"
        fontSize="26"
        fontWeight="700"
        fontFamily="Georgia, serif"
      >
        知
      </text>
    </>
  ),
};
