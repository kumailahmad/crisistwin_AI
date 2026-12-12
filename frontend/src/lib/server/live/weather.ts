/**
 * Live district weather from Open-Meteo (https://open-meteo.com), one batched request for all
 * district centroids. Values are model forecasts/analyses for the centroid point, not station
 * observations, and the "watch" flags below are computed thresholds, not official PMD warnings.
 */
import { cachedFeed, fetchJson, type LiveResult } from "./cache";

export interface DistrictPoint {
  name: string;
  lat: number;
  lon: number;
}

export interface DistrictWeather {
  district: string;
  lat: number;
  lon: number;
  observed_at: string;
  temperature_c: number | null;
  feels_like_c: number | null;
  humidity_pct: number | null;
  precipitation_mm: number | null;
  wind_kmh: number | null;
  wind_gust_kmh: number | null;
  weather_code: number | null;
  condition: string;
  is_day: boolean | null;
  daily: {
    date: string;
    temp_max_c: number | null;
    temp_min_c: number | null;
    precipitation_mm: number | null;
    precipitation_probability_pct: number | null;
    wind_max_kmh: number | null;
    weather_code: number | null;
  }[];
  watches: WeatherWatch[];
}

export interface WeatherWatch {
  kind: "heavy_rain" | "extreme_heat" | "strong_wind" | "thunderstorm";
  date: string;
  detail: string;
}

export interface WeatherSnapshot {
  source: string;
  source_url: string;
  note: string;
  districts: DistrictWeather[];
}

