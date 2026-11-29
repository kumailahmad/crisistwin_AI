import type { Metadata } from "next";
import { pageSeo } from "@/lib/seo";

export const metadata: Metadata = pageSeo({
  title: "Public Emergency Alerts",
  description:
    "View live verified disaster warnings, advisories, and safety instructions across all 26 districts of Balochistan on CrisisTwin AI.",
  path: "/alerts",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
