export const GOOGLE_SITE_VERIFICATION = "JKRlsMilBoh84La5fHgJe9DnZUlIhTVbSdIPSWsOWi8";
export const SITE_NAME = "CrisisTwin AI";
export const DEFAULT_TITLE = "CrisisTwin AI — Balochistan Disaster & Emergency Response";
export const DEFAULT_DESCRIPTION =
  "Report emergencies with GPS and photos, view verified Balochistan alerts, locate hospitals and shelters, and assess flood risk with CrisisTwin AI.";

export function resolveSiteUrl(): string {
  const candidates = [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ];
  for (const raw of candidates) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch {
      /* try next */
    }
  }
  return "https://crisistwin-ai.vercel.app";
}

export const SITE_URL = resolveSiteUrl();

export function pageSeo(params: {
  title: string;
  description: string;
  path: string;
  noIndex?: boolean;
}) {
  const { title, description, path, noIndex = false } = params;
  return {
    title,
    description,
    alternates: { canonical: path },
    ...(noIndex ? { robots: { index: false, follow: false } } : {}),
    openGraph: {
      type: "website" as const,
      locale: "en_US",
      url: path,
      siteName: SITE_NAME,
      title: `${title} | ${SITE_NAME}`,
      description,
      images: [
        {
          url: "/opengraph-image",
          width: 1200,
          height: 630,
          alt: `${title} — ${SITE_NAME}`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image" as const,
      title: `${title} | ${SITE_NAME}`,
      description,
      images: ["/opengraph-image"],
    },
  };
}

export function buildStructuredDataJsonLd(): string {
  const payload = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: SITE_NAME,
        alternateName: ["CRISISTWIN AI", "CrisisTwin Balochistan"],
        url: SITE_URL,
        description: DEFAULT_DESCRIPTION,
        inLanguage: ["en", "ur", "bal"],
      },
      {
        "@type": "WebApplication",
        "@id": `${SITE_URL}/#webapp`,
        name: SITE_NAME,
        url: SITE_URL,
        applicationCategory: "UtilitiesApplication",
        operatingSystem: "All",
        browserRequirements: "Requires JavaScript",
        description: DEFAULT_DESCRIPTION,
        areaServed: {
          "@type": "AdministrativeArea",
          name: "Balochistan, Pakistan",
        },
        featureList: [
          "Emergency incident reporting with GPS coordinates and photo evidence",
          "Verified Balochistan public emergency alerts and advisories",
          "Interactive 2D/3D GIS map for 26 Balochistan districts",
          "Hospitals, rescue centers, ambulances, and emergency helpline directory",
          "Multilingual AI Emergency Assistant in English, Urdu, and Balochi",
          "Weighted district flood risk assessment and rainfall scenario simulation",
        ],
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
      },
    ],
  };
  return JSON.stringify(payload).replace(/</g, "\\u003c");
}
