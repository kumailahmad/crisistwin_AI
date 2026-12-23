"use client";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  Building2,
  ClipboardCheck,
  Hospital,
  LogIn,
  Phone,
  Radar,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Badge, Button, Skeleton, buttonClasses } from "@/components/ui";
import { useAuth } from "@/lib/auth/AuthContext";
import { useAsync } from "@/lib/hooks";
import { alerts as alertsApi, incidents as incidentsApi } from "@/lib/services";
import type { AlertItem } from "@/lib/types";
import { PDMA, pdmaTel } from "@/lib/data/pdma";
import { PdmaContact } from "./PdmaContact";
import { WelcomeHero } from "./WelcomeHero";
import { useT } from "@/lib/i18n/LanguageContext";

const ALERT_TONE: Record<AlertItem["severity"], "red" | "orange" | "amber" | "blue"> = {
  emergency: "red",
  warning: "orange",
  watch: "amber",
  advisory: "blue",
};

type Tile = { title: string; detail: string; href: string; icon: typeof Hospital; tone: string; external?: boolean };

/** Big picture buttons: one word + one icon, readable without much reading. */
const BIG_TILES: Tile[] = [
  { title: "Call 1122", detail: "Rescue, free call", href: "tel:1122", icon: Phone, tone: "from-[#DC454D] to-[#b4232c] text-white", external: true },
  { title: "Call PDMA", detail: "Control room", href: pdmaTel(PDMA.controlRoom), icon: Building2, tone: "from-[#15803d] to-[#0f5f2e] text-white", external: true },
  { title: "Alerts", detail: "Official warnings", href: "/alerts", icon: ShieldAlert, tone: "from-[#f59e0b] to-[#c2410c] text-white" },
  { title: "Weather & map", detail: "Your area, live", href: "/live", icon: Radar, tone: "from-[#0891b2] to-[#1e40af] text-white" },
  { title: "Ask AI", detail: "Safety help in Urdu", href: "/assistant", icon: Bot, tone: "from-[#7c3aed] to-[#4338ca] text-white" },
  { title: "Hospitals", detail: "Help near you", href: "/resources", icon: Hospital, tone: "from-[#0f766e] to-[#115e59] text-white" },
];

