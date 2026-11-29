import { ImageResponse } from "next/og";

export const alt = "CrisisTwin AI — Balochistan Disaster Management & Emergency Response";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          background: "linear-gradient(135deg, #0B1424 0%, #11243A 60%, #0D1C30 100%)",
          color: "#F4F7FA",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div
              style={{
                width: "48px",
                height: "48px",
                borderRadius: "12px",
                background: "#21C7D9",
                color: "#0B1424",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "24px",
                fontWeight: 800,
              }}
            >
              CT
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: "26px", fontWeight: 800, letterSpacing: "-0.02em", color: "#FFFFFF" }}>
                CRISISTWIN AI
              </span>
              <span style={{ fontSize: "14px", letterSpacing: "0.18em", color: "#21C7D9", fontWeight: 700 }}>
                BALOCHISTAN PUBLIC SAFETY PORTAL
              </span>
            </div>
          </div>
          <div
            style={{
              padding: "10px 18px",
              borderRadius: "8px",
              border: "1px solid rgba(220, 69, 77, 0.55)",
              background: "rgba(220, 69, 77, 0.16)",
              color: "#FCA5A5",
              fontSize: "16px",
              fontWeight: 700,
            }}
          >
            26 Balochistan Districts
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "18px", maxWidth: "960px" }}>
          <div style={{ fontSize: "58px", fontWeight: 800, lineHeight: 1.08, letterSpacing: "-0.03em", color: "#FFFFFF" }}>
            Predict Risks. Simulate Disasters. Save Lives.
          </div>
          <div style={{ fontSize: "25px", lineHeight: 1.4, color: "#CBD5E1" }}>
            Submit GPS-verified emergency reports, monitor official Balochistan warnings, locate hospitals and rescue
            centres, and get multilingual guidance.
          </div>
        </div>

        <div style={{ display: "flex", gap: "16px" }}>
          {[
            { label: "Emergency Reporting", border: "#DC454D", bg: "rgba(220,69,77,0.16)", text: "#FECACA" },
            { label: "Public Alerts", border: "#E9A23B", bg: "rgba(233,162,59,0.16)", text: "#FDE68A" },
            { label: "GIS & Resources", border: "#21C7D9", bg: "rgba(33,199,217,0.15)", text: "#A5F3FC" },
            { label: "EN / UR / BAL AI", border: "#334155", bg: "rgba(17,36,58,0.8)", text: "#E2E8F0" },
          ].map((item) => (
            <div
              key={item.label}
              style={{
                padding: "12px 20px",
                borderRadius: "10px",
                border: `1px solid ${item.border}`,
                background: item.bg,
                color: item.text,
                fontSize: "18px",
                fontWeight: 600,
              }}
            >
              {item.label}
            </div>
          ))}
        </div>
      </div>
    ),
    { ...size }
  );
}
