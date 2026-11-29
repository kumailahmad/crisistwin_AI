import type { Metadata } from "next";
import { pageSeo } from "@/lib/seo";

export const metadata: Metadata = pageSeo({
  title: "Report an Emergency",
  description:
    "Submit an emergency incident report in Balochistan with GPS location, category, severity, and photo evidence for rapid department dispatch.",
  path: "/report",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
