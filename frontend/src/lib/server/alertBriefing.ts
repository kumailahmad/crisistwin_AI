/**
 * AI safety briefing for the Alerts page.
 *
 * The model only rewrites facts we hand it: published official alerts, forecast-based weather
 * watches (Open-Meteo) and recent USGS earthquakes. Every fact carries an id; the model must cite
 * the ids it used, and unknown ids are dropped. When there are no facts, no AI call is made. When
 * the AI is unavailable the caller gets an error, never an invented summary.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { AlertItem } from "@/lib/types";
import type { Earthquake } from "./live/earthquakes";
import type { DistrictWeather } from "./live/weather";
import { kmBetween } from "./geo";
import type { IntelligenceEngine } from "./intelligence/engine";
import type { EngineOverrides } from "./intelligence/config";

export interface BriefingFact {
  id: string;
  kind: "official_alert" | "forecast_watch" | "earthquake";
  text: string;
}

export interface BriefingScope {
  districtId: number | null;
  districtName: string | null;
  centroid: { lat: number; lon: number } | null;
}

export function buildBriefingFacts(params: {
  alerts: AlertItem[];
  weather: DistrictWeather[] | null;
  quakes: Earthquake[] | null;
  scope: BriefingScope;
  now?: number;
}): BriefingFact[] {
  const { scope } = params;
  const now = params.now ?? Date.now();
  const facts: BriefingFact[] = [];

  const active = params.alerts
    .filter((a) => a.status === "published" && (!a.expires_at || Date.parse(a.expires_at) > now))
    .filter((a) => scope.districtId === null || a.district_ids.length === 0 || a.district_ids.includes(scope.districtId))
    .slice(0, 8);
  active.forEach((a, i) => {
    const where = (a.district_names ?? []).join(", ") || "Balochistan";
    facts.push({
      id: `A${i + 1}`,
      kind: "official_alert",
      text: `Official ${a.severity} (${a.hazard_type}) for ${where}: "${a.title}". ${a.message}${
        a.safety_instructions ? ` Official instructions: ${a.safety_instructions}` : ""
      }${a.expires_at ? ` Expires ${a.expires_at}.` : ""}`.slice(0, 900),
    });
  });

  const weather = (params.weather ?? []).filter((w) => !scope.districtName || w.district === scope.districtName);
  let wi = 0;
  for (const w of weather) {
    for (const x of w.watches) {
      if (wi >= 8) break;
      facts.push({
        id: `W${++wi}`,
        kind: "forecast_watch",
        text: `Forecast (not an official warning) for ${w.district} on ${x.date}: ${x.kind.replace("_", " ")}, ${x.detail}.`,
      });
    }
  }

  const quakes = (params.quakes ?? [])
    .filter((q) => (q.magnitude ?? 0) >= 3.5)
    .filter((q) => now - Date.parse(q.time) < 7 * 86_400_000)
    .filter((q) => !scope.centroid || kmBetween(scope.centroid.lat, scope.centroid.lon, q.lat, q.lon) <= 300)
    .slice(0, 5);
  quakes.forEach((q, i) => {
    facts.push({
      id: `Q${i + 1}`,
      kind: "earthquake",
      text: `USGS recorded an M${q.magnitude} earthquake ${q.place} at ${q.time}${q.depth_km !== null ? `, ${q.depth_km} km deep` : ""}.`,
    });
  });
  return facts;
}

export const BriefingSchema = z.object({
  headline: z.string().min(3).max(140),
  summary_en: z.string().min(10).max(900),
  summary_ur: z.string().min(5).max(900),
  actions: z.array(z.string().min(3).max(200)).max(5),
  cited: z.array(z.string()).max(30),
});

export interface Briefing {
  status: "ready" | "quiet";
  scope: { district_id: number | null; district: string | null };
  headline: string;
  summary_en: string;
  summary_ur: string;
  actions: string[];
  facts: BriefingFact[];
  cited: string[];
  sources_missing: string[];
  generated_at: string;
  ai: { provider: string; model: string } | null;
  disclaimer: string;
}

const DISCLAIMER =
  "AI-written summary of the facts listed below. Official alerts from the authorities always take priority. Weather watches are forecasts, not official PMD warnings. In danger, call 1122 / 15.";

export const BRIEFING_SYSTEM = `You write short public-safety briefings for people in Balochistan, Pakistan.
Rules:
- Use ONLY the numbered facts given. Do not add any event, place, number, date, phone number, organisation or resource that is not in a fact.
- Official alerts (ids starting with A) are authoritative. Forecast watches (W) are forecasts, never call them official warnings. Earthquakes (Q) are past events; do not predict aftershocks or new earthquakes.
- Do not claim certainty you do not have. Do not tell people an area is safe.
- "actions": up to 5 short, practical, general safety steps that directly follow from the listed hazards (for official alerts, prefer the official instructions).
- "summary_ur": the same meaning in plain Urdu (Urdu script).
- "cited": the ids of every fact you used.
Reply with one JSON object: {"headline": string, "summary_en": string, "summary_ur": string, "actions": string[], "cited": string[]}.`;

export function factsKey(scope: BriefingScope, facts: BriefingFact[]): string {
  return createHash("sha256")
    .update(JSON.stringify({ d: scope.districtId, f: facts.map((f) => f.text) }))
    .digest("hex")
    .slice(0, 24);
}

const g = globalThis as unknown as { __ctBriefCache?: Map<string, { at: number; value: Briefing }> };
export const BRIEFING_TTL_MS = 15 * 60_000;

export function cachedBriefing(key: string, now = Date.now()): Briefing | null {
  const hit = g.__ctBriefCache?.get(key);
  return hit && now - hit.at < BRIEFING_TTL_MS ? hit.value : null;
}

function remember(key: string, value: Briefing, now = Date.now()) {
  const cache = (g.__ctBriefCache ??= new Map());
  cache.set(key, { at: now, value });
  while (cache.size > 100) cache.delete(cache.keys().next().value as string);
}

export function clearBriefingCache() {
  g.__ctBriefCache?.clear();
}

export async function generateBriefing(params: {
  scope: BriefingScope;
  facts: BriefingFact[];
  sourcesMissing: string[];
  engine: IntelligenceEngine;
  overrides?: EngineOverrides;
  now?: number;
}): Promise<Briefing> {
  const { scope, facts, sourcesMissing } = params;
  const now = params.now ?? Date.now();
  const key = factsKey(scope, facts);
  const hit = cachedBriefing(key, now);
  if (hit) return hit;
  const base = {
    scope: { district_id: scope.districtId, district: scope.districtName },
    facts,
    sources_missing: sourcesMissing,
    generated_at: new Date(now).toISOString(),
    disclaimer: DISCLAIMER,
  };

  if (facts.length === 0) {
    // Nothing to summarise: a fixed message, no AI call, and no claim that the area is safe.
    const value: Briefing = {
      ...base,
      status: "quiet",
      headline: "No official alerts, forecast watches or notable earthquakes right now",
      summary_en:
        "There are no published official alerts, no forecast weather watches for the next 3 days and no M3.5+ earthquakes nearby in the last 7 days in the data available. This does not mean there is no risk. Keep following official channels.",
      summary_ur:
        "اس وقت دستیاب معلومات میں کوئی سرکاری الرٹ، اگلے 3 دن کی موسمی وارننگ یا قریب میں 3.5 سے بڑا زلزلہ نہیں ہے۔ اس کا مطلب یہ نہیں کہ کوئی خطرہ نہیں۔ سرکاری ذرائع پر نظر رکھیں۔",
      actions: [],
      cited: [],
      ai: null,
    };
    remember(key, value, now);
    return value;
  }

  const where = scope.districtName ? `${scope.districtName} district` : "all of Balochistan";
  const prompt = `Area: ${where}\nFacts:\n${facts.map((f) => `[${f.id}] ${f.text}`).join("\n")}${
    sourcesMissing.length ? `\nNote: these sources could not be reached, so they are not covered: ${sourcesMissing.join(", ")}.` : ""
  }`;
  const out = await params.engine.generateJson(
    {
      purpose: "text_analysis",
      system: BRIEFING_SYSTEM,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.2,
      maxOutputTokens: 900,
    },
    BriefingSchema,
    { overrides: params.overrides }
  );
  const ids = new Set(facts.map((f) => f.id));
  const cited = out.data.cited.filter((c) => ids.has(c));
  const value: Briefing = {
    ...base,
    status: "ready",
    headline: out.data.headline,
    summary_en: out.data.summary_en,
    summary_ur: out.data.summary_ur,
    actions: out.data.actions,
    cited,
    ai: { provider: out.provider, model: out.model },
  };
  remember(key, value, now);
  return value;
}
