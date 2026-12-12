import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { overridesFromAiConfig } from "../server/ai";
import {
  AiProvidersFailedError,
  AiUnavailableError,
  ProviderHttpError,
  applyOverrides,
  describeSettings,
  extractJsonObject,
  loadEngineSettings,
  parseModelOverride,
  redactSecrets,
  resolveTargets,
} from "../server/intelligence";
import { postJson } from "../server/intelligence/http";
import { AiMetrics, percentile } from "../server/intelligence/metrics";
import { GeminiAdapter } from "../server/intelligence/providers/gemini";
import { OpenAiCompatibleAdapter } from "../server/intelligence/providers/openaiCompatible";
import { requireSecretKey } from "../server/secrets";
import { scriptedEngine } from "./helpers/fakeEngine";

const IMAGE_REQ = {
  purpose: "image_analysis" as const,
  messages: [
    {
      role: "user" as const,
      content: [
        { type: "text" as const, text: "describe" },
        { type: "image" as const, base64: "AAAA", mimeType: "image/png" as const },
      ],
    },
  ],
};

test("settings: env drives models and order; legacy AI_PROVIDER still pins a provider", () => {
  const s = loadEngineSettings({ GROQ_API_KEY: "k", GROQ_MODEL: "legacy-text", GEMINI_API_KEY: "g" });
  assert.equal(s.providers.groq.models.text, "legacy-text");
  assert.deepEqual(
    resolveTargets(s, "text").map((t) => t.provider),
    ["groq", "gemini"]
  );
  const pinned = loadEngineSettings({ GROQ_API_KEY: "k", GEMINI_API_KEY: "g", AI_PROVIDER: "gemini" });
  assert.deepEqual(resolveTargets(pinned, "text").map((t) => t.provider), ["gemini"]);
  const ordered = loadEngineSettings({ GROQ_API_KEY: "k", GEMINI_API_KEY: "g", AI_PROVIDER_ORDER: "gemini, groq, bogus" });
  assert.deepEqual(ordered.textOrder, ["gemini", "groq"]);
});

test("settings: a text model is never used for images; Groq needs an explicit vision model", () => {
  const s = loadEngineSettings({ GROQ_API_KEY: "k" });
  assert.equal(resolveTargets(s, "vision").length, 0, "Groq has no default vision model");
  const withVision = loadEngineSettings({ GROQ_API_KEY: "k", GROQ_VISION_MODEL: "some-vision-model" });
  assert.deepEqual(resolveTargets(withVision, "vision"), [{ provider: "groq", model: "some-vision-model" }]);
});

test("settings: openai_compatible requires https base URL; describeSettings never exposes keys", () => {
  const insecure = loadEngineSettings({ OPENAI_COMPAT_API_KEY: "sk-secretsecretsecret", OPENAI_COMPAT_BASE_URL: "http://x", OPENAI_COMPAT_TEXT_MODEL: "m" });
  assert.equal(resolveTargets(insecure, "text").length, 0);
  const ok = loadEngineSettings({ OPENAI_COMPAT_API_KEY: "sk-secretsecretsecret", OPENAI_COMPAT_BASE_URL: "https://llm.example", OPENAI_COMPAT_TEXT_MODEL: "m" });
  assert.deepEqual(resolveTargets(ok, "text"), [{ provider: "openai_compatible", model: "m" }]);
  assert.equal(JSON.stringify(describeSettings(ok)).includes("secretsecret"), false);
});

test("overrides: admin can disable AI, reorder providers and pin models", () => {
  const base = loadEngineSettings({ GROQ_API_KEY: "k", GEMINI_API_KEY: "g" });
  assert.equal(resolveTargets(applyOverrides(base, { enabled: false }), "text").length, 0);
  const pinned = applyOverrides(base, { textOrder: ["gemini"], textModels: { gemini: "gem-x" } });
  assert.deepEqual(resolveTargets(pinned, "text"), [{ provider: "gemini", model: "gem-x" }]);
  assert.deepEqual(parseModelOverride("gemini:gem-y"), { provider: "gemini", model: "gem-y" });
  assert.equal(parseModelOverride("llama-3.3-70b-versatile"), null, "bare legacy names are ignored");
  assert.equal(parseModelOverride("unknown:model"), null);
});

test("legacy AiConfig maps to overrides; retired stored defaults are ignored", () => {
  const cfg = {
    enabled: true,
    provider_active: null,
    provider_preference: "auto" as const,
    model: "llama-3.3-70b-versatile",
    rate_limit_per_minute: 10,
    groq_configured: true,
    gemini_configured: false,
  };
  assert.equal(overridesFromAiConfig(cfg)?.textModels, undefined);
  assert.deepEqual(overridesFromAiConfig({ ...cfg, model: "gemini-9-pro" })?.textModels, { gemini: "gemini-9-pro" });
  assert.deepEqual(overridesFromAiConfig({ ...cfg, provider_preference: "groq", model: "new-model" })?.textOrder, ["groq"]);
});

