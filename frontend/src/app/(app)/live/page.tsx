"use client";

import dynamic from "next/dynamic";
import { useT } from "@/lib/i18n/LanguageContext";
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
  Globe2,
  MapPin,
  RotateCw,
  ShieldAlert,
  Sun,
  Thermometer,
  Wind,
  X,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, ErrorState, Skeleton } from "@/components/ui";
import { cn } from "@/lib/cn";
import { useAsync } from "@/lib/hooks";
import { incidents as incidentsApi, live } from "@/lib/services";
import { STATIC_DISTRICTS } from "@/lib/data/districtsStatic";
import type { DistrictWeather } from "@/lib/server/live/weather";
import { RAMPS, metricValue, type MapMetric } from "@/components/live/Balochistan3DMap";
import { WATCH_META, WeatherIcon, dayLabel, haversineKm } from "@/components/live/weatherUi";
import { ChoosePlaceCard, MyPlaceCard, type NearbySummary } from "@/components/live/MyPlaceCard";
import { useCitizenLocation } from "@/lib/hooks/useCitizenLocation";
import { STATIC_DISTRICT_OPTIONS } from "@/lib/data/districtsStatic";
import type { MapFocus } from "@/components/live/Balochistan3DMap";

const Map3D = dynamic(() => import("@/components/live/Balochistan3DMap"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-none" />,
});

type TFn = (en: string, vars?: Record<string, string | number>) => string;
const identity: TFn = (en, vars) => (vars ? en.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? "")) : en);

