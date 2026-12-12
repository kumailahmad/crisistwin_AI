# CrisisTwin AI: Architecture Audit and Implementation Roadmap

Audit date: 2026-12-12. Commit audited: `d3e9181` (main).

Baseline measured before any change:

| Check | Result |
|---|---|
| `tsc --noEmit` | clean |
| Unit tests (`node:test` via tsx, `src/lib/__tests__/core.test.ts`) | 26 / 26 pass |
| `next build` (production) | succeeds, ~104 kB shared first-load JS |
| Android build | not run (no Android SDK in the audit environment) |
| Live AI provider calls | not run (no API keys in the audit environment) |

## 1. What the repository actually contains

The README describes a Python FastAPI backend (`backend/app/...`, 31 pytest tests, `uvicorn app.main:app`). **That code is not in the repository.** `backend/` holds only a README, Dockerfile, `.env.example` and `districts.geojson`. `docker-compose.yml` builds `./backend`, so `docker compose up` cannot work.

The working backend is a Next.js App Router catch-all handler:

| Layer | Location | Notes |
|---|---|---|
| HTTP API | `frontend/src/app/api/v1/[...path]/route.ts` (3,105 lines) | ~90 endpoints in one `if` chain |
| Department routing API | `frontend/src/lib/server/departmentApi.ts` (1,152 lines) | |
| AI assistant | `frontend/src/lib/server/ai.ts` | Groq + Gemini, text only, streaming |
| Image evidence check | `frontend/src/lib/server/evidenceVerification.ts` | Groq/Gemini vision, HMAC-signed result token |
| Routing "agent" | `frontend/src/lib/server/routingAgent.ts` (1,061 lines) | Groq-only vision summary + classification, then deterministic rules |
| Rule engine | `frontend/src/lib/server/routingEngine.ts` | deterministic, tested |
| Persistence | `store.ts` + `supabaseDb.ts` (1,988 lines) | whole app state held as one in-memory `Store`, written back to Postgres per request |
| Android | `app/` | Jetpack Compose shell around a WebView pointing at `https://crisistwin-ai.vercel.app/` |

Supabase is used as plain PostgreSQL through `pg` (or the REST API with the service role key). Supabase Auth is not used; the app issues its own HS256 JWT in an HttpOnly cookie.

## 2. Findings

Severity: **C** critical, **H** high, **M** medium, **L** low.

### 2.1 AI integration

| # | Sev | Finding | Evidence |
|---|---|---|---|
| A1 | C | Every hardcoded default model has been retired by its provider in 2026: `llama-3.3-70b-versatile` and `llama-3.1-8b-instant` (Groq, 16 Aug 2026 for free/dev tiers), `meta-llama/llama-4-scout-17b-16e-instruct` (17 Jul 2026), `llama-4-maverick` (9 Mar 2026), `gemini-2.0-flash` (1 Jun 2026). Unless env vars override them, the assistant, the image check and the routing agent all fail today. | `ai.ts`, `evidenceVerification.ts`, `routingAgent.ts`, `store.ts` defaults. Sources: console.groq.com/docs/deprecations, ai.google.dev/gemini-api/docs/deprecations |
| A2 | H | Three separate, divergent provider clients (assistant, evidence verifier, routing agent), each with its own retry, timeout, fallback and model logic. | same files |
| A3 | H | Routing agent is Groq-only; Gemini fallback is ignored there. | `routingAgent.ts:753` |
| A4 | H | Routing agent defaults confidence to **0.7** when the model omits it. That fabricates a confidence value which then gates auto-assignment. | `classifyIncidentWithGroq` |
| A5 | H | Gemini vision fallback uses the *text* model setting (`aiConfig.model`), not a vision model setting; Groq vision falls through a hardcoded list of retired models. | `callGeminiVisionClassifier`, `callGroqVisionClassifier` |
| A6 | M | No usage metering (tokens, latency, failure rate) per provider; AI logs only record assistant chats. | `store.aiLogs` |
| A7 | M | Image output schema is a 6-way relevance label only. No incident category, hazards, objects, severity estimate or recommended actions. Text reports are not analysed for location references, people in danger or missing information. | `buildVisionPrompt` |
| A8 | M | Rate limiting is in-memory per process; on Vercel each instance has its own counters. | `auth.ts` |
| A9 | L | Prompt-injection surface: citizen description is interpolated directly into the vision prompt. Bounded to 300 chars, but not delimited. | `buildVisionPrompt` |