test("engine: falls back to the next provider and reports which one failed", async () => {
  const { engine, metrics } = scriptedEngine((_req, provider) => {
    if (provider === "groq") throw new ProviderHttpError("HTTP 503: overloaded", 503, true);
    return "hello from gemini";
  });
  const out = await engine.generate({ purpose: "assistant", messages: [{ role: "user", content: "hi" }] });
  assert.equal(out.provider, "gemini");
  assert.equal(out.fallbackFrom.length, 1);
  assert.equal(out.fallbackFrom[0].provider, "groq");
  const stats = metrics.summary();
  assert.equal(stats.find((s) => s.provider === "groq")?.failures, 1);
  assert.equal(stats.find((s) => s.provider === "gemini")?.failures, 0);
});

test("engine: invalid JSON from one provider triggers fallback; all invalid throws instead of guessing", async () => {
  const schema = z.object({ answer: z.number() });
  const { engine } = scriptedEngine((_r, provider) => (provider === "groq" ? "not json at all" : '{"answer": 42}'));
  const out = await engine.generateJson({ purpose: "text_analysis", messages: [{ role: "user", content: "q" }] }, schema);
  assert.equal(out.data.answer, 42);
  assert.equal(out.provider, "gemini");

  const { engine: broken } = scriptedEngine(() => '{"answer": "forty-two"}');
  await assert.rejects(
    () => broken.generateJson({ purpose: "text_analysis", messages: [{ role: "user", content: "q" }] }, schema),
    (e: unknown) => e instanceof AiProvidersFailedError && e.attempts.length === 2
  );
});

test("engine: image requests only reach vision targets; none configured means unavailable", async () => {
  const { engine, calls } = scriptedEngine(() => "seen");
  const out = await engine.generate(IMAGE_REQ);
  assert.equal(out.provider, "gemini");
  assert.equal(out.model, "test-vision-model");
  assert.ok(calls.every((c) => c.provider === "gemini"));

  const { engine: textOnly } = scriptedEngine(() => "x", { GROQ_API_KEY: "k", AI_LOG_CALLS: "false" });
  await assert.rejects(() => textOnly.generate(IMAGE_REQ), AiUnavailableError);
  const { engine: none } = scriptedEngine(() => "x", { AI_LOG_CALLS: "false" });
  await assert.rejects(() => none.generate({ purpose: "assistant", messages: [{ role: "user", content: "hi" }] }), AiUnavailableError);
});

test("http: retries transient errors with backoff, fails fast on client errors, enforces timeout", async () => {
  let n = 0;
  const flaky: typeof fetch = async () => {
    n++;
    return n === 1 ? new Response("busy", { status: 429 }) : new Response('{"ok":true}', { status: 200 });
  };
  const res = await postJson({ url: "https://x", headers: {}, body: {}, timeoutMs: 1000, maxRetries: 2, fetchImpl: flaky, sleep: async () => {} });
  assert.equal(res.status, 200);
  assert.equal(n, 2);

  let m = 0;
  const bad: typeof fetch = async () => {
    m++;
    return new Response('{"error":{"message":"model not found"}}', { status: 404 });
  };
  await assert.rejects(
    () => postJson({ url: "https://x", headers: {}, body: {}, timeoutMs: 1000, maxRetries: 3, fetchImpl: bad, sleep: async () => {} }),
    (e: unknown) => e instanceof ProviderHttpError && e.status === 404 && /model not found/.test(e.message)
  );
  assert.equal(m, 1);

  const hang: typeof fetch = (_u, init) =>
    new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  await assert.rejects(
    () => postJson({ url: "https://x", headers: {}, body: {}, timeoutMs: 30, maxRetries: 0, fetchImpl: hang }),
    /Timed out after 30 ms/
  );
});

