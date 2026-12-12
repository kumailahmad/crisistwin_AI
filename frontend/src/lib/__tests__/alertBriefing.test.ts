import assert from "node:assert/strict";
import test from "node:test";
import { buildBriefingFacts, clearBriefingCache, generateBriefing } from "../server/alertBriefing";
import type { IntelligenceEngine } from "../server/intelligence/engine";
import type { AlertItem } from "../types";

const NOW = Date.parse("2026-12-12T12:00:00Z");

function alert(id: number, districts: number[], extra: Partial<AlertItem> = {}): AlertItem {
  return {
    id,
    title: `Flood warning ${id}`,
    message: "River levels rising.",
    severity: "warning",
    hazard_type: "flood",
    district_ids: districts,
    district_names: districts.map((d) => `D${d}`),
    safety_instructions: "Move to higher ground.",
    status: "published",
    source: "PDMA",
    created_by: 1,
    created_at: "2026-12-12T08:00:00Z",
    published_at: "2026-12-12T08:00:00Z",
    expires_at: null,
    delivery_count: 0,
    ...extra,
  };
}

const scopeAll = { districtId: null, districtName: null, centroid: null };

test("briefing facts: only active published alerts for the scope, forecasts and nearby recent quakes", () => {
  const facts = buildBriefingFacts({
    now: NOW,
    alerts: [
      alert(1, [5]),
      alert(2, [7]),
      alert(3, [5], { status: "draft" }),
      alert(4, [5], { expires_at: "2026-12-11T00:00:00Z" }),
    ],
    weather: [
      { district: "D5", watches: [{ kind: "heavy_rain", date: "2026-12-13", detail: "30 mm" }] },
      { district: "D7", watches: [{ kind: "extreme_heat", date: "2026-12-13", detail: "46 °C" }] },
    ] as never,
    quakes: [
      { id: "a", magnitude: 4.6, place: "near Quetta", time: "2026-12-11T00:00:00Z", depth_km: 10, lat: 30.2, lon: 67, url: null, tsunami: false },
      { id: "b", magnitude: 3.0, place: "small", time: "2026-12-11T00:00:00Z", depth_km: 10, lat: 30.2, lon: 67, url: null, tsunami: false },
      { id: "c", magnitude: 5.0, place: "far away", time: "2026-12-11T00:00:00Z", depth_km: 10, lat: 25, lon: 61, url: null, tsunami: false },
    ],
    scope: { districtId: 5, districtName: "D5", centroid: { lat: 30.18, lon: 66.99 } },
  });
  assert.deepEqual(
    facts.map((f) => f.id),
    ["A1", "W1", "Q1"]
  );
  assert.match(facts[0].text, /Flood warning 1/);
  assert.match(facts[1].text, /not an official warning/);
  assert.match(facts[2].text, /M4.6/);
});

test("no facts: fixed quiet message and no AI call", async () => {
  clearBriefingCache();
  let called = 0;
  const engine = { generateJson: async () => { called++; throw new Error("should not be called"); } } as unknown as IntelligenceEngine;
  const b = await generateBriefing({ scope: scopeAll, facts: [], sourcesMissing: [], engine, now: NOW });
  assert.equal(b.status, "quiet");
  assert.equal(b.ai, null);
  assert.equal(called, 0);
  assert.doesNotMatch(b.summary_en, /\bsafe\b(?! )/);
});

test("AI briefing: unknown citations are dropped, result is cached, failures propagate", async () => {
  clearBriefingCache();
  const facts = buildBriefingFacts({ now: NOW, alerts: [alert(1, [5])], weather: null, quakes: null, scope: scopeAll });
  let calls = 0;
  const engine = {
    generateJson: async () => {
      calls++;
      return {
        text: "{}",
        provider: "groq",
        model: "test-model",
        latencyMs: 1,
        usage: { inputTokens: null, outputTokens: null },
        fallbackFrom: [],
        data: { headline: "Flood warning in D5", summary_en: "An official flood warning is active.", summary_ur: "سیلاب کا الرٹ", actions: ["Move to higher ground"], cited: ["A1", "Z9"] },
      };
    },
  } as unknown as IntelligenceEngine;
  const b = await generateBriefing({ scope: scopeAll, facts, sourcesMissing: ["USGS earthquakes"], engine, now: NOW });
  assert.equal(b.status, "ready");
  assert.deepEqual(b.cited, ["A1"]);
  assert.deepEqual(b.sources_missing, ["USGS earthquakes"]);
  assert.equal(b.ai?.model, "test-model");
  await generateBriefing({ scope: scopeAll, facts, sourcesMissing: [], engine, now: NOW + 1000 });
  assert.equal(calls, 1, "second call within TTL is served from cache");

  clearBriefingCache();
  const failing = { generateJson: async () => { throw new Error("All AI providers failed"); } } as unknown as IntelligenceEngine;
  await assert.rejects(generateBriefing({ scope: scopeAll, facts, sourcesMissing: [], engine: failing, now: NOW }), /providers failed/);
});
