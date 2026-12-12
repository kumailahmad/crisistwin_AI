import type { NextResponse } from "next/server";
import { STATIC_DISTRICTS } from "@/lib/data/districtsStatic";
import { getRecentEarthquakes } from "./live/earthquakes";
import { getDistrictWeather, getPointWeather, roundForPrivacy, type DistrictPoint } from "./live/weather";
import { inBalochistan, pointInGeometry } from "./geo";
import { noStoreJson } from "./responseCache";
import type { Store } from "./store";

export const DISTRICT_POINTS: DistrictPoint[] = STATIC_DISTRICTS.map((d) => ({
  name: d.name,
  lon: d.centroid[0],
  lat: d.centroid[1],
}));

function liveJson(body: unknown, maxAgeS: number): NextResponse {
  const res = noStoreJson(body);
  // Same data for everyone: let the CDN share it briefly so traffic does not multiply upstream calls.
  res.headers.set("Cache-Control", `public, max-age=60, s-maxage=${maxAgeS}, stale-while-revalidate=${maxAgeS * 2}`);
  return res;
}

function unavailable(source: string, e: unknown): NextResponse {
  const detail = e instanceof Error ? e.message : String(e);
  return noStoreJson({ detail: `${source} is not reachable right now (${detail}). No data is shown instead of guessing.` }, { status: 503 });
}

/**
 * Public live data (no personal information):
 *   GET live/weather       district weather from Open-Meteo
 *   GET live/earthquakes   recent USGS earthquakes in and around Balochistan
 *   GET live/overview      platform counts (published alerts, verified reports, verified resources)
 *   GET live/here?lat&lon  weather for the caller's own location (rounded to ~5 km, never stored)
 */
export async function handleLiveRoutes(params: {
  segs: string[];
  method: string;
  store: Store;
  query?: URLSearchParams;
}): Promise<NextResponse | null> {
  const { segs, method, store, query } = params;
  if (segs[0] !== "live" || method !== "GET") return null;
  const route = segs.join("/");

  if (route === "live/weather") {
    try {
      return liveJson(await getDistrictWeather(DISTRICT_POINTS), 300);
    } catch (e) {
      return unavailable("Open-Meteo", e);
    }
  }

  if (route === "live/here") {
    const lat = Number(query?.get("lat"));
    const lon = Number(query?.get("lon"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return noStoreJson({ detail: "lat and lon are required." }, { status: 422 });
    }
    const rLat = roundForPrivacy(lat);
    const rLon = roundForPrivacy(lon);
    let district: { id: number; name: string } | null = null;
    for (const b of store.boundaries.values()) {
      if (pointInGeometry(lat, lon, b.geometry)) {
        const d = store.districts.find((x) => x.id === b.district_id);
        district = { id: b.district_id, name: d?.name ?? STATIC_DISTRICTS.find((x) => x.id === b.district_id)?.name ?? "" };
        break;
      }
    }
    const inside = Boolean(district) || inBalochistan(lat, lon);
    try {
      const weather = await getPointWeather(lat, lon, district?.name ?? "Your area");
      const res = noStoreJson({
        ...weather,
        place: {
          lat: rLat,
          lon: rLon,
          district_id: district?.id ?? null,
          district: district?.name ?? null,
          in_balochistan: inside,
          precision_note: "Location rounded to about 5 km before use. It is not stored.",
        },
        source: "Open-Meteo",
        source_url: "https://open-meteo.com/",
      });
      res.headers.set("Cache-Control", "private, max-age=120");
      return res;
    } catch (e) {
      return unavailable("Open-Meteo", e);
    }
  }

  if (route === "live/earthquakes") {
    try {
      return liveJson(await getRecentEarthquakes(), 180);
    } catch (e) {
      return unavailable("USGS", e);
    }
  }

  if (route === "live/overview") {
    const now = Date.now();
    const activeAlerts = store.alerts.filter(
      (a) => a.status === "published" && (!a.expires_at || Date.parse(a.expires_at) > now)
    );
    const verified = store.incidents.filter((i) => ["verified", "response_assigned", "resolved"].includes(i.status));
    const day = 86_400_000;
    return liveJson(
      {
        generated_at: new Date().toISOString(),
        active_alerts: activeAlerts.length,
        alert_district_ids: Array.from(new Set(activeAlerts.flatMap((a) => a.district_ids))),
        verified_reports_7d: verified.filter((i) => now - Date.parse(i.created_at) < 7 * day).length,
        open_responses: store.incidents.filter((i) => i.status === "response_assigned").length,
        verified_resources: store.resources.filter((r) => r.verified).length,
        districts: STATIC_DISTRICTS.length,
      },
      60
    );
  }

  return null;
}