What is already good and must be kept: the deterministic evidence decision engine (`decideEvidenceOutcome`) never auto-verifies uncertain or AI-unavailable photos; routing uses deterministic rules and keeps human review when AI fails; the assistant prompt forbids inventing phone numbers and grounds answers in stored records; secrets for notification integrations are AES-256-GCM encrypted.

### 2.2 Security

| # | Sev | Finding |
|---|---|---|
| S1 | C | `SECRET_KEY` falls back to the literal `"dev-only-change-me"` in **all** environments. If the variable is missing in production, anyone can forge admin JWTs and evidence tokens. (`auth.ts:4`, `evidenceVerification.ts:128`) |
| S2 | H | Android release build is signed with the debug keystore (`storePassword = "android"`), and the keystore file is not in the repo, so release builds also fail. |
| S3 | M | Evidence photos are stored as base64 inside the app-state payload in Postgres. Fine for a prototype, but every load pulls every photo into memory. Should move to private object storage (Supabase Storage, signed URLs). |
| S4 | M | RLS is enabled on all `ct_*` tables with no policies. Correct as "deny all to anon", but it means the browser can never use Supabase directly; document this as intended. |
| S5 | L | 611 Next.js dev build artifacts (`frontend/.next-dev/`), `tsconfig.tsbuildinfo` and `.gradle/` caches are committed. No `.gitignore` exists. No secrets were found in history (searched for Groq, Google, Supabase and JWT key patterns). |

Good: scrypt password hashing, constant-time comparisons, HttpOnly cookies with origin check for mutations, EXIF/GPS stripping and magic-byte validation of uploads, SSRF guard on outbound webhook URLs, CSV formula-injection escaping.

### 2.3 Architecture and performance

| # | Sev | Finding |
|---|---|---|
| P1 | H | Whole-state persistence: every mutating request serialises the full `Store` (users, incidents with photos, logs) and syncs it to ~24 tables. Cost grows with total data, concurrent writers on serverless instances need a merge layer (`storeMerge.ts`), and photo blobs live in memory. This is the main scalability limit. |
| P2 | H | 3,105-line route handler with ~90 endpoints in one function. Hard to test, review and secure. |
| P3 | M | No PostGIS. District lookup is a point-in-polygon loop in JS over 26 simplified geoBoundaries polygons (older division; Balochistan now has more districts). |
| P4 | M | README claims (FastAPI, 31 pytest tests, Docker stack) do not match the code. |
| P5 | L | Duplicate `INCIDENT_TYPES` sets in `route.ts` and `routingAgent.ts`; unused root `package.json` deps (`pg` duplicated at root and frontend); `bun.lock` alongside `package-lock.json`. |

### 2.4 GIS, risk and simulation

Risk scoring (`lib/demo/riskEngine.ts`) is honest: missing inputs are excluded rather than zeroed, and below 50 % factor coverage no score is produced. Simulations are labelled as indicator-based. There are **no** live data integrations (rainfall, river level, satellite, DEM); inputs are typed in by admins. The RainViewer radar overlay is the only live layer. Resource directory has real sourced phone numbers labelled by confidence.

### 2.5 Android

The app is a WebView wrapper with GPS permission bridging and a photo picker. There is no native camera capture, no notifications (FCM), no offline storage beyond what the web PWA does, and no tests. Release signing is broken (S2).

### 2.6 Tests

26 unit tests cover auth, geo, risk engine, routing rules, image security and the evidence decision engine (with the vision call stubbed). There are no API/integration tests, no UI tests, no Android tests, and no test script in `package.json`. AI accuracy has never been measured against a labelled dataset.

## 3. Roadmap

Each phase ends with: typecheck, unit tests, production build, a security review of the diff, and a docs update.

**Phase 1: AI Intelligence Engine. Done in branch `feat/ai-intelligence-engine`** (see docs/AI_ENGINE.md).
`frontend/src/lib/server/ai/`: provider adapter interface; Groq, Gemini and generic OpenAI-compatible adapters; env-driven model registry with explicit `vision` capability (a model is only used for images if configured as vision-capable); ordered fallback chain; per-call timeout, retry with jitter for 429/5xx only; JSON-mode structured output with schema validation; usage/latency/failure metrics; structured logs. Remove hardcoded retired model names. Fail closed on missing `SECRET_KEY` in production.

