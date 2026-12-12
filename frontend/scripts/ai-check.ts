/**
 * Live check of the configured AI providers. Uses real API keys from the environment.
 *
 *   cd frontend && npm run ai:check
 *
 * For every configured (provider, model) target it sends one tiny JSON request and reports
 * success, latency or the provider's error. Nothing is printed that contains an API key.
 */
import { z } from "zod";
import { describeSettings, getIntelligenceEngine, AiProvidersFailedError } from "../src/lib/server/intelligence";

const Ok = z.object({ ok: z.literal(true) });

async function main(): Promise<void> {
  const engine = getIntelligenceEngine();
  const summary = describeSettings(engine.settings());
  console.log(JSON.stringify({ providers: summary.providers, text_targets: summary.text_targets, vision_targets: summary.vision_targets }, null, 2));
  if (!summary.text_targets.length) {
    console.error("No text-capable provider is configured. Set GROQ_API_KEY and/or GEMINI_API_KEY.");
    process.exitCode = 1;
    return;
  }
  let failures = 0;
  for (const target of summary.text_targets) {
    try {
      const out = await engine.generateJson(
        { purpose: "health_check", messages: [{ role: "user", content: 'Reply with {"ok": true} only.' }], maxOutputTokens: 30, temperature: 0 },
        Ok,
        { overrides: { textOrder: [target.provider], textModels: { [target.provider]: target.model } } }
      );
      console.log(`OK    text   ${target.provider}/${target.model}  ${out.latencyMs} ms`);
    } catch (e) {
      failures++;
      const msg = e instanceof AiProvidersFailedError ? e.attempts.map((a) => a.message).join("; ") : String(e);
      console.log(`FAIL  text   ${target.provider}/${target.model}  ${msg}`);
    }
  }
  if (!summary.vision_targets.length) {
    console.log("WARN  vision  no vision-capable model configured; image analysis will queue photos for manual review");
  } else {
    console.log("INFO  vision  run `npm run eval:images` with a labelled dataset to test vision models");
  }
  process.exitCode = failures ? 1 : 0;
}

void main();
