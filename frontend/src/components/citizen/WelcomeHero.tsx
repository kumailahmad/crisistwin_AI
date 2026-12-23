"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ClipboardCheck, LocateFixed, Megaphone, Mic, Radar } from "lucide-react";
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
  const { t } = useT();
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

  const place = useMemo(() => {
    if (hasGps && hereQ.data) return { name: hereQ.data.place.district ?? t("Your area"), w: hereQ.data.data };
    if (chosen && allQ.data) return { name: chosen.name, w: allQ.data.data.districts.find((d) => d.district === chosen.name) ?? null };
    return null;
  }, [hasGps, hereQ.data, chosen, allQ.data, t]);

  // No place known yet: the weather tile asks for location (the browser shows its own permission prompt).
  const askGps = !hasGps && !chosen && permission !== "denied" && permission !== "unsupported";
  const firstName = user?.full_name?.trim().split(/\s+/)[0];

  const weather = place?.w ? (
    <>
      <WeatherIcon code={place.w.weather_code} isDay={place.w.is_day} className="h-6 w-6 shrink-0 text-amber-300" />
      <span className="font-bold tabular-nums">{place.w.temperature_c === null ? "–" : `${Math.round(place.w.temperature_c)}°`}</span>
      <span className="truncate">{t(place.name)}</span>
    </>
  ) : (
    <>
      {askGps ? <LocateFixed className="h-5 w-5 shrink-0 text-cyan-300" aria-hidden /> : <Radar className="h-5 w-5 shrink-0 text-cyan-300" aria-hidden />}
      <span className="truncate">{askGps && locating ? t("Locating…") : t("Weather")}</span>
    </>
  );
  const weatherCls = "ct-home-line flex min-h-[44px] min-w-0 items-center gap-2 rounded-xl bg-white/10 px-3 text-sm font-semibold text-white ring-1 ring-white/15 hover:bg-white/20";
  const small = "ct-home-line flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-white/10 px-2 text-center text-[15px] font-bold leading-tight md:text-base text-white ring-1 ring-white/20 hover:bg-white/20";

  return (
    <section
      aria-labelledby="welcome-heading"
      className="relative isolate flex flex-[3_0_auto] flex-col gap-2.5 overflow-hidden rounded-2xl bg-[#07101f] p-3 text-white shadow-lg ring-1 ring-white/10 md:flex-1 md:gap-4 md:rounded-3xl md:p-5"
    >
      <div className="ct-aurora pointer-events-none absolute inset-0 -z-10" aria-hidden />
      <div className="pointer-events-none absolute inset-6 -z-10 hidden opacity-30 md:block" aria-hidden>
        <ProvinceArt />
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 id="welcome-heading" className="truncate text-xl font-extrabold md:text-2xl">
            {hour === null ? t("Welcome") : t(greeting(hour))}
            {firstName ? `, ${firstName}` : ""}
          </h1>
          {clock && <p className="hidden text-sm text-white/75 md:block">{t("Quetta")} {clock}</p>}
        </div>
        {askGps ? (
          <button type="button" onClick={() => void requestGps()} disabled={locating} aria-label={t("Tap to show weather where you are")} className={weatherCls}>{weather}</button>
        ) : (
          <Link href="/live" className={weatherCls}>{weather}</Link>
        )}
      </div>

      <Link
        href="/voice"
        className="ct-home-mic flex min-h-[104px] flex-1 items-center justify-center gap-4 rounded-2xl bg-[#b91c25] p-3 text-center text-white shadow-lg shadow-red-900/30 transition hover:bg-[#991b1b] [@media(min-height:740px)]:flex-col [@media(min-height:740px)]:gap-2 md:flex-col md:gap-3"
      >
        <span className="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-white/20 md:h-28 md:w-28">
          <Mic className="h-11 w-11 md:h-16 md:w-16" aria-hidden />
        </span>
        <span>
          <span className="block text-2xl font-extrabold md:text-3xl">{t("Press and speak")}</span>
          <span className="ct-urdu block text-base font-semibold text-white/90" dir="rtl">
            اردو · <span lang="ps">پښتو</span> · بلوچی
          </span>
        </span>
      </Link>

      <div className="grid grid-cols-2 gap-2.5">
        <Link href="/report" className={small}>
          <Megaphone className="h-5 w-5 shrink-0" aria-hidden /> {t("Report by typing")}
        </Link>
        <Link href="/report#track" className={small}>
          <ClipboardCheck className="h-5 w-5 shrink-0" aria-hidden /> {user ? t("My reports") : t("Track my report")}
        </Link>
      </div>
    </section>
  );
}
