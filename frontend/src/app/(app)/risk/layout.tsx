import type { Metadata } from "next";
import { pageSeo } from "@/lib/seo";

export const metadata: Metadata = pageSeo({
  title: "District Flood Risk Calculator",
  description:
    "Assess weighted flood risk scores across Balochistan districts using rainfall, elevation, slope, drainage history, and population exposure.",
  path: "/risk",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
