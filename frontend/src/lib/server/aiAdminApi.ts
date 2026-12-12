import type { NextResponse } from "next/server";
import { z } from "zod";
import { overridesFromAiConfig } from "./ai";
import { analyzeIncidentEvidence } from "./routingAgent";
import { noStoreJson } from "./responseCache";
import {
  aiMetrics,
  AiProvidersFailedError,
  AiUnavailableError,
  describeSettings,
  getIntelligenceEngine,
} from "./intelligence";
import { addAudit, saveStoreAsync, type Store, type StoredUser } from "./store";

const HealthCheckSchema = z.object({ ok: z.literal(true) });

function err(status: number, detail: string): NextResponse {
  return noStoreJson({ detail }, { status });
}

/**
 * Admin endpoints for the AI Intelligence Engine:
 *   GET  admin/ai/engine                       configuration (no secrets) and per-model metrics
 *   POST admin/ai/engine/test                  live round-trip to each configured text target
 *   GET  admin/incidents/{id}/ai-assessment    stored multi-evidence assessment
 *   POST admin/incidents/{id}/ai-assessment    re-run analysis (does not change routing)
 */
export async function handleAiAdminRoutes(params: {
  segs: string[];
  method: string;
  store: Store;
  requireAdmin: () => StoredUser | NextResponse;
}): Promise<NextResponse | null> {
  const { segs, method, store } = params;
  const route = segs.join("/");
  const engine = getIntelligenceEngine();

  if (route === "admin/ai/engine" && method === "GET") {
    const admin = params.requireAdmin();
    if ("headers" in admin) return admin;
    const overrides = overridesFromAiConfig(store.aiConfig);
    return noStoreJson({
      settings: describeSettings(engine.settings(overrides)),
      metrics: aiMetrics.summary(),
      recent_calls: aiMetrics.recent(50),
      note: "Metrics are collected per server instance since its last start.",
    });
  }

  if (route === "admin/ai/engine/test" && method === "POST") {
    const admin = params.requireAdmin();
    if ("headers" in admin) return admin;
    const overrides = overridesFromAiConfig(store.aiConfig);
    const targets = engine.targets("text", overrides);
    if (!targets.length) return err(503, "No AI provider is configured on this server");
    const results = [];
    for (const target of targets) {
      // Pin each target in turn so every provider is exercised, not just the first that works.
      const pinned = {
        ...overrides,
        textOrder: [target.provider],
        textModels: { ...overrides?.textModels, [target.provider]: target.model },
      };
      try {
        const out = await engine.generateJson(
          {
            purpose: "health_check",
            messages: [{ role: "user", content: 'Reply with the JSON object {"ok": true} and nothing else.' }],
            maxOutputTokens: 30,
            temperature: 0,
          },
          HealthCheckSchema,
          { overrides: pinned }
        );
        results.push({ ...target, ok: true, latency_ms: out.latencyMs, error: null });
      } catch (e) {
        const message =
          e instanceof AiProvidersFailedError ? e.attempts.map((a) => a.message).join("; ") : e instanceof Error ? e.message : "failed";
        results.push({ ...target, ok: false, latency_ms: null, error: message });
      }
    }
    addAudit(store, admin.id, "ai_engine_test", "ai_engine", null, {
      results: results.map((r) => ({ provider: r.provider, model: r.model, ok: r.ok })),
    });
    return noStoreJson({ tested_at: new Date().toISOString(), results });
  }

  if (segs[0] === "admin" && segs[1] === "incidents" && segs.length === 4 && segs[3] === "ai-assessment") {
    const admin = params.requireAdmin();
    if ("headers" in admin) return admin;
    const id = Number(segs[2]);
    const inc = store.incidents.find((i) => i.id === id);
    if (!inc) return err(404, "Incident not found");

    if (method === "GET") {
      return noStoreJson({ incident_id: inc.id, code: inc.code, assessment: inc.ai_assessment ?? null });
    }
    if (method === "POST") {
      if (!engine.isAvailable("text", overridesFromAiConfig(store.aiConfig))) {
        return err(503, "No AI provider is configured on this server");
      }
      try {
        const analysis = await analyzeIncidentEvidence(store, inc, {
          analyzeImages: store.agentConfig.analyze_images_with_vision,
          confidenceThreshold: store.agentConfig.confidence_threshold,
          visionModel: store.agentConfig.vision_model,
          textModel: store.agentConfig.classification_model,
        });
        inc.ai_assessment = {
          fused: analysis.fused,
          location: analysis.location,
          text: analysis.text,
          images: analysis.images,
          errors: analysis.errors,
          analyzed_at: new Date().toISOString(),
        };
        addAudit(store, admin.id, "ai_reanalyze", "incident", inc.id, { errors: analysis.errors.length });
        await saveStoreAsync(store, { scopes: ["incidents", "audit"] });
        return noStoreJson({ incident_id: inc.id, code: inc.code, assessment: inc.ai_assessment });
      } catch (e) {
        if (e instanceof AiUnavailableError) return err(503, e.message);
        console.error(JSON.stringify({ event: "ai_reanalyze_failed", incident_id: inc.id, error: String(e) }));
        return err(502, "AI analysis failed. The report is unchanged.");
      }
    }
  }

  return null;
}
