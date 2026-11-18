"use client";

import { useState } from "react";

/**
 * @title Trending card image
 * @notice Shows a story photo, or a source panel when the photo is missing.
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
      <div className={`trending-fallback trending-fallback-${kind}`} aria-hidden="true">
        <span>{label}</span>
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
