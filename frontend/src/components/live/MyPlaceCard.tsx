"use client";

import { Activity, Droplets, Globe2, LocateFixed, MapPin, ShieldAlert, Wind } from "lucide-react";
import { useT } from "@/lib/i18n/LanguageContext";
import { Badge, Button, Skeleton } from "@/components/ui";
import { cn } from "@/lib/cn";
import type { DistrictWeather } from "@/lib/server/live/weather";
import { STATIC_DISTRICTS } from "@/lib/data/districtsStatic";
import { WATCH_META, WeatherIcon, dayLabel, skyGradient } from "./weatherUi";

export interface NearbySummary {
  quakeCount: number;
  nearestQuake: { magnitude: number | null; km: number; place: string } | null;
  reportsNearby: number;
  alertInDistrict: boolean;
}

/**
 * "My place" panel: live weather for the user's own location (GPS, rounded) or the district
 * they chose. Every value comes from the live feeds; missing values show as "–".
 */
export function MyPlaceCard({
  placeName,
  sourceLabel,
  weather,
  loading,
  error,
  nearby,
  updatedLabel,
  onShowAll,
  onUseGps,
  locating,
  usingGps,
  districtId,
  onPickDistrict,
}: {
  placeName: string;
  sourceLabel: string;
  weather: DistrictWeather | null;
  loading: boolean;
  error: string | null;
  nearby: NearbySummary;
  updatedLabel: string;
  onShowAll: () => void;
  onUseGps: () => void;
  locating: boolean;
  usingGps: boolean;
  districtId: number | null;
  onPickDistrict: (id: number) => void;
}) {
  const w = weather;
  const { t } = useT();
  return (
    <section
      aria-label={placeName}
      className={cn(
        "relative overflow-hidden rounded-3xl bg-gradient-to-br p-5 text-white shadow-xl sm:p-6",
        skyGradient(w?.weather_code ?? null, w?.is_day ?? null)
      )}
    >
      <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/15 blur-3xl" aria-hidden />
      <div className="pointer-events-none absolute -bottom-20 -left-10 h-48 w-48 rounded-full bg-black/20 blur-3xl" aria-hidden />

      <div className="relative flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-white/80">
            <MapPin className="h-3.5 w-3.5" aria-hidden /> {sourceLabel}
          </p>
          <h2 className="truncate text-2xl font-extrabold tracking-tight sm:text-3xl">{placeName}</h2>
          <p className="text-xs text-white/75">{updatedLabel}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!usingGps && (
            <button
              type="button"
              onClick={onUseGps}
              disabled={locating}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1.5 text-xs font-semibold backdrop-blur transition hover:bg-white/30 disabled:opacity-60"
            >
              <LocateFixed className="h-3.5 w-3.5" aria-hidden /> {locating ? t("Locating…") : t("Use my location")}
            </button>
          )}
          <button
            type="button"
            onClick={onShowAll}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-slate-900 shadow transition hover:bg-white/90"
          >
            <Globe2 className="h-3.5 w-3.5" aria-hidden /> {t("All Balochistan")}
          </button>
        </div>
      </div>

      {error && !w ? (
        <p className="relative mt-4 rounded-xl bg-black/30 p-3 text-sm">{error}</p>
      ) : loading && !w ? (
        <Skeleton className="relative mt-4 h-28 bg-white/20" />
      ) : w ? (
        <>
          <div className="relative mt-4 flex items-center gap-4">
            <WeatherIcon code={w.weather_code} isDay={w.is_day} className="h-16 w-16 shrink-0 drop-shadow-lg sm:h-20 sm:w-20" />
            <div>
              <p className="text-6xl font-black leading-none tabular-nums tracking-tighter sm:text-7xl">
                {w.temperature_c === null ? "–" : `${Math.round(w.temperature_c)}°`}
              </p>
              <p className="mt-1 text-sm font-medium text-white/90">
                {t(w.condition)}
                {w.feels_like_c !== null ? ` · ${t("feels like {n}°", { n: Math.round(w.feels_like_c) })}` : ""}
              </p>
            </div>
          </div>

          <div className="relative mt-4 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-2xl bg-white/15 p-2.5 backdrop-blur">
              <Droplets className="mx-auto h-4 w-4" aria-hidden />
              <p className="mt-1 text-base font-bold tabular-nums">{w.humidity_pct ?? "–"}%</p>
              <p className="text-white/75">{t("Humidity")}</p>
            </div>
            <div className="rounded-2xl bg-white/15 p-2.5 backdrop-blur">
              <Wind className="mx-auto h-4 w-4" aria-hidden />
              <p className="mt-1 text-base font-bold tabular-nums">{w.wind_kmh === null ? "–" : Math.round(w.wind_kmh)}</p>
              <p className="text-white/75">{t("km/h wind")}</p>
            </div>
            <div className="rounded-2xl bg-white/15 p-2.5 backdrop-blur">
              <Activity className="mx-auto h-4 w-4" aria-hidden />
              <p className="mt-1 text-base font-bold tabular-nums">{nearby.quakeCount}</p>
              <p className="text-white/75">{t("quakes ≤300 km")}</p>
            </div>
          </div>

          <div className="relative mt-3 grid grid-cols-3 gap-2">
            {w.daily.map((d, i) => (
              <div key={d.date} className="rounded-2xl bg-black/15 p-2 text-center backdrop-blur">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-white/80">{t(dayLabel(d.date, i))}</p>
                <WeatherIcon code={d.weather_code} className="mx-auto my-1 h-6 w-6" />
                <p className="text-sm font-bold tabular-nums">
                  {d.temp_max_c === null ? "–" : Math.round(d.temp_max_c)}°{" "}
                  <span className="font-normal text-white/70">{d.temp_min_c === null ? "–" : Math.round(d.temp_min_c)}°</span>
                </p>
                <p className="text-[11px] text-white/80">
                  {d.precipitation_probability_pct !== null ? t("{n}% rain", { n: d.precipitation_probability_pct }) : d.precipitation_mm !== null ? `${d.precipitation_mm} mm` : "–"}
                </p>
              </div>
            ))}
          </div>

          {(w.watches.length > 0 || nearby.alertInDistrict || nearby.nearestQuake || nearby.reportsNearby > 0) && (
            <ul className="relative mt-3 space-y-1.5 text-xs">
              {nearby.alertInDistrict && (
                <li className="flex items-center gap-2 rounded-xl bg-red-600/80 px-3 py-2 font-semibold">
                  <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden /> {t("An official alert is active for this district. Open Alerts for details.")}
                </li>
              )}
              {w.watches.map((x, i) => {
                const m = WATCH_META[x.kind];
                return (
                  <li key={i} className="flex items-center gap-2 rounded-xl bg-black/25 px-3 py-2">
                    <Badge tone={m.tone}>{t(m.label)}</Badge>
                    <span>
                      {t(dayLabel(x.date, w.daily.findIndex((d) => d.date === x.date)))}: {x.detail} ({t("forecast, not an official warning")})
                    </span>
                  </li>
                );
              })}
              {nearby.nearestQuake && (
                <li className="rounded-xl bg-black/25 px-3 py-2">
                  {t("Nearest recent earthquake: M{m}, about {km} km away", { m: nearby.nearestQuake.magnitude ?? "?", km: Math.round(nearby.nearestQuake.km) })} ({nearby.nearestQuake.place}).
                </li>
              )}
              {nearby.reportsNearby > 0 && (
                <li className="rounded-xl bg-black/25 px-3 py-2">{t("{n} verified report(s) within 50 km.", { n: nearby.reportsNearby })}</li>
              )}
            </ul>
          )}
        </>
      ) : null}

      <div className="relative mt-4 flex flex-wrap items-center gap-2 text-[11px] text-white/80">
        <label className="flex items-center gap-1.5">
          <span>{t("Change place")}:</span>
          <select
            value={districtId ?? ""}
            onChange={(e) => e.target.value && onPickDistrict(Number(e.target.value))}
            className="rounded-lg border border-white/30 bg-black/25 px-2 py-1 text-xs text-white"
            aria-label={t("Choose a district")}
          >
            <option value="">{t("District…")}</option>
            {STATIC_DISTRICTS.map((d) => (
              <option key={d.id} value={d.id} className="text-slate-900">
                {t(d.name)}
              </option>
            ))}
          </select>
        </label>
        <span className="ml-auto">
          {t("Weather")}:{" "}
          <a href="https://open-meteo.com/" target="_blank" rel="noreferrer" className="underline">
            Open-Meteo
          </a>
          {usingGps ? ` · ${t("your location is rounded to ~5 km and not stored")}` : ""}
        </span>
      </div>
    </section>
  );
}

