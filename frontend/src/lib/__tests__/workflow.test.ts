/**
 * Autonomous incident workflow scenarios A–J. AI providers are scripted, so these tests check
 * the platform's behaviour around model output (queueing, retries, review, routing), not the
 * quality of any real model.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { drainIncidentJobs } from "../server/incidentJobs";
import { applyAdminReview, buildTrackingSteps, correctIncidentLocation } from "../server/incidentWorkflow";
import { requestHasImages, type GenerateRequest } from "../server/intelligence/types";
import { enqueueIncidentAnalysis, jobCounts, retryFailedJob, STALE_LOCK_MS } from "../server/jobs";
import { getStore, type Store, type StoredIncident, type StoredMedia } from "../server/store";
import type { Department, RoutingRule } from "../types";
import { scriptedEngine } from "./helpers/fakeEngine";

const TYPES = new Set(["flood", "flash_flood", "fire", "earthquake", "landslide", "other", "road_accident", "building_collapse"]);
const SEVERITIES = new Set(["low", "medium", "high", "critical"]);
const QUETTA = { lat: 30.18, lon: 66.99 };

function textAnswer(over: Record<string, unknown> = {}) {
  return JSON.stringify({
    is_emergency_report: true,
    incident_category: "flood",
    urgency: "high",
    location_references: [],
    people_in_danger: { mentioned: true, estimated_count: 4, details: "family on roof" },
    infrastructure_damage: [],
    assistance_needed: ["rescue"],
    missing_information: [],
    confidence: 0.86,
    summary: "Flooding with people trapped.",
    detected_language: "en",
    ...over,
  });
}

function imageAnswer(over: Record<string, unknown> = {}) {
  return JSON.stringify({
    relevance: "crisis_evidence",
    incident_category: "flood",
    detected_objects: ["submerged car"],
    visible_hazards: ["fast-flowing water"],
    severity_estimate: "high",
    confidence: 0.9,
    contains_person: false,
    people_appear_in_danger: false,
    image_quality: "good",
    description: "Street under water.",
    recommended_actions: ["Avoid floodwater"],
    ...over,
  });
}

function engineWith(text: () => string, image: () => string = () => imageAnswer()) {
  return scriptedEngine((req: GenerateRequest) => (requestHasImages(req) ? image() : text()));
}

function department(id: number, name: string): Department {
  const now = new Date().toISOString();
  return {
    id,
    name,
    description: null,
    department_type: "rescue",
    assigned_district_ids: [],
    supported_categories: [],
    primary_contact_name: null,
    contact_email: "ops@example.org",
    contact_phone: null,
    notification_channel: "email",
    webhook_url: null,
    backup_department_id: null,
    priority_weight: 1,
    is_active: true,
    contacts: [],
    created_at: now,
    updated_at: now,
  };
}

function floodRule(deptId: number): RoutingRule {
  const now = new Date().toISOString();
  return {
    id: 9001,
    name: "Floods to Rescue 1122",
    description: null,
    enabled: true,
    is_fallback: false,
    priority_order: 1,
    incident_categories: ["flood", "flash_flood"],
    district_ids: [],
    severities: [],
    min_people_affected: null,
    require_photos: false,
    keywords: null,
    target_department_id: deptId,
    backup_department_id: null,
    set_priority: null,
    send_notification: true,
    escalation_minutes: 30,
    created_at: now,
    updated_at: now,
  };
}

function photo(id: number, incidentId: number): StoredMedia {
  return {
    id,
    incident_id: incidentId,
    data: Buffer.from("fake-jpeg-bytes"),
    content_type: "image/jpeg",
    width: 800,
    height: 600,
    size: 15,
    sha256: `sha-${id}`,
    verification_status: "pending_review",
  } as unknown as StoredMedia;
}

let seq = 0;
function freshStore(opts: { autoAssign?: boolean; requireHuman?: boolean } = {}): Store {
  const s = getStore();
  s.incidents = [];
  s.aiJobs = [];
  s.incidentAssignments = [];
  s.notificationLogs = [];
  s.notificationIntegrations = [];
  s.agentExecutionLogs = [];
  s.departments = [department(501, "Rescue 1122")];
  s.routingRules = [floodRule(501)];
  s.agentConfig = {
    ...s.agentConfig,
    enabled: true,
    auto_assign: opts.autoAssign ?? false,
    require_human_verification: opts.requireHuman ?? true,
    analyze_images_with_vision: true,
    confidence_threshold: 0.7,
    classification_model: "",
    vision_model: "",
  };
  s.aiConfig = { ...s.aiConfig, model: "" };
  return s;
}

function addIncident(
  s: Store,
  over: Partial<StoredIncident> & { photos?: number } = {}
): StoredIncident {
  const id = 7000 + ++seq;
  const now = new Date().toISOString();
  const { photos = 0, ...rest } = over;
  const inc: StoredIncident = {
    id,
    code: `CT-T${id}`,
    user_id: null,
    reporter_type: "guest",
    type: "flood",
    severity: "high",
    description: "Water is rising fast near the main road, a family is on the roof.",
    latitude: QUETTA.lat,
    longitude: QUETTA.lon,
    accuracy_m: 15,
    location_source: "gps",
    location_status: "gps",
    verification_state: "unverified",
    place_text: null,
    district_id: null,
    district_name: null,
    contact_phone: null,
    people_affected: 4,
    observed_at: null,
    status: "pending",
    workflow_status: "submitted",
    ai_analysis_status: "pending",
    admin_note: null,
    assigned_team: null,
    duplicate_of_id: null,
    flag_count: 0,
    flagged_by: [],
    reviewed_by: null,
    reviewed_at: null,
    created_at: now,
    photo_count: photos,
    media_blobs: [],
    history: [{ status: "pending", by_role: "citizen", note: "Report submitted", at: now }],
    ...rest,
  } as StoredIncident;
  inc.media_blobs = Array.from({ length: photos }, (_, i) => photo(id * 10 + i, id));
  s.incidents.unshift(inc);
  return inc;
}

async function process(s: Store, inc: StoredIncident, engine: ReturnType<typeof engineWith>["engine"]) {
  enqueueIncidentAnalysis(s, inc);
  return drainIncidentJobs(s, { engine, persist: false, limit: 10 });
}

test("A: flood report with GPS is analysed, located and queued for review with a suggested department", async () => {
  const s = freshStore();
  const inc = addIncident(s, { photos: 1 });
  const { engine } = engineWith(() => textAnswer());
  const res = await process(s, inc, engine);
  assert.equal(res.completed, 1);
  assert.equal(inc.ai_analysis_status, "completed");
  assert.equal(inc.verification_state, "ai_analyzed");
  assert.equal(inc.workflow_status, "awaiting_verification");
  assert.equal(inc.routing_recommendation?.department_name, "Rescue 1122");
  assert.equal(inc.assigned_department_id ?? null, null, "human verification is required, so nothing is dispatched");
  assert.equal(s.incidentAssignments.length, 0);
  const steps = buildTrackingSteps(s, inc);
  assert.deepEqual(steps.map((x) => x.state), ["done", "done", "done", "current", "pending"]);
});

test("B: fire report without GPS stays LOCATION_PENDING and never gets invented coordinates", async () => {
  const s = freshStore({ autoAssign: true, requireHuman: false });
  const inc = addIncident(s, {
    type: "fire",
    latitude: null,
    longitude: null,
    accuracy_m: null,
    location_source: "none",
    location_status: "pending",
    place_text: "near the bazaar in Pishin",
    description: "Shops are on fire near the bazaar in Pishin.",
  });
  const { engine } = engineWith(() =>
    textAnswer({ incident_category: "urban_fire", location_references: [{ text: "Pishin", kind: "district" }] })
  );
  await process(s, inc, engine);
  assert.equal(inc.latitude, null);
  assert.equal(inc.longitude, null);
  assert.equal(inc.district_id, null, "a district named in text is not treated as the location");
  assert.equal(inc.ai_assessment?.location.location_pending, true);
  assert.equal(inc.assigned_department_id ?? null, null, "pending location blocks auto-dispatch");
  assert.equal(buildTrackingSteps(s, inc)[2].state, "attention");

  const fixed = correctIncidentLocation(s, inc, { id: 1, role: "admin" }, QUETTA.lat, QUETTA.lon, "corrected");
  assert.equal(fixed.ok, true);
  assert.equal(inc.location_status, "corrected");
  assert.equal(s.aiJobs.filter((j) => j.incident_id === inc.id && j.status === "queued").length, 1, "analysis re-queued");
});

test("C: a selfie is not treated as crisis evidence and blocks auto-dispatch", async () => {
  const s = freshStore({ autoAssign: true, requireHuman: false });
  const inc = addIncident(s, { photos: 1, description: "Flood here, please help us quickly." });
  const { engine } = engineWith(
    () => textAnswer({ confidence: 0.9 }),
    () => imageAnswer({ relevance: "selfie", incident_category: null, visible_hazards: [], severity_estimate: null, contains_person: true, description: "A person smiling at the camera." })
  );
  await process(s, inc, engine);
  assert.equal(inc.ai_assessment?.fused.crisis_images, 0);
  assert.equal(inc.assigned_department_id ?? null, null);
  assert.ok(s.agentExecutionLogs[0].error_message?.includes("No uploaded photo was recognised"));
});

test("D: unclear evidence (low model confidence) waits for a person", async () => {
  const s = freshStore({ autoAssign: true, requireHuman: false });
  const inc = addIncident(s);
  const { engine } = engineWith(() => textAnswer({ confidence: 0.35 }));
  await process(s, inc, engine);
  assert.equal(inc.ai_analysis_status, "completed");
  assert.equal(inc.workflow_status, "awaiting_verification");
  assert.equal(inc.assigned_department_id ?? null, null);
});

test("E: a second report at the same place is flagged as a possible duplicate and not auto-dispatched", async () => {
  const s = freshStore({ autoAssign: true, requireHuman: false });
  addIncident(s, { status: "verified" });
  const second = addIncident(s);
  const { engine } = engineWith(() => textAnswer());
  await process(s, second, engine);
  assert.equal(second.ai_assessment?.fused.possible_duplicates.length, 1);
  assert.equal(second.assigned_department_id ?? null, null);
});

test("F: with no admin online, a clear report is auto-assigned only when auto-assignment is allowed", async () => {
  const s = freshStore({ autoAssign: true, requireHuman: false });
  const inc = addIncident(s);
  const { engine } = engineWith(() => textAnswer());
  await process(s, inc, engine);
  assert.equal(inc.assigned_department_name, "Rescue 1122");
  assert.equal(s.incidentAssignments.length, 1);
  assert.equal(inc.verification_state, "ai_analyzed", "auto-assignment does not mark the report verified");

  const s2 = freshStore(); // defaults: human verification required
  const inc2 = addIncident(s2);
  await process(s2, inc2, engine);
  assert.equal(inc2.assigned_department_id ?? null, null);
});

test("G: provider failure retries with backoff, then fails visibly instead of being dropped", async () => {
  const s = freshStore();
  const inc = addIncident(s);
  const { engine } = engineWith(() => "not json at all");
  enqueueIncidentAnalysis(s, inc);
  let clock = Date.now();
  const now = () => new Date(clock);
  await drainIncidentJobs(s, { engine, persist: false, now });
  const job = s.aiJobs[0];
  assert.equal(job.status, "retrying");
  assert.equal(inc.ai_analysis_status, "failed");
  assert.equal(inc.workflow_status, "awaiting_verification", "report is in the human queue while AI retries");
  for (let i = 0; i < 5; i++) {
    clock += 60 * 60_000;
    await drainIncidentJobs(s, { engine, persist: false, now });
  }
  assert.equal(job.status, "failed");
  assert.equal(job.attempts, job.max_attempts);
  assert.ok(job.last_error);
  assert.equal(jobCounts(s).failed, 1);
  assert.equal(s.incidents.includes(inc), true);
});

test("H: an admin can retry a failed job; abandoned processing jobs are recovered", async () => {
  const s = freshStore();
  const inc = addIncident(s);
  const { job } = enqueueIncidentAnalysis(s, inc);
  job.status = "failed";
  job.attempts = job.max_attempts;
  assert.equal(retryFailedJob(job, "Admin"), true);
  const { engine } = engineWith(() => textAnswer());
  await drainIncidentJobs(s, { engine, persist: false });
  assert.equal(job.status, "completed");
  assert.equal(inc.ai_analysis_status, "completed");

  const inc2 = addIncident(s);
  const { job: stuck } = enqueueIncidentAnalysis(s, inc2);
  stuck.status = "processing";
  stuck.attempts = 1;
  stuck.locked_at = new Date(Date.now() - STALE_LOCK_MS - 1000).toISOString();
  await drainIncidentJobs(s, { engine, persist: false });
  assert.equal(stuck.status, "completed");
  assert.ok(stuck.history.some((h) => h.status === "processing" && h.note?.includes("Attempt 2")));
});

test("I: approve dispatches through routing rules; reject and request-info are audited", async () => {
  const s = freshStore();
  const a = addIncident(s);
  const { engine } = engineWith(() => textAnswer());
  await process(s, a, engine);
  const admin = { id: 1, full_name: "Admin" };
  const auditBefore = s.auditLogs.length;
  const approved = await applyAdminReview(s, a, admin, { action: "approve" }, TYPES, SEVERITIES);
  assert.equal(approved.ok, true);
  assert.equal(a.verification_state, "verified");
  assert.equal(a.assigned_department_name, "Rescue 1122");
  assert.ok(s.auditLogs.length > auditBefore);

  const b = addIncident(s, { latitude: 28.0, longitude: 65.0 });
  const noReason = await applyAdminReview(s, b, admin, { action: "reject" }, TYPES, SEVERITIES);
  assert.equal(noReason.ok, false, "rejection needs a reason");
  await applyAdminReview(s, b, admin, { action: "reject", note: "Duplicate prank report" }, TYPES, SEVERITIES);
  assert.equal(b.status, "rejected");

  const c = addIncident(s, { latitude: 27.0, longitude: 66.0 });
  await applyAdminReview(s, c, admin, { action: "request_info", note: "Please add a photo of the road." }, TYPES, SEVERITIES);
  assert.equal(c.verification_state, "info_requested");

  const d = addIncident(s, { latitude: 29.0, longitude: 67.5, type: "other" });
  await applyAdminReview(s, d, admin, { action: "correct", type: "flood" }, TYPES, SEVERITIES);
  assert.equal(d.type, "flood");
  assert.equal(d.routing_recommendation?.department_name, "Rescue 1122");
});

test("J: no matching rule leaves the report UNASSIGNED; notifications are never reported as sent without an integration", async () => {
  const s = freshStore();
  const inc = addIncident(s, { type: "earthquake", description: "Strong earthquake, walls cracked in our street." });
  const { engine } = engineWith(() => textAnswer({ incident_category: "earthquake" }));
  await process(s, inc, engine);
  assert.equal(inc.routing_recommendation?.department_id, null);
  assert.equal(inc.workflow_status, "unassigned");
  const res = await applyAdminReview(s, inc, { id: 1 }, { action: "approve" }, TYPES, SEVERITIES);
  assert.equal(res.ok, true);
  assert.equal(inc.assigned_department_id ?? null, null, "no department is invented");

  const s2 = freshStore();
  const flood = addIncident(s2);
  await process(s2, flood, engineWith(() => textAnswer()).engine);
  await applyAdminReview(s2, flood, { id: 1 }, { action: "approve" }, TYPES, SEVERITIES);
  assert.ok(s2.notificationLogs.length > 0, "a delivery attempt is recorded");
  assert.ok(
    s2.notificationLogs.every((l) => l.status !== "sent"),
    "email cannot be 'sent' when no email integration is configured"
  );
});

test("queue: enqueue is idempotent while a job is active, and the scheduler endpoint needs CRON_SECRET", async () => {
  const s = freshStore();
  const inc = addIncident(s);
  const first = enqueueIncidentAnalysis(s, inc);
  const again = enqueueIncidentAnalysis(s, inc, { force: true });
  assert.equal(first.created, true);
  assert.equal(again.created, false);
  assert.equal(s.aiJobs.length, 1);

  const { cronAuthorized } = await import("../server/workflowApi");
  const secret = "a-long-test-cron-secret-value";
  assert.equal(cronAuthorized(`Bearer ${secret}`, secret), true);
  assert.equal(cronAuthorized("Bearer wrong", secret), false);
  assert.equal(cronAuthorized(null, secret), false);
  assert.equal(cronAuthorized(`Bearer ${secret}`, ""), false, "disabled when no secret is configured");
});
