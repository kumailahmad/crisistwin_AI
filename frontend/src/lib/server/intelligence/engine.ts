import type { z } from "zod";
import {
  applyOverrides,
  loadEngineSettings,
  resolveTargets,
  type EngineOverrides,
  type EngineSettings,
  type ProviderSettings,
} from "./config";
import { AiProvidersFailedError, AiUnavailableError, InvalidModelOutputError, redactSecrets } from "./errors";
import { parseModelJson } from "./json";
import { aiMetrics, type AiMetrics } from "./metrics";
import { GeminiAdapter } from "./providers/gemini";
import { OpenAiCompatibleAdapter } from "./providers/openaiCompatible";
import { transcribeAudio, type Transcription } from "./transcription";
import {
  requestHasAudio,
  requestHasImages,
  type AudioMimeType,
  type GenerateRequest,
  type GenerateResult,
  type ModelCapability,
  type ModelTarget,
  type ProviderAdapter,
  type ProviderAttemptError,
  type ProviderId,
  type StreamResult,
} from "./types";

export type AdapterFactory = (settings: ProviderSettings) => ProviderAdapter;

export const defaultAdapterFactory: AdapterFactory = (p) =>
  p.id === "gemini"
    ? new GeminiAdapter(p.baseUrl, p.apiKey ?? "")
    : new OpenAiCompatibleAdapter(p.id, p.baseUrl, p.apiKey ?? "");

export interface CallOptions {
  overrides?: EngineOverrides;
  signal?: AbortSignal;
}

/** Sliding one-minute window per provider, so one burst cannot exhaust a shared API quota. */
class ProviderRateLimiter {
  private hits = new Map<ProviderId, number[]>();

  constructor(private readonly perMinute: number) {}