test("adapters: build correct Groq (OpenAI) and Gemini payloads including images and JSON mode", async () => {
  type Captured = { url: string; body: Record<string, unknown>; headers: Record<string, string> };
  const cap: { last: Captured | null } = { last: null };
  const capture =
    (responseBody: unknown): typeof fetch =>
    async (url, init) => {
      cap.last = { url: String(url), body: JSON.parse(String(init?.body)), headers: init?.headers as Record<string, string> };
      return new Response(JSON.stringify(responseBody), { status: 200 });
    };

  const groq = new OpenAiCompatibleAdapter(
    "groq",
    "https://api.groq.com/openai/v1",
    "gsk_test",
    capture({ choices: [{ message: { content: '{"a":1}' } }], usage: { prompt_tokens: 7, completion_tokens: 3 } })
  );
  const g = await groq.generate({ ...IMAGE_REQ, system: "sys", json: true }, { model: "vm", timeoutMs: 1000, maxRetries: 0 });
  assert.equal(g.text, '{"a":1}');
  assert.equal(g.usage.inputTokens, 7);
  assert.ok(cap.last);
  let captured = cap.last as Captured;
  const groqBody = captured.body as { messages: { role: string; content: unknown }[]; response_format: unknown };
  assert.equal(captured.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(groqBody.messages[0].role, "system");
  assert.deepEqual(groqBody.response_format, { type: "json_object" });
  assert.match(JSON.stringify(groqBody.messages[1].content), /data:image\/png;base64,AAAA/);

  const gemini = new GeminiAdapter(
    "https://generativelanguage.googleapis.com/v1beta",
    "AIza-test",
    capture({ candidates: [{ content: { parts: [{ text: "ok" }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 1 } })
  );
  await gemini.generate({ ...IMAGE_REQ, json: true }, { model: "gm", timeoutMs: 1000, maxRetries: 0 });
  captured = cap.last as Captured;
  assert.match(captured.url, /models\/gm:generateContent$/);
  assert.equal(captured.headers["x-goog-api-key"], "AIza-test");
  assert.match(JSON.stringify(captured.body), /"inline_data":\{"mime_type":"image\/png","data":"AAAA"\}/);
  assert.match(JSON.stringify(captured.body), /"responseMimeType":"application\/json"/);

  const empty = new GeminiAdapter("https://g", "k", capture({ promptFeedback: { blockReason: "SAFETY" } }));
  await assert.rejects(() => empty.generate(IMAGE_REQ, { model: "gm", timeoutMs: 1000, maxRetries: 0 }), /SAFETY/);
});

test("json extraction, secret redaction, metrics percentiles", () => {
  assert.deepEqual(extractJsonObject('Sure!\n```json\n{"x": 1}\n```'), { x: 1 });
  assert.equal(extractJsonObject("[1,2]"), null);
  const red = redactSecrets("bad key gsk_abcdefghijklmnop and AIzaSyA1234567890123456789012 Bearer abc.def");
  assert.equal(/gsk_abcdef|AIzaSyA123|abc\.def/.test(red), false);
  assert.equal(percentile([10, 20, 30, 40], 0.5), 20);
  assert.equal(percentile([], 0.5), null);
  const m = new AiMetrics();
  m.record({ at: "t", purpose: "assistant", provider: "groq", model: "a", ok: false, latencyMs: 5, inputTokens: null, outputTokens: null, error: "e" });
  assert.equal(m.summary()[0].failure_rate, 1);
});

test("secrets: production refuses missing or weak SECRET_KEY instead of using a public fallback", () => {
  assert.throws(() => requireSecretKey({ APP_ENV: "production" }), /SECRET_KEY/);
  assert.throws(() => requireSecretKey({ NODE_ENV: "production", SECRET_KEY: "dev-only-change-me" }), /SECRET_KEY/);
  assert.throws(() => requireSecretKey({ VERCEL_ENV: "production", SECRET_KEY: "short" }), /SECRET_KEY/);
  assert.equal(requireSecretKey({ APP_ENV: "production", SECRET_KEY: "x".repeat(40) }), "x".repeat(40));
  assert.equal(requireSecretKey({}), "dev-only-change-me");
});

test("engine: a stream that opens but yields nothing falls back to the next provider", async () => {
  const { engine } = scriptedEngine((_r, provider) => (provider === "groq" ? "" : "answer from gemini"));
  const out = await engine.stream({ purpose: "assistant", messages: [{ role: "user", content: "hi" }] });
  assert.equal(out.provider, "gemini");
  let text = "";
  for await (const chunk of out.stream) text += chunk;
  assert.equal(text, "answer from gemini");
});

test("Groq gpt-oss (reasoning model): low effort, no reasoning text, extra token room; clear error when budget runs out", async () => {
  let body: Record<string, unknown> = {};
  const fetchOk = (async (_url: string, init?: RequestInit) => {
    body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: "Move to higher ground." }, finish_reason: "stop" }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const groq = new OpenAiCompatibleAdapter("groq", "https://api.groq.com/openai/v1", "gsk_test", fetchOk);
  const out = await groq.generate(
    { purpose: "assistant", messages: [{ role: "user", content: "flood?" }], maxOutputTokens: 750 },
    { model: "openai/gpt-oss-120b", timeoutMs: 1000, maxRetries: 0 }
  );
  assert.equal(out.text, "Move to higher ground.");
  assert.equal(body.reasoning_effort, "low");
  assert.equal(body.include_reasoning, false);
  assert.ok((body.max_tokens as number) > 750);

  // Non-reasoning model keeps the plain request.
  await groq.generate({ purpose: "assistant", messages: [{ role: "user", content: "hi" }], maxOutputTokens: 300 }, { model: "llama-x", timeoutMs: 1000, maxRetries: 0 });
  assert.equal(body.max_tokens, 300);
  assert.equal(body.reasoning_effort, undefined);

  const fetchLen = (async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: "" }, finish_reason: "length" }] }), { status: 200 })) as unknown as typeof fetch;
  const starved = new OpenAiCompatibleAdapter("groq", "https://api.groq.com/openai/v1", "gsk_test", fetchLen);
  await assert.rejects(
    () => starved.generate({ purpose: "assistant", messages: [{ role: "user", content: "x" }] }, { model: "openai/gpt-oss-120b", timeoutMs: 1000, maxRetries: 0 }),
    /token budget/
  );
});

