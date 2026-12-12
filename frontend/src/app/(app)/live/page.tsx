"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Box,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  ExternalLink,
  Moon,
  RotateCw,
  ShieldAlert,
  Sun,
  Thermometer,
  Wind,
  X,
} from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, ErrorState, Skeleton } from "@/components/ui";
import { cn } from "@/lib/cn";
import { useAsync } from "@/lib/hooks";
import { incidents as incidentsApi, live } from "@/lib/services";
import { STATIC_DISTRICTS } from "@/lib/data/districtsStatic";
import type { DistrictWeather, WeatherWatch } from "@/lib/server/live/weather";
import { RAMPS, metricValue, type MapMetric } from "@/components/live/Balochistan3DMap";

const Map3D = dynamic(() => import("@/components/live/Balochistan3DMap"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-none" />,
});

function WeatherIcon({ code, isDay, className }: { code: number | null; isDay?: boolean | null; className?: string }) {
  const c = code ?? -1;
  const Icon =
    c === 0
      ? isDay === false
        ? Moon
        : Sun
      : c <= 2 && c > 0
        ? CloudSun
        : c === 3
          ? Cloud
          : c === 45 || c === 48
            ? CloudFog
            : c >= 51 && c <= 57
              ? CloudDrizzle
              : (c >= 61 && c <= 67) || (c >= 80 && c <= 82)
                ? CloudRain
                : (c >= 71 && c <= 77) || c === 85 || c === 86
                  ? CloudSnow
                  : c >= 95
                    ? CloudLightning
                    : Cloud;
  return <Icon className={className} aria-hidden />;
}

function ago(iso: string | undefined, now: number): string {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

function useAutoRefresh(reload: () => void, everyMs: number) {
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, everyMs);
    const onVisible = () => document.visibilityState === "visible" && reload();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reload, everyMs]);
}

function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

const WATCH_META: Record<WeatherWatch["kind"], { label: string; Icon: typeof Sun; tone: "blue" | "red" | "amber" | "orange" }> = {
  heavy_rain: { label: "Heavy rain", Icon: CloudRain, tone: "blue" },
  extreme_heat: { label: "Extreme heat", Icon: Thermometer, tone: "red" },
  strong_wind: { label: "Strong wind", Icon: Wind, tone: "amber" },
  thunderstorm: { label: "Thunderstorm", Icon: CloudLightning, tone: "orange" },
};

function dayLabel(date: string, i: number) {
  if (i === 0) return "Today";
  if (i === 1) return "Tomorrow";
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" });
}

