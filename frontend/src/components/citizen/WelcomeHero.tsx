"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowRight, LocateFixed, Megaphone, Mic, Phone, Radar, ShieldAlert, Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { useAsync } from "@/lib/hooks";
import { useCitizenLocation } from "@/lib/hooks/useCitizenLocation";
import { live } from "@/lib/services";
import { STATIC_DISTRICTS, STATIC_DISTRICT_OPTIONS } from "@/lib/data/districtsStatic";
import { WeatherIcon } from "@/components/live/weatherUi";
import { useT } from "@/lib/i18n/LanguageContext";

// Projection box for the province silhouette (lon/lat → SVG units).
const BOX = { minLon: 60.8, maxLon: 70.4, minLat: 24.6, maxLat: 32.2 };
const W = 400;
const H = 330;
const px = (lon: number) => ((lon - BOX.minLon) / (BOX.maxLon - BOX.minLon)) * W;
const py = (lat: number) => H - ((lat - BOX.minLat) / (BOX.maxLat - BOX.minLat)) * H;

function greeting(hour: number): string {
  if (hour < 5) return "Good night";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** Animated outline of Balochistan with its 26 district centres. Decorative only. */
function ProvinceArt() {
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/data/balochistan.geojson")
      .then((r) => r.json())
      .then((f: GeoJSON.Feature) => {
        if (cancelled) return;
        const g = f.geometry;
        const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
        const d = polys
          .map((poly) => poly.map((ring) => ring.map(([x, y], i) => `${i ? "L" : "M"}${px(x).toFixed(1)},${py(y).toFixed(1)}`).join("") + "Z").join(""))
          .join("");
        setPath(d);
      })
      .catch(() => setPath(null));
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <defs>
        <linearGradient id="ct-prov-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#6366f1" stopOpacity="0.08" />
        </linearGradient>
        <filter id="ct-glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="4" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {path && (
        <>
          <path d={path} fill="url(#ct-prov-fill)" />
          <path d={path} fill="none" stroke="#67e8f9" strokeWidth="2" filter="url(#ct-glow)" className="ct-draw" pathLength={1} />
        </>
      )}
      {STATIC_DISTRICTS.map((d, i) => (
        <circle
          key={d.id}
          cx={px(d.centroid[0])}
          cy={py(d.centroid[1])}
          r="3"
          className="ct-twinkle fill-cyan-200"
          style={{ animationDelay: `${(i % 9) * 0.35}s` }}
        />
      ))}
    </svg>
  );
}

