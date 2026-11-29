import type { Metadata } from "next";
import { pageSeo } from "@/lib/seo";

export const metadata: Metadata = pageSeo({
  title: "Flood Scenario Simulations",
  description:
    "Run rainfall intensity and flood duration scenario simulations for Balochistan districts and compare projected risk levels side by side.",
  path: "/simulations",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
