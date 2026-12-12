"use client";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  ClipboardCheck,
  Hospital,
  LogIn,
  Map as MapIcon,
  Megaphone,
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
import { WelcomeHero } from "./WelcomeHero";

const ALERT_TONE: Record<AlertItem["severity"], "red" | "orange" | "amber" | "blue"> = {
  emergency: "red",
  warning: "orange",
  watch: "amber",
  advisory: "blue",
};

const QUICK_ACTIONS = [
  { title: "Emergency help", detail: "Hospitals, shelters and helplines", href: "/resources", icon: Hospital },
  { title: "Safety assistant", detail: "English, Urdu and Balochi", href: "/assistant", icon: Bot },
  { title: "Live 3D map", detail: "Your weather, quakes and alerts", href: "/live", icon: Radar },
  { title: "Map", detail: "Verified incidents and districts", href: "/map", icon: MapIcon },
] as const;

function formatTime(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function AlertRow({ alert }: { alert: AlertItem }) {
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
              {alert.severity}
            </Badge>
          </div>
          <p className="mt-0.5 line-clamp-2 text-xs text-ct-secondary">{alert.message}</p>
          <p className="mt-1 text-[11px] text-ct-muted">
            {(alert.district_names ?? []).join(", ") || "Balochistan"} · {formatTime(alert.published_at ?? alert.created_at)}
          </p>
        </div>
      </Link>
    </li>
  );
}

export function CitizenDashboard({ initialAlerts }: { initialAlerts?: AlertItem[] }) {
  const { user, guestChosen, continueAsGuest } = useAuth();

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
      {!user && !guestChosen && (
        <section
          aria-label="Account"
          className="flex flex-col gap-3 rounded-2xl border border-ct-border bg-ct-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5"
        >
          <p className="text-sm text-ct-secondary">
            You can report and get help without an account. Sign in to follow your reports and receive district alerts.
          </p>
          <div className="flex shrink-0 gap-2">
            <Button type="button" size="sm" variant="outline" onClick={continueAsGuest}>
              Continue as guest
            </Button>
            <Link href="/login" className={buttonClasses({ variant: "navy", size: "sm" })}>
              <LogIn className="h-4 w-4" aria-hidden />
              Sign in
            </Link>
          </div>
        </section>
      )}

      <div className="grid min-w-0 grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12">
        <section
          aria-labelledby="report-heading"
          className="flex min-w-0 flex-col justify-between gap-6 rounded-2xl bg-[#0B1424] p-5 text-[#EDF5FA] sm:p-7 lg:col-span-7"
        >
          <div className="space-y-3">
            <p className="text-xs font-medium text-[#8fdde7]">Balochistan public safety</p>
            <h2 id="report-heading" className="text-2xl font-bold leading-tight text-white sm:text-3xl">
              Report an emergency
            </h2>
            <p className="max-w-lg text-sm leading-relaxed text-slate-300">
              Send a description, photos and your location. Reports are reviewed by duty staff and routed to the responsible
              department. You receive a reference number to follow progress.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link
              href="/report"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#DC454D] px-5 text-sm font-semibold text-white transition hover:bg-[#c53a42] focus-visible:outline-white"
            >
              <Megaphone className="h-4 w-4" aria-hidden />
              Start a report
            </Link>
            <a
              href="tel:15"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-white/20 px-4 text-sm font-medium text-white transition hover:bg-white/10"
            >
              <Phone className="h-4 w-4" aria-hidden />
              Life in danger? Call 15
            </a>
          </div>
        </section>

        <section
          aria-labelledby="alerts-heading"
          className="flex min-w-0 flex-col rounded-2xl border border-ct-border bg-ct-surface lg:col-span-5"
        >
          <div className="flex items-center justify-between border-b border-ct-border px-4 py-3">
            <h2 id="alerts-heading" className="text-sm font-semibold text-ct-text">
              Latest verified alerts
            </h2>
            <Link href="/alerts" className="text-xs font-medium text-[#0b8a99] hover:underline dark:text-[#21C7D9]">
              All alerts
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
                <ShieldCheck className="h-5 w-5 text-[#16A34A]" aria-hidden />
                <p className="text-sm font-medium text-ct-text">No active alerts</p>
                <p className="text-xs text-ct-muted">Alerts appear here only after the authorities publish them.</p>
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
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {QUICK_ACTIONS.map(({ title, detail, href, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className="group flex items-center gap-3 rounded-2xl border border-ct-border bg-ct-surface p-4 transition hover:border-[#21C7D9]"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-ct-soft text-ct-secondary">
              <Icon className="h-5 w-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ct-text">{title}</span>
              <span className="block truncate text-xs text-ct-muted">{detail}</span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-ct-muted transition group-hover:translate-x-0.5" aria-hidden />
          </Link>
        ))}
        <Link
          href="/report#track"
          className="group flex items-center gap-3 rounded-2xl border border-ct-border bg-ct-surface p-4 transition hover:border-[#21C7D9]"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-ct-soft text-ct-secondary">
            <ClipboardCheck className="h-5 w-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-ct-text">{user ? "My reports" : "Track a report"}</span>
            <span className="block truncate text-xs text-ct-muted">
              {user ? (reports.length ? `${reports.length} submitted` : "None submitted yet") : "Reference number and PIN"}
            </span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-ct-muted transition group-hover:translate-x-0.5" aria-hidden />
        </Link>
      </div>
    </div>
  );
}
