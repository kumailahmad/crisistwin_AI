import crypto from "crypto";
import { overridesFromAiConfig } from "./ai";
import { analyzeImage, relevanceToEvidenceClassification, type ImageAnalysis } from "./detection";
import { getEvidenceLimits, type ImageInspectionResult } from "./imageSecurity";
import {
  getIntelligenceEngine,
  parseModelOverride,
  redactSecrets,
  type EngineOverrides,
  type IntelligenceEngine,
} from "./intelligence";
import { requireSecretKey } from "./secrets";
import type {
  AiConfig,
  EvidenceClassification,
  EvidenceVerificationResult,
  ImageAnalysisSummary,
  IncidentType,
} from "@/lib/types";

const ALLOWED_CLASSIFICATIONS = new Set<EvidenceClassification>([
  "VALID_CRISIS_EVIDENCE",
  "PERSONAL_SELFIE",
  "PORTRAIT_OR_PERSONAL_PHOTO",
  "UNRELATED_IMAGE",
  "SCREENSHOT_OR_MEME",
  "UNCLEAR_OR_UNVERIFIABLE",
]);

export const USER_MSG_REJECT_SELFIE = "Selfies and personal photographs are not accepted.";
export const USER_MSG_REJECT_UNRELATED = "This image does not appear to show crisis-related evidence.";
export const USER_MSG_UNCLEAR = "Please upload a clear photo of the reported emergency.";
export const USER_MSG_AI_UNAVAILABLE =
  "Automatic image check is temporarily unavailable. This photo will be held for manual administrator review.";

export interface EvidenceDecisionInput {
  classification: EvidenceClassification;
  confidence: number;
  matches_category: boolean;
  contains_person: boolean;
  ai_available: boolean;
  reason?: string;
  minConfidence?: number;
}

/**
 * Deterministic upload decision engine.
 * - Never auto-rejects solely because a person appears in the photo.
 * - Never silently marks an uncertain or AI-unavailable photo as verified.
 */
export function decideEvidenceOutcome(input: EvidenceDecisionInput): {
  status: EvidenceVerificationResult["status"];
  classification: EvidenceClassification;
  user_message: string;
  reason: string;
} {
  const minConf = input.minConfidence ?? getEvidenceLimits().minConfidence;
  const conf = Number.isFinite(input.confidence) ? Math.max(0, Math.min(1, input.confidence)) : 0;

  if (!input.ai_available) {
    return {
      status: "pending_review",
      classification: "UNCLEAR_OR_UNVERIFIABLE",
      user_message: USER_MSG_AI_UNAVAILABLE,
      reason: input.reason?.trim() || "Vision verification service unavailable; queued for administrator review.",
    };
  }

  if (input.classification === "PERSONAL_SELFIE" || input.classification === "PORTRAIT_OR_PERSONAL_PHOTO") {
    return {
      status: "rejected",
      classification: input.classification,
      user_message: USER_MSG_REJECT_SELFIE,
      reason: input.reason?.trim() || "Detected selfie or ordinary personal portrait with no crisis context.",
    };
  }

  if (input.classification === "UNRELATED_IMAGE" || input.classification === "SCREENSHOT_OR_MEME") {
    return {
      status: "rejected",
      classification: input.classification,
      user_message: USER_MSG_REJECT_UNRELATED,
      reason: input.reason?.trim() || "Image does not depict emergency or crisis evidence.",
    };
  }

  if (input.classification === "UNCLEAR_OR_UNVERIFIABLE") {
    return {
      status: "requires_admin_review",
      classification: "UNCLEAR_OR_UNVERIFIABLE",
      user_message: USER_MSG_UNCLEAR,
      reason: input.reason?.trim() || "Image is too blurry, dark, or ambiguous to confirm automatically.",
    };
  }

  // VALID_CRISIS_EVIDENCE: person presence is permitted when emergency/crisis context is visible
  if (input.matches_category && conf >= minConf) {
    return {
      status: "verified",
      classification: "VALID_CRISIS_EVIDENCE",
      user_message: "Photo accepted as possible crisis evidence. The report will still be reviewed.",
      reason: input.reason?.trim() || "Visual crisis evidence matches the reported emergency category.",
    };
  }

  return {
    status: "requires_admin_review",
    classification: "VALID_CRISIS_EVIDENCE",
    user_message: input.matches_category
      ? USER_MSG_UNCLEAR
      : "Image needs administrator review to confirm it matches the selected emergency type.",
    reason:
      input.reason?.trim() ||
      (input.matches_category
        ? "Confidence below automatic acceptance threshold; flagged for administrator review."
        : "Crisis cues detected, but category match requires administrator confirmation."),
  };
}

function secretKey(): string {
  return requireSecretKey();
}

interface TokenClaims {
  sha256: string;
  incidentType: string;
  status: EvidenceVerificationResult["status"];
  classification: EvidenceClassification;
  confidence: number;
  matches_category: boolean;
  contains_person: boolean;
  reason: string;
  ai_available: boolean;
  provider: string | null;
  model: string | null;
  exp: number;
}

