import type { Metadata } from "next";
import { pageSeo } from "@/lib/seo";

export const metadata: Metadata = pageSeo({
  title: "AI Emergency Assistant",
  description:
    "Ask for disaster preparedness guidance, emergency steps, and nearby verified Balochistan alerts or hospitals in English, Urdu, or Balochi.",
  path: "/assistant",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
