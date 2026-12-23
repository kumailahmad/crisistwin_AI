# AI Intelligence Engine and disaster detection

All AI calls in CrisisTwin go through one engine in `frontend/src/lib/server/intelligence/`. Detection logic built on it lives in `frontend/src/lib/server/detection/`.

## Layout

```
lib/server/intelligence/
  types.ts        provider-neutral request/result contracts, ProviderAdapter interface
  config.ts       env-driven provider + model configuration, admin overrides, target resolution
  http.ts         POST with per-attempt timeout, retry with jittered backoff (408/429/5xx/network only), SSE reader
  providers/
    openaiCompatible.ts   Groq and any OpenAI-compatible API
    gemini.ts             Google Gemini generateContent / streamGenerateContent
  engine.ts       IntelligenceEngine: target selection, fallback, JSON validation, rate cap, metrics
  metrics.ts      bounded per-instance call log: latency p50/p95, tokens, failure rate, last error
  transcription.ts   Whisper speech-to-text request (Groq)
  json.ts         JSON extraction + zod validation of model output
lib/server/detection/
  taxonomy.ts     18 detailed hazard categories, mapping to routable IncidentType values
  imageAnalysis.ts   vision analysis -> structured result, deterministic post-processing
  textAnalysis.ts    report text -> type, urgency, places, people at risk, needs, missing info
  voiceAnalysis.ts   voice recording -> transcript, translations and the same facts as textAnalysis
  location.ts     GPS + stored district boundaries -> district; AI place names only raise conflicts
  fusion.ts       combines all evidence, labels each fact confirmed / ai_inferred / unverified / conflicting
lib/server/ai.ts             assistant prompt policy on top of the engine (public API unchanged)
lib/server/evidenceVerification.ts   upload-time photo check, now using imageAnalysis
lib/server/routingAgent.ts   incident pipeline, now using detection + deterministic routing rules
lib/server/aiAdminApi.ts     admin endpoints for engine status, live tests, per-incident assessment
```

## Rules the code enforces

- **Models come from configuration.** Model IDs are read from env vars; the only built-in defaults are in `MODEL_DEFAULTS` (`config.ts`) with the date they were checked. Admin overrides use `provider:model`.
- **Images only go to vision models.** A request containing an image is routed only to targets configured as `vision`. Groq has no default vision model: set `GROQ_VISION_MODEL` only to a model Groq documents as accepting images.
- **No fabricated answers.** If no provider is configured the engine throws `AiUnavailableError`; if all fail it throws `AiProvidersFailedError` listing each attempt. Model output must parse and pass a zod schema, otherwise the next provider is tried. A missing `confidence` is invalid output, never filled in.
- **Photos are evidence, not proof.** `requires_human_verification` is always `true`. Below 0.5 confidence or for unusable images a "crisis" answer is downgraded to `uncertain`. Selfies, personal photos, unrelated images and screenshots are rejected by the existing deterministic decision table; ambiguous ones go to admin review; AI failure means `pending_review`.
- **Location is not guessed.** District comes from point-in-polygon on stored boundaries (or the reporter's selection if no boundary matches). Place names the model extracts from text are compared and produce conflict notes only.
- **AI does not dispatch.** The routing agent uses AI output only as a suggestion above the admin confidence threshold; departments come from deterministic routing rules. AI never lowers the reporter's severity.
- **Untrusted text is delimited.** Citizen text is placed inside tags with `<`/`>` stripped, and the system prompt tells the model to treat it as data.
- **Keys stay on the server.** `describeSettings` and the admin endpoints report only whether a key is set. Error messages pass through `redactSecrets`.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `GROQ_API_KEY`, `GEMINI_API_KEY` | – | enable a provider |
| `AI_PROVIDER_ORDER` | `groq,gemini,openai_compatible` | text fallback order (legacy `AI_PROVIDER=groq\|gemini` pins one) |
| `AI_VISION_PROVIDER_ORDER` | same as text | image fallback order |
| `GROQ_TEXT_MODEL` (or legacy `GROQ_MODEL`) | `openai/gpt-oss-120b` | |
| `GROQ_VISION_MODEL` | none | must be a vision model |
| `GEMINI_TEXT_MODEL` (or legacy `GEMINI_MODEL`) | `gemini-3.5-flash-lite` | |
| `GEMINI_VISION_MODEL` | `gemini-3.6-flash` | |
| `GEMINI_AUDIO_MODEL` | `gemini-3.8-flash` | listens to voice reports |
| `GROQ_TRANSCRIBE_MODEL` | `whisper-large-v3` | Urdu and English speech when Gemini is not available |
| `AI_AUDIO_TIMEOUT_MS` | 35000 | per attempt |
| `OPENAI_COMPAT_BASE_URL`, `_API_KEY`, `_TEXT_MODEL`, `_VISION_MODEL` | – | any OpenAI-compatible API (https only) |
| `AI_ENABLED` | `true` | global kill switch |
| `AI_TIMEOUT_MS` / `AI_VISION_TIMEOUT_MS` | 20000 / 35000 | per attempt |
| `AI_MAX_RETRIES` | 1 | transient errors only |
| `AI_PROVIDER_MAX_RPM` | 0 (off) | per provider, per instance |
| `AI_LOG_CALLS` | `true` | one JSON log line per call (no prompts, no keys) |
| `CRON_SECRET` | unset | enables `POST /api/v1/jobs/run` for an external scheduler (see `docs/AUTONOMOUS_PROCESSING.md`) |
| `SECRET_KEY` | – | **required in production**, 32+ chars; the app now refuses to sign sessions without it |

Defaults were checked on 2026-12-12 against the Groq and Gemini model/deprecation pages. Providers retire models frequently; pin explicit IDs in production and run `npm run ai:check`.

## Voice

| Language | With `GEMINI_API_KEY` | Only `GROQ_API_KEY` |
|---|---|---|
| Urdu, English | Gemini, Whisper as fallback | Whisper |
| Pashto, Balochi | Gemini | no transcript; the recording is still delivered |

Accuracy for Pashto and Balochi has **not** been measured here. Google does not list either language
for its dedicated transcription model, and published benchmarks put Whisper near 90 % word error rate
for Pashto, so Whisper is never used for it. Test with real recordings from native speakers before
relying on the transcripts. Staff always get the recording and are told the text is written by AI.

Recordings are personal data. Google may use prompts sent on the free Gemini tier to improve its
products, so use a paid key in production.

## Admin API

| Method & path | What it does |
|---|---|
| `GET /api/v1/admin/ai/engine` | providers, resolved text/vision targets, per-model metrics, last 50 calls |
| `POST /api/v1/admin/ai/engine/test` | one live JSON round-trip per configured text target |
| `GET /api/v1/admin/incidents/{id}/ai-assessment` | stored multi-evidence assessment |
| `POST /api/v1/admin/incidents/{id}/ai-assessment` | re-run analysis; does not change status or routing |

The assessment is admin-only and is not included in citizen or public incident responses.

## Commands

```bash
cd frontend
npm test                 # unit tests (no network; providers are scripted fakes)
npm run ai:check         # live check of configured providers (needs keys)
npm run eval:images -- ../eval/images/manifest.json   # measured image-detection accuracy, see eval/README.md
```

## Adding a provider

Implement `ProviderAdapter` (`generate`, `stream`), add its id to `PROVIDER_IDS`, its settings to `loadEngineSettings`, and a branch in `defaultAdapterFactory`. Nothing else in the app changes.