export function signEvidenceToken(claims: Omit<TokenClaims, "exp">, ttlSeconds = 1800): string {
  const payload = Buffer.from(
    JSON.stringify({
      ...claims,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", secretKey()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyEvidenceToken(
  token: string,
  expectedSha256: string,
  expectedIncidentType: string
): TokenClaims | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expectedSig = crypto.createHmac("sha256", secretKey()).update(payload).digest();
    const actualSig = Buffer.from(sig, "base64url");
    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) return null;
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as TokenClaims;
    if (!parsed || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    if (parsed.sha256 !== expectedSha256 || parsed.incidentType !== expectedIncidentType) return null;
    if (!ALLOWED_CLASSIFICATIONS.has(parsed.classification)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function evidenceOverrides(aiConfig?: AiConfig, visionModel?: string): EngineOverrides | undefined {
  const base = overridesFromAiConfig(aiConfig) ?? {};
  const vision = parseModelOverride(visionModel);
  return vision ? { ...base, visionModels: { [vision.provider]: vision.model } } : base;
}

const IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/webp"] as const);

function toSummary(a: ImageAnalysis): ImageAnalysisSummary {
  return {
    is_crisis_related: a.is_crisis_related,
    incident_category: a.incident_category,
    detected_objects: a.detected_objects,
    visible_hazards: a.visible_hazards,
    severity_estimate: a.severity_estimate,
    confidence: a.confidence,
    description: a.description,
    recommended_actions: a.recommended_actions,
    requires_human_verification: true,
  };
}

/**
 * Check a sanitised evidence photo with a vision-capable model and apply the deterministic
 * decision rules. Safe failure: if no vision model is configured, every provider fails, or the
 * output is invalid, the photo is marked `pending_review` and is never auto-accepted.
 */
export async function verifyCrisisEvidenceImage(params: {
  buffer: Buffer;
  inspection: ImageInspectionResult;
  sha256: string;
  incidentType: IncidentType;
  description?: string;
  aiConfig?: AiConfig;
  /** Admin vision override in `provider:model` form (Agent Settings); legacy bare names are ignored. */
  visionModel?: string;
  /** Injected in tests; defaults to the shared engine. */
  engine?: IntelligenceEngine;
}): Promise<EvidenceVerificationResult> {
  const { buffer, inspection, sha256, incidentType, description } = params;
  const { minConfidence } = getEvidenceLimits();
  const mimeType = inspection.contentType as "image/jpeg" | "image/png" | "image/webp";

  let analysis: ImageAnalysis | null = null;
  let failureReason = "";
  if (!IMAGE_MIME.has(mimeType)) {
    failureReason = "Unsupported image type for analysis.";
  } else {
    try {
      analysis = await analyzeImage(
        { base64: buffer.toString("base64"), mimeType, reportedType: incidentType, reporterDescription: description },
        { engine: params.engine ?? getIntelligenceEngine(), overrides: evidenceOverrides(params.aiConfig, params.visionModel) }
      );
    } catch (err) {
      failureReason = redactSecrets(err instanceof Error ? err.message : "Vision analysis failed").slice(0, 240);
    }
  }

  const aiAvailable = analysis !== null;
  const classification: EvidenceClassification = analysis
    ? relevanceToEvidenceClassification(analysis.relevance)
    : "UNCLEAR_OR_UNVERIFIABLE";
  const confidence = analysis?.confidence ?? 0;
  const matchesCategory = analysis?.matches_reported_category ?? false;
  const containsPerson = analysis?.contains_person ?? false;

  const decision = decideEvidenceOutcome({
    classification,
    confidence,
    matches_category: matchesCategory,
    contains_person: containsPerson,
    ai_available: aiAvailable,
    reason: analysis ? analysis.description.slice(0, 260) : failureReason,
    minConfidence,
  });

  const provider = analysis?.provider ?? null;
  const model = analysis?.model ?? null;
  const evidence_token = signEvidenceToken({
    sha256,
    incidentType,
    status: decision.status,
    classification: decision.classification,
    confidence,
    matches_category: matchesCategory,
    contains_person: containsPerson,
    reason: decision.reason,
    ai_available: aiAvailable,
    provider,
    model,
  });

  return {
    status: decision.status,
    classification: decision.classification,
    confidence,
    matches_category: matchesCategory,
    contains_person: containsPerson,
    user_message: decision.user_message,
    reason: decision.reason,
    provider,
    model,
    ai_available: aiAvailable,
    detected_format: inspection.format,
    width: inspection.width,
    height: inspection.height,
    size: buffer.length,
    sha256,
    exif_stripped: true,
    had_exif: inspection.hadExif,
    evidence_token,
    ai_analysis: analysis ? toSummary(analysis) : null,
  };
}
