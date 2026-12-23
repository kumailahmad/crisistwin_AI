import { PROVIDER_IDS, type ModelCapability, type ModelTarget, type ProviderId } from "./types";

/**
 * Environment-driven provider configuration.
 *
 * Model names live only here and in the environment. A model is used for images only when it is
 * configured as a *vision* model; a text model is never assumed to accept images.
 *
 * Defaults were checked against the providers' published model and deprecation pages on
 * 2026-12-12 (console.groq.com/docs/deprecations, ai.google.dev/gemini-api/docs/deprecations);
 * the audio defaults on 2026-12-23 (ai.google.dev/gemini-api/docs/audio, console.groq.com/docs/speech-to-text).
 *
 * "audio" means a chat model that accepts a recording. Groq's Whisper is transcription only and is
 * configured separately (GROQ_TRANSCRIBE_MODEL).
 * Providers retire models often: set the *_MODEL variables explicitly in production and run
 * `npm run ai:check` after changing them.
 */
export const MODEL_DEFAULTS: Record<ProviderId, Record<ModelCapability, string | null>> = {
  groq: { text: "openai/gpt-oss-120b", vision: null, audio: null },
  gemini: { text: "gemini-3.5-flash-lite", vision: "gemini-3.6-flash", audio: "gemini-3.8-flash" },
  openai_compatible: { text: null, vision: null, audio: null },
};

export const TRANSCRIBE_DEFAULT = "whisper-large-v3";

/**
 * Model names that earlier versions of the app stored automatically as defaults. Providers have
 * retired them, so stored settings holding one of these mean "use the server configuration".
 */
export const LEGACY_STORED_MODEL_DEFAULTS: ReadonlySet<string> = new Set([
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "gemini-2.0-flash",
  "meta-llama/llama-4-scout-17b-16e-instruct",
]);

export interface ProviderSettings {
  id: ProviderId;
  apiKey: string | null;
  baseUrl: string;
  models: Record<ModelCapability, string | null>;
}

export interface EngineSettings {
  enabled: boolean;
  textOrder: ProviderId[];
  visionOrder: ProviderId[];
  timeoutMs: number;
  visionTimeoutMs: number;
  audioTimeoutMs: number;
  /** Groq Whisper model used for plain transcription when no audio chat model answers. */
  transcribeModel: string;
  maxRetries: number;
  providers: Record<ProviderId, ProviderSettings>;
}

/** Runtime overrides set by administrators in the AI Control Center. Never contain secrets. */
export interface EngineOverrides {
  enabled?: boolean;
  textOrder?: ProviderId[];
  visionOrder?: ProviderId[];
  textModels?: Partial<Record<ProviderId, string>>;
  visionModels?: Partial<Record<ProviderId, string>>;
}

type Env = Record<string, string | undefined>;

