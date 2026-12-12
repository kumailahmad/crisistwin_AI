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
