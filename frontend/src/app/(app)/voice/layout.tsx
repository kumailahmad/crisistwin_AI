import type { Metadata } from "next";
import { pageSeo } from "@/lib/seo";

export const metadata: Metadata = pageSeo({
  title: "Report by Voice",
  description:
    "Report an emergency in Balochistan by speaking in Urdu, Pashto or Balochi. The recording goes straight to the responsible department.",
  path: "/voice",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
