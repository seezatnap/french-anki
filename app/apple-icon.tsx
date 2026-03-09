import { ImageResponse } from "next/og";

export const runtime = "edge";
export const size = {
  width: 180,
  height: 180,
};
export const contentType = "image/png";

export default function AppleIcon() {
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
            "radial-gradient(circle at 30% 20%, #2a1458 0%, #090017 55%, #04010a 100%)",
          borderRadius: 42,
          border: "6px solid #76fbff",
          color: "#f9ff6b",
          fontSize: 92,
          fontWeight: 700,
          fontFamily: "Orbitron, sans-serif",
        }}
      >
        F
      </div>
    ),
    size,
  );
}
