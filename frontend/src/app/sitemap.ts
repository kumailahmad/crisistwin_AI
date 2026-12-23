import type { MetadataRoute } from "next";
import { SITE_URL } from "../lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const routes: { path: string; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"]; priority: number }[] = [
    { path: "/", changeFrequency: "hourly", priority: 1.0 },
    { path: "/alerts", changeFrequency: "always", priority: 0.95 },
    { path: "/voice", changeFrequency: "monthly", priority: 0.95 },
    { path: "/report", changeFrequency: "daily", priority: 0.95 },
    { path: "/resources", changeFrequency: "daily", priority: 0.9 },
    { path: "/map", changeFrequency: "daily", priority: 0.85 },
    { path: "/assistant", changeFrequency: "weekly", priority: 0.85 },
    { path: "/emergency", changeFrequency: "daily", priority: 0.8 },
    { path: "/risk", changeFrequency: "weekly", priority: 0.75 },
    { path: "/simulations", changeFrequency: "weekly", priority: 0.75 },
    { path: "/about", changeFrequency: "monthly", priority: 0.7 },
  ];

  return routes.map((r) => ({
    url: `${SITE_URL}${r.path === "/" ? "" : r.path}`,
    lastModified: now,
    changeFrequency: r.changeFrequency,
    priority: r.priority,
  }));
}