  tryAcquire(provider: ProviderId, now = Date.now()): boolean {
    if (this.perMinute <= 0) return true;
    const recent = (this.hits.get(provider) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= this.perMinute) {
      this.hits.set(provider, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(provider, recent);
    return true;
  }
}

/**
 * Centralised entry point for every AI call in the platform.
 *
 * - Chooses (provider, model) pairs from configuration by capability; image requests only go to
 *   models configured as vision-capable.
 * - Tries targets in order and falls back on failure. Each attempt has its own timeout and
 *   transient-error retries (see http.ts).
 * - Records latency, tokens and failures for every attempt.
 * - Never fabricates an answer: if nothing succeeds the caller receives an error.
 */
export class IntelligenceEngine {
  private readonly limiter: ProviderRateLimiter;

  constructor(
    private readonly loadSettings: () => EngineSettings = () => loadEngineSettings(),
    private readonly adapterFactory: AdapterFactory = defaultAdapterFactory,
    private readonly metrics: AiMetrics = aiMetrics,
    providerRequestsPerMinute = Number(process.env.AI_PROVIDER_MAX_RPM || "0"),
    private readonly transcribeImpl: typeof transcribeAudio = transcribeAudio
  ) {
    this.limiter = new ProviderRateLimiter(Number.isFinite(providerRequestsPerMinute) ? providerRequestsPerMinute : 0);
  }

  settings(overrides?: EngineOverrides): EngineSettings {
    return applyOverrides(this.loadSettings(), overrides);
  }

  targets(capability: ModelCapability, overrides?: EngineOverrides): ModelTarget[] {
    return resolveTargets(this.settings(overrides), capability);
  }

  isAvailable(capability: ModelCapability, overrides?: EngineOverrides): boolean {
    return this.targets(capability, overrides).length > 0;
  }

  async generate(req: GenerateRequest, opts: CallOptions = {}): Promise<GenerateResult> {
    return this.runWithFallback(req, opts, (text) => text);
  }

  /** Generate and validate a JSON object. Invalid JSON from one provider triggers fallback. */
  async generateJson<S extends z.ZodType>(
    req: GenerateRequest,
    schema: S,
    opts: CallOptions = {}
  ): Promise<GenerateResult & { data: z.infer<S> }> {
    let data: z.infer<S> | undefined;
    const result = await this.runWithFallback({ ...req, json: true }, opts, (text) => {
      data = parseModelJson(text, schema);
      return text;
    });
    return { ...result, data: data as z.infer<S> };
  }

  /** Start a streaming response. Fallback applies until the first provider accepts the request. */
  async stream(req: GenerateRequest, opts: CallOptions = {}): Promise<StreamResult> {
    const { settings, targets } = this.prepare(req, opts);
    const attempts: ProviderAttemptError[] = [];
    for (const target of targets) {
      if (!this.limiter.tryAcquire(target.provider)) {
        attempts.push({ ...target, message: "Local provider rate limit reached" });
        continue;
      }
      const started = performance.now();
      try {
        const adapter = this.adapterFactory(settings.providers[target.provider]);
        const out = await adapter.stream(req, {
          model: target.model,
          timeoutMs: this.timeoutFor(settings, req),
          maxRetries: settings.maxRetries,
          signal: opts.signal,
        });
        // Wait for the first chunk before committing to this provider, so a stream that opens and
        // then fails or stays empty still falls back to the next provider.
        const iterator = out.stream[Symbol.asyncIterator]();
        const first = await iterator.next();
        if (first.done || !first.value) throw new InvalidModelOutputError("Stream ended without any content");
        this.metrics.record(this.callRecord(req, target, started, true, null));
        return { stream: prependChunk(first.value, iterator), provider: target.provider, model: out.model };
      } catch (err) {
        const message = errorMessage(err);
        attempts.push({ ...target, message });
        this.metrics.record(this.callRecord(req, target, started, false, message));
      }
    }
    throw new AiProvidersFailedError(attempts);
  }

  /** True when plain speech-to-text (Groq Whisper) can be used. */
  canTranscribe(overrides?: EngineOverrides): boolean {
    const s = this.settings(overrides);
    return s.enabled && Boolean(s.providers.groq.apiKey);
  }

  /** Plain speech-to-text. Whisper does not cover every language: callers decide when to use it. */
  async transcribe(
    input: { audio: Buffer; mimeType: AudioMimeType; language: string },
    opts: CallOptions = {}
  ): Promise<Transcription> {
    const settings = this.settings(opts.overrides);
    if (!this.canTranscribe(opts.overrides)) throw new AiUnavailableError("No transcription service is configured on this server");
    const target: ModelTarget = { provider: "groq", model: settings.transcribeModel };
    if (!this.limiter.tryAcquire("groq")) {
      throw new AiProvidersFailedError([{ ...target, message: "Local provider rate limit reached" }]);
    }
    const started = performance.now();
    const req: GenerateRequest = { purpose: "voice_analysis", messages: [] };
    try {
      const out = await this.transcribeImpl({
        ...input,
        baseUrl: settings.providers.groq.baseUrl,
        apiKey: settings.providers.groq.apiKey ?? "",
        model: settings.transcribeModel,
        timeoutMs: settings.audioTimeoutMs,
      });
      this.metrics.record(this.callRecord(req, target, started, true, null));
      return out;
    } catch (err) {
      const message = errorMessage(err);
      this.metrics.record(this.callRecord(req, target, started, false, message));
      throw new AiProvidersFailedError([{ ...target, message }]);
    }
  }

  private prepare(req: GenerateRequest, opts: CallOptions) {
    const settings = this.settings(opts.overrides);
    const capability = capabilityOf(req);
    const targets = resolveTargets(settings, capability);
    if (!settings.enabled) throw new AiUnavailableError("AI processing is disabled by an administrator");
    if (!targets.length) {
      throw new AiUnavailableError(
        capability === "vision"
          ? "No vision-capable AI model is configured on this server"
          : capability === "audio"
            ? "No AI model that understands recordings is configured on this server"
            : "No AI provider is configured on this server"
      );
    }
    return { settings, targets };
  }

  private timeoutFor(settings: EngineSettings, req: GenerateRequest): number {
    const capability = capabilityOf(req);
    if (capability === "audio") return settings.audioTimeoutMs;
    return capability === "vision" ? settings.visionTimeoutMs : settings.timeoutMs;
  }

  private async runWithFallback(
    req: GenerateRequest,
    opts: CallOptions,
    accept: (text: string) => string
  ): Promise<GenerateResult> {
    const { settings, targets } = this.prepare(req, opts);
    const attempts: ProviderAttemptError[] = [];

    for (const target of targets) {
      if (!this.limiter.tryAcquire(target.provider)) {
        attempts.push({ ...target, message: "Local provider rate limit reached" });
        continue;
      }
      const started = performance.now();
      try {
        const adapter = this.adapterFactory(settings.providers[target.provider]);
        const out = await adapter.generate(req, {
          model: target.model,
          timeoutMs: this.timeoutFor(settings, req),
          maxRetries: settings.maxRetries,
          signal: opts.signal,
        });
        const text = accept(out.text);
        const latencyMs = Math.round(performance.now() - started);
        this.metrics.record({
          ...this.callRecord(req, target, started, true, null),
          inputTokens: out.usage.inputTokens,
          outputTokens: out.usage.outputTokens,
        });
        return { text, provider: target.provider, model: target.model, latencyMs, usage: out.usage, fallbackFrom: attempts };
      } catch (err) {
        const message = errorMessage(err);
        attempts.push({ ...target, message });
        this.metrics.record(this.callRecord(req, target, started, false, message));
        if (opts.signal?.aborted) break;
      }
    }
    throw new AiProvidersFailedError(attempts);
  }

  private callRecord(req: GenerateRequest, target: ModelTarget, started: number, ok: boolean, error: string | null) {
    return {
      at: new Date().toISOString(),
      purpose: req.purpose,
      provider: target.provider,
      model: target.model,
      ok,
      latencyMs: Math.round(performance.now() - started),
      inputTokens: null,
      outputTokens: null,
      error,
    };
  }
}

function capabilityOf(req: GenerateRequest): ModelCapability {
  if (requestHasAudio(req)) return "audio";
  return requestHasImages(req) ? "vision" : "text";
}

async function* prependChunk(first: string, rest: AsyncIterator<string>): AsyncGenerator<string> {
  yield first;
  while (true) {
    const next = await rest.next();
    if (next.done) return;
    yield next.value;
  }
}

function errorMessage(err: unknown): string {
  const base = err instanceof InvalidModelOutputError ? `Invalid output: ${err.message}` : err instanceof Error ? err.message : "Unknown error";
  return redactSecrets(base).slice(0, 300);
}

let shared: IntelligenceEngine | null = null;

/** Process-wide engine. Settings are re-read from the environment on every call. */
export function getIntelligenceEngine(): IntelligenceEngine {
  shared ??= new IntelligenceEngine();
  return shared;
}
