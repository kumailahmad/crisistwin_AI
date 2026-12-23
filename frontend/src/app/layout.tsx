import type { Metadata, Viewport } from "next";
import { DM_Sans, JetBrains_Mono, Noto_Naskh_Arabic, Plus_Jakarta_Sans } from "next/font/google";
import { LanguageProvider } from "@/lib/i18n/LanguageContext";
import "./globals.css";
import { AuthProvider } from "@/lib/auth/AuthContext";
import { ToastProvider } from "@/components/ui";
import { PWAProvider } from "@/components/pwa/PWAProvider";
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_TITLE,
  GOOGLE_SITE_VERIFICATION,
  SITE_NAME,
  SITE_URL,
  buildStructuredDataJsonLd,
} from "@/lib/seo";
import { ThemeProvider } from "@/lib/theme/ThemeContext";

// Naskh for Pashto and Balochi (Jameel Noori Nastaleeq lacks some of their letters) and as the
// fallback while the Urdu Nastaleeq font in globals.css is loading.
const urduFont = Noto_Naskh_Arabic({
  subsets: ["arabic"],
  weight: ["400", "600", "700"],
  display: "swap",
  preload: false,
  variable: "--font-urdu",
});

// Served from our own site: a stylesheet import from Google left the whole app unstyled on slow networks.
const sansFont = DM_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap", preload: false, variable: "--font-sans-web" });
const displayFont = Plus_Jakarta_Sans({ subsets: ["latin"], weight: ["600", "700", "800"], display: "swap", preload: false, variable: "--font-display-web" });
const monoFont = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], display: "swap", preload: false, variable: "--font-mono-web" });

export const viewport: Viewport = {
  themeColor: "#0B1424",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: SITE_NAME,
  title: {
    default: DEFAULT_TITLE,
    template: `%s | ${SITE_NAME}`,
  },
  description: DEFAULT_DESCRIPTION,
  keywords: [
    "CrisisTwin AI",
    "Balochistan disaster management",
    "Balochistan emergency response",
    "PDMA Balochistan alerts",
    "Balochistan flood risk assessment",
    "Quetta emergency hospitals",
    "Gwadar emergency shelter",
    "disaster digital twin Pakistan",
  ],
  authors: [{ name: SITE_NAME }],
  creator: SITE_NAME,
  publisher: SITE_NAME,
  category: "Emergency Management",
  alternates: {
    canonical: "/",
  },
  verification: {
    google: GOOGLE_SITE_VERIFICATION,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-snippet": -1,
      "max-image-preview": "large",
      "max-video-preview": -1,
    },
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: "/",
    siteName: SITE_NAME,
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "CrisisTwin AI — Balochistan Disaster Management & Emergency Response",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    images: ["/opengraph-image"],
  },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: SITE_NAME,
  },
  icons: {
    icon: [
      { url: "/logo-circle.png", sizes: "512x512", type: "image/png" },
      { url: "/pwa-192x192.png", sizes: "192x192", type: "image/png" },
      { url: "/pwa-512x512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

const STRUCTURED_DATA_JSON = buildStructuredDataJsonLd();

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ur" dir="rtl" className={`${urduFont.variable} ${sansFont.variable} ${displayFont.variable} ${monoFont.variable}`} suppressHydrationWarning>
      <body>
        <script
          type="application/ld+json"
          // Static JSON-LD with `<` escaped as `\u003c`; zero user input
          dangerouslySetInnerHTML={{ __html: STRUCTURED_DATA_JSON }}
        />
        <ThemeProvider>
          <LanguageProvider>
          <PWAProvider>
            <AuthProvider>
              <ToastProvider>{children}</ToastProvider>
            </AuthProvider>
          </PWAProvider>
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
