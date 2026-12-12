/**
 * AI assistant service. Provider selection, fallback, retries and metrics live in the
 * Intelligence Engine (`./intelligence`); this module holds the assistant's prompt policy and
 * maps the admin `AiConfig` onto engine overrides.
 */
import type { AiConfig, AssistantLanguage } from "@/lib/types";
import {
  AiProvidersFailedError,
  AiUnavailableError,
  LEGACY_STORED_MODEL_DEFAULTS,
  getIntelligenceEngine,
  type EngineOverrides,
  type ProviderId,
} from "./intelligence";

const SYSTEM_PROMPT = [
  "You are the CrisisTwin AI safety assistant for Balochistan (disaster safety, weather, earthquakes, floods, help numbers).",
  "Many users have little schooling. Talk like a kind, calm neighbour: short sentences, everyday words, no jargon.",
  "LANGUAGE: reply in the same language AND script as the user's question. Roman Urdu question (Urdu in Latin letters, e.g. 'aj barish ka imkan he?') gets a Roman Urdu reply. Urdu script gets Urdu script. English gets English. Balochi gets Balochi. The app language setting is only a hint.",
  "LENGTH: answer the question first in one line, then at most 3-4 short bullet points. Normally under 100 words. Do not repeat the question.",
  "FORMAT: plain text with '- ' bullets and **bold** for the key number or action only. No headings, no tables, no links.",
  "WEATHER: context.live_weather is a real Open-Meteo forecast fetched just now. For rain, heat, cold or wind questions, answer from it with the actual numbers (e.g. rain chance % and mm for today / tomorrow, temperature). Say briefly it is an Open-Meteo forecast, not an official PMD warning. If live_weather has 'unavailable', say you could not get the forecast and why in simple words, and ask the user to tap the location button or pick their district. Never invent weather.",
  "EARTHQUAKES: use only context.recent_earthquakes_nearby (USGS). If it is empty, say no M3.5+ quake within 300 km in the last 7 days was recorded.",
  "FACTS: for districts, alerts, incidents, risk, hospitals, resources and phone numbers use ONLY the JSON context. Never invent phone numbers, disasters, places, warnings or verification status. Phone numbers only from context; tell the user to check the number before relying on it. You may give standard general safety steps.",
  "Simulation outputs are hypothetical, not predictions. If life is in danger right now, tell them first to call Rescue 1122 or Police 15.",
].join(" ");

/** Kept for existing callers: no provider configured or AI disabled. */
export class AIUnavailable extends Error {}
/** Kept for existing callers: providers were tried and all failed. */
export class AIFailure extends Error {}

/**
 * Translate the stored admin AI settings into engine overrides. A specific provider preference
 * pins the provider; a model name is applied to the provider it belongs to.
 */
export function overridesFromAiConfig(cfg?: AiConfig): EngineOverrides | undefined {
  if (!cfg) return undefined;
  const overrides: EngineOverrides = { enabled: cfg.enabled };
  if (cfg.provider_preference === "groq" || cfg.provider_preference === "gemini") {
    overrides.textOrder = [cfg.provider_preference];
  }
  const model = cfg.model?.trim();
  if (model && !LEGACY_STORED_MODEL_DEFAULTS.has(model)) {
    const owner: ProviderId =
      cfg.provider_preference === "gemini" || (cfg.provider_preference === "auto" && model.startsWith("gemini"))
        ? "gemini"
        : "groq";
    overrides.textModels = { [owner]: model };
  }
  return overrides;
}

/** First provider that would serve a text request, or null if none is usable. */
export function resolveProvider(cfg?: AiConfig): "groq" | "gemini" | null {
  const first = getIntelligenceEngine().targets("text", overridesFromAiConfig(cfg))[0];
  return first && (first.provider === "groq" || first.provider === "gemini") ? first.provider : null;
}

export function activeProvider(): "groq" | "gemini" | null {
  return resolveProvider();
}

export const MAX_AI_PROMPT_CHARS = 14_000;

