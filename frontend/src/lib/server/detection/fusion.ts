import type { IncidentSeverity, IncidentType } from "@/lib/types";
import type { ImageAnalysis } from "./imageAnalysis";
import type { LocationAssessment, NearbyIncident } from "./location";
import { toIncidentType, type DisasterCategory } from "./taxonomy";
import type { TextAnalysis } from "./textAnalysis";

/**
 * How much a statement can be trusted.
 * - confirmed: checked deterministically (e.g. boundary match) or by an administrator.
 * - ai_inferred: produced by a model; must be reviewed before acting on it.
 * - unverified: stated by the reporter and not yet checked.
 * - conflicting: sources disagree.
 */
export type EvidenceStatus = "confirmed" | "ai_inferred" | "unverified" | "conflicting";

export interface EvidenceFact {
  field: string;
  value: string;
  status: EvidenceStatus;
  source: string;
}

export interface FusionInput {
  reportedType: IncidentType;
  reportedSeverity: IncidentSeverity;
  adminVerified?: boolean;
  text: TextAnalysis | null;
  images: ImageAnalysis[];
  location: LocationAssessment;
  /** AI suggestions are only used when their confidence reaches this threshold. */
  confidenceThreshold: number;
  duplicateKm?: number;
  duplicateHours?: number;
}

export interface FusedAssessment {
  suggested_type: IncidentType;
  suggested_category: DisasterCategory | null;
  suggested_severity: IncidentSeverity;
  type_source: "reporter" | "ai";
  severity_source: "reporter" | "ai";
  ai_confidence: number | null;
  facts: EvidenceFact[];
  conflicts: string[];
  possible_duplicates: NearbyIncident[];
  related_incidents: NearbyIncident[];
  crisis_images: number;
  rejected_or_uncertain_images: number;
  requires_human_verification: true;
}

const SEVERITY_RANK: Record<IncidentSeverity, number> = { low: 0, medium: 1, high: 2, critical: 3 };

interface Vote {
  category: DisasterCategory;
  confidence: number;
  source: string;
}

/**
 * Combine reporter input, text analysis, image analyses and validated location into one
 * assessment that keeps every statement labelled with where it came from. Pure function:
 * no model calls, no I/O.
 */