**Phase 2: Multimodal disaster detection. Done in the same branch** for the server side (image, text, location, fusion, wired into the evidence check and routing agent, admin assessment API). Admin UI to display the assessment moves to Phase 3.
Image analysis returning the structured schema (category, objects, hazards, severity estimate, confidence, actions, `requires_human_verification`), with irrelevant images rejected and ambiguous ones marked uncertain. Text analysis (incident type, location references, urgency, people at risk, missing info). Location intelligence that trusts validated GPS + district polygons over AI location guesses. Evidence fusion with explicit `confirmed / ai_inferred / unverified / conflicting` labels and duplicate detection. Wire into the existing evidence check and routing agent without changing the deterministic decision rules.

**Phase 3: Routing integration and AI Control Center.** Routing agent uses the engine (Gemini fallback, no invented confidence). Admin Control Center: provider/model/vision model selection, thresholds, fallback order, usage and error metrics, processing history. Keys stay server-side.

**Phase 4: Persistence and security hardening.** Move evidence images to private Supabase Storage with signed URLs; Postgres-backed rate limiting; split the catch-all route into per-domain handlers; add `.gitignore` and remove committed build artefacts; fix Android release signing via env-provided keystore.

**Phase 5: GIS and risk.** PostGIS migration for boundaries and incident points; updated district boundary set; clustering; adapters for authoritative data (PMD / NDMA / Open-Meteo or similar) with source, timestamp and confidence labels. No data source is shown unless it is actually fetched.

**Phase 6: Assistant.** Move to the engine, add image input on vision-capable models, keep streaming, keep grounding rules; Balochi quality caveat in UI.

**Phase 7: Android.** Native camera capture, FCM notifications, Room-backed offline drafts with sync, instrumented tests.

**Phase 8: Evaluation.** Documented, licensed evaluation image set (flood, fire, landslide, structural, road damage, non-crisis, ambiguous) with a harness that reports accuracy, false positive/negative rates, latency, failure rate and calibration per provider. Results are published as measured, never assumed.

## 4. Status after phases 1–2

| Check | Result |
|---|---|
| `tsc --noEmit` | clean |
| Unit tests | 47 / 47 pass (26 existing, updated for the new image schema, + 21 new) |
| `next build` | succeeds |
| Smoke test (`next start`, production mode, no AI keys) | health OK; admin engine endpoint returns config without keys; engine test and re-analysis return 503 "not configured" instead of a fabricated answer; unauthenticated access returns 401 |
| Live provider tests | not run: no API keys available here. Run `npm run ai:check` |
| Image detection accuracy | not measured: no dataset or keys. Harness ready: `npm run eval:images` (eval/README.md) |

Security fixes included: `SECRET_KEY` now fails closed in production (S1); build artefacts removed from git and `.gitignore` added (S5); `docker-compose.yml` no longer points at the missing FastAPI service (P4); fabricated 0.7 confidence removed (A4); retired model defaults removed (A1).

## 5. What needs the owner

- API keys (`GROQ_API_KEY`, `GEMINI_API_KEY`) to run live provider tests and the evaluation harness.
- Push access: add `kumailahmedkakarr` as a collaborator on `kumailahmad/crisistwin_AI`, or connect that account.
- A decision on whether to restore the missing FastAPI backend or formally retire it (recommendation: retire it and fix README/docker-compose, since the Next.js API is the one deployed).

## 5. Status after phase 3 (autonomous processing)

- Durable AI job queue with retries, stale-lock recovery and admin retry. See `docs/AUTONOMOUS_PROCESSING.md`.
- Reports are analysed without an admin online; dispatch without a person only under explicit admin rules. "Require human verification" now defaults to on for new installs.
- Admin review actions (approve, reject, request info, correct) with audit entries.
- Location-pending reports (no invented coordinates; the form no longer pins district centroids).
- Citizen tracking timeline.
- Still open: tehsil boundaries / reverse geocoding, photos in object storage (S3), Postgres-backed rate limiting, splitting `route.ts`, Android native features.