function clean(value: string | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

function intInRange(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function parseProviderOrder(raw: string | null | undefined): ProviderId[] | null {
  if (!raw) return null;
  const ids = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is ProviderId => (PROVIDER_IDS as readonly string[]).includes(s));
  const unique = Array.from(new Set(ids));
  return unique.length ? unique : null;
}

/** Legacy `AI_PROVIDER=groq|gemini|auto` is still honoured when `AI_PROVIDER_ORDER` is absent. */
function legacyOrder(env: Env): ProviderId[] | null {
  const pref = clean(env.AI_PROVIDER)?.toLowerCase();
  if (pref === "groq" || pref === "gemini") return [pref];
  return null;
}

export function loadEngineSettings(env: Env = process.env): EngineSettings {
  const defaultOrder: ProviderId[] = ["groq", "gemini", "openai_compatible"];
  const textOrder = parseProviderOrder(env.AI_PROVIDER_ORDER) ?? legacyOrder(env) ?? defaultOrder;
  const visionOrder = parseProviderOrder(env.AI_VISION_PROVIDER_ORDER) ?? textOrder;

  const groqText = clean(env.GROQ_TEXT_MODEL) ?? clean(env.GROQ_MODEL) ?? MODEL_DEFAULTS.groq.text;
  const geminiText = clean(env.GEMINI_TEXT_MODEL) ?? clean(env.GEMINI_MODEL) ?? MODEL_DEFAULTS.gemini.text;

  return {
    enabled: (clean(env.AI_ENABLED) ?? "true").toLowerCase() !== "false",
    textOrder,
    visionOrder,
    timeoutMs: intInRange(env.AI_TIMEOUT_MS, 20_000, 2_000, 120_000),
    visionTimeoutMs: intInRange(env.AI_VISION_TIMEOUT_MS, 35_000, 2_000, 120_000),
    audioTimeoutMs: intInRange(env.AI_AUDIO_TIMEOUT_MS, 35_000, 2_000, 120_000),
    transcribeModel: clean(env.GROQ_TRANSCRIBE_MODEL) ?? TRANSCRIBE_DEFAULT,
    maxRetries: intInRange(env.AI_MAX_RETRIES, 1, 0, 4),
    providers: {
      groq: {
        id: "groq",
        apiKey: clean(env.GROQ_API_KEY),
        baseUrl: clean(env.GROQ_BASE_URL) ?? "https://api.groq.com/openai/v1",
        models: { text: groqText, vision: clean(env.GROQ_VISION_MODEL) ?? MODEL_DEFAULTS.groq.vision, audio: null },
      },
      gemini: {
        id: "gemini",
        apiKey: clean(env.GEMINI_API_KEY),
        baseUrl: clean(env.GEMINI_BASE_URL) ?? "https://generativelanguage.googleapis.com/v1beta",
        models: {
          text: geminiText,
          vision: clean(env.GEMINI_VISION_MODEL) ?? MODEL_DEFAULTS.gemini.vision,
          audio: clean(env.GEMINI_AUDIO_MODEL) ?? MODEL_DEFAULTS.gemini.audio,
        },
      },
      openai_compatible: {
        id: "openai_compatible",
        apiKey: clean(env.OPENAI_COMPAT_API_KEY),
        baseUrl: clean(env.OPENAI_COMPAT_BASE_URL) ?? "",
        models: {
          text: clean(env.OPENAI_COMPAT_TEXT_MODEL),
          vision: clean(env.OPENAI_COMPAT_VISION_MODEL),
          audio: null,
        },
      },
    },
  };
}

export function applyOverrides(base: EngineSettings, overrides?: EngineOverrides): EngineSettings {
  if (!overrides) return base;
  const providers = { ...base.providers };
  for (const id of PROVIDER_IDS) {
    const text = clean(overrides.textModels?.[id]);
    const vision = clean(overrides.visionModels?.[id]);
    if (text || vision) {
      providers[id] = {
        ...providers[id],
        models: { ...providers[id].models, text: text ?? providers[id].models.text, vision: vision ?? providers[id].models.vision },
      };
    }
  }
  return {
    ...base,
    enabled: base.enabled && overrides.enabled !== false,
    textOrder: overrides.textOrder?.length ? overrides.textOrder : base.textOrder,
    visionOrder: overrides.visionOrder?.length ? overrides.visionOrder : base.visionOrder,
    providers,
  };
}

/**
 * Parse an admin model override written as `provider:model` (e.g. `gemini:gemini-3.6-flash`).
 * Bare legacy values without a provider prefix are ignored, because older stored settings
 * contain model names that providers have since retired.
 */
export function parseModelOverride(raw: string | null | undefined): { provider: ProviderId; model: string } | null {
  const value = raw?.trim();
  if (!value) return null;
  const idx = value.indexOf(":");
  if (idx <= 0) return null;
  const provider = value.slice(0, idx).toLowerCase();
  const model = value.slice(idx + 1).trim();
  if (!model || !(PROVIDER_IDS as readonly string[]).includes(provider)) return null;
  return { provider: provider as ProviderId, model };
}

export function isProviderUsable(p: ProviderSettings): boolean {
  if (!p.apiKey) return false;
  if (p.id === "openai_compatible") return p.baseUrl.startsWith("https://");
  return true;
}

/** Ordered list of (provider, model) pairs able to serve the given capability. */
export function resolveTargets(settings: EngineSettings, capability: ModelCapability): ModelTarget[] {
  if (!settings.enabled) return [];
  // Only one adapter takes audio today, so a legacy single-provider text order must not hide it.
  const order =
    capability === "audio" ? PROVIDER_IDS : capability === "vision" ? settings.visionOrder : settings.textOrder;
  const targets: ModelTarget[] = [];
  for (const id of order) {
    const p = settings.providers[id];
    const model = p.models[capability];
    if (model && isProviderUsable(p)) targets.push({ provider: id, model });
  }
  return targets;
}

/** Safe-to-expose summary for admin screens: no keys, only whether they are set. */
export function describeSettings(settings: EngineSettings) {
  return {
    enabled: settings.enabled,
    text_order: settings.textOrder,
    vision_order: settings.visionOrder,
    timeout_ms: settings.timeoutMs,
    vision_timeout_ms: settings.visionTimeoutMs,
    max_retries: settings.maxRetries,
    providers: PROVIDER_IDS.map((id) => {
      const p = settings.providers[id];
      return {
        id,
        key_configured: Boolean(p.apiKey),
        usable: isProviderUsable(p),
        text_model: p.models.text,
        vision_model: p.models.vision,
        audio_model: p.models.audio,
      };
    }),
    text_targets: resolveTargets(settings, "text"),
    vision_targets: resolveTargets(settings, "vision"),
    audio_targets: resolveTargets(settings, "audio"),
  };
}