export function fuseEvidence(input: FusionInput): FusedAssessment {
  const facts: EvidenceFact[] = [];
  const conflicts = [...input.location.conflicts];
  const threshold = input.confidenceThreshold;

  facts.push({ field: "category", value: input.reportedType, status: input.adminVerified ? "confirmed" : "unverified", source: "reporter" });
  facts.push({ field: "severity", value: input.reportedSeverity, status: input.adminVerified ? "confirmed" : "unverified", source: "reporter" });
  const { latitude, longitude } = input.location;
  if (latitude !== null && longitude !== null) {
    facts.push({
      field: "coordinates",
      value: `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`,
      status: "unverified",
      source: `reporter (${input.location.coordinates_source})`,
    });
  } else {
    facts.push({ field: "coordinates", value: "LOCATION_PENDING", status: "unverified", source: "no coordinates submitted" });
    for (const name of input.location.text_mentions_known_district) {
      facts.push({ field: "district_mentioned", value: name, status: "unverified", source: "report text (not confirmed by coordinates)" });
    }
  }
  if (input.location.district_name) {
    facts.push({
      field: "district",
      value: input.location.district_name,
      status: input.location.district_method === "boundary_match" ? "confirmed" : "unverified",
      source: input.location.district_method === "boundary_match" ? "boundary match on submitted coordinates" : "reporter selection",
    });
  }

  const votes: Vote[] = [];
  if (input.text?.incident_category) {
    votes.push({ category: input.text.incident_category, confidence: input.text.confidence, source: "text_analysis" });
    facts.push({ field: "category", value: input.text.incident_category, status: "ai_inferred", source: `text analysis (${input.text.model})` });
  }
  const crisisImages = input.images.filter((i) => i.is_crisis_related && i.incident_category);
  for (const img of crisisImages) {
    votes.push({ category: img.incident_category as DisasterCategory, confidence: img.confidence, source: "image_analysis" });
    facts.push({ field: "category", value: img.incident_category as string, status: "ai_inferred", source: `image analysis (${img.model})` });
    for (const hazard of img.visible_hazards) {
      facts.push({ field: "visible_hazard", value: hazard, status: "ai_inferred", source: `image analysis (${img.model})` });
    }
  }
  if (input.text?.people_in_danger.mentioned) {
    facts.push({
      field: "people_in_danger",
      value: input.text.people_in_danger.estimated_count != null ? String(input.text.people_in_danger.estimated_count) : "mentioned, count not stated",
      status: "ai_inferred",
      source: "text analysis of reporter description",
    });
  }

  // Category: strongest AI type above threshold, by summed confidence per mapped incident type.
  const confident = votes.filter((v) => v.confidence >= threshold);
  const byType = new Map<IncidentType, { score: number; best: Vote }>();
  for (const v of confident) {
    const t = toIncidentType(v.category);
    const entry = byType.get(t);
    if (!entry) byType.set(t, { score: v.confidence, best: v });
    else {
      entry.score += v.confidence;
      if (v.confidence > entry.best.confidence) entry.best = v;
    }
  }
  const ranked = Array.from(byType.entries()).sort((a, b) => b[1].score - a[1].score);
  let suggestedType = input.reportedType;
  let suggestedCategory: DisasterCategory | null = null;
  let typeSource: FusedAssessment["type_source"] = "reporter";
  let aiConfidence: number | null = votes.length ? Math.max(...votes.map((v) => v.confidence)) : null;

  if (ranked.length > 1) {
    conflicts.push(`AI sources disagree on the incident type (${ranked.map(([t]) => t).join(" vs ")}).`);
  }
  if (ranked.length) {
    const [topType, top] = ranked[0];
    suggestedCategory = top.best.category;
    aiConfidence = top.best.confidence;
    if (topType !== input.reportedType && input.reportedType !== "other") {
      conflicts.push(`Reporter chose "${input.reportedType}", AI analysis suggests "${topType}".`);
    }
    if (ranked.length === 1) {
      suggestedType = topType;
      typeSource = "ai";
    }
  }

  // Severity: AI estimate only when confident; never lowered below what the reporter said
  // without a human, because under-triage is the costlier error.
  const aiSeverities: IncidentSeverity[] = [];
  if (input.text && input.text.urgency !== "unknown" && input.text.confidence >= threshold) aiSeverities.push(input.text.urgency);
  for (const img of crisisImages) {
    if (img.severity_estimate && img.confidence >= threshold) aiSeverities.push(img.severity_estimate);
  }
  let suggestedSeverity = input.reportedSeverity;
  let severitySource: FusedAssessment["severity_source"] = "reporter";
  if (aiSeverities.length) {
    const aiMax = aiSeverities.reduce((a, b) => (SEVERITY_RANK[b] > SEVERITY_RANK[a] ? b : a));
    if (SEVERITY_RANK[aiMax] > SEVERITY_RANK[input.reportedSeverity]) {
      suggestedSeverity = aiMax;
      severitySource = "ai";
    } else if (SEVERITY_RANK[aiMax] < SEVERITY_RANK[input.reportedSeverity]) {
      conflicts.push(`AI estimates severity "${aiMax}", lower than the reported "${input.reportedSeverity}"; keeping the reported value for review.`);
    }
  }

  const nonCrisis = input.images.length - crisisImages.length;
  if (input.images.length && !crisisImages.length) {
    conflicts.push("None of the attached photos shows visible crisis evidence.");
  }

  const dupKm = input.duplicateKm ?? 1;
  const dupHours = input.duplicateHours ?? 24;
  const possibleDuplicates = input.location.nearby.filter(
    (n) => n.distance_km <= dupKm && n.hours_apart <= dupHours && (n.type === suggestedType || n.type === input.reportedType)
  );
  const duplicateIds = new Set(possibleDuplicates.map((d) => d.id));
  const related = input.location.nearby.filter((n) => !duplicateIds.has(n.id));

  for (const c of conflicts) facts.push({ field: "conflict", value: c, status: "conflicting", source: "evidence fusion" });

  return {
    suggested_type: suggestedType,
    suggested_category: suggestedCategory,
    suggested_severity: suggestedSeverity,
    type_source: typeSource,
    severity_source: severitySource,
    ai_confidence: aiConfidence,
    facts,
    conflicts,
    possible_duplicates: possibleDuplicates,
    related_incidents: related,
    crisis_images: crisisImages.length,
    rejected_or_uncertain_images: nonCrisis,
    requires_human_verification: true,
  };
}
