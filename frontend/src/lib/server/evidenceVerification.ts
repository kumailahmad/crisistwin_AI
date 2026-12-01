import crypto from "crypto";
import { resolveProvider } from "./ai";
import { getEvidenceLimits, type ImageInspectionResult } from "./imageSecurity";
import type {
  AiConfig,
  EvidenceClassification,
  EvidenceVerificationResult,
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

const CATEGORY_GUIDANCE: Record<string, string> = {
  flood: "visible floodwater, submerged streets, inundated homes/crops, overflowing rivers, or water damage",
  flash_flood: "rapid water flow, inundated roads/bridges, mud/water surge, or flood damage",
  heavy_rain: "heavy storm flooding, waterlogged roads, storm damage, or overflowing drains",
  fire: "visible flames, active fire, smoke plumes, charred structures, or fire damage",
  earthquake: "collapsed structures, cracked walls/foundations, rubble, or structural earthquake damage",
  building_collapse: "collapsed or partially collapsed building, structural rubble, or damaged roof/walls",
  road_accident: "visible vehicle collision, crashed/overturned vehicles, or road traffic accident damage",
  landslide: "visible slope failure, rockfall, mudslide debris, or landslide-blocked roads",
  road_blocked: "debris, floodwater, fallen trees/rocks, or damage obstructing a road or bridge",
  infrastructure_damage: "damaged bridges, power lines, roads, canals, culverts, or public buildings",
  drought: "severely parched land, dried reservoirs/wells, or acute water scarcity conditions",
  medical: "medical emergency scene, injured person needing assistance, ambulance/clinic emergency",
  missing_person: "search/rescue operation or emergency scene context",
  other: "clear real-world emergency, disaster damage, hazard, or rescue situation",
};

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
      user_message: "Verified crisis evidence.",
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
  return process.env.SECRET_KEY || "dev-only-change-me";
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

function buildVisionPrompt(incidentType: IncidentType, description?: string): string {
  const expected = CATEGORY_GUIDANCE[incidentType] || CATEGORY_GUIDANCE.other;
  const safeDesc = (description || "").trim().slice(0, 300);
  return [
    `You are the CrisisTwin AI Strict Evidence Image Verifier for Balochistan disaster reporting.`,
    `Selected crisis category: "${incidentType}" (expected visual cues: ${expected}).`,
    safeDesc ? `Reporter context: "${safeDesc}"` : "",
    ``,
    `Classify the uploaded photo into EXACTLY ONE category:`,
    `- VALID_CRISIS_EVIDENCE: Real photo documenting a disaster, hazard, emergency damage, or people affected by an emergency.`,
    `- PERSONAL_SELFIE: Front-camera selfie or close-up self-portrait with no emergency scene.`,
    `- PORTRAIT_OR_PERSONAL_PHOTO: Family portrait, posed person/group photo, social/casual personal photo without emergency context.`,
    `- UNRELATED_IMAGE: Food, animals/pets, indoor furniture, random scenic landscape/sky without crisis damage, objects, or unrelated photos.`,
    `- SCREENSHOT_OR_MEME: Phone/app screenshot, text graphic, cartoon, meme, or social media image.`,
    `- UNCLEAR_OR_UNVERIFIABLE: Extremely blurry, pitch dark, obstructed, or ambiguous image where crisis evidence cannot be confirmed.`,
    ``,
    `CRITICAL RULES:`,
    `1. A person appearing in an image MUST NOT automatically cause rejection. Injured people, evacuees, people stranded in floodwater, or responders at an emergency scene ARE VALID_CRISIS_EVIDENCE.`,
    `2. A scenic landscape (trees, hills, clear river, sunny road) with NO visible flood/fire/landslide/damage must be UNRELATED_IMAGE.`,
    `3. Set matches_category=true ONLY if the image visually supports "${incidentType}" (or a closely related emergency hazard).`,
    ``,
    `Respond ONLY with valid JSON:`,
    `{"classification":"VALID_CRISIS_EVIDENCE|PERSONAL_SELFIE|PORTRAIT_OR_PERSONAL_PHOTO|UNRELATED_IMAGE|SCREENSHOT_OR_MEME|UNCLEAR_OR_UNVERIFIABLE","confidence":0.0,"matches_category":true,"contains_person":false,"reason":"One short factual sentence"}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function parseJsonSafe(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callGroqVisionClassifier(
  imageDataUrl: string,
  prompt: string,
  model: string,
  groqKey: string
): Promise<{ rawText: string; model: string }> {
  const candidates = [model, "meta-llama/llama-4-scout-17b-16e-instruct", "meta-llama/llama-4-maverick-17b-128e-instruct"].filter(
    (m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx
  );

  let lastErr: Error | null = null;
  for (const targetModel of candidates) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 18_000);
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({
          model: targetModel,
          temperature: 0.1,
          max_tokens: 220,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: prompt },
                { type: "image_url", image_url: { url: imageDataUrl } },
              ],
            },
          ],
        }),
        signal: ctl.signal,
      });
      if (!res.ok) {
        lastErr = new Error(`Groq vision HTTP ${res.status}`);
        if (res.status === 400 || res.status === 404) continue;
        throw lastErr;
      }
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const text = (data.choices?.[0]?.message?.content ?? "").trim();
      if (!text) throw new Error("Groq vision returned empty response");
      return { rawText: text, model: targetModel };
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error("Groq vision failed");
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error("Groq vision unavailable");
}

async function callGeminiVisionClassifier(
  base64Data: string,
  mimeType: string,
  prompt: string,
  geminiKey: string,
  configuredModel?: string
): Promise<{ rawText: string; model: string }> {
  const model = configuredModel?.startsWith("gemini-")
    ? configuredModel
    : process.env.GEMINI_MODEL || "gemini-2.0-flash";
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 18_000);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiKey,
        },
        body: JSON.stringify({
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 220,
            responseMimeType: "application/json",
          },
          contents: [
            {
              role: "user",
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mimeType, data: base64Data } },
              ],
            },
          ],
        }),
        signal: ctl.signal,
      }
    );
    if (!res.ok) throw new Error(`Gemini vision HTTP ${res.status}`);
    const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = (json.candidates?.[0]?.content?.parts?.[0]?.text ?? "").trim();
    if (!text) throw new Error("Gemini vision returned empty response");
    return { rawText: text, model };
  } finally {
    clearTimeout(timer);
  }
}

export interface VisionModelOverride {
  classify: (params: {
    base64: string;
    contentType: string;
    prompt: string;
  }) => Promise<{ rawText: string; provider: string; model: string }>;
}

/**
 * Verify a sanitized crisis evidence image on the server using the configured Vision AI provider.
 * Safe failure mode: if AI is unavailable or returns invalid output, marks photo as `pending_review`
 * and never silently marks it verified.
 */
export async function verifyCrisisEvidenceImage(params: {
  buffer: Buffer;
  inspection: ImageInspectionResult;
  sha256: string;
  incidentType: IncidentType;
  description?: string;
  visionModel?: string;
  aiConfig?: AiConfig;
  visionOverride?: VisionModelOverride;
}): Promise<EvidenceVerificationResult> {
  const { buffer, inspection, sha256, incidentType, description } = params;
  const { minConfidence } = getEvidenceLimits();
  const prompt = buildVisionPrompt(incidentType, description);
  const b64 = buffer.toString("base64");
  const dataUrl = `data:${inspection.contentType};base64,${b64}`;

  let rawText = "";
  let usedProvider: string | null = null;
  let usedModel: string | null = null;
  let aiAvailable = false;

  try {
    if (params.visionOverride) {
      const out = await params.visionOverride.classify({
        base64: b64,
        contentType: inspection.contentType,
        prompt,
      });
      rawText = out.rawText;
      usedProvider = out.provider;
      usedModel = out.model;
      aiAvailable = true;
    } else {
      const groqKey = process.env.GROQ_API_KEY?.trim();
      const geminiKey = process.env.GEMINI_API_KEY?.trim();
      const pref = resolveProvider(params.aiConfig);

      if (pref === "groq" && groqKey) {
        try {
          const out = await callGroqVisionClassifier(
            dataUrl,
            prompt,
            params.visionModel || process.env.GROQ_VISION_MODEL || "meta-llama/llama-4-scout-17b-16e-instruct",
            groqKey
          );
          rawText = out.rawText;
          usedProvider = "groq";
          usedModel = out.model;
          aiAvailable = true;
        } catch (groqErr) {
          const allowFallback = (params.aiConfig?.provider_preference ?? "auto") === "auto";
          if (allowFallback && geminiKey) {
            const out = await callGeminiVisionClassifier(b64, inspection.contentType, prompt, geminiKey, params.aiConfig?.model);
            rawText = out.rawText;
            usedProvider = "gemini";
            usedModel = out.model;
            aiAvailable = true;
          } else {
            throw groqErr;
          }
        }
      } else if (pref === "gemini" && geminiKey) {
        const out = await callGeminiVisionClassifier(b64, inspection.contentType, prompt, geminiKey, params.aiConfig?.model);
        rawText = out.rawText;
        usedProvider = "gemini";
        usedModel = out.model;
        aiAvailable = true;
      } else if (groqKey) {
        const out = await callGroqVisionClassifier(
          dataUrl,
          prompt,
          params.visionModel || "meta-llama/llama-4-scout-17b-16e-instruct",
          groqKey
        );
        rawText = out.rawText;
        usedProvider = "groq";
        usedModel = out.model;
        aiAvailable = true;
      }
    }
  } catch {
    aiAvailable = false;
  }

  let parsed: Record<string, unknown> | null = aiAvailable ? parseJsonSafe(rawText) : null;
  if (aiAvailable && !parsed) {
    aiAvailable = false;
  }

  const rawClass = String(parsed?.classification ?? "").toUpperCase().trim() as EvidenceClassification;
  const classification: EvidenceClassification = ALLOWED_CLASSIFICATIONS.has(rawClass)
    ? rawClass
    : "UNCLEAR_OR_UNVERIFIABLE";
  const confidence =
    typeof parsed?.confidence === "number" && Number.isFinite(parsed.confidence)
      ? Math.max(0, Math.min(1, Math.round(parsed.confidence * 100) / 100))
      : 0;
  const matchesCategory = parsed?.matches_category === true;
  const containsPerson = parsed?.contains_person === true;
  const reason = typeof parsed?.reason === "string" ? parsed.reason.slice(0, 260) : "";

  const decision = decideEvidenceOutcome({
    classification,
    confidence,
    matches_category: matchesCategory,
    contains_person: containsPerson,
    ai_available: aiAvailable,
    reason,
    minConfidence,
  });

  const evidence_token = signEvidenceToken({
    sha256,
    incidentType,
    status: decision.status,
    classification: decision.classification,
    confidence: aiAvailable ? confidence : 0,
    matches_category: aiAvailable ? matchesCategory : false,
    contains_person: aiAvailable ? containsPerson : false,
    reason: decision.reason,
    ai_available: aiAvailable,
    provider: usedProvider,
    model: usedModel,
  });

  return {
    status: decision.status,
    classification: decision.classification,
    confidence: aiAvailable ? confidence : 0,
    matches_category: aiAvailable ? matchesCategory : false,
    contains_person: aiAvailable ? containsPerson : false,
    user_message: decision.user_message,
    reason: decision.reason,
    provider: usedProvider,
    model: usedModel,
    ai_available: aiAvailable,
    detected_format: inspection.format,
    width: inspection.width,
    height: inspection.height,
    size: buffer.length,
    sha256,
    exif_stripped: true,
    had_exif: inspection.hadExif,
    evidence_token,
  };
}
