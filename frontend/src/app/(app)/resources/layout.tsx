import type { Metadata } from "next";
import { pageSeo } from "@/lib/seo";

export const metadata: Metadata = pageSeo({
  title: "Emergency Hospitals & Helplines",
  description:
    "Find verified hospitals, rescue centers, ambulances, police, and fire helplines near you across Balochistan districts on CrisisTwin AI.",
  path: "/resources",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
