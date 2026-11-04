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
        background: "#0f172a",
        borderRadius: 38,
      }}
    >
      <svg width="118" height="118" viewBox="0 0 32 32" fill="none">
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
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      </svg>
    </div>,
    { ...size },
  );
}