function ago(iso: string | undefined, now: number, t: TFn = identity): string {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return t("just now");
  if (s < 3600) return t("{n} min ago", { n: Math.round(s / 60) });
  if (s < 86400) return t("{n} h ago", { n: Math.round(s / 3600) });
  return t("{n} d ago", { n: Math.round(s / 86400) });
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
  const { t } = useT();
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
  const [expanded, setExpanded] = useState(false);
  // Full-screen map: lock page scroll and close with the Back/Escape key.
  useEffect(() => {
    if (!expanded) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.body.classList.add("ct-map-full");
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setExpanded(false);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.body.classList.remove("ct-map-full");
      window.removeEventListener("keydown", onKey);
    };
  }, [expanded]);
  const [scope, setScope] = useState<"here" | "all">("here");

  // ---- "My place": GPS (with permission) or the district the user picked. Never guessed. ----
  const loc = useCitizenLocation(STATIC_DISTRICT_OPTIONS, { live: true });
  const { permission, lat: gpsLat, lon: gpsLon, locating, requestGps } = loc;
  useEffect(() => {
    // Permission was already given earlier: refresh the fix without prompting again.
    if (permission === "granted" && gpsLat === null && !locating) void requestGps();
  }, [permission]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasGps = gpsLat !== null && gpsLon !== null;
  const gridKey = hasGps ? `${Math.round(gpsLat * 20)}:${Math.round(gpsLon * 20)}` : "none";
  const hereQ = useAsync(
    () => (hasGps ? live.here(gpsLat as number, gpsLon as number) : Promise.resolve(null)),
    [gridKey],
    hasGps ? `live-here-${gridKey}` : undefined,
    { enabled: hasGps, ttlMs: 5 * 60_000 }
  );
  useAutoRefresh(hereQ.reload, 10 * 60_000);
  const chosen = STATIC_DISTRICTS.find((d) => d.id === loc.selectedDistrictId) ?? null;
  const hasPlace = hasGps || Boolean(chosen);
  const pickDistrict = (id: number) => {
    const d = STATIC_DISTRICTS.find((x) => x.id === id);
    loc.setSelectedDistrictId(id, d?.name ?? null);
    setScope("here");
  };
  const useGps = async () => {
    const fix = await requestGps();
    if (fix) setScope("here");
  };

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

  const placeName = hereQ.data?.place.district ?? (hasGps ? (hereQ.data && !hereQ.data.place.in_balochistan ? t("Outside Balochistan") : t("Your area")) : chosen?.name ?? "");
  const placeWeather: DistrictWeather | null = hasGps ? (hereQ.data?.data ?? null) : chosen ? (weather.find((w) => w.district === chosen.name) ?? null) : null;
  const placePoint = hasGps
    ? { lat: gpsLat as number, lon: gpsLon as number }
    : chosen
      ? { lat: chosen.centroid[1], lon: chosen.centroid[0] }
      : null;
  const placeDistrictId = hereQ.data?.place.district_id ?? chosen?.id ?? null;
  const nearby: NearbySummary = useMemo(() => {
    if (!placePoint) return { quakeCount: 0, nearestQuake: null, reportsNearby: 0, alertInDistrict: false };
    const withDist = quakes.map((q) => ({ q, km: haversineKm(placePoint.lat, placePoint.lon, q.lat, q.lon) }));
    const within = withDist.filter((x) => x.km <= 300).sort((a, b) => a.km - b.km);
    return {
      quakeCount: within.length,
      nearestQuake: within[0] ? { magnitude: within[0].q.magnitude, km: within[0].km, place: within[0].q.place } : null,
      reportsNearby: mapIncidents.filter((i) => haversineKm(placePoint.lat, placePoint.lon, i.latitude, i.longitude) <= 50).length,
      alertInDistrict: placeDistrictId !== null && (overviewQ.data?.alert_district_ids ?? []).includes(placeDistrictId),
    };
  }, [placePoint?.lat, placePoint?.lon, quakes, mapIncidents, placeDistrictId, overviewQ.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const focus: MapFocus | null =
    scope === "here" && placePoint
      ? hasGps
        ? // Follow a live position in ~1 km steps so the camera doesn't jump on every small move.
          { lat: Math.round(placePoint.lat * 100) / 100, lon: Math.round(placePoint.lon * 100) / 100, zoom: 14.2 }
        : { lat: placePoint.lat, lon: placePoint.lon, zoom: 9.2 }
      : null;
  const hereFetchedAt = hasGps ? hereQ.data?.fetched_at : weatherQ.data?.fetched_at;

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
            <span className="ct-live-dot" aria-hidden /> {t("Live")}
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight text-ct-text sm:text-3xl">
            {scope === "here" && hasPlace ? t("Your place right now") : t("Balochistan right now")}
          </h1>
          <p className="text-sm text-ct-muted">
            {scope === "here" && hasPlace
              ? t("Weather, earthquakes and alerts where you are. Updates by itself.")
              : t("Weather for all {n} districts, earthquakes and verified reports. Updates by itself.", { n: STATIC_DISTRICTS.length })}
          </p>
        </div>
        {scope === "all" && hasPlace && (
          <button
            type="button"
            onClick={() => setScope("here")}
            className="inline-flex items-center gap-1.5 rounded-full border border-ct-border bg-ct-surface px-3 py-1.5 text-xs font-semibold text-ct-text hover:bg-ct-soft"
          >
            <MapPin className="h-3.5 w-3.5" aria-hidden /> {t("Back to")} {chosen && !hasGps ? chosen.name : t("my place")}
          </button>
        )}
        <p className="w-full text-xs text-ct-muted sm:w-auto">
          {scope === "here" && hasGps
            ? hereQ.data
              ? `${t("Updated")} ${ago(hereQ.data.fetched_at, now, t)}${hereQ.data.stale ? ` · ${t("source unreachable, showing last data")}` : ""}`
              : hereQ.error
                ? t("Weather source unreachable, retrying automatically")
                : t("Loading weather…")
            : fetchedAt
              ? `${t("Updated")} ${ago(fetchedAt, now, t)}${weatherQ.data?.stale ? ` · ${t("source unreachable, showing last data")}` : ""}`
              : weatherQ.error
                ? t("Weather source unreachable, retrying automatically")
                : t("Loading weather…")}
        </p>
      </header>

      {scope === "here" &&
        (hasPlace ? (
          <MyPlaceCard
            placeName={placeName || t("Your area")}
            sourceLabel={hasGps ? (loc.tracking ? t("Live location") : t("Your location")) : t("Your district")}
            weather={placeWeather}
            loading={hasGps ? hereQ.loading : !weatherQ.data && !weatherQ.error}
            error={hasGps ? hereQ.error : weatherQ.error}
            nearby={nearby}
            updatedLabel={hereFetchedAt ? `${t("Updated")} ${ago(hereFetchedAt, now, t)}` : t("Loading live data…")}
            onShowAll={() => setScope("all")}
            onUseGps={useGps}
            locating={locating}
            usingGps={hasGps}
            districtId={placeDistrictId}
            onPickDistrict={pickDistrict}
          />
        ) : (
          <ChoosePlaceCard
            onUseGps={useGps}
            locating={locating}
            error={loc.error}
            onPickDistrict={pickDistrict}
            onShowAll={() => setScope("all")}
          />
        ))}

      <section
        aria-label={t("Live 3D map")}
        className={cn(
          expanded
            ? "fixed inset-0 z-[3000] !mt-0 flex flex-col bg-[#0b1220]"
            : "rounded-3xl border border-ct-border bg-gradient-to-b from-[#0b1220] to-[#13233f] p-3 sm:p-5"
        )}
      >
        <div className={cn("flex flex-wrap items-center gap-2", expanded ? "p-3 pt-[max(0.75rem,env(safe-area-inset-top))]" : "mb-3")}>
          <div className="flex rounded-full bg-black/45 p-1 backdrop-blur" role="tablist" aria-label="Map layer">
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
                    "flex min-h-[36px] items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition",
                    metric === m ? "bg-white text-slate-900" : "text-white/85 hover:text-white"
                  )}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  {m === "temperature" ? t("Temp") : m === "rain" ? t("Rain") : t("Wind")}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setThreeD((v) => !v)}
            aria-pressed={threeD}
            className="flex min-h-[36px] items-center gap-1 rounded-full bg-black/45 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur"
          >
            <Box className="h-3.5 w-3.5" aria-hidden /> {threeD ? "3D" : "2D"}
          </button>
          <button
            type="button"
            onClick={() => setRotate((v) => !v)}
            aria-pressed={rotate}
            className={cn(
              "flex min-h-[36px] items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold backdrop-blur",
              rotate ? "bg-cyan-400 text-slate-900" : "bg-black/45 text-white"
            )}
            aria-label={t("Slowly rotate the map")}
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden /> {t("Orbit")}
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="ms-auto flex min-h-[36px] items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-slate-900 shadow"
          >
            {expanded ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
            {expanded ? t("Close") : t("Full screen")}
          </button>
        </div>

        <div className={cn(expanded ? "relative min-h-0 flex-1" : "flex flex-col items-center gap-4 lg:flex-row lg:items-center lg:justify-center lg:gap-10")}>
          <div
            className={cn(
              "relative",
              expanded
                ? "h-full w-full"
                : "aspect-square w-[min(100%,26rem)] overflow-hidden rounded-full shadow-[0_0_0_6px_rgba(33,199,217,0.18),0_25px_60px_-15px_rgba(0,0,0,0.6)] ring-2 ring-cyan-300/50 sm:w-[min(100%,34rem)]"
            )}
            style={expanded ? undefined : { WebkitMaskImage: "-webkit-radial-gradient(white, black)" }}
          >
              <Map3D
                weather={weather}
                quakes={quakes}
                incidents={mapIncidents}
                alertDistrictNames={alertNames}
                metric={metric}
                selected={selected}
                onSelect={setSelected}
                threeD={threeD}
                autoRotate={rotate && !(scope === "here" && hasGps)}
                focus={focus}
                userPoint={hasGps ? { lat: gpsLat as number, lon: gpsLon as number } : null}
                expanded={expanded}
                round={!expanded}
              />
            {expanded && selectedWeather && (
              <div className="absolute inset-x-3 top-3 z-10 max-h-[60%] overflow-y-auto rounded-2xl bg-ct-surface p-4 shadow-xl sm:inset-x-auto sm:end-3 sm:w-80">
                <DistrictSheet w={selectedWeather} onClose={() => setSelected(null)} />
              </div>
            )}
            {weatherQ.error && !weatherQ.data && !(scope === "here" && hasGps) && (
              <div className="absolute inset-x-[15%] top-1/3 rounded-xl bg-red-950/85 p-3 text-center text-xs text-red-100">{weatherQ.error}</div>
            )}
          </div>

          <div className={cn("text-[11px] text-white", expanded ? "pointer-events-none absolute bottom-0 start-0 m-3 mb-[max(0.75rem,env(safe-area-inset-bottom))] rounded-2xl bg-black/60 p-2.5 backdrop-blur" : "w-full max-w-xs rounded-2xl bg-black/30 p-3")}>
            <p className="mb-1 font-semibold">
              {ramp.label} ({ramp.unit})
            </p>
            <div
              className="h-2 w-40 rounded-full"
              style={{ background: `linear-gradient(90deg, ${ramp.stops.map(([, c]) => c).join(",")})` }}
              aria-hidden
            />
            <div className="mt-0.5 flex w-40 justify-between tabular-nums text-white/80" dir="ltr">
              <span>{ramp.stops[0][0]}</span>
              <span>{ramp.stops[ramp.stops.length - 1][0]}+</span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-white/85">
              <span className="flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full bg-orange-400" /> {t("Earthquake")}
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full bg-red-500" /> {t("Verified report")}
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-0.5 w-3 bg-red-500" /> {t("Active alert")}
              </span>
            </div>
            {!expanded && (
              <p className="mt-2 text-white/70">{t("Two fingers move the map. One finger scrolls the page.")}</p>
            )}
          </div>
        </div>

        <p className={cn("text-[10px] leading-snug text-white/55", expanded ? "px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1" : "mt-3 text-center")}>
          Terrain: AWS Terrain Tiles (Mapzen) · Imagery © Esri, Maxar, Earthstar Geographics · © OpenFreeMap © OpenMapTiles ©{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">
            OpenStreetMap
          </a>{" "}
          contributors · MapLibre
        </p>
      </section>

      {selectedWeather && (
        <Card className="p-4 sm:hidden">
          <DistrictSheet w={selectedWeather} onClose={() => setSelected(null)} />
        </Card>
      )}

      {scope === "here" && hasPlace && (
        <button
          type="button"
          onClick={() => {
            setScope("all");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-ct-border bg-ct-surface py-3 text-sm font-semibold text-ct-text shadow-sm hover:bg-ct-soft"
        >
          <Globe2 className="h-4 w-4" aria-hidden /> {t("More: show all of Balochistan")}
        </button>
      )}

      {(scope === "all" || !hasPlace) && (
      <>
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
            <p className="text-xs text-ct-muted">{s.href ? <Link href={s.href} className="hover:underline">{t(s.label)}</Link> : t(s.label)}</p>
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
                  <p className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-ct-muted">{t(r.label)}</p>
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
              title={t("All districts")}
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
            <CardHeader title={t("Weather watches")} subtitle={t("Computed from the forecast. Not an official PMD warning.")} />
            {watches.length === 0 ? (
              <div className="p-5">
                <EmptyState title={weatherQ.data ? t("Nothing notable forecast") : t("Waiting for weather")} text={t("Heavy rain, extreme heat, strong wind and storms in the next 3 days appear here.")} />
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
              title={t("Recent earthquakes")}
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
                <EmptyState title={t("No earthquakes recorded")} text={t("USGS has no M2.5+ events in this area for the last 30 days.")} />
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
      </>
      )}
    </div>
  );
}
