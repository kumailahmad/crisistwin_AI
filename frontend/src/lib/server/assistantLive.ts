/**
 * Live facts for the AI assistant: forecast for the user's place (Open-Meteo) and recent
 * nearby earthquakes (USGS). Only real fetched data goes in; if a source is down the
 * context says so, so the assistant can tell the user instead of guessing.
 */
import { kmBetween } from "./geo";
import { getRecentEarthquakes } from "./live/earthquakes";
import { getDistrictWeather, getPointWeather, roundForPrivacy, type DistrictWeather } from "./live/weather";
import { DISTRICT_POINTS } from "./liveApi";

type Fetch = typeof fetch;

export function weatherFacts(w: DistrictWeather, placeLabel: string, fetchedAt: string, stale: boolean) {
  return {
    place: placeLabel,
    source: "Open-Meteo forecast (not an official PMD warning)",
    fetched_at: fetchedAt,
    stale,
    now: {
      temperature_c: w.temperature_c,
      condition: w.condition,
      precipitation_mm: w.precipitation_mm,
      wind_kmh: w.wind_kmh,
      humidity_pct: w.humidity_pct,
    },
    next_days: w.daily.map((d, i) => ({
      day: i === 0 ? "today" : i === 1 ? "tomorrow" : d.date,
      date: d.date,
      rain_chance_pct: d.precipitation_probability_pct,
      rain_mm: d.precipitation_mm,
      max_c: d.temp_max_c,
      min_c: d.temp_min_c,
      wind_max_kmh: d.wind_max_kmh,
    })),
    forecast_watches: w.watches,
  };
}

/** The assistant must not hang on a slow upstream: give each live source a short budget. */
export const LIVE_CONTEXT_TIMEOUT_MS = 6000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timed out")), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); }
    );
  });
}

function reason(e: unknown): string {
  return e instanceof Error ? e.message.slice(0, 80) : "error";
}

async function weatherPart(lat: number | null, lon: number | null, districtName: string | null, fetchImpl: Fetch, ms: number) {
  try {
    if (lat !== null && lon !== null) {
      const r = await withTimeout(getPointWeather(lat, lon, "user location", fetchImpl), ms);
      if (!r.data) return { unavailable: "no forecast returned for this location" };
      return weatherFacts(r.data, districtName ? `user's location (${districtName})` : "user's location (rounded ~5 km)", r.fetched_at, r.stale);
    }
    if (districtName) {
      const r = await withTimeout(getDistrictWeather(DISTRICT_POINTS, fetchImpl), ms);
      const w = r.data.districts.find((d) => d.district.toLowerCase() === districtName.toLowerCase());
      return w
        ? weatherFacts(w, `${districtName} district (centre)`, r.fetched_at, r.stale)
        : { unavailable: `no forecast for ${districtName}` };
    }
    return { unavailable: "user has not shared a location or chosen a district; ask them to tap the location button or pick a district" };
  } catch (e) {
    return { unavailable: `weather source unreachable (${reason(e)})` };
  }
}

async function quakePart(lat: number, lon: number, fetchImpl: Fetch, ms: number) {
  try {
    const q = await withTimeout(getRecentEarthquakes(fetchImpl), ms);
    const weekAgo = Date.now() - 7 * 86_400_000;
    const rLat = roundForPrivacy(lat);
    const rLon = roundForPrivacy(lon);
    return {
      source: "USGS",
      fetched_at: q.fetched_at,
      within_km: 300,
      last_days: 7,
      events: q.data.events
        .filter((e) => (e.magnitude ?? 0) >= 3.5 && Date.parse(e.time) >= weekAgo)
        .map((e) => ({ magnitude: e.magnitude, place: e.place, time: e.time, km_away: Math.round(kmBetween(rLat, rLon, e.lat, e.lon)) }))
        .filter((e) => e.km_away <= 300)
        .slice(0, 5),
    };
  } catch (e) {
    return { unavailable: `USGS unreachable (${reason(e)})` };
  }
}

export async function buildAssistantLiveContext(
  opts: { lat: number | null; lon: number | null; districtName: string | null },
  fetchImpl: Fetch = fetch,
  timeoutMs = LIVE_CONTEXT_TIMEOUT_MS
): Promise<Record<string, unknown>> {
  const { lat, lon, districtName } = opts;
  const [weather, quakes] = await Promise.all([
    weatherPart(lat, lon, districtName, fetchImpl, timeoutMs),
    lat !== null && lon !== null ? quakePart(lat, lon, fetchImpl, timeoutMs) : Promise.resolve(undefined),
  ]);
  const out: Record<string, unknown> = {
    today_pakistan: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" }),
    live_weather: weather,
  };
  if (quakes) out.recent_earthquakes_nearby = quakes;
  return out;
}
