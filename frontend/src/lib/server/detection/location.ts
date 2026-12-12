import type { IncidentStatus, IncidentType } from "@/lib/types";
import { inBalochistan, kmBetween, pointInGeometry } from "../geo";

export interface DistrictShape {
  id: number;
  name: string;
  geometry: GeoJSON.Geometry | null;
}

export interface NearbyCandidate {
  id: number;
  code: string;
  type: IncidentType;
  status: IncidentStatus;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
}

export interface LocationInput {
  /** Null when the reporter gave no coordinates. Nothing is guessed in that case. */
  latitude: number | null;
  longitude: number | null;
  accuracyM?: number | null;
  /** How the coordinates were obtained on the device. */
  source?: string | null;
  /** District the citizen picked manually, if any. */
  selectedDistrictId?: number | null;
  /** Place names extracted from the report text by AI. */
  textLocationReferences?: string[];
}

export interface NearbyIncident {
  id: number;
  code: string;
  type: IncidentType;
  status: IncidentStatus;
  distance_km: number;
  hours_apart: number;
}

export interface LocationAssessment {
  latitude: number | null;
  longitude: number | null;
  /** True when no coordinates were submitted: LOCATION_PENDING until someone supplies them. */
  location_pending: boolean;
  coordinates_source: string;
  accuracy_m: number | null;
  inside_balochistan: boolean;
  district_id: number | null;
  district_name: string | null;
  /** `boundary_match` = point-in-polygon on stored boundaries; never an AI guess. */
  district_method: "boundary_match" | "user_selected" | "none";
  text_mentions_known_district: string[];
  conflicts: string[];
  nearby: NearbyIncident[];
}

export function normalizePlaceName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\bdistrict\b/g, "")
    .replace(/[^a-z0-9؀-ۿ]+/g, "");
}

/**
 * Resolve where a report is, using only validated geography. Coordinates and stored district
 * boundaries decide the district. AI-extracted place names are compared against that result
 * and reported as conflicts; they never override it.
 */
export function assessLocation(
  input: LocationInput,
  districts: DistrictShape[],
  candidates: NearbyCandidate[] = [],
  opts: { nearbyKm?: number; windowHours?: number; reportTime?: Date } = {}
): LocationAssessment {
  const nearbyKm = opts.nearbyKm ?? 10;
  const windowHours = opts.windowHours ?? 72;
  const reportTime = opts.reportTime ?? new Date();
  const conflicts: string[] = [];

  const lat = input.latitude;
  const lon = input.longitude;
  const pending = lat === null || lon === null;
  const inside = !pending && inBalochistan(lat, lon);
  let districtId: number | null = null;
  let districtName: string | null = null;
  let method: LocationAssessment["district_method"] = "none";

  if (pending) {
    // No coordinates: leave the district unresolved rather than guessing from text.
  } else if (inside) {
    const hit = districts.find((d) => d.geometry && pointInGeometry(lat, lon, d.geometry));
    if (hit) {
      districtId = hit.id;
      districtName = hit.name;
      method = "boundary_match";
    }
  } else {
    conflicts.push("Coordinates fall outside Balochistan's bounding area.");
  }

  if (input.selectedDistrictId != null) {
    const selected = districts.find((d) => d.id === input.selectedDistrictId);
    if (method === "none" && selected) {
      districtId = selected.id;
      districtName = selected.name;
      method = "user_selected";
    } else if (selected && districtId !== null && selected.id !== districtId) {
      conflicts.push(`Reporter selected ${selected.name}, but the coordinates fall in ${districtName}.`);
    }
  }

  const byNormalizedName = new Map(districts.map((d) => [normalizePlaceName(d.name), d]));
  const mentioned: string[] = [];
  for (const ref of input.textLocationReferences ?? []) {
    const match = byNormalizedName.get(normalizePlaceName(ref));
    if (!match) continue;
    mentioned.push(match.name);
    if (districtId !== null && match.id !== districtId) {
      conflicts.push(`Report text mentions ${match.name}, but the coordinates fall in ${districtName}.`);
    }
  }

  const nearby: NearbyIncident[] = [];
  for (const c of candidates) {
    if (pending || c.latitude === null || c.longitude === null) continue;
    const km = kmBetween(lat, lon, c.latitude, c.longitude);
    const hours = Math.abs(reportTime.getTime() - new Date(c.created_at).getTime()) / 3_600_000;
    if (km <= nearbyKm && hours <= windowHours) {
      nearby.push({
        id: c.id,
        code: c.code,
        type: c.type,
        status: c.status,
        distance_km: Math.round(km * 100) / 100,
        hours_apart: Math.round(hours * 10) / 10,
      });
    }
  }
  nearby.sort((a, b) => a.distance_km - b.distance_km);

  return {
    latitude: lat,
    longitude: lon,
    location_pending: pending,
    coordinates_source: input.source || "unspecified",
    accuracy_m: input.accuracyM ?? null,
    inside_balochistan: inside,
    district_id: districtId,
    district_name: districtName,
    district_method: method,
    text_mentions_known_district: Array.from(new Set(mentioned)),
    conflicts,
    nearby: nearby.slice(0, 20),
  };
}