test("openai-compatible adapter retries without reasoning settings when a provider refuses them", async () => {
  const { OpenAiCompatibleAdapter } = await import("../server/intelligence/providers/openaiCompatible");
  const bodies: Record<string, unknown>[] = [];
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    bodies.push(body);
    if ("reasoning_effort" in body) {
      return new Response(JSON.stringify({ error: { message: "property 'reasoning_effort' is unsupported" } }), { status: 400 });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const a = new OpenAiCompatibleAdapter("groq", "https://example.test/v1", "k", fakeFetch);
  const out = await a.generate(
    { purpose: "assistant", messages: [{ role: "user", content: "hi" }] },
    { model: "openai/gpt-oss-120b", timeoutMs: 2000, maxRetries: 0 }
  );
  assert.equal(out.text, "ok");
  assert.equal(bodies.length, 2);
  assert.ok(!("reasoning_effort" in bodies[1]));
});

test("aiFailureReason gives a safe, specific reason", async () => {
  const { aiFailureReason } = await import("../server/ai");
  assert.match(aiFailureReason(new Error("groq/x: HTTP 401: Invalid API Key")), /key on the server was rejected/);
  assert.match(aiFailureReason(new Error("HTTP 429: Rate limit reached for tokens per minute")), /usage limit/);
  assert.match(aiFailureReason(new Error("HTTP 404: The model `x` does not exist")), /AI model.* is not available/);
  assert.match(aiFailureReason(new Error("HTTP 413: Request too large")), /larger than/);
  assert.doesNotMatch(aiFailureReason(new Error("HTTP 401 gsk_secret123")), /gsk_/);
});

test("a retired model falls back to an active model from the provider's own list", async () => {
  const { OpenAiCompatibleAdapter, pickTextModel } = await import("../server/intelligence/providers/openaiCompatible");
  const asked: string[] = [];
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("/models")) {
      return new Response(JSON.stringify({ data: [
        { id: "whisper-large-v3", active: true },
        { id: "openai/gpt-oss-20b", active: true },
        { id: "openai/gpt-oss-120b", active: false },
      ] }), { status: 200 });
    }
    const body = JSON.parse(String(init?.body)) as { model: string };
    asked.push(body.model);
    if (body.model === "old-model") {
      return new Response(JSON.stringify({ error: { message: "The model `old-model` does not exist", code: "model_not_found" } }), { status: 404 });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const a = new OpenAiCompatibleAdapter("groq", "https://fallback.test/v1", "k", fakeFetch);
  const out = await a.generate(
    { purpose: "assistant", messages: [{ role: "user", content: "hi" }] },
    { model: "old-model", timeoutMs: 2000, maxRetries: 0 }
  );
  assert.equal(out.text, "ok");
  assert.equal(out.model, "openai/gpt-oss-20b");
  // Second call goes straight to the substitute.
  await a.generate({ purpose: "assistant", messages: [{ role: "user", content: "hi" }] }, { model: "old-model", timeoutMs: 2000, maxRetries: 0 });
  assert.deepEqual(asked, ["old-model", "openai/gpt-oss-20b", "openai/gpt-oss-20b"]);
  assert.equal(pickTextModel(["whisper-large-v3", "llama-guard-4"], "x"), null);
});

test("failure reason names the missing model", async () => {
  const { aiFailureReason } = await import("../server/ai");
  assert.match(
    aiFailureReason(new Error("All AI providers failed (groq/llama-3.3-70b-versatile: HTTP 404: model not found)")),
    /"llama-3.3-70b-versatile" is not available/
  );
});
