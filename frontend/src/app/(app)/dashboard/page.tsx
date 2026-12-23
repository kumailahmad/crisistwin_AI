import type { Metadata } from "next";
import { CitizenDashboard } from "@/components/citizen/CitizenDashboard";
import { getPublicAlertsCached } from "@/lib/server/store";
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE } from "@/lib/seo";

export const revalidate = 30;

export const metadata: Metadata = {
  title: { absolute: DEFAULT_TITLE },
  description: DEFAULT_DESCRIPTION,
  alternates: { canonical: "/" },
  robots: { index: false, follow: true },
};

export default async function DashboardPage() {
  const initialAlerts = await getPublicAlertsCached().catch(() => undefined);
  return <CitizenDashboard initialAlerts={initialAlerts} />;
}
