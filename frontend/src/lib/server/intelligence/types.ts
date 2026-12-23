/**
 * Shared contracts for the AI Intelligence Engine.
 *
 * Every provider adapter receives the same provider-neutral request and returns the same
 * result shape, so callers never deal with Groq- or Gemini-specific payloads.
 */

export type ProviderId = "groq" | "gemini" | "openai_compatible";

export const PROVIDER_IDS: readonly ProviderId[] = ["groq", "gemini", "openai_compatible"];

export type ModelCapability = "text" | "vision" | "audio";

/** Why the call is being made. Used for metrics, logs and per-purpose limits. */
export type AiPurpose =
  | "assistant"
  | "image_analysis"
  | "text_analysis"
  | "incident_classification"
  | "evidence_check"
  | "voice_analysis"
  | "health_check";

export interface TextPart {
  type: "text";
  text: string;
}

export interface ImagePart {
  type: "image";
  /** Base64 data without the `data:` prefix. */
  base64: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
}

export interface AudioPart {
  type: "audio";
  /** Base64 data without the `data:` prefix. */
  base64: string;
  mimeType: AudioMimeType;
}

export type AudioMimeType = "audio/webm" | "audio/ogg" | "audio/mp4" | "audio/mpeg" | "audio/wav";

export type ContentPart = TextPart | ImagePart | AudioPart;

export interface AiMessage {
  role: "user" | "assistant";
  content: string | ContentPart[];
}

export interface GenerateRequest {
  purpose: AiPurpose;
  system?: string;
  messages: AiMessage[];
  /** Ask the provider for a single JSON object (provider JSON mode where supported). */
  json?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface TokenUsage {
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface GenerateResult {
  text: string;
  provider: ProviderId;
  model: string;
  latencyMs: number;
  usage: TokenUsage;
  /** Providers tried before this one succeeded, with their error messages. */
  fallbackFrom: ProviderAttemptError[];
}

export interface StreamResult {
  stream: AsyncIterable<string>;
  provider: ProviderId;
  model: string;
}

export interface ProviderAttemptError {
  provider: ProviderId;
  model: string;
  message: string;
}

/** A configured model on a configured provider. */
export interface ModelTarget {
  provider: ProviderId;
  model: string;
}

export interface ProviderCallOptions {
  model: string;
  timeoutMs: number;
  maxRetries: number;
  signal?: AbortSignal;
}

/** Adapter contract. Add a new provider by implementing this interface and registering it. */
export interface ProviderAdapter {
  readonly id: ProviderId;
  generate(req: GenerateRequest, opts: ProviderCallOptions): Promise<Omit<GenerateResult, "fallbackFrom" | "latencyMs">>;
  stream(req: GenerateRequest, opts: ProviderCallOptions): Promise<Omit<StreamResult, "provider">>;
}

export function requestHasAudio(req: GenerateRequest): boolean {
  return req.messages.some(
    (m) => Array.isArray(m.content) && m.content.some((part) => part.type === "audio")
  );
}

export function requestHasImages(req: GenerateRequest): boolean {
  return req.messages.some(
    (m) => Array.isArray(m.content) && m.content.some((part) => part.type === "image")
  );
}