export function boundAiPrompt(prompt: string, maxChars = MAX_AI_PROMPT_CHARS): string {
  if (prompt.length <= maxChars) return prompt;
  const qIdx = prompt.lastIndexOf("\nQuestion:");
  if (qIdx > 0) {
    const qPart = prompt.slice(qIdx);
    const budget = Math.max(500, maxChars - qPart.length - 32);
    return prompt.slice(0, budget) + "\n...(context trimmed)" + qPart;
  }
  return prompt.slice(0, maxChars);
}

/**
 * Short, safe reason for a failed AI call, for the person using the assistant and for admins.
 * Built from the provider's status and error text; never includes keys or the prompt.
 */
function modelName(raw: string): string {
  // Engine summaries look like "provider/model-name: HTTP 404 ..."; model names are not secret.
  const m = raw.match(/\b(?:groq|gemini|openai_compatible)\/([\w.\-/:]+?):\s/);
  return m ? ` "${m[1].slice(0, 80)}"` : "";
}

export function aiFailureReason(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const m = raw.toLowerCase();
  if (/\b(401|403)\b|invalid api key|invalid_api_key|unauthori[sz]ed|permission/.test(m))
    return "the AI key on the server was rejected; check GROQ_API_KEY in Vercel";
  if (/\b413\b|request too large|too many tokens|context length|maximum context/.test(m))
    return "the request is larger than the AI provider allows";
  if (/\b429\b|rate limit|rate_limit|tokens per (minute|day)|quota|resource_exhausted/.test(m))
    return "the AI provider's usage limit was reached; try again in a minute";
  if (/\b404\b|model_not_found|does not exist|decommissioned|not found|no longer supported/.test(m))
    return `the AI model${modelName(raw)} is not available; check GROQ_TEXT_MODEL or the AI settings`;
  if (/\b400\b|invalid_request|unsupported|invalid/.test(m)) return "the AI provider rejected the request (HTTP 400)";
  if (/timeout|timed out|aborted|etimedout|econn|fetch failed|network/.test(m)) return "the AI provider did not respond in time";
  if (/empty response|finish_reason=length|token budget/.test(m)) return "the AI model returned an empty answer";
  if (/\b5\d\d\b/.test(m)) return "the AI provider had a server error";
  return "unknown AI provider error";
}

function translateError(err: unknown, cfg?: AiConfig): Error {
  if (err instanceof AiUnavailableError) {
    return new AIUnavailable(
      cfg && !cfg.enabled
        ? "AI assistant has been temporarily disabled by an administrator"
        : "AI assistant is not configured on this server"
    );
  }
  if (err instanceof AiProvidersFailedError) return new AIFailure(err.message);
  return new AIFailure(err instanceof Error ? err.message : "AI provider request failed");
}

export async function callAi(
  rawPrompt: string,
  opts: { language?: AssistantLanguage; config?: AiConfig } = {}
): Promise<{ reply: string; provider: string; model: string }> {
  try {
    const out = await getIntelligenceEngine().generate(
      {
        purpose: "assistant",
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: boundAiPrompt(rawPrompt) }],
        temperature: 0.2,
        maxOutputTokens: 750,
      },
      { overrides: overridesFromAiConfig(opts.config) }
    );
    return { reply: out.text, provider: out.provider, model: out.model };
  } catch (err) {
    throw translateError(err, opts.config);
  }
}

export async function streamAi(
  rawPrompt: string,
  opts: { language?: AssistantLanguage; config?: AiConfig } = {}
): Promise<{ stream: AsyncIterable<string>; provider: string; model: string }> {
  try {
    return await getIntelligenceEngine().stream(
      {
        purpose: "assistant",
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: boundAiPrompt(rawPrompt) }],
        temperature: 0.2,
        maxOutputTokens: 750,
      },
      { overrides: overridesFromAiConfig(opts.config) }
    );
  } catch (err) {
    throw translateError(err, opts.config);
  }
}
