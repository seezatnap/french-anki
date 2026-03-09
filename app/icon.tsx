import { ImageResponse } from "next/og";

export const runtime = "edge";
export const size = {
  width: 512,
  height: 512,
};
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "100%",
          alignItems: "center",
          justifyContent: "center",
          background:
            "radial-gradient(circle at 20% 20%, #2d1a72 0%, #0a0419 42%, #05010d 100%)",
          borderRadius: 120,
          border: "12px solid #76fbff",
          color: "#f9ff6b",
          fontSize: 260,
          fontWeight: 700,
          fontFamily: "Orbitron, sans-serif",
          position: "relative",
        }}
      >
        F
        <div
          style={{
            position: "absolute",
            right: 76,
            top: 76,
            width: 70,
            height: 70,
            borderRadius: "999px",
            background: "#76fbff",
          }}
        />
        <div
          style={{
            position: "absolute",
            right: 84,
            bottom: 118,
            width: 160,
            height: 160,
            borderRadius: 32,
            background: "#ff4dd8",
            transform: "rotate(-16deg)",
          }}
        />
      </div>
    ),
    size,
  );
}