function DistrictSheet({ w, onClose }: { w: DistrictWeather; onClose: () => void }) {
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-ct-muted">District weather</p>
          <h3 className="text-lg font-bold text-ct-text">{w.district}</h3>
        </div>
        <button type="button" onClick={onClose} className="rounded-full p-1.5 text-ct-muted hover:bg-ct-soft" aria-label="Close district">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex items-center gap-4">
        <WeatherIcon code={w.weather_code} isDay={w.is_day} className="h-12 w-12 text-amber-500" />
        <div>
          <p className="text-4xl font-extrabold tabular-nums text-ct-text">{w.temperature_c === null ? "–" : `${Math.round(w.temperature_c)}°`}</p>
          <p className="text-sm text-ct-muted">
            {w.condition}
            {w.feels_like_c !== null ? ` · feels ${Math.round(w.feels_like_c)}°` : ""}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center text-xs">
        <div className="rounded-xl bg-ct-soft p-2">
          <Droplets className="mx-auto h-4 w-4 text-sky-500" aria-hidden />
          <p className="mt-1 font-bold tabular-nums text-ct-text">{w.humidity_pct ?? "–"}%</p>
          <p className="text-ct-muted">Humidity</p>
        </div>
        <div className="rounded-xl bg-ct-soft p-2">
          <Wind className="mx-auto h-4 w-4 text-emerald-500" aria-hidden />
          <p className="mt-1 font-bold tabular-nums text-ct-text">{w.wind_kmh === null ? "–" : Math.round(w.wind_kmh)} km/h</p>
          <p className="text-ct-muted">Wind</p>
        </div>
        <div className="rounded-xl bg-ct-soft p-2">
          <CloudRain className="mx-auto h-4 w-4 text-blue-500" aria-hidden />
          <p className="mt-1 font-bold tabular-nums text-ct-text">{w.precipitation_mm ?? "–"} mm</p>
          <p className="text-ct-muted">Rain now</p>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {w.daily.map((d, i) => (
          <div key={d.date} className="rounded-xl border border-ct-border p-2 text-center">
            <p className="text-xs font-semibold text-ct-muted">{dayLabel(d.date, i)}</p>
            <WeatherIcon code={d.weather_code} className="mx-auto my-1 h-6 w-6 text-amber-500" />
            <p className="text-sm font-bold tabular-nums text-ct-text">
              {d.temp_max_c === null ? "–" : Math.round(d.temp_max_c)}° <span className="font-normal text-ct-muted">{d.temp_min_c === null ? "–" : Math.round(d.temp_min_c)}°</span>
            </p>
            <p className="text-[11px] text-sky-600 dark:text-sky-300">
              {d.precipitation_mm === null ? "–" : `${d.precipitation_mm} mm`}
              {d.precipitation_probability_pct !== null ? ` · ${d.precipitation_probability_pct}%` : ""}
            </p>
          </div>
        ))}
      </div>
      {w.watches.length > 0 && (
        <ul className="space-y-1.5">
          {w.watches.map((x, i) => {
            const m = WATCH_META[x.kind];
            return (
              <li key={i} className="flex items-center gap-2 text-xs">
                <Badge tone={m.tone}>{m.label}</Badge>
                <span className="text-ct-secondary">
                  {dayLabel(x.date, w.daily.findIndex((d) => d.date === x.date))}: {x.detail}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function LivePage() {
  const now = useNow();
  const weatherQ = useAsync(() => live.weather(), [], "live-weather", { ttlMs: 5 * 60_000 });
  const quakesQ = useAsync(() => live.earthquakes(), [], "live-quakes", { ttlMs: 3 * 60_000 });
  const overviewQ = useAsync(() => live.overview(), [], "live-overview", { ttlMs: 60_000 });
  const incidentsQ = useAsync(() => incidentsApi.public(), [], "live-incidents", { ttlMs: 60_000 });
  useAutoRefresh(weatherQ.reload, 10 * 60_000);
  useAutoRefresh(quakesQ.reload, 5 * 60_000);
  useAutoRefresh(overviewQ.reload, 60_000);
  useAutoRefresh(incidentsQ.reload, 2 * 60_000);

  const [metric, setMetric] = useState<MapMetric>("temperature");
  const [selected, setSelected] = useState<string | null>(null);
  const [threeD, setThreeD] = useState(true);
  const [rotate, setRotate] = useState(true);

  const weather = useMemo(() => weatherQ.data?.data.districts ?? [], [weatherQ.data]);
  const quakes = useMemo(() => quakesQ.data?.data.events ?? [], [quakesQ.data]);
  const mapIncidents = useMemo(
    () =>
      (incidentsQ.data ?? [])
        .filter((i) => i.latitude !== null && i.longitude !== null)
        .map((i) => ({ id: i.id, type: i.type, severity: i.severity, latitude: i.latitude as number, longitude: i.longitude as number })),
    [incidentsQ.data]
  );
  const alertNames = useMemo(() => {
    const ids = new Set(overviewQ.data?.alert_district_ids ?? []);
    return STATIC_DISTRICTS.filter((d) => ids.has(d.id)).map((d) => d.name);
  }, [overviewQ.data]);
  const selectedWeather = weather.find((w) => w.district === selected);

  const ranked = useMemo(() => {
    const withTemp = weather.filter((w) => w.temperature_c !== null);
    const hottest = [...withTemp].sort((a, b) => (b.temperature_c ?? 0) - (a.temperature_c ?? 0))[0];
    const coldest = [...withTemp].sort((a, b) => (a.temperature_c ?? 0) - (b.temperature_c ?? 0))[0];
    const wettest = [...weather].sort((a, b) => (metricValue(b, "rain") ?? 0) - (metricValue(a, "rain") ?? 0))[0];
    return { hottest, coldest, wettest };
  }, [weather]);
  const watches = useMemo(
    () => weather.flatMap((w) => w.watches.map((x) => ({ ...x, district: w.district }))).slice(0, 12),
    [weather]
  );

  const ramp = RAMPS[metric];
  const fetchedAt = weatherQ.data?.fetched_at;

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-6">
      <header className="flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            <span className="ct-live-dot" aria-hidden /> Live
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight text-ct-text sm:text-3xl">Balochistan right now</h1>
          <p className="text-sm text-ct-muted">
            Weather for all {STATIC_DISTRICTS.length} districts, recent earthquakes and verified reports. Updates on its own.
          </p>
        </div>
        <p className="text-xs text-ct-muted">
          {fetchedAt ? `Weather updated ${ago(fetchedAt, now)}` : weatherQ.error ? "Weather source unreachable, retrying automatically" : "Loading weather…"}
          {weatherQ.data?.stale ? " · source unreachable, showing last data" : ""}
        </p>
      </header>

      <section className="relative -mx-4 overflow-hidden border-y border-ct-border bg-[#0b1220] sm:mx-0 sm:rounded-3xl sm:border">
        <div className="h-[64vh] min-h-[420px] sm:h-[560px]">
          <Map3D
            weather={weather}
            quakes={quakes}
            incidents={mapIncidents}
            alertDistrictNames={alertNames}
            metric={metric}
            selected={selected}
            onSelect={setSelected}
            threeD={threeD}
            autoRotate={rotate}
          />
        </div>

        <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-center gap-2 p-3 pr-3 sm:pr-14">
          <div className="pointer-events-auto flex rounded-full bg-black/55 p-1 backdrop-blur" role="tablist" aria-label="Map layer">
            {(Object.keys(RAMPS) as MapMetric[]).map((m) => {
              const Icon = m === "temperature" ? Thermometer : m === "rain" ? CloudRain : Wind;
              return (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={metric === m}
                  onClick={() => setMetric(m)}
                  className={cn(
                    "flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition",
                    metric === m ? "bg-white text-slate-900" : "text-white/85 hover:text-white"
                  )}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  {m === "temperature" ? "Temp" : m === "rain" ? "Rain" : "Wind"}
                </button>
              );
            })}
          </div>
          <div className="pointer-events-auto flex gap-1.5">
            <button
              type="button"
              onClick={() => setThreeD((v) => !v)}
              aria-pressed={threeD}
              className="flex items-center gap-1 rounded-full bg-black/55 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur"
            >
              <Box className="h-3.5 w-3.5" aria-hidden /> {threeD ? "3D" : "2D"}
            </button>
            <button
              type="button"
              onClick={() => setRotate((v) => !v)}
              aria-pressed={rotate}
              className={cn(
                "flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold backdrop-blur",
                rotate ? "bg-cyan-400 text-slate-900" : "bg-black/55 text-white"
              )}
              aria-label="Slowly rotate the map"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden /> Orbit
            </button>
          </div>
        </div>

        <div className="pointer-events-none absolute bottom-0 left-0 m-3 mb-14 rounded-2xl bg-black/60 p-2.5 sm:mb-3 text-[11px] text-white backdrop-blur">
          <p className="mb-1 font-semibold">
            {ramp.label} ({ramp.unit})
          </p>
          <div
            className="h-2 w-40 rounded-full"
            style={{ background: `linear-gradient(90deg, ${ramp.stops.map(([, c]) => c).join(",")})` }}
            aria-hidden
          />
          <div className="mt-0.5 flex w-40 justify-between tabular-nums text-white/80">
            <span>{ramp.stops[0][0]}</span>
            <span>{ramp.stops[ramp.stops.length - 1][0]}+</span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-white/85">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-orange-400" /> Earthquake
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-red-500" /> Verified report
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-0.5 w-3 bg-red-500" /> Active alert
            </span>
          </div>
        </div>

        {weatherQ.error && !weatherQ.data && (
          <div className="absolute inset-x-3 top-[6.5rem] rounded-xl bg-red-950/85 sm:top-16 p-3 text-xs text-red-100">{weatherQ.error}</div>
        )}
      </section>

      {selectedWeather && (
        <Card className="p-4 sm:hidden">
          <DistrictSheet w={selectedWeather} onClose={() => setSelected(null)} />
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-4 grid-cols-2">
        {[
          { label: "Active alerts", value: overviewQ.data?.active_alerts, Icon: ShieldAlert, tone: "text-red-500", href: "/alerts" },
          { label: "Verified reports (7 days)", value: overviewQ.data?.verified_reports_7d, Icon: Activity, tone: "text-cyan-500" },
          { label: "Responses under way", value: overviewQ.data?.open_responses, Icon: AlertTriangle, tone: "text-amber-500" },
          { label: "Earthquakes M2.5+ (30 days)", value: quakesQ.data?.data.events.length, Icon: Activity, tone: "text-orange-500" },
        ].map((s) => (
          <Card key={s.label} className="p-4">
            <s.Icon className={cn("h-5 w-5", s.tone)} aria-hidden />
            <p className="mt-2 text-2xl font-extrabold tabular-nums text-ct-text">{s.value ?? "–"}</p>
            <p className="text-xs text-ct-muted">{s.href ? <Link href={s.href} className="hover:underline">{s.label}</Link> : s.label}</p>
          </Card>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="space-y-5">
          {weather.length > 0 && (
            <div className="grid grid-cols-3 gap-3">
              {[
                { label: "Hottest", w: ranked.hottest, v: ranked.hottest?.temperature_c, unit: "°C", Icon: Sun, tone: "from-orange-500/20" },
                { label: "Coldest", w: ranked.coldest, v: ranked.coldest?.temperature_c, unit: "°C", Icon: Thermometer, tone: "from-sky-500/20" },
                { label: "Wettest 3 days", w: ranked.wettest, v: metricValue(ranked.wettest, "rain"), unit: "mm", Icon: CloudRain, tone: "from-blue-600/20" },
              ].map((r) => (
                <button
                  key={r.label}
                  type="button"
                  onClick={() => r.w && setSelected(r.w.district)}
                  className={cn("rounded-2xl border border-ct-border bg-gradient-to-br to-transparent p-3 text-left", r.tone)}
                >
                  <r.Icon className="h-4 w-4 text-ct-secondary" aria-hidden />
                  <p className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-ct-muted">{r.label}</p>
                  <p className="truncate text-sm font-bold text-ct-text">{r.w?.district ?? "–"}</p>
                  <p className="text-lg font-extrabold tabular-nums text-ct-text">
                    {r.v === null || r.v === undefined ? "–" : Math.round(r.v)}
                    <span className="text-xs font-semibold text-ct-muted">{r.unit}</span>
                  </p>
                </button>
              ))}
            </div>
          )}

          <Card>
            <CardHeader
              title="All districts"
              subtitle={weatherQ.data ? weatherQ.data.data.note : "Loading live weather from Open-Meteo…"}
            />
            {weatherQ.error && !weatherQ.data ? (
              <div className="p-5">
                <ErrorState message={weatherQ.error} onRetry={weatherQ.reload} />
              </div>
            ) : !weatherQ.data ? (
              <Skeleton className="m-5 h-40" />
            ) : (
              <ul className="grid gap-px bg-ct-border sm:grid-cols-2">
                {weather.map((w) => (
                  <li key={w.district} className="bg-ct-surface">
                    <button
                      type="button"
                      onClick={() => setSelected(w.district)}
                      className={cn(
                        "flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-ct-soft",
                        selected === w.district && "bg-cyan-500/10"
                      )}
                    >
                      <WeatherIcon code={w.weather_code} isDay={w.is_day} className="h-6 w-6 shrink-0 text-amber-500" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-ct-text">{w.district}</span>
                        <span className="block truncate text-xs text-ct-muted">{w.condition}</span>
                      </span>
                      {w.watches.length > 0 && <AlertTriangle className="h-4 w-4 text-amber-500" aria-label="Weather watch" />}
                      <span className="text-right">
                        <span className="block text-base font-bold tabular-nums text-ct-text">
                          {w.temperature_c === null ? "–" : `${Math.round(w.temperature_c)}°`}
                        </span>
                        <span className="block text-[11px] tabular-nums text-ct-muted">
                          {w.wind_kmh === null ? "–" : Math.round(w.wind_kmh)} km/h
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="px-5 py-3 text-[11px] text-ct-muted">
              Weather data:{" "}
              <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
                Open-Meteo.com
              </a>{" "}
              (CC BY 4.0).
            </p>
          </Card>
        </div>

        <div className="space-y-5">
          {selectedWeather && (
            <Card className="hidden p-4 sm:block">
              <DistrictSheet w={selectedWeather} onClose={() => setSelected(null)} />
            </Card>
          )}

          <Card>
            <CardHeader title="Weather watches" subtitle="Computed from the forecast. Not an official PMD warning." />
            {watches.length === 0 ? (
              <div className="p-5">
                <EmptyState title={weatherQ.data ? "Nothing notable forecast" : "Waiting for weather"} text="Heavy rain, extreme heat, strong wind and storms in the next 3 days appear here." />
              </div>
            ) : (
              <ul className="divide-y divide-ct-border">
                {watches.map((x, i) => {
                  const m = WATCH_META[x.kind];
                  return (
                    <li key={i}>
                      <button type="button" onClick={() => setSelected(x.district)} className="flex w-full items-center gap-3 px-5 py-2.5 text-left hover:bg-ct-soft">
                        <m.Icon className="h-5 w-5 shrink-0 text-ct-secondary" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-ct-text">
                            {m.label} · {x.district}
                          </span>
                          <span className="block text-xs text-ct-muted">
                            {new Date(`${x.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" })}: {x.detail}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Recent earthquakes"
              subtitle={quakesQ.data ? `USGS, M${quakesQ.data.data.min_magnitude}+ in and around Balochistan, last ${quakesQ.data.data.window_days} days` : "Loading from USGS…"}
            />
            {quakesQ.error && !quakesQ.data ? (
              <div className="p-5">
                <ErrorState message={quakesQ.error} onRetry={quakesQ.reload} />
              </div>
            ) : !quakesQ.data ? (
              <Skeleton className="m-5 h-24" />
            ) : quakes.length === 0 ? (
              <div className="p-5">
                <EmptyState title="No earthquakes recorded" text="USGS has no M2.5+ events in this area for the last 30 days." />
              </div>
            ) : (
              <ul className="divide-y divide-ct-border">
                {quakes.slice(0, 8).map((q) => (
                  <li key={q.id} className="flex items-center gap-3 px-5 py-2.5">
                    <span
                      className={cn(
                        "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold tabular-nums text-white",
                        (q.magnitude ?? 0) >= 5 ? "bg-red-600" : (q.magnitude ?? 0) >= 4 ? "bg-orange-500" : "bg-amber-500"
                      )}
                    >
                      {q.magnitude ?? "?"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ct-text">{q.place}</span>
                      <span className="block text-xs text-ct-muted">
                        {ago(q.time, now)}
                        {q.depth_km !== null ? ` · ${q.depth_km} km deep` : ""}
                      </span>
                    </span>
                    {q.url && (
                      <a href={q.url} target="_blank" rel="noreferrer" className="text-ct-muted hover:text-ct-text" aria-label="Open on USGS">
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
