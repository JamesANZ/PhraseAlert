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
        background: "#00539b",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: 124,
          height: 124,
          borderRadius: 28,
          background: "#00539b",
          border: "0",
          position: "relative",
        }}
      >
        <div
          style={{
            width: 82,
            height: 3,
            borderRadius: 3,
            background: "#ffc425",
            transform: "rotate(0deg)",
          }}
        />
        <div
          style={{
            position: "absolute",
            width: 28,
            height: 28,
            borderRadius: 14,
            background: "#ffffff",
            boxShadow: "0 0 0 16px rgba(255, 255, 255, 0.2)",
          }}
        />
      </div>
    </div>,
    { ...size },
  );
}
