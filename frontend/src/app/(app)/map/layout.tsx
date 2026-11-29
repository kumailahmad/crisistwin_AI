import type { Metadata } from "next";
import { pageSeo } from "@/lib/seo";

export const metadata: Metadata = pageSeo({
  title: "Balochistan 2D & 3D GIS Map",
  description:
    "Explore Balochistan district boundaries, active disaster alerts, citizen incident markers, and emergency facilities on interactive 2D and 3D maps.",
  path: "/map",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
