import type { IncidentSeverity, IncidentType } from "@/lib/types";

/**
 * Detailed hazard taxonomy used by AI analysis. It is finer-grained than the `IncidentType`
 * values citizens pick and routing rules match on; `toIncidentType` maps one onto the other so
 * routing stays deterministic and existing rules keep working.
 */
export const DISASTER_CATEGORIES = [
  "flood",
  "flash_flood",
  "earthquake",
  "landslide",
  "urban_fire",
  "forest_fire",
  "drought",
  "extreme_heat",
  "severe_storm",
  "heavy_rainfall",
  "road_accident",
  "building_collapse",
  "infrastructure_failure",
  "dam_failure",
  "road_blocked",
  "medical_emergency",
  "missing_person",
  "other_emergency",
] as const;

export type DisasterCategory = (typeof DISASTER_CATEGORIES)[number];

/** Categories for things that are not an emergency at all, or cannot be judged. */
export const NON_INCIDENT_LABELS = ["not_crisis_related", "uncertain"] as const;
export type NonIncidentLabel = (typeof NON_INCIDENT_LABELS)[number];

export const SEVERITY_LEVELS = ["low", "medium", "high", "critical"] as const satisfies readonly IncidentSeverity[];

const TO_INCIDENT_TYPE: Record<DisasterCategory, IncidentType> = {
  flood: "flood",
  flash_flood: "flash_flood",
  earthquake: "earthquake",
  landslide: "landslide",
  urban_fire: "fire",
  forest_fire: "fire",
  drought: "drought",
  extreme_heat: "other",
  severe_storm: "other",
  heavy_rainfall: "heavy_rain",
  road_accident: "road_accident",
  building_collapse: "building_collapse",
  infrastructure_failure: "infrastructure_damage",
  dam_failure: "flash_flood",
  road_blocked: "road_blocked",
  medical_emergency: "medical",
  missing_person: "missing_person",
  other_emergency: "other",
};

export function toIncidentType(category: DisasterCategory): IncidentType {
  return TO_INCIDENT_TYPE[category];
}

/** Categories that are acceptable as a match for what the citizen reported. */
export function categoriesForIncidentType(type: IncidentType): DisasterCategory[] {
  const direct = DISASTER_CATEGORIES.filter((c) => TO_INCIDENT_TYPE[c] === type);
  const related: Partial<Record<IncidentType, DisasterCategory[]>> = {
    flood: ["flash_flood", "heavy_rainfall", "dam_failure"],
    flash_flood: ["flood", "heavy_rainfall"],
    heavy_rain: ["flood", "flash_flood", "severe_storm"],
    road_blocked: ["landslide", "flood", "flash_flood", "infrastructure_failure"],
    infrastructure_damage: ["building_collapse", "dam_failure", "severe_storm", "road_blocked"],
    building_collapse: ["earthquake", "infrastructure_failure"],
    earthquake: ["building_collapse", "landslide"],
    other: [...DISASTER_CATEGORIES],
  };
  return Array.from(new Set([...direct, ...(related[type] ?? [])]));
}

/** Guidance on visual cues per reported type, used in prompts. */
export const VISUAL_CUES: Record<IncidentType, string> = {
  flood: "standing or flowing floodwater, submerged streets, inundated homes or crops, overflowing rivers",
  flash_flood: "fast-moving muddy water, water over roads or bridges, debris-laden flow",
  heavy_rain: "waterlogged roads, overflowing drains, storm damage",
  fire: "visible flames, smoke plumes, charred structures or vegetation",
  earthquake: "collapsed structures, cracked walls or foundations, rubble",
  building_collapse: "collapsed or partially collapsed building, structural rubble",
  road_accident: "vehicle collision, overturned or crashed vehicles",
  landslide: "slope failure, rockfall, mud or debris flow, blocked road below a slope",
  road_blocked: "debris, rocks, water or fallen trees obstructing a road or bridge",
  infrastructure_damage: "damaged bridge, power lines, poles, road surface, canal or public building",
  drought: "severely cracked dry ground, dried reservoir or well, dead crops or livestock",
  medical: "injured person, medical emergency scene, ambulance",
  missing_person: "search or rescue activity",
  other: "any real emergency, hazard, damage or rescue situation",
};
