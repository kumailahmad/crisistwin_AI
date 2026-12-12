/**
 * AI assistant service. Provider selection, fallback, retries and metrics live in the
 * Intelligence Engine (`./intelligence`); this module holds the assistant's prompt policy and
 * maps the admin `AiConfig` onto engine overrides.
 */
import type { AiConfig, AssistantLanguage } from "@/lib/types";
import {
  AiProvidersFailedError,
  AiUnavailableError,
  getIntelligenceEngine,
  type EngineOverrides,
  type ProviderId,
} from "./intelligence";

const SYSTEM_PROMPT =
  "You are CRISISTWIN AI SAFETY ASSISTANT for CrisisTwin AI — Balochistan Intelligent Disaster Management, Digital Twin & Emergency Response System. " +
  "Answer clearly in the user's requested language (English, Urdu, or Balochi). " +
  "You may provide calm, standard public disaster preparedness and personal safety steps (e.g., for floods, earthquakes, fires, or landslides). " +
  "However, use ONLY the JSON context provided for ANY statement about real-world districts, active alerts, verified incidents, risk assessments, simulations, hospital directory entries, or emergency resources. " +
  "If the context lacks real-time weather forecasts, unlisted alerts, or unlisted facilities, state clearly that you do not have that live data. " +
  "Phone numbers may come ONLY from the context (official_helplines, hospital_directory_from_health_department, resources); " +
  "mention each number's confidence and advise verifying before relying on it. Never invent phone numbers, disasters, locations, official warnings, or verification status. " +
  "Simulation outputs are hypothetical indicators, not verified predictions. Keep answers concise and structured with short steps. For immediate life-threatening emergencies, direct the person immediately to call local authorities and Police 15.";

/** Kept for existing callers: no provider configured or AI disabled. */
export class AIUnavailable extends Error {}
/** Kept for existing callers: providers were tried and all failed. */
export class AIFailure extends Error {}

/**
 * Model names that older versions of this app stored automatically as defaults. Providers have
 * since retired them, so a stored value equal to one of these is treated as "use the server
 * configuration" rather than sent to the provider.
 */
const LEGACY_STORED_DEFAULTS = new Set(["llama-3.3-70b-versatile", "gemini-2.0-flash", "llama-3.1-8b-instant"]);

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
  if (model && !LEGACY_STORED_DEFAULTS.has(model)) {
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