/** Shown when we do not know the user's place yet: ask, never assume. */
export function ChoosePlaceCard({
  onUseGps,
  locating,
  error,
  onPickDistrict,
  onShowAll,
}: {
  onUseGps: () => void;
  locating: boolean;
  error: string | null;
  onPickDistrict: (id: number) => void;
  onShowAll: () => void;
}) {
  const { t } = useT();
  return (
    <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0b1430] via-[#0f3a5f] to-[#0e7490] p-5 text-white shadow-xl sm:p-6">
      <div className="pointer-events-none absolute -right-10 -top-10 h-48 w-48 rounded-full bg-cyan-300/20 blur-3xl" aria-hidden />
      <h2 className="relative text-xl font-extrabold sm:text-2xl">{t("Live weather for your place")}</h2>
      <p className="relative mt-1 max-w-xl text-sm text-white/80">
        {t("Press the button to see weather and alerts where you are. Or pick your district.")}
      </p>
      <div className="relative mt-4 flex flex-wrap items-center gap-2">
        <Button type="button" onClick={onUseGps} disabled={locating} className="bg-white text-slate-900 hover:bg-white/90">
          <LocateFixed className="h-4 w-4" aria-hidden /> {locating ? t("Locating…") : t("Use my location")}
        </Button>
        <select
          defaultValue=""
          onChange={(e) => e.target.value && onPickDistrict(Number(e.target.value))}
          className="h-10 rounded-xl border border-white/30 bg-black/25 px-3 text-sm text-white"
          aria-label={t("Choose your district")}
        >
          <option value="">{t("Choose district…")}</option>
          {STATIC_DISTRICTS.map((d) => (
            <option key={d.id} value={d.id} className="text-slate-900">
              {t(d.name)}
            </option>
          ))}
        </select>
        <button type="button" onClick={onShowAll} className="text-sm font-semibold underline underline-offset-4">
          {t("Show all Balochistan")}
        </button>
      </div>
      {error && <p className="relative mt-3 text-xs text-amber-200">{error}</p>}
    </section>
  );
}
