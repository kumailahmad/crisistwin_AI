"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowRight, Megaphone, Radar, ShieldAlert, Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { useAsync } from "@/lib/hooks";
import { useCitizenLocation } from "@/lib/hooks/useCitizenLocation";
import { live } from "@/lib/services";
import { STATIC_DISTRICTS, STATIC_DISTRICT_OPTIONS } from "@/lib/data/districtsStatic";
import { WeatherIcon } from "@/components/live/weatherUi";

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
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" aria-hidden>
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
  const [hour, setHour] = useState<number | null>(null);
  const [clock, setClock] = useState("");
  useEffect(() => {
    const tick = () => {
      const now = new Date();
      setHour(now.getHours());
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
    if (hasGps && hereQ.data) return { name: hereQ.data.place.district ?? "Your area", w: hereQ.data.data };
    if (chosen && allQ.data) return { name: chosen.name, w: allQ.data.data.districts.find((d) => d.district === chosen.name) ?? null };
    return null;
  }, [hasGps, hereQ.data, chosen, allQ.data]);

  const firstName = user?.full_name?.trim().split(/\s+/)[0];
  const ov = overviewQ.data;

  return (
    <section
      aria-labelledby="welcome-heading"
      className="relative isolate overflow-hidden rounded-3xl bg-[#07101f] text-white shadow-2xl ring-1 ring-white/10"
    >
      <div className="ct-aurora pointer-events-none absolute inset-0 -z-10" aria-hidden />
      <div className="pointer-events-none absolute -right-6 top-1/2 -z-10 hidden h-[118%] w-[52%] -translate-y-1/2 opacity-90 sm:block" aria-hidden>
        <ProvinceArt />
      </div>
      <div className="pointer-events-none absolute -right-20 -top-10 -z-10 h-56 w-56 opacity-40 sm:hidden" aria-hidden>
        <ProvinceArt />
      </div>

      <div className="relative p-5 sm:p-8 lg:max-w-[62%]">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-cyan-300">
          <Sparkles className="h-3.5 w-3.5" aria-hidden /> CrisisTwin AI · Balochistan
          {clock && <span className="ml-1 rounded-full bg-white/10 px-2 py-0.5 font-medium normal-case tracking-normal text-white/80">Quetta {clock}</span>}
        </p>
        <h1 id="welcome-heading" className="mt-3 text-[2rem] font-black leading-[1.1] tracking-tight sm:text-5xl">
          {hour === null ? "Welcome" : greeting(hour)}
          {firstName ? `, ${firstName}` : ""}
          <span className="block bg-gradient-to-r from-cyan-300 via-sky-300 to-indigo-300 bg-clip-text text-transparent">
            Khush aamdeed
          </span>
        </h1>
        <p className="mt-3 max-w-xl text-[13px] leading-relaxed text-slate-300 sm:text-base">
          Your live safety companion for Balochistan: weather where you are, earthquakes, verified alerts, and a fast way to report an
          emergency to the right department.
        </p>

        <div className="mt-5 flex flex-wrap gap-2.5">
          <Link
            href="/report"
            className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-[#DC454D] px-5 text-sm font-bold text-white shadow-lg shadow-red-900/40 transition hover:-translate-y-0.5 hover:bg-[#c53a42]"
          >
            <Megaphone className="h-4 w-4" aria-hidden /> Report an emergency
          </Link>
          <Link
            href="/live"
            className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-white/10 px-5 text-sm font-semibold text-white ring-1 ring-white/20 backdrop-blur transition hover:-translate-y-0.5 hover:bg-white/20"
          >
            <Radar className="h-4 w-4" aria-hidden /> Live 3D map
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <Link href="/live" className="col-span-2 flex items-center gap-3 rounded-2xl bg-white/[0.07] p-3 ring-1 ring-white/10 backdrop-blur transition hover:bg-white/[0.12] sm:col-span-1">
            {place?.w ? (
              <>
                <WeatherIcon code={place.w.weather_code} isDay={place.w.is_day} className="h-9 w-9 shrink-0 text-amber-300" />
                <span className="min-w-0">
                  <span className="block text-2xl font-extrabold leading-none tabular-nums">
                    {place.w.temperature_c === null ? "–" : `${Math.round(place.w.temperature_c)}°`}
                  </span>
                  <span className="block truncate text-[11px] text-white/70">
                    {place.name} · {place.w.condition}
                  </span>
                </span>
              </>
            ) : (
              <>
                <Radar className="h-8 w-8 shrink-0 text-cyan-300" aria-hidden />
                <span className="text-xs text-white/80">See live weather for your place</span>
              </>
            )}
          </Link>
          <Link href="/alerts" className="flex items-center gap-3 rounded-2xl bg-white/[0.07] p-3 ring-1 ring-white/10 backdrop-blur transition hover:bg-white/[0.12]">
            <ShieldAlert className="h-7 w-7 shrink-0 text-red-300" aria-hidden />
            <span>
              <span className="block text-2xl font-extrabold leading-none tabular-nums">{ov ? ov.active_alerts : "–"}</span>
              <span className="block text-[11px] text-white/70">Active alerts</span>
            </span>
          </Link>
          <Link href="/map" className="flex items-center gap-3 rounded-2xl bg-white/[0.07] p-3 ring-1 ring-white/10 backdrop-blur transition hover:bg-white/[0.12]">
            <Activity className="h-7 w-7 shrink-0 text-cyan-300" aria-hidden />
            <span>
              <span className="block text-2xl font-extrabold leading-none tabular-nums">{ov ? ov.verified_reports_7d : "–"}</span>
              <span className="block text-[11px] text-white/70">Verified reports, 7 days</span>
            </span>
          </Link>
        </div>
      </div>
    </section>
  );
}
