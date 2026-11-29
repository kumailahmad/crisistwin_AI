import type { Metadata } from "next";
import { pageSeo } from "@/lib/seo";

export const metadata: Metadata = pageSeo({
  title: "Quick Emergency Report",
  description:
    "Submit a fast emergency report with GPS coordinates and incident details or call Rescue 1122 and Police 15 immediately in Balochistan.",
  path: "/emergency",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
