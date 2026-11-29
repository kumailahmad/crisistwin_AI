import type { Metadata } from "next";
import { AboutContent } from "@/components/about/AboutContent";
import { STATIC_DISTRICT_OPTIONS } from "@/lib/data/districtsStatic";
import { pageSeo } from "@/lib/seo";

export const dynamic = "force-static";

export const metadata: Metadata = pageSeo({
  title: "About & Balochistan Districts",
  description:
    "Learn how CrisisTwin AI coordinates emergency reporting, verified district alerts, and rescue resources across 26 Balochistan districts.",
  path: "/about",
});

export default function AboutPage() {
  return <AboutContent districts={STATIC_DISTRICT_OPTIONS} />;
}