export function WelcomeHero() {
  const { user } = useAuth();
  const { t, lang } = useT();
  const [hour, setHour] = useState<number | null>(null);
  const [clock, setClock] = useState("");
  useEffect(() => {
    const tick = () => {
      const now = new Date();
      setHour((now.getUTCHours() + 5) % 24); // Pakistan time, like the clock beside it
      setClock(now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Karachi" }));
    };
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, []);

  const loc = useCitizenLocation(STATIC_DISTRICT_OPTIONS);
  const { permission, lat: gpsLat, locating, requestGps } = loc;
  useEffect(() => {
    // Only when the user already allowed location earlier; never prompts on the home page.
    if (permission === "granted" && gpsLat === null && !locating) void requestGps();
  }, [permission]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasGps = loc.lat !== null && loc.lon !== null;
  const chosen = STATIC_DISTRICTS.find((d) => d.id === loc.selectedDistrictId) ?? null;
  const gridKey = hasGps ? `${Math.round((loc.lat as number) * 20)}:${Math.round((loc.lon as number) * 20)}` : "none";
  const hereQ = useAsync(
    () => (hasGps ? live.here(loc.lat as number, loc.lon as number) : Promise.resolve(null)),
    [gridKey],
    hasGps ? `live-here-${gridKey}` : undefined,
    { enabled: hasGps, ttlMs: 5 * 60_000 }
  );
  const allQ = useAsync(() => live.weather(), [], "live-weather", { enabled: !hasGps && Boolean(chosen), ttlMs: 5 * 60_000 });
  const overviewQ = useAsync(() => live.overview().catch(() => null), [], "live-overview", { ttlMs: 60_000 });

  const place = useMemo(() => {
    if (hasGps && hereQ.data) return { name: hereQ.data.place.district ?? t("Your area"), w: hereQ.data.data };
    if (chosen && allQ.data) return { name: chosen.name, w: allQ.data.data.districts.find((d) => d.district === chosen.name) ?? null };
    return null;
  }, [hasGps, hereQ.data, chosen, allQ.data, t]);

  // No place known yet: the weather tile asks for location (the browser shows its own permission prompt).
  const askGps = !hasGps && !chosen && permission !== "denied" && permission !== "unsupported";
  const firstName = user?.full_name?.trim().split(/\s+/)[0];
  const ov = overviewQ.data;

  const tiles = [
    {
      href: "/live",
      icon: place?.w ? (
        <WeatherIcon code={place.w.weather_code} isDay={place.w.is_day} className="h-7 w-7 text-amber-300" />
      ) : (
        <Radar className="h-7 w-7 text-cyan-300" aria-hidden />
      ),
      value: place?.w ? (place.w.temperature_c === null ? "–" : `${Math.round(place.w.temperature_c)}°`) : t("Live"),
      label: place?.w
        ? `${t(place.name)} · ${t(place.w.condition)}`
        : askGps
          ? locating
            ? t("Locating…")
            : t("Tap to show weather where you are")
          : t("Weather for your place"),
    },
    {
      href: "/alerts",
      icon: <ShieldAlert className="h-7 w-7 text-red-300" aria-hidden />,
      value: ov ? String(ov.active_alerts) : "–",
      label: t("Active official alerts"),
    },
    {
      href: "/map",
      icon: <Activity className="h-7 w-7 text-cyan-300" aria-hidden />,
      value: ov ? String(ov.verified_reports_7d) : "–",
      label: t("Verified reports, 7 days"),
    },
  ];

  return (
    <section
      aria-labelledby="welcome-heading"
      className="relative isolate overflow-hidden rounded-3xl bg-[#07101f] text-white shadow-xl ring-1 ring-white/10"
    >
      <div className="ct-aurora pointer-events-none absolute inset-0 -z-10" aria-hidden />
      <div className="grid items-center gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)]">
        <div className="relative min-w-0 p-5 sm:p-7 lg:p-8">
          <div className="pointer-events-none absolute -right-8 -top-6 -z-10 h-44 w-44 opacity-40 lg:hidden" aria-hidden>
            <ProvinceArt />
          </div>
          <p className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-cyan-300">
            <Sparkles className="h-3.5 w-3.5" aria-hidden /> CrisisTwin AI · Balochistan
            {clock && (
              <span className="rounded-full bg-white/10 px-2 py-0.5 font-medium normal-case tracking-normal text-white/80">
                {t("Quetta")} {clock}
              </span>
            )}
          </p>
          <h1 id="welcome-heading" className="mt-3 text-[1.75rem] font-extrabold leading-[1.12] tracking-tight sm:text-4xl xl:text-[2.6rem]">
            {hour === null ? t("Welcome") : t(greeting(hour))}
            {firstName ? `, ${firstName}` : ""}
            <span className="block bg-gradient-to-r from-cyan-300 via-sky-300 to-indigo-300 bg-clip-text pb-1 text-transparent">
              {lang === "ur" ? "خوش آمدید" : "Khush aamdeed"}
            </span>
          </h1>
          <p className="mt-3 max-w-lg text-sm leading-relaxed text-slate-200 sm:text-base">
            {t("Weather, alerts and help for Balochistan. In danger? Press the red button.")}
          </p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <Link
              href="/voice"
              className="flex min-h-[76px] w-full items-center gap-4 rounded-2xl bg-[#b91c25] px-5 text-xl font-extrabold text-white shadow-lg shadow-red-900/30 transition hover:-translate-y-0.5 hover:bg-[#991b1b] sm:max-w-md"
            >
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-white/20">
                <Mic className="h-8 w-8" aria-hidden />
              </span>
              <span>
                {t("Press and speak")}
                <span className="ct-urdu block text-sm font-semibold text-white/90" dir="rtl">
                  اردو · <span lang="ps">پښتو</span> · بلوچی
                </span>
              </span>
            </Link>
            <Link
              href="/report"
              className="inline-flex min-h-[52px] items-center gap-2 rounded-xl bg-white/10 px-5 text-base font-semibold text-white ring-1 ring-white/20 backdrop-blur transition hover:-translate-y-0.5 hover:bg-white/20"
            >
              <Megaphone className="h-5 w-5" aria-hidden /> {t("Report by typing")}
            </Link>
            <Link
              href="/live"
              className="inline-flex min-h-[52px] items-center gap-2 rounded-xl bg-white/10 px-5 text-base font-semibold text-white ring-1 ring-white/20 backdrop-blur transition hover:-translate-y-0.5 hover:bg-white/20"
            >
              <Radar className="h-5 w-5" aria-hidden /> {t("Live 3D map")}
              <ArrowRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
            </Link>
            <a
              href="tel:1122"
              className="inline-flex min-h-[52px] items-center gap-2 rounded-xl px-3 text-base font-semibold text-white/85 underline-offset-4 hover:underline"
            >
              <Phone className="h-5 w-5" aria-hidden /> {t("Rescue 1122")}
            </a>
          </div>
        </div>
        <div className="relative hidden h-full min-h-[260px] p-6 lg:block" aria-hidden>
          <ProvinceArt />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-px border-t border-white/10 bg-white/10 sm:grid-cols-3">
        {tiles.map((tile, i) => {
          const inner = (
            <>
              <span className="shrink-0">{tile.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-xl font-extrabold leading-none tabular-nums">{tile.value}</span>
                <span className="mt-1 block truncate text-xs text-white/70">{tile.label}</span>
              </span>
              {i === 0 && askGps ? (
                <LocateFixed className="h-5 w-5 shrink-0 text-cyan-300" aria-hidden />
              ) : (
                <ArrowRight className="h-4 w-4 shrink-0 text-white/40 transition group-hover:translate-x-0.5 group-hover:text-white/80 rtl:rotate-180" aria-hidden />
              )}
            </>
          );
          const cls = "group flex w-full items-center gap-3 bg-[#07101f]/80 px-5 py-3.5 text-start backdrop-blur transition hover:bg-white/[0.06]";
          return i === 0 && askGps ? (
            <button key={tile.href} type="button" onClick={() => void requestGps()} disabled={locating} className={cls}>
              {inner}
            </button>
          ) : (
            <Link key={tile.href} href={tile.href} className={cls}>
              {inner}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