/** WMO weather interpretation codes, as documented by Open-Meteo. */
export function describeWeatherCode(code: number | null | undefined): string {
  if (code === null || code === undefined) return "Unknown";
  if (code === 0) return "Clear sky";
  if (code <= 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if (code === 45 || code === 48) return "Fog";
  if (code >= 51 && code <= 57) return "Drizzle";
  if (code >= 61 && code <= 67) return "Rain";
  if (code >= 71 && code <= 77) return "Snow";
  if (code >= 80 && code <= 82) return "Rain showers";
  if (code === 85 || code === 86) return "Snow showers";
  if (code === 95) return "Thunderstorm";
  if (code === 96 || code === 99) return "Thunderstorm with hail";
  return "Unknown";
}

/** Thresholds for highlighting forecast days. Tuned for awareness, not official criteria. */
export const WATCH_THRESHOLDS = { heavyRainMm: 25, extremeHeatC: 45, strongWindKmh: 50 };

export function computeWatches(daily: DistrictWeather["daily"]): WeatherWatch[] {
  const out: WeatherWatch[] = [];
  for (const d of daily) {
    if (d.precipitation_mm !== null && d.precipitation_mm >= WATCH_THRESHOLDS.heavyRainMm) {
      out.push({ kind: "heavy_rain", date: d.date, detail: `${d.precipitation_mm.toFixed(0)} mm rain forecast` });
    }
    if (d.temp_max_c !== null && d.temp_max_c >= WATCH_THRESHOLDS.extremeHeatC) {
      out.push({ kind: "extreme_heat", date: d.date, detail: `High of ${d.temp_max_c.toFixed(0)}°C forecast` });
    }
    if (d.wind_max_kmh !== null && d.wind_max_kmh >= WATCH_THRESHOLDS.strongWindKmh) {
      out.push({ kind: "strong_wind", date: d.date, detail: `Wind up to ${d.wind_max_kmh.toFixed(0)} km/h forecast` });
    }
    if (d.weather_code !== null && d.weather_code >= 95) {
      out.push({ kind: "thunderstorm", date: d.date, detail: "Thunderstorms forecast" });
    }
  }
  return out;
}

const CURRENT = [
  "temperature_2m",
  "apparent_temperature",
  "relative_humidity_2m",
  "precipitation",
  "weather_code",
  "wind_speed_10m",
  "wind_gusts_10m",
  "is_day",
];
const DAILY = [
  "weather_code",
  "temperature_2m_max",
  "temperature_2m_min",
  "precipitation_sum",
  "precipitation_probability_max",
  "wind_speed_10m_max",
];

export function buildOpenMeteoUrl(points: DistrictPoint[], env: Record<string, string | undefined> = process.env): string {
  const key = env.OPEN_METEO_API_KEY?.trim();
  const base = key ? "https://customer-api.open-meteo.com/v1/forecast" : "https://api.open-meteo.com/v1/forecast";
  const params = new URLSearchParams({
    latitude: points.map((p) => p.lat.toFixed(4)).join(","),
    longitude: points.map((p) => p.lon.toFixed(4)).join(","),
    current: CURRENT.join(","),
    daily: DAILY.join(","),
    timezone: "Asia/Karachi",
    forecast_days: "3",
    wind_speed_unit: "kmh",
  });
  if (key) params.set("apikey", key);
  return `${base}?${params.toString()}`;
}

type Num = number | null | undefined;
interface OpenMeteoLocation {
  current?: Record<string, Num | string>;
  daily?: Record<string, (Num | string)[]>;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseOpenMeteo(raw: unknown, points: DistrictPoint[]): DistrictWeather[] {
  const list = (Array.isArray(raw) ? raw : [raw]) as OpenMeteoLocation[];
  if (list.length !== points.length) {
    throw new Error(`Open-Meteo returned ${list.length} locations for ${points.length} requested`);
  }
  return points.map((p, i) => {
    const loc = list[i] ?? {};
    const c = loc.current ?? {};
    const d = loc.daily ?? {};
    const dates = (d.time ?? []) as string[];
    const daily = dates.map((date, j) => ({
      date,
      temp_max_c: num(d.temperature_2m_max?.[j]),
      temp_min_c: num(d.temperature_2m_min?.[j]),
      precipitation_mm: num(d.precipitation_sum?.[j]),
      precipitation_probability_pct: num(d.precipitation_probability_max?.[j]),
      wind_max_kmh: num(d.wind_speed_10m_max?.[j]),
      weather_code: num(d.weather_code?.[j]),
    }));
    const code = num(c.weather_code);
    const isDay = num(c.is_day);
    return {
      district: p.name,
      lat: p.lat,
      lon: p.lon,
      observed_at: typeof c.time === "string" ? c.time : "",
      temperature_c: num(c.temperature_2m),
      feels_like_c: num(c.apparent_temperature),
      humidity_pct: num(c.relative_humidity_2m),
      precipitation_mm: num(c.precipitation),
      wind_kmh: num(c.wind_speed_10m),
      wind_gust_kmh: num(c.wind_gusts_10m),
      weather_code: code,
      condition: describeWeatherCode(code),
      is_day: isDay === null ? null : isDay === 1,
      daily,
      watches: computeWatches(daily),
    };
  });
}

export const WEATHER_TTL_MS = 10 * 60_000;

export async function getDistrictWeather(
  points: DistrictPoint[],
  fetchImpl: typeof fetch = fetch
): Promise<LiveResult<WeatherSnapshot>> {
  return cachedFeed("weather:districts", WEATHER_TTL_MS, async () => {
    const raw = await fetchJson(buildOpenMeteoUrl(points), 15_000, fetchImpl);
    return {
      source: "Open-Meteo",
      source_url: "https://open-meteo.com/",
      note: "Model weather for each district's centre point, refreshed every 10 minutes. Watches are computed from the forecast and are not official PMD warnings.",
      districts: parseOpenMeteo(raw, points),
    };
  });
}

/**
 * Round a user's position before it leaves the device's request: ~5 km grid. Weather models
 * are coarser than this anyway, and it keeps precise home locations out of upstream logs and caches.
 */
export function roundForPrivacy(v: number): number {
  return Math.round(v * 20) / 20;
}

/** Live weather for one (rounded) point, e.g. the user's own location. */
export async function getPointWeather(
  lat: number,
  lon: number,
  label: string,
  fetchImpl: typeof fetch = fetch
): Promise<LiveResult<DistrictWeather>> {
  const point: DistrictPoint = { name: label, lat: roundForPrivacy(lat), lon: roundForPrivacy(lon) };
  return cachedFeed(`weather:point:${point.lat},${point.lon}`, WEATHER_TTL_MS, async () => {
    const raw = await fetchJson(buildOpenMeteoUrl([point]), 15_000, fetchImpl);
    return parseOpenMeteo(raw, [point])[0];
  });
}
