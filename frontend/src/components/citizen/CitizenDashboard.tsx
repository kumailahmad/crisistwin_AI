"use client";
import Link from "next/link";
import { ArrowRight, Bot, Building2, Hospital, Phone, Radar, ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import { useAsync } from "@/lib/hooks";
import { alerts as alertsApi } from "@/lib/services";
import type { AlertItem } from "@/lib/types";
import { PDMA, pdmaTel } from "@/lib/data/pdma";
import { WelcomeHero } from "./WelcomeHero";
import { cn } from "@/lib/cn";
import { useT } from "@/lib/i18n/LanguageContext";

type Tile = { title: string; detail: string; href: string; icon: typeof Hospital; tone: string; external?: boolean };

/** Big picture buttons: one word + one icon, readable without much reading. */
const BIG_TILES: Tile[] = [
  { title: "Call 1122", detail: "Rescue, free call", href: "tel:1122", icon: Phone, tone: "from-[#DC454D] to-[#b4232c]", external: true },
  { title: "Call PDMA", detail: "Control room", href: pdmaTel(PDMA.controlRoom), icon: Building2, tone: "from-[#15803d] to-[#0f5f2e]", external: true },
  { title: "Alerts", detail: "Official warnings", href: "/alerts", icon: ShieldAlert, tone: "from-[#c2410c] to-[#9a3412]" },
  { title: "Weather & map", detail: "Your area, live", href: "/live", icon: Radar, tone: "from-[#0e7490] to-[#1e40af]" },
  { title: "Ask AI", detail: "Safety help in Urdu", href: "/assistant", icon: Bot, tone: "from-[#7c3aed] to-[#4338ca]" },
  { title: "Hospitals", detail: "Help near you", href: "/resources", icon: Hospital, tone: "from-[#0f766e] to-[#115e59]" },
];

/** One line with the newest official alert. Says so when alerts could not be loaded. */
function AlertStrip({ initialAlerts }: { initialAlerts?: AlertItem[] }) {
  const { t } = useT();
  const q = useAsync(() => alertsApi.list(), [], "home-alerts", { initialData: initialAlerts ?? null, ttlMs: 30_000 });
  const alerts = q.data;
  const first = alerts?.[0];
  const Icon = first ? ShieldAlert : alerts ? ShieldCheck : q.error ? TriangleAlert : ShieldAlert;
  return (
    <Link
      href="/alerts"
      data-testid="home-alert"
      className={cn(
        "ct-home-line flex min-h-[48px] shrink-0 items-center gap-3 rounded-2xl border px-4 text-base font-bold",
        first ? "border-[#b91c25] bg-[#b91c25] text-white" : "border-ct-border bg-ct-surface text-ct-text"
      )}
    >
      <Icon className={cn("h-6 w-6 shrink-0", !first && (alerts ? "text-[#15803d] dark:text-emerald-300" : "text-amber-600"))} aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {first ? first.title : alerts ? t("No active alerts") : q.error ? t("Alerts could not be loaded") : t("Loading alerts…")}
      </span>
      {alerts && alerts.length > 1 && <span className="rounded-full bg-white/25 px-2.5 text-sm tabular-nums">{alerts.length}</span>}
      <ArrowRight className="h-5 w-5 shrink-0 opacity-70 rtl:rotate-180" aria-hidden />
    </Link>
  );
}

/** Home: everything on one screen, on phones and on computers. */
export function CitizenDashboard({ initialAlerts }: { initialAlerts?: AlertItem[] }) {
  const { t } = useT();
  return (
    <div className="ct-home flex w-full min-w-0 flex-1 flex-col gap-2.5 md:gap-4">
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 md:flex-row md:gap-4">
        <WelcomeHero />
        <nav aria-label={t("What do you need?")} className="flex min-w-0 flex-[2_0_auto] md:flex-1">
          <ul className="grid w-full auto-rows-fr grid-cols-3 gap-2.5 md:grid-cols-2 md:grid-rows-3 md:gap-4 xl:grid-cols-3 xl:grid-rows-2">
            {BIG_TILES.map(({ title, detail, href, icon: Icon, tone, external }) => {
              const cls = `ct-home-tile flex h-full min-h-[80px] flex-col items-center justify-center gap-1 rounded-2xl bg-gradient-to-br p-1.5 text-center text-white shadow-md transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#21C7D9] md:p-3 ${tone}`;
              const body = (
                <>
                  <Icon className="h-8 w-8 shrink-0 md:h-10 md:w-10" aria-hidden />
                  <span className="text-sm font-extrabold min-[380px]:text-[15px] md:text-xl">{t(title)}</span>
                  <span className="hidden text-sm text-white/90 lg:block">{t(detail)}</span>
                </>
              );
              return (
                <li key={href}>
                  {external ? <a href={href} className={cls}>{body}</a> : <Link href={href} className={cls}>{body}</Link>}
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
      <AlertStrip initialAlerts={initialAlerts} />
    </div>
  );
}
