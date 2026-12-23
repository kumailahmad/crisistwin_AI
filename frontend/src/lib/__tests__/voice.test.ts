/**
 * Voice reports. AI answers are scripted, so these tests check what the platform does with a
 * recording and with model output. They say nothing about how well a real model understands
 * Urdu, Pashto or Balochi.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { AudioValidationError, detectAudioType, validateVoiceUpload } from "../server/audioSecurity";
import { analyzeVoice } from "../server/detection";
import { drainIncidentJobs } from "../server/incidentJobs";
import { loadEngineSettings } from "../server/intelligence/config";
import { IntelligenceEngine } from "../server/intelligence/engine";
import { ProviderHttpError } from "../server/intelligence/errors";
import { AiMetrics } from "../server/intelligence/metrics";
import type { Transcription } from "../server/intelligence/transcription";
import { requestHasAudio, type GenerateRequest, type ProviderAdapter, type ProviderId } from "../server/intelligence/types";
import { addReportInfo, missingReportInfo } from "../server/reportInfo";
import { enqueueIncidentAnalysis } from "../server/jobs";
import { buildPrivacySafeDispatchPayload } from "../server/routingAgent";
import { defaultAgentConfig, getStore, isPubliclyConfirmed, type Store, type StoredIncident } from "../server/store";
import { departmentReached, voiceFallbackDepartment, voiceNoteInfo, voicePlaceholderDescription } from "../server/voiceReports";
import type { Department, RoutingRule, VoiceLanguage } from "../types";

const HOUR = 3600_000;
const BOTH = { GROQ_API_KEY: "g", GEMINI_API_KEY: "k", AI_LOG_CALLS: "false" };
const GROQ_ONLY = { GROQ_API_KEY: "g", AI_LOG_CALLS: "false" };

const facts = {
  is_emergency_report: true,
  incident_category: "flood",
  urgency: "critical",
  location_references: [],
  people_in_danger: { mentioned: true, estimated_count: 4, details: null },
  infrastructure_damage: [],
  assistance_needed: ["rescue"],
  missing_information: [],
  confidence: 0.9,
  summary: "Flood water has entered homes.",
  detected_language: "ps",
};
const heard = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    ...facts,
    speech_present: true,
    spoken_language: "ps",
    transcript: "سېلاب راغلی",
    translation_ur: "سیلاب آ گیا ہے",
    translation_en: "A flood has come",
    understanding_confidence: 0.85,
    ...over,
  });

function engine(env: Record<string, string>, answer: (req: GenerateRequest) => string, whisper?: () => Transcription) {
  const calls: string[] = [];
  const factory = (s: { id: ProviderId }): ProviderAdapter => ({
    id: s.id,
    async generate(req, opts) {
      calls.push(`${s.id}:${requestHasAudio(req) ? "audio" : "text"}`);
      return { text: answer(req), provider: s.id, model: opts.model, usage: { inputTokens: 1, outputTokens: 1 } };
    },
    async stream() {
      throw new Error("not used");
    },
  });
  const e = new IntelligenceEngine(() => loadEngineSettings(env), factory, new AiMetrics(), 0, async () => {
    calls.push("whisper");
    if (!whisper) throw new ProviderHttpError("HTTP 500", 500, false);
    return whisper();
  });
  return { engine: e, calls };
}

function department(id: number, name: string, over: Partial<Department> = {}): Department {
  const now = new Date().toISOString();
  return {
    id, name, description: null, department_type: "rescue", assigned_district_ids: [], supported_categories: [],
    primary_contact_name: null, contact_email: null, contact_phone: null, notification_channel: "email", webhook_url: null,
    backup_department_id: null, priority_weight: 1, is_active: true, contacts: [], created_at: now, updated_at: now, ...over,
  };
}

function floodRule(target: number): RoutingRule {
  const now = new Date().toISOString();
  return {
    id: 1, name: "Floods", description: null, enabled: true, is_fallback: false, priority_order: 1, incident_categories: ["flood"],
    district_ids: [], severities: [], min_people_affected: null, require_photos: false, keywords: null, target_department_id: target,
    backup_department_id: null, set_priority: null, send_notification: true, escalation_minutes: 30, created_at: now, updated_at: now,
  };
}

function setup(over: Partial<Store> = {}): Store {
  const s = getStore();
  Object.assign(s, {
    incidents: [], aiJobs: [], incidentAssignments: [], notificationLogs: [], notificationIntegrations: [], agentExecutionLogs: [],
    departments: [department(1, "Rescue 1122"), department(2, "PDMA Balochistan", { department_type: "disaster_management" })],
    routingRules: [floodRule(1)],
    // Human verification stays required, as in a new install: voice reports must not wait for it.
    agentConfig: { ...defaultAgentConfig(), require_human_verification: true, auto_assign: false },
    ...over,
  });
  return s;
}

let seq = 70_000;
function voiceIncident(s: Store, language: VoiceLanguage): StoredIncident {
  const id = ++seq;
  const now = new Date().toISOString();
  const inc = {
    id, code: `V${id}`, user_id: null, reporter_type: "guest", type: "other", severity: "high", status: "pending",
    description: voicePlaceholderDescription(language), latitude: null, longitude: null, location_source: null, accuracy_m: null,
    place_text: null, district_id: null, district_name: null, people_affected: null, contact_phone: "0300 1234567",
    photo_count: 0, media: [], media_blobs: [], history: [], created_at: now, updated_at: now, workflow_status: "submitted",
    verification_state: "pending", location_status: "pending",
    voice_note: {
      language, content_type: "audio/webm", size: 5, sha256: `s${id}`, duration_s: 8, status: "pending", transcript: null,
      translation_ur: null, translation_en: null, spoken_language: null, confidence: null, provider: null, model: null,
      analyzed_at: null, error: null, data_b64: Buffer.from("audio").toString("base64"),
    },
  } as unknown as StoredIncident;
  s.incidents.push(inc);
  enqueueIncidentAnalysis(s, inc);
  return inc;
}
const run = (s: Store, e: IntelligenceEngine, nowMs?: number) => drainIncidentJobs(s, { engine: e, persist: false, now: () => new Date(nowMs ?? Date.now()) });

test("voice: Pashto recording is understood and goes to the matching department without an admin", async () => {
  const s = setup();
  const inc = voiceIncident(s, "ps");
  await run(s, engine(BOTH, () => heard()).engine);
  assert.equal(inc.assigned_department_id, 1);
  assert.equal(inc.type, "flood");
  assert.equal(inc.voice_note?.status, "understood");
  assert.match(inc.description, /سیلاب/);
  assert.equal(isPubliclyConfirmed(inc), false, "an unverified report must never look confirmed to the public");
});

test("voice: Pashto or Balochi without Gemini is never sent to Whisper, but still reaches PDMA", async () => {
  for (const lang of ["ps", "bal"] as const) {
    const s = setup();
    const inc = voiceIncident(s, lang);
    const e = engine(GROQ_ONLY, () => heard(), () => ({ text: "x", confidence: 0.9, noSpeechProbability: 0, model: "w" }));
    await run(s, e.engine);
    assert.deepEqual(e.calls, []);
    assert.equal(inc.assigned_department_id, 2);
    assert.equal(inc.voice_note?.status, "unavailable");
    assert.equal(inc.voice_note?.transcript, null);
  }
});

test("voice: Urdu works with Whisper alone", async () => {
  const e = engine(GROQ_ONLY, () => JSON.stringify(facts), () => ({ text: "سیلاب آ گیا", confidence: 0.8, noSpeechProbability: 0.1, model: "w" }));
  const res = await analyzeVoice({ audio: Buffer.from("a"), mimeType: "audio/webm", language: "ur" }, { engine: e.engine });
  assert.equal(res.understood, true);
  assert.equal(res.transcript, "سیلاب آ گیا");
  assert.equal(res.text?.confidence, 0.8, "the category cannot be surer than the words");
});

test("voice: words the model is unsure of do not choose a category", async () => {
  const s = setup();
  const inc = voiceIncident(s, "bal");
  await run(s, engine(BOTH, () => heard({ understanding_confidence: 0.3 })).engine);
  assert.equal(inc.voice_note?.status, "unclear");
  assert.equal(inc.type, "other");
  assert.equal(inc.assigned_department_id, 2);
});

test("voice: AI outage does not delay dispatch, and a retry only adds the transcript", async () => {
  const s = setup();
  const inc = voiceIncident(s, "ps");
  await run(s, engine(BOTH, () => { throw new Error("down"); }).engine);
  assert.equal(inc.assigned_department_id, 2);
  assert.equal(inc.voice_note?.status, "failed");
  await run(s, engine(BOTH, () => heard()).engine, Date.now() + HOUR);
  assert.equal(inc.voice_note?.status, "understood");
  assert.equal(inc.assigned_department_id, 2, "not moved away from people already working on it");
  assert.equal(s.incidentAssignments.filter((a) => a.incident_id === inc.id).length, 1);
});

const silent = () => heard({ speech_present: false, transcript: "", understanding_confidence: 0, is_emergency_report: false, incident_category: null });

test("check: an empty recording with nothing else is cancelled, and stays restorable by PDMA", async () => {
  const s = setup();
  const inc = voiceIncident(s, "ur");
  inc.contact_phone = null;
  await run(s, engine(BOTH, silent).engine);
  assert.equal(inc.voice_note?.status, "no_speech");
  assert.equal(inc.status, "rejected");
  assert.equal(inc.auto_cancel?.code, "empty");
  assert.equal(inc.auto_cancel?.department_id, 2);
  assert.ok(!inc.assigned_department_id);
});

test("check: silence with a phone number, a tapped picture or a photo still reaches PDMA", async () => {
  for (const clue of [
    { contact_phone: "0300 1234567" },
    { contact_phone: null, type: "medical" },
    { contact_phone: null, media_blobs: [{ id: 1, sha256: "p", data: Buffer.from("x"), content_type: "image/jpeg" }] },
  ]) {
    const s = setup();
    const inc = Object.assign(voiceIncident(s, "ur"), clue) as StoredIncident;
    await run(s, engine(BOTH, silent).engine);
    assert.ok(inc.assigned_department_id, JSON.stringify(Object.keys(clue)));
    assert.ok(inc.ai_doubts?.includes("silent"));
    assert.equal(isPubliclyConfirmed(inc), false);
  }
});

test("check: the same recording again is cancelled, unless it brings something new", async () => {
  const s = setup();
  const first = voiceIncident(s, "ps");
  await run(s, engine(BOTH, () => heard()).engine);
  const again = voiceIncident(s, "ps");
  again.voice_note!.sha256 = first.voice_note!.sha256;
  await run(s, engine(BOTH, () => heard()).engine);
  assert.equal(again.auto_cancel?.code, "duplicate");
  assert.equal(again.auto_cancel?.duplicate_code, first.code);
  assert.equal(first.status, "response_assigned", "the first report is untouched");

  const withPlace = Object.assign(voiceIncident(s, "ps"), { latitude: 30.18, longitude: 66.99 });
  withPlace.voice_note!.sha256 = first.voice_note!.sha256;
  await run(s, engine(BOTH, () => heard()).engine);
  assert.ok(!withPlace.auto_cancel);
  assert.ok(withPlace.assigned_department_id);
  assert.ok(withPlace.ai_doubts?.includes("possible_duplicate"));
});

test("check: two people reporting the same event are both kept", async () => {
  const s = setup();
  const a = voiceIncident(s, "ur");
  const b = voiceIncident(s, "ur");
  b.contact_phone = "0311 7654321";
  await run(s, engine(BOTH, () => heard()).engine);
  assert.ok(a.assigned_department_id && b.assigned_department_id);
});

test("check: a report AI thinks is not an emergency is delivered with a doubt, never cancelled", async () => {
  const s = setup();
  const inc = voiceIncident(s, "ur");
  await run(s, engine(BOTH, () => heard({ is_emergency_report: false, incident_category: null })).engine);
  assert.equal(inc.assigned_department_id, 2);
  assert.ok(!inc.auto_cancel);
  assert.ok(inc.ai_doubts?.includes("not_emergency"));
});

test("check: an AI outage never cancels, and a restored report is not cancelled again", async () => {
  const s = setup();
  const inc = voiceIncident(s, "ur");
  inc.contact_phone = null;
  await run(s, engine(BOTH, () => { throw new Error("down"); }).engine);
  assert.ok(!inc.auto_cancel);
  assert.ok(inc.assigned_department_id);

  const back = voiceIncident(s, "ur");
  back.contact_phone = null;
  back.auto_cancel = { code: "empty", duplicate_code: null, at: "", department_id: 2, restored_at: "2026-12-23T00:00:00Z" };
  await run(s, engine(BOTH, silent).engine);
  assert.notEqual(back.status, "rejected");
});

test("add info: place and phone fill what is missing; closed reports refuse", () => {
  const s = setup();
  const inc = voiceIncident(s, "ur");
  inc.contact_phone = null;
  assert.deepEqual(missingReportInfo(inc), ["place", "photo", "phone"]);
  assert.equal(addReportInfo(s, inc, { latitude: null, longitude: null, phone: "abc", photo: null }).ok, false);
  assert.equal(addReportInfo(s, inc, { latitude: "30.18", longitude: "66.99", phone: "0300 1234567", photo: null }).ok, true);
  assert.deepEqual(missingReportInfo(inc), ["photo"]);
  assert.equal(addReportInfo(s, inc, { latitude: "31.5", longitude: "74.3", phone: null, photo: null }).ok, false, "outside Balochistan");
  inc.status = "resolved";
  assert.equal(addReportInfo(s, inc, { latitude: null, longitude: null, phone: "0300 1234567", photo: null }).ok, false);
});

test("voice: with no department set up the report is not shown as delivered", async () => {
  const s = setup({ departments: [], routingRules: [] });
  const inc = voiceIncident(s, "ps");
  await run(s, engine(BOTH, () => heard()).engine);
  assert.ok(!inc.assigned_department_id);
  assert.equal(departmentReached(s, inc), false);
});

test("voice: a department nobody can log in to counts as not reached", async () => {
  const s = setup();
  const users = s.users;
  const inc = voiceIncident(s, "ps");
  await run(s, engine(BOTH, () => heard()).engine);
  assert.equal(departmentReached(s, inc), false);
  s.users = [...users, { id: 99, role: "department", department_id: 1, is_active: true } as Store["users"][number]];
  assert.equal(departmentReached(s, inc), true);
  s.users = users;
});

test("voice: an admin can turn direct dispatch off", async () => {
  const s = setup();
  s.agentConfig.direct_voice_dispatch = false;
  const inc = voiceIncident(s, "ps");
  await run(s, engine(BOTH, () => heard()).engine);
  assert.ok(!inc.assigned_department_id);
  assert.equal(inc.voice_note?.status, "understood");
});

test("voice: fallback department is the admin's choice, then PDMA", () => {
  const s = setup();
  assert.equal(voiceFallbackDepartment(s)?.id, 2);
  s.agentConfig.voice_department_id = 1;
  assert.equal(voiceFallbackDepartment(s)?.id, 1);
  s.departments[0].is_active = false;
  assert.equal(voiceFallbackDepartment(s)?.id, 2);
});

test("voice: audio bytes never leave through report data or notifications", async () => {
  const s = setup();
  const inc = voiceIncident(s, "ur");
  assert.ok(!("data_b64" in (voiceNoteInfo(inc) as object)));
  await run(s, engine(BOTH, () => heard()).engine);
  const payload = buildPrivacySafeDispatchPayload(inc, s.departments[0], "incident_assigned", inc.severity);
  assert.ok(!JSON.stringify(payload).includes(inc.voice_note!.data_b64));
});

test("voice: uploads are recognised by content, not by their claimed type", () => {
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(2000)]);
  assert.equal(validateVoiceUpload(webm).contentType, "audio/webm");
  assert.equal(detectAudioType(Buffer.concat([Buffer.from("0000ftypM4A "), Buffer.alloc(9)])), "audio/mp4");
  assert.equal(detectAudioType(Buffer.from("<html><script>alert(1)</script>")), null);
  assert.throws(() => validateVoiceUpload(Buffer.from("<html>".repeat(500))), AudioValidationError);
  assert.throws(() => validateVoiceUpload(webm.subarray(0, 100)), AudioValidationError);
  assert.throws(() => validateVoiceUpload(Buffer.concat([webm, Buffer.alloc(2_600_000)])), AudioValidationError);
});
