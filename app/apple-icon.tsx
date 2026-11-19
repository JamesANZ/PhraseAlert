import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };

export default function AppleIcon() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#14161a",
        borderRadius: 38,
      }}
    >
      <svg width="118" height="118" viewBox="0 0 32 32" fill="none">
        <path
          d="M16 6.2a1.35 1.35 0 0 0-1.35 1.35v.7A6.35 6.35 0 0 0 9.3 14.4v3.5l-1.45 1.9a.72.72 0 0 0 .57 1.16h15.16a.72.72 0 0 0 .57-1.16L22.7 17.9v-3.5a6.35 6.35 0 0 0-5.35-6.15v-.7A1.35 1.35 0 0 0 16 6.2Z"
          fill="#ffffff"
        />
        <path
          d="M13.2 22.7a2.8 2.8 0 0 0 5.6 0"
          stroke="#ffffff"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
    </div>,
    { ...size },
  );
}
