import { loadEngineSettings } from "../../server/intelligence/config";
import { IntelligenceEngine } from "../../server/intelligence/engine";
import { AiMetrics } from "../../server/intelligence/metrics";
import type { GenerateRequest, ProviderAdapter, ProviderId } from "../../server/intelligence/types";

export type Script = (req: GenerateRequest, provider: ProviderId, model: string) => string;

/** Engine whose providers answer from a script instead of the network. */
export function scriptedEngine(
  script: Script,
  env: Record<string, string> = {
    GROQ_API_KEY: "test-groq",
    GEMINI_API_KEY: "test-gemini",
    GEMINI_VISION_MODEL: "test-vision-model",
    AI_LOG_CALLS: "false",
  },
  metrics = new AiMetrics()
): { engine: IntelligenceEngine; metrics: AiMetrics; calls: { provider: ProviderId; model: string; req: GenerateRequest }[] } {
  const calls: { provider: ProviderId; model: string; req: GenerateRequest }[] = [];
  const factory = (settings: { id: ProviderId }): ProviderAdapter => ({
    id: settings.id,
    async generate(req, opts) {
      calls.push({ provider: settings.id, model: opts.model, req });
      const text = script(req, settings.id, opts.model);
      return { text, provider: settings.id, model: opts.model, usage: { inputTokens: 10, outputTokens: 5 } };
    },
    async stream(req, opts) {
      calls.push({ provider: settings.id, model: opts.model, req });
      const text = script(req, settings.id, opts.model);
      async function* chunks() {
        yield text;
      }
      return { stream: chunks(), model: opts.model };
    },
  });
  const engine = new IntelligenceEngine(() => loadEngineSettings(env), factory, metrics, 0);
  return { engine, metrics, calls };
}

export function scriptedVisionEngine(answer: () => string): IntelligenceEngine {
  return scriptedEngine(() => answer()).engine;
}