function formatTime(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function AlertRow({ alert }: { alert: AlertItem }) {
  const { t } = useT();
  return (
    <li>
      <Link
        href="/alerts"
        className="flex items-start gap-3 rounded-xl px-3 py-3 transition hover:bg-ct-soft focus-visible:bg-ct-soft"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#DC454D]" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-semibold text-ct-text">{alert.title}</p>
            <Badge tone={ALERT_TONE[alert.severity]} className="capitalize">
              {t(alert.severity)}
            </Badge>
          </div>
          <p className="mt-0.5 line-clamp-2 text-xs text-ct-secondary">{alert.message}</p>
          <p className="mt-1 text-[11px] text-ct-muted">
            {(alert.district_names ?? []).map((n) => t(n)).join("، ") || t("Balochistan")} · {formatTime(alert.published_at ?? alert.created_at)}
          </p>
        </div>
      </Link>
    </li>
  );
}

export function CitizenDashboard({ initialAlerts }: { initialAlerts?: AlertItem[] }) {
  const { user, guestChosen, continueAsGuest } = useAuth();
  const { t } = useT();

  const publicAlerts = useAsync(() => alertsApi.list().catch(() => []), [], "home-alerts", {
    initialData: initialAlerts ?? null,
    ttlMs: 30_000,
  });
  const myReports = useAsync(
    () => (user ? incidentsApi.mine().catch(() => []) : Promise.resolve([])),
    [user?.id],
    user ? `home-reports-${user.id}` : undefined,
    { enabled: Boolean(user), ttlMs: 15_000 }
  );

  const alerts = publicAlerts.data ?? [];
  const reports = myReports.data ?? [];

  return (
    <div className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-4 sm:gap-5">
      <WelcomeHero />

      <nav aria-label={t("What do you need?")} className="min-w-0">
        <h2 className="mb-2.5 px-1 text-base font-bold text-ct-text sm:text-lg">{t("What do you need?")}</h2>
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 xl:grid-cols-6">
          {BIG_TILES.map(({ title, detail, href, icon: Icon, tone, external }) => {
            const cls = `group flex h-full min-h-[118px] flex-col items-center justify-center gap-2 rounded-2xl bg-gradient-to-br p-3 text-center shadow-md ring-1 ring-black/5 transition hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#21C7D9] sm:min-h-[132px] ${tone}`;
            const body = (
              <>
                <span className="grid h-12 w-12 place-items-center rounded-full bg-white/20">
                  <Icon className="h-7 w-7" aria-hidden />
                </span>
                <span className="text-base font-extrabold leading-tight sm:text-lg">{t(title)}</span>
                <span className="text-[11px] leading-snug text-white/85 sm:text-xs">{t(detail)}</span>
              </>
            );
            return (
              <li key={href}>
                {external ? (
                  <a href={href} className={cls}>{body}</a>
                ) : (
                  <Link href={href} className={cls}>{body}</Link>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="grid min-w-0 grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12">
        <section
          aria-labelledby="alerts-heading"
          className="flex min-w-0 flex-col rounded-2xl border border-ct-border bg-ct-surface shadow-sm lg:col-span-8"
        >
          <div className="flex items-center justify-between border-b border-ct-border px-4 py-3">
            <h2 id="alerts-heading" className="text-base font-bold text-ct-text">
              {t("Latest verified alerts")}
            </h2>
            <Link href="/alerts" className="text-sm font-semibold text-[#0b8a99] hover:underline dark:text-[#21C7D9]">
              {t("All alerts")}
            </Link>
          </div>
          <div className="flex-1 p-1.5">
            {publicAlerts.loading && !publicAlerts.data ? (
              <div className="space-y-2 p-2">
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
              </div>
            ) : alerts.length === 0 ? (
              <div className="flex h-full min-h-[120px] flex-col items-center justify-center gap-1.5 px-4 py-6 text-center">
                <ShieldCheck className="h-7 w-7 text-[#16A34A]" aria-hidden />
                <p className="text-base font-semibold text-ct-text">{t("No active alerts")}</p>
                <p className="text-sm text-ct-muted">{t("Alerts appear here only after the authorities publish them.")}</p>
              </div>
            ) : (
              <ul className="divide-y divide-ct-border/70">
                {alerts.slice(0, 3).map((a) => (
                  <AlertRow key={a.id} alert={a} />
                ))}
              </ul>
            )}
          </div>
        </section>

        <div className="flex min-w-0 flex-col gap-3 lg:col-span-4">
          <Link
            href="/report#track"
            className="group flex items-center gap-3 rounded-2xl border border-ct-border bg-ct-surface p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-[#21C7D9] hover:shadow-md"
          >
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-cyan-500/15 to-indigo-500/15 text-[#0b8a99] dark:text-[#21C7D9]">
              <ClipboardCheck className="h-6 w-6" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-bold text-ct-text">{user ? t("My reports") : t("Track my report")}</span>
              <span className="block truncate text-sm text-ct-muted">
                {user
                  ? reports.length
                    ? t("{n} submitted", { n: reports.length })
                    : t("None submitted yet")
                  : t("Tracking number + PIN")}
              </span>
            </span>
            <ArrowRight className="h-5 w-5 shrink-0 text-ct-muted transition group-hover:translate-x-0.5 rtl:rotate-180" aria-hidden />
          </Link>

          <PdmaContact />

          {!user && !guestChosen && (
            <section
              aria-label={t("Account")}
              className="flex flex-col gap-3 rounded-2xl border border-ct-border bg-ct-surface p-4"
            >
              <p className="text-sm text-ct-secondary">{t("No account needed to report. Sign in to follow your reports.")}</p>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="outline" onClick={continueAsGuest}>
                  {t("Continue as guest")}
                </Button>
                <Link href="/login" className={buttonClasses({ variant: "navy", size: "sm" })}>
                  <LogIn className="h-4 w-4" aria-hidden />
                  {t("Sign in")}
                </Link>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
