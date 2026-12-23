import type { Metadata } from "next";
import { CitizenDashboard } from "@/components/citizen/CitizenDashboard";
import { AppShell } from "@/components/layout/AppShell";
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE, SITE_NAME } from "@/lib/seo";
import { getPublicAlertsCached } from "@/lib/server/store";

export const revalidate = 30;

export const metadata: Metadata = {
  title: { absolute: DEFAULT_TITLE },
  description: DEFAULT_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: "/",
    siteName: SITE_NAME,
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: DEFAULT_TITLE }],
  },
  twitter: {
    card: "summary_large_image",
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    images: ["/opengraph-image"],
  },
};

export default async function HomePage() {
  const initialAlerts = await getPublicAlertsCached().catch(() => undefined);
  return (
    <AppShell>
      <CitizenDashboard initialAlerts={initialAlerts} />
    </AppShell>
  );
}
