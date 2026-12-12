/**
 * Recent earthquakes in and around Balochistan from the USGS FDSN event service
 * (https://earthquake.usgs.gov/fdsnws/event/1/). Real catalogue events only.
 */
import { cachedFeed, fetchJson, type LiveResult } from "./cache";

export const QUAKE_BBOX = { minLat: 24.0, maxLat: 32.6, minLon: 60.5, maxLon: 70.9 };

export interface Earthquake {
  id: string;
  magnitude: number | null;
  place: string;
  time: string;
  depth_km: number | null;
  lat: number;
  lon: number;
  url: string | null;
  tsunami: boolean;
}

export interface EarthquakeSnapshot {
  source: string;
  source_url: string;
  window_days: number;
  min_magnitude: number;
  events: Earthquake[];
}

export function buildUsgsUrl(now: Date, days = 30, minMag = 2.5): string {
  const start = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const p = new URLSearchParams({
    format: "geojson",
    starttime: start,
    minlatitude: String(QUAKE_BBOX.minLat),
    maxlatitude: String(QUAKE_BBOX.maxLat),
    minlongitude: String(QUAKE_BBOX.minLon),
    maxlongitude: String(QUAKE_BBOX.maxLon),
    minmagnitude: String(minMag),
    orderby: "time",
    limit: "200",
  });
  return `https://earthquake.usgs.gov/fdsnws/event/1/query?${p.toString()}`;
}

interface UsgsFeature {
  id?: string;
  properties?: { mag?: number | null; place?: string | null; time?: number; url?: string | null; tsunami?: number };
  geometry?: { coordinates?: [number, number, number?] };
}

export function parseUsgs(raw: unknown): Earthquake[] {
  const features = ((raw as { features?: UsgsFeature[] })?.features ?? []) as UsgsFeature[];
  const out: Earthquake[] = [];
  for (const f of features) {
    const c = f.geometry?.coordinates;
    if (!f.id || !c || typeof c[0] !== "number" || typeof c[1] !== "number" || typeof f.properties?.time !== "number") continue;
    out.push({
      id: f.id,
      magnitude: typeof f.properties.mag === "number" ? Math.round(f.properties.mag * 10) / 10 : null,
      place: f.properties.place ?? "Unknown location",
      time: new Date(f.properties.time).toISOString(),
      depth_km: typeof c[2] === "number" ? Math.round(c[2] * 10) / 10 : null,
      lon: c[0],
      lat: c[1],
      url: f.properties.url ?? null,
      tsunami: f.properties.tsunami === 1,
    });
  }
  return out.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
}

export const QUAKE_TTL_MS = 5 * 60_000;

export async function getRecentEarthquakes(fetchImpl: typeof fetch = fetch): Promise<LiveResult<EarthquakeSnapshot>> {
  return cachedFeed("quakes:balochistan", QUAKE_TTL_MS, async () => {
    const raw = await fetchJson(buildUsgsUrl(new Date()), 15_000, fetchImpl);
    return {
      source: "USGS Earthquake Hazards Program",
      source_url: "https://earthquake.usgs.gov/earthquakes/map/",
      window_days: 30,
      min_magnitude: 2.5,
      events: parseUsgs(raw),
    };
  });
}
