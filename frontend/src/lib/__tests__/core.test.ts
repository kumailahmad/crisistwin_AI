import assert from "node:assert/strict";
import test from "node:test";
import { scriptedVisionEngine } from "./helpers/fakeEngine";
import { assess } from "../demo/riskEngine";
import {
  createAccessToken,
  decodeAccessToken,
  generateGuestVerificationCode,
  hashOpaqueToken,
  hashPassword,
  incidentRateOk,
  trackRateOk,
  verifyOpaqueSecret,
  verifyPassword,
} from "../server/auth";
import { geometryBBox, inBalochistan, kmBetween, pointInGeometry, validatePolygon } from "../server/geo";
import { boundAiPrompt, MAX_AI_PROMPT_CHARS } from "../server/ai";
import {
  decideEvidenceOutcome,
  USER_MSG_AI_UNAVAILABLE,
  USER_MSG_REJECT_SELFIE,
  USER_MSG_REJECT_UNRELATED,
  USER_MSG_UNCLEAR,
  verifyCrisisEvidenceImage,
  verifyEvidenceToken,
} from "../server/evidenceVerification";
import {
  ImageValidationError,
  inspectAndDecodeImage,
  sanitizeUploadedImage,
  stripExifMetadata,
} from "../server/imageSecurity";
import { cachedPublicJson, invalidateCache, noStoreJson } from "../server/responseCache";
import { recoverStalePendingIncidents } from "../server/incidentJobs";
import { computeIncidentEvidenceStatus, getStore, type Store, type StoredMedia } from "../server/store";
import { hasSubstantialUserData, mergeStoreStates, shouldAbortOverwriteEmptyFallback } from "../server/storeMerge";
import { NextRequest } from "next/server";
import {
  classifyDatabaseUrl,
  normalizeDatabaseUrl,
  redactDbError,
  validateHttpsExternalUrl,
} from "../server/supabaseDb";
import { decryptSecret, encryptSecret, maskSecretHint } from "../server/cryptoSecrets";
import { evaluateRoutingRules, findEscalationCandidates } from "../server/routingEngine";
import { buildCsv, compareSimulations, computeAnalytics, csvCell } from "../utils/analytics";
import { createOfflineDraft, parseDrafts } from "../utils/offlineDrafts";
import {
  activeAssignedIncidentIdSet,
  buildDistrictNameMap,
  encodeMediaBufferCached,
  slicePage,
} from "../utils/perf";
import {
  buildStructuredDataJsonLd,
  GOOGLE_SITE_VERIFICATION,
  pageSeo,
  SITE_NAME,
  SITE_URL,
} from "../seo";
import robots from "../../app/robots";
import sitemap from "../../app/sitemap";
import {
  INCIDENT_TYPES,
  type AlertItem,
  type Department,
  type EscalationRule,
  type Incident,
  type IncidentAssignment,
  type Resource,
  type RiskAssessment,
  type RoutingRule,
  type Simulation,
} from "../types";

test("riskEngine excludes missing values rather than treating them as zero", () => {
  const res = assess({ rainfall_mm_24h: 120, elevation_m: 150, flood_history_index: 0.7 }, { rainfall_mm_24h: "measured" });
  assert.ok(res.score !== null && res.score > 50);
  assert.equal(res.coverage, 0.7);
  assert.deepEqual(res.missing, ["slope_deg", "exposure_index"]);
});

test("riskEngine refuses score when factor weight coverage < 50%", () => {
  const res = assess({ elevation_m: 200 });
  assert.equal(res.score, null);
  assert.equal(res.category, "Insufficient data");
});

test("riskEngine applies bounded saturation note when duration > 24h", () => {
  const base = assess({ rainfall_mm_24h: 100, flood_history_index: 0.5, exposure_index: 0.5 });
  const long = assess({ rainfall_mm_24h: 100, flood_history_index: 0.5, exposure_index: 0.5, duration_h: 48 });
  assert.ok(base.score !== null && long.score !== null);
  assert.ok(long.score > base.score);
  assert.ok(long.duration_note?.includes("48 h"));
});

test("geo helpers validate Balochistan bounds, polygon containment, and haversine km", () => {
  assert.equal(inBalochistan(30.1798, 66.975), true); // Quetta
  assert.equal(inBalochistan(24.8607, 67.0011), true); // Karachi edge vs bbox check (lat >= 24.0, lon 60.8..70.6)
  assert.equal(inBalochistan(33.6844, 73.0479), false); // Islamabad outside

  const square: GeoJSON.Polygon = {
    type: "Polygon",
    coordinates: [[[66, 30], [67, 30], [67, 31], [66, 31], [66, 30]]],
  };
  assert.equal(validatePolygon(square), null);
  assert.equal(pointInGeometry(30.5, 66.5, square), true);
  assert.equal(pointInGeometry(29.5, 66.5, square), false);
  const d = kmBetween(30.18, 66.97, 25.12, 62.33); // Quetta to Gwadar
  assert.ok(d > 650 && d < 800);
});

test("analytics CSV escaping neutralizes formula injection and summarizes incidents & comparisons", () => {
  assert.equal(csvCell("=CMD|'/C calc'!A0"), "'=CMD|'/C calc'!A0");
  assert.equal(csvCell('Quetta, "North"'), '"Quetta, ""North"""');
  const csv = buildCsv(["name", "formula"], [["Flood", "+SUM(A1:A2)"]]);
  assert.match(csv, /^name,formula\nFlood,'?\+SUM/);

  const inc: Incident[] = [
    {
      id: 1, code: "CT-1", type: "flood", severity: "high", description: "Water high",
      latitude: 30.1, longitude: 67.0, place_text: null, district_id: 1, district_name: "Quetta",
      status: "verified", created_at: "2026-04-02T10:00:00Z", observed_at: null, photo_count: 0,
    },
    {
      id: 2, code: "CT-2", type: "landslide", severity: "medium", description: "Road blocked",
      latitude: 30.2, longitude: 67.1, place_text: null, district_id: 1, district_name: "Quetta",
      status: "pending", created_at: "2026-04-05T10:00:00Z", observed_at: null, photo_count: 1,
    },
  ];
  const resList: Resource[] = [
    { id: 1, name: "Hospital A", type: "hospital", district_id: 1, latitude: 30.1, longitude: 67, phone: null, address: null, source: "Health Dept", verified: true },
  ];
  const assessList: RiskAssessment[] = [];
  const alerts: AlertItem[] = [
    { id: 1, title: "Flood Watch", message: "Alert", severity: "watch", hazard_type: "flood", district_ids: [1], safety_instructions: "Stay safe", status: "published", source: "PDMA", created_by: 1, created_at: "2026-04-01T00:00:00Z", published_at: "2026-04-01T00:00:00Z", expires_at: null, delivery_count: 1 },
  ];

  const report = computeAnalytics({ incidents: inc, resources: resList, assessments: assessList, alerts });
  assert.equal(report.incidents_total, 2);
  assert.equal(report.incidents_by_district[0].name, "Quetta");
  assert.equal(report.incidents_by_district[0].value, 2);
  assert.equal(report.monthly_incident_trends[0].verified, 1);
  assert.equal(report.alerts_summary.published, 1);

  const s1: Simulation = {
    id: 1, district_id: 1, params: {}, status: "completed", created_at: "",
    results: { total_rainfall_mm: 100, risk_indicators: assess({ rainfall_mm_24h: 100, elevation_m: 1000 }), visualization: null, visualization_note: null, assumptions: [], limitations: [], processing_status: "completed" },
  };
  const s2: Simulation = {
    id: 2, district_id: 1, params: {}, status: "completed", created_at: "",
    results: { total_rainfall_mm: 240, risk_indicators: assess({ rainfall_mm_24h: 200, elevation_m: 1000 }), visualization: null, visualization_note: null, assumptions: [], limitations: [], processing_status: "completed" },
  };
  const cmp = compareSimulations(s1, s2);
  assert.equal(cmp.totalRainfallDiffMm, 140);
  assert.equal(cmp.higherRiskSide, "right");
});

test("offline drafts explicitly mark unsubmitted local drafts and validate parsed payloads", () => {
  const draft = createOfflineDraft({
    type: "flash_flood",
    severity: "critical",
    description: "Bridge washed away on main highway",
    latitude: 29.55,
    longitude: 67.85,
    location_source: "gps",
  });
  assert.equal(draft.sync_state, "local_draft_unsubmitted");
  const parsed = parseDrafts(JSON.stringify([draft, { bogus: true }]));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].local_id, draft.local_id);
});

test("password hashing and JWT signing enforce cryptographic integrity", () => {
  const h = hashPassword("StrongPass#2026");
  assert.equal(verifyPassword("StrongPass#2026", h), true);
  assert.equal(verifyPassword("WrongPass", h), false);

  const token = createAccessToken(42, "admin", "admin@crisistwin.test", "Coordinator");
  const decoded = decodeAccessToken(token);
  assert.deepEqual(decoded, { sub: 42, role: "admin", email: "admin@crisistwin.test", full_name: "Coordinator" });
  assert.equal(decodeAccessToken(token + "tampered"), null);
});

test("INCIDENT_TYPES includes all 9 citizen emergency reporting categories", () => {
  const primaryIds = INCIDENT_TYPES.filter((t) => t.citizenPrimary).map((t) => t.value);
  for (const required of [
    "flood",
    "fire",
    "earthquake",
    "landslide",
    "building_collapse",
    "road_accident",
    "road_blocked",
    "infrastructure_damage",
    "other",
  ] as const) {
    assert.ok(primaryIds.includes(required), `Missing primary citizen type: ${required}`);
  }
});

test("guest verification PINs verify in constant time and support IP rate limiting", () => {
  const pin = generateGuestVerificationCode(8);
  assert.equal(pin.length, 8);
  assert.match(pin, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
  const hash = hashOpaqueToken(pin);
  assert.equal(verifyOpaqueSecret(pin, hash), true);
  assert.equal(verifyOpaqueSecret("WRONGPIN", hash), false);
  assert.equal(verifyOpaqueSecret("", hash), false);

  assert.equal(incidentRateOk("guest:203.0.113.10"), true);
  assert.equal(trackRateOk("203.0.113.10"), true);
});

test("classifyDatabaseUrl identifies Supabase pooler, local Postgres, and empty configuration", () => {
  assert.deepEqual(
    classifyDatabaseUrl("postgresql://postgres.abcd:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"),
    { configured: true, mode: "supabase-postgres", useSsl: true, invalidReason: null }
  );
  assert.deepEqual(
    classifyDatabaseUrl("postgresql://postgres:pass@localhost:5432/crisistwin"),
    { configured: true, mode: "postgres", useSsl: false, invalidReason: null }
  );
  assert.deepEqual(classifyDatabaseUrl("   "), {
    configured: false,
    mode: "file-backed-tmp",
    useSsl: false,
    invalidReason: null,
  });
});

test("normalizeDatabaseUrl strips quotes, DATABASE_URL= prefix, SQLAlchemy driver, encodes special password chars, and rejects https URLs", () => {
  assert.equal(
    normalizeDatabaseUrl('"postgresql://postgres.abcd:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"').url,
    "postgresql://postgres.abcd:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"
  );
  assert.equal(
    normalizeDatabaseUrl("DATABASE_URL=postgresql+psycopg://postgres:My#Pass@db.xyz.supabase.co:5432/postgres").url,
    "postgresql://postgres:My%23Pass@db.xyz.supabase.co:5432/postgres"
  );
  const httpsRes = normalizeDatabaseUrl("https://xyz.supabase.co");
  assert.equal(httpsRes.url, null);
  assert.ok(httpsRes.invalidReason?.includes("HTTPS"));
});

test("redactDbError strips database credentials from connection strings and errors", () => {
  const err = new Error("connect ECONNREFUSED postgresql://postgres.xyz:SuperSecret123@db.xyz.supabase.co:5432/postgres");
  const redacted = redactDbError(err);
  assert.ok(!redacted.includes("SuperSecret123"));
  assert.ok(redacted.includes("postgresql://***@db.xyz.supabase.co"));
});

test("validateHttpsExternalUrl enforces HTTPS and rejects private or metadata hosts", () => {
  assert.equal(validateHttpsExternalUrl("https://xyz.supabase.co")?.hostname, "xyz.supabase.co");
  assert.equal(validateHttpsExternalUrl("http://xyz.supabase.co"), null);
  assert.equal(validateHttpsExternalUrl("https://127.0.0.1/rest/v1"), null);
  assert.equal(validateHttpsExternalUrl("https://169.254.169.254/latest/meta-data"), null);
  assert.equal(validateHttpsExternalUrl("https://10.0.0.5/hook"), null);
  assert.equal(validateHttpsExternalUrl("https://192.168.1.20/hook"), null);
});

test("cryptoSecrets encrypts with AES-256-GCM, round-trips cleanly, and masks hints", () => {
  const cipher = encryptSecret("whsec_live_9876543210");
  assert.ok(cipher.startsWith("enc:v1:"));
  assert.ok(!cipher.includes("9876543210"));
  assert.equal(decryptSecret(cipher), "whsec_live_9876543210");
  assert.equal(maskSecretHint(cipher), "••••3210");
  assert.equal(encryptSecret("   "), "");
  assert.equal(decryptSecret("enc:v1:bad"), "");
});

test("evaluateRoutingRules prioritizes specificity over fallback, respects priority order, and preserves unassigned", () => {
  const now = "2026-11-27T00:00:00Z";
  const depts: Department[] = [
    {
      id: 1,
      name: "Agency Alpha",
      description: null,
      department_type: "fire_rescue",
      assigned_district_ids: [1],
      supported_categories: ["fire"],
      primary_contact_name: null,
      contact_email: null,
      contact_phone: null,
      notification_channel: "email",
      webhook_url: null,
      backup_department_id: 2,
      priority_weight: 20,
      is_active: true,
      contacts: [],
      created_at: now,
      updated_at: now,
    },
    {
      id: 2,
      name: "Agency Beta",
      description: null,
      department_type: "disaster_management",
      assigned_district_ids: [],
      supported_categories: ["flood", "fire"],
      primary_contact_name: null,
      contact_email: null,
      contact_phone: null,
      notification_channel: "webhook",
      webhook_url: null,
      backup_department_id: null,
      priority_weight: 10,
      is_active: true,
      contacts: [],
      created_at: now,
      updated_at: now,
    },
    {
      id: 3,
      name: "Disabled Agency",
      description: null,
      department_type: "other",
      assigned_district_ids: [],
      supported_categories: [],
      primary_contact_name: null,
      contact_email: null,
      contact_phone: null,
      notification_channel: "email",
      webhook_url: null,
      backup_department_id: null,
      priority_weight: 99,
      is_active: false,
      contacts: [],
      created_at: now,
      updated_at: now,
    },
  ];

  const rules: RoutingRule[] = [
    {
      id: 10,
      name: "Fallback Rule",
      description: null,
      enabled: true,
      is_fallback: true,
      priority_order: 1,
      incident_categories: [],
      district_ids: [],
      severities: [],
      min_people_affected: null,
      require_photos: false,
      keywords: null,
      target_department_id: 2,
      backup_department_id: null,
      set_priority: null,
      send_notification: true,
      escalation_minutes: null,
      created_at: now,
      updated_at: now,
    },
    {
      id: 11,
      name: "Specific Fire District 1",
      description: null,
      enabled: true,
      is_fallback: false,
      priority_order: 2,
      incident_categories: ["fire"],
      district_ids: [1],
      severities: [],
      min_people_affected: null,
      require_photos: false,
      keywords: null,
      target_department_id: 1,
      backup_department_id: null,
      set_priority: "critical",
      send_notification: true,
      escalation_minutes: 10,
      created_at: now,
      updated_at: now,
    },
    {
      id: 12,
      name: "Disabled Agency Rule",
      description: null,
      enabled: true,
      is_fallback: false,
      priority_order: 1,
      incident_categories: ["fire"],
      district_ids: [1],
      severities: ["high"],
      min_people_affected: null,
      require_photos: false,
      keywords: null,
      target_department_id: 3,
      backup_department_id: null,
      set_priority: null,
      send_notification: true,
      escalation_minutes: null,
      created_at: now,
      updated_at: now,
    },
  ];

  // Specific active rule beats fallback AND disabled department's rule AND enforces min severity upgrade
  const decision = evaluateRoutingRules(
    { category: "fire", district_id: 1, severity: "high", people_affected: null, photo_count: 0, description: "Warehouse fire" },
    rules,
    depts
  );
  assert.equal(decision.matched, true);
  assert.equal(decision.department?.id, 1);
  assert.equal(decision.backup_department?.id, 2);
  assert.equal(decision.effective_priority, "critical");
  assert.equal(decision.escalation_minutes, 10);

  // Unmatched specific conditions fall back only to enabled fallback
  const fallbackDecision = evaluateRoutingRules(
    { category: "flood", district_id: 9, severity: "low", people_affected: null, photo_count: 0, description: "Minor water" },
    rules,
    depts
  );
  assert.equal(fallbackDecision.matched, true);
  assert.equal(fallbackDecision.rule?.id, 10);
  assert.equal(fallbackDecision.department?.id, 2);

  // When no rules exist, returns matched: false cleanly (no invented department)
  const none = evaluateRoutingRules(
    { category: "flood", district_id: 9, severity: "low", people_affected: null, photo_count: 0, description: "Minor water" },
    [],
    depts
  );
  assert.equal(none.matched, false);
  assert.equal(none.department, null);
});

test("findEscalationCandidates flags overdue unacknowledged assignments and ignores acknowledged ones", () => {
  const nowMs = Date.parse("2026-11-27T12:00:00Z");
  const baseAssignment: IncidentAssignment = {
    id: 1,
    incident_id: 100,
    incident_code: "CT-100",
    incident_type: "flood",
    district_id: 1,
    district_name: "Quetta",
    department_id: 1,
    department_name: "Agency Alpha",
    backup_department_id: 2,
    routing_rule_id: 11,
    routing_rule_name: "Rule",
    status: "notified",
    priority: "critical",
    assigned_personnel: null,
    escalation_minutes: null,
    escalated: false,
    escalation_level: 0,
    last_escalated_at: null,
    assigned_at: "2026-11-27T11:30:00Z", // 30 mins ago
    notified_at: "2026-11-27T11:30:05Z",
    acknowledged_at: null,
    resolved_at: null,
    updated_at: "2026-11-27T11:30:05Z",
  };

  const rules: EscalationRule[] = [
    {
      id: 1,
      name: "Critical SLA 15m",
      enabled: true,
      severity: "critical",
      department_id: null,
      timeout_minutes: 15,
      notify_admins: true,
      notify_backup_department: true,
      created_at: "2026-11-27T00:00:00Z",
      updated_at: "2026-11-27T00:00:00Z",
    },
  ];

  const overdue = findEscalationCandidates([baseAssignment], rules, nowMs);
  assert.equal(overdue.length, 1);
  assert.equal(overdue[0].elapsedMinutes, 30);

  // Accepted/acknowledged assignments must not escalate
  const acknowledged: IncidentAssignment = { ...baseAssignment, status: "accepted", acknowledged_at: "2026-11-27T11:35:00Z" };
  assert.equal(findEscalationCandidates([acknowledged], rules, nowMs).length, 0);

  // Recently escalated assignment throttles repeat triggers until another timeout elapses
  const recentlyEscalated: IncidentAssignment = {
    ...baseAssignment,
    escalated: true,
    escalation_level: 1,
    last_escalated_at: "2026-11-27T11:55:00Z",
  };
  assert.equal(findEscalationCandidates([recentlyEscalated], rules, nowMs).length, 0);
});

test("geometryBBox memoizes bounds and speeds up outside-bbox pointInGeometry rejections", () => {
  const poly: GeoJSON.MultiPolygon = {
    type: "MultiPolygon",
    coordinates: [
      [[[66.0, 30.0], [67.0, 30.0], [67.0, 31.0], [66.0, 31.0], [66.0, 30.0]]],
      [[[68.0, 29.0], [68.5, 29.0], [68.5, 29.5], [68.0, 29.5], [68.0, 29.0]]],
    ],
  };
  const b1 = geometryBBox(poly);
  const b2 = geometryBBox(poly);
  assert.equal(b1, b2); // WeakMap memoized reference
  assert.deepEqual(b1, [66.0, 29.0, 68.5, 31.0]);
  assert.equal(pointInGeometry(30.5, 66.5, poly), true);
  assert.equal(pointInGeometry(29.2, 68.25, poly), true);
  assert.equal(pointInGeometry(25.0, 62.0, poly), false);
});

test("responseCache serves ETag, honors If-None-Match 304, invalidates by tag, and marks noStoreJson private", async () => {
  let runs = 0;
  const req1 = new NextRequest("http://localhost:3000/api/v1/alerts");
  const r1 = cachedPublicJson(req1, {
    tag: "alerts",
    key: "unit-test",
    maxAge: 30,
    sMaxAge: 60,
    swr: 120,
    compute: () => ({ count: ++runs }),
  });
  assert.equal(r1.status, 200);
  const etag = r1.headers.get("ETag");
  assert.ok(etag);
  assert.match(r1.headers.get("Cache-Control") ?? "", /s-maxage=60/);

  const req2 = new NextRequest("http://localhost:3000/api/v1/alerts", {
    headers: { "if-none-match": etag! },
  });
  const r2 = cachedPublicJson(req2, {
    tag: "alerts",
    key: "unit-test",
    maxAge: 30,
    sMaxAge: 60,
    swr: 120,
    compute: () => ({ count: ++runs }),
  });
  assert.equal(r2.status, 304);
  assert.equal(runs, 1); // Snapshot reused without recomputation

  invalidateCache("alerts");
  const r3 = cachedPublicJson(req2, {
    tag: "alerts",
    key: "unit-test",
    maxAge: 30,
    sMaxAge: 60,
    swr: 120,
    compute: () => ({ count: ++runs }),
  });
  assert.equal(r3.status, 200);
  assert.equal(runs, 2);

  const priv = noStoreJson({ secret: true });
  assert.equal(priv.headers.get("Cache-Control"), "private, no-store, max-age=0");
});

test("boundAiPrompt caps context size while keeping the user question intact", () => {
  const bigContext = "X".repeat(MAX_AI_PROMPT_CHARS + 5000);
  const prompt = `${bigContext}\nQuestion: Where is the nearest hospital in Quetta?`;
  const bounded = boundAiPrompt(prompt);
  assert.ok(bounded.length <= MAX_AI_PROMPT_CHARS);
  assert.ok(bounded.endsWith("Question: Where is the nearest hospital in Quetta?"));
});

test("recoverStalePendingIncidents exits immediately when agent disabled or no stale jobs", async () => {
  const store = getStore();
  const prev = store.agentConfig.enabled;
  try {
    store.agentConfig.enabled = false;
    assert.equal(await recoverStalePendingIncidents(store, 3), 0);
    store.agentConfig.enabled = true;
    assert.equal(await recoverStalePendingIncidents(store, 3), 0);
  } finally {
    store.agentConfig.enabled = prev;
  }
});

test("perf utilities cache Buffer base64 encoding, build O(1) lookups, and paginate deterministically", () => {
  const buf = Buffer.from("balochistan-crisis-photo");
  const b1 = encodeMediaBufferCached(buf);
  const b2 = encodeMediaBufferCached(buf);
  assert.equal(b1, buf.toString("base64"));
  assert.equal(b1, b2);

  const dMap = buildDistrictNameMap([
    { id: 1, name: "Quetta" },
    { id: 2, name: "Gwadar" },
  ]);
  assert.equal(dMap.get(1), "Quetta");
  assert.equal(dMap.get(99), undefined);

  const assigned = activeAssignedIncidentIdSet([
    { incident_id: 10, status: "assigned" },
    { incident_id: 11, status: "rejected" },
    { incident_id: 12, status: "notified" },
  ]);
  assert.equal(assigned.has(10), true);
  assert.equal(assigned.has(11), false);
  assert.equal(assigned.has(12), true);

  const page1 = slicePage([1, 2, 3, 4, 5], 2);
  assert.deepEqual(page1, { visible: [1, 2], remaining: 3, hasMore: true });
  const page2 = slicePage([1, 2, 3, 4, 5], 10);
  assert.deepEqual(page2, { visible: [1, 2, 3, 4, 5], remaining: 0, hasMore: false });
});

test("shouldAbortOverwriteEmptyFallback blocks uninitialized fallback from wiping populated remote DB", () => {
  assert.equal(
    shouldAbortOverwriteEmptyFallback({
      dbConfigured: true,
      localFromDb: false,
      remoteExists: true,
      remoteHasUserData: true,
    }),
    true
  );
  // Allowed when local actually came from DB or during explicit initial seed of empty DB
  assert.equal(
    shouldAbortOverwriteEmptyFallback({
      dbConfigured: true,
      localFromDb: true,
      remoteExists: true,
      remoteHasUserData: true,
    }),
    false
  );
  assert.equal(
    shouldAbortOverwriteEmptyFallback({
      dbConfigured: true,
      localFromDb: false,
      remoteExists: false,
      remoteHasUserData: false,
      allowInitialSeed: true,
    }),
    false
  );
});

test("mergeStoreStates preserves concurrent records across serverless instances by scope", () => {
  const base = getStore();
  const cloneBase = (): Store => ({
    ...base,
    boundaries: new Map(base.boundaries),
    nextId: { ...base.nextId },
  });

  const remote = cloneBase();
  remote.assessments = [
    {
      id: 10,
      district_id: 1,
      user_id: 2,
      inputs: { rainfall_mm_24h: 120 },
      result: assess({ rainfall_mm_24h: 120, flood_history_index: 0.6, exposure_index: 0.6 }),
      score: 65,
      category: "High",
      created_at: "2026-11-29T00:00:00Z",
    },
  ];
  remote.simulations = [
    {
      id: 20,
      district_id: 1,
      user_id: 2,
      params: { rainfall_intensity_mm_h: 30, duration_h: 12 },
      status: "completed",
      results: undefined,
      created_at: "2026-11-29T00:00:00Z",
    },
  ];
  remote.nextId.assessment = 11;
  remote.nextId.simulation = 21;

  // Stale instance saves a new risk assessment (#11) while unaware of simulation #20 created elsewhere
  const local = cloneBase();
  local.assessments = [
    {
      id: 11,
      district_id: 2,
      user_id: 3,
      inputs: { rainfall_mm_24h: 90 },
      result: assess({ rainfall_mm_24h: 90, flood_history_index: 0.4, exposure_index: 0.5 }),
      score: 52,
      category: "Moderate",
      created_at: "2026-11-29T01:00:00Z",
    },
  ];
  local.simulations = [];
  local.nextId.assessment = 12;

  const merged = mergeStoreStates(remote, local, ["assessments", "audit"]);
  assert.deepEqual(
    merged.assessments.map((a) => a.id),
    [11, 10]
  );
  assert.deepEqual(
    merged.simulations.map((s) => s.id),
    [20]
  );
  assert.equal(merged.nextId.assessment, 12);
  assert.equal(merged.nextId.simulation, 21);
  assert.equal(hasSubstantialUserData(merged), true);
});

test("SEO config preserves exact Google site verification tag, valid JSON-LD, pageSeo, sitemap, and robots", () => {
  assert.equal(GOOGLE_SITE_VERIFICATION, "JKRlsMilBoh84La5fHgJe9DnZUlIhTVbSdIPSWsOWi8");

  const jsonLd = buildStructuredDataJsonLd();
  assert.equal(jsonLd.includes("<"), false);
  const parsed = JSON.parse(jsonLd) as { "@context": string; "@graph": Array<{ "@type": string; name: string }> };
  assert.equal(parsed["@context"], "https://schema.org");
  assert.equal(parsed["@graph"][0]["@type"], "WebSite");
  assert.equal(parsed["@graph"][0].name, SITE_NAME);
  assert.equal(parsed["@graph"][1]["@type"], "WebApplication");

  const pub = pageSeo({ title: "Public Alerts", description: "Live alerts across Balochistan.", path: "/alerts" });
  assert.equal(pub.alternates.canonical, "/alerts");
  assert.equal(pub.openGraph.title, `Public Alerts | ${SITE_NAME}`);
  assert.equal(pub.twitter.card, "summary_large_image");
  assert.equal("robots" in pub, false);

  const priv = pageSeo({ title: "Sign In", description: "Sign in page.", path: "/login", noIndex: true });
  assert.deepEqual(priv.robots, { index: false, follow: false });

  const entries = sitemap();
  const urls = entries.map((e) => e.url);
  assert.ok(urls.includes(SITE_URL));
  assert.ok(urls.includes(`${SITE_URL}/alerts`));
  assert.ok(urls.includes(`${SITE_URL}/about`));
  assert.equal(urls.some((u) => u.endsWith("/admin") || u.endsWith("/login")), false);

  const robotsConfig = robots();
  assert.equal(robotsConfig.sitemap, `${SITE_URL}/sitemap.xml`);
  const rules = Array.isArray(robotsConfig.rules) ? robotsConfig.rules[0] : robotsConfig.rules;
  assert.ok(Array.isArray(rules.disallow) && rules.disallow.includes("/admin") && rules.disallow.includes("/api/"));
});

function buildMinimalPng(width = 64, height = 64, extraChunks: { type: string; data: Buffer }[] = []): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, "ascii");
    const crc = Buffer.alloc(4); // parser checks length + chunk types
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const idat = Buffer.from([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]);
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    ...extraChunks.map((c) => chunk(c.type, c.data)),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function buildMinimalJpegWithExif(width = 120, height = 90): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const app1Payload = Buffer.from("Exif\0\0GPSLatitude30.1798", "ascii");
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(app1Payload.length + 2, 0);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), app1Len, app1Payload]);

  const sof0 = Buffer.alloc(13);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(11, 2);
  sof0[4] = 8;
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 1;
  sof0[10] = 1;
  sof0[11] = 0x11;
  sof0[12] = 0;

  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x11, 0x22, 0xff, 0xd9]);
  return Buffer.concat([soi, app1, sof0, sos]);
}

function buildMinimalWebpWithExif(width = 100, height = 80): Buffer {
  const vp8xData = Buffer.alloc(10);
  vp8xData[0] = 0x08; // EXIF bit
  vp8xData[4] = (width - 1) & 0xff;
  vp8xData[5] = ((width - 1) >> 8) & 0xff;
  vp8xData[6] = ((width - 1) >> 16) & 0xff;
  vp8xData[7] = (height - 1) & 0xff;
  vp8xData[8] = ((height - 1) >> 8) & 0xff;
  vp8xData[9] = ((height - 1) >> 16) & 0xff;

  const chunk = (fourcc: string, data: Buffer) => {
    const hdr = Buffer.alloc(8);
    hdr.write(fourcc, 0, "ascii");
    hdr.writeUInt32LE(data.length, 4);
    const pad = data.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);
    return Buffer.concat([hdr, data, pad]);
  };
  const body = Buffer.concat([
    chunk("VP8X", vp8xData),
    chunk("EXIF", Buffer.from("ExifGPSData", "ascii")),
    chunk("VP8L", Buffer.from([0x2f, 0x00, 0x00, 0x00, 0x00])),
  ]);
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write("WEBP", 8, "ascii");
  return Buffer.concat([riff, body]);
}

test("imageSecurity inspects magic bytes, rejects spoofed text files, and strips EXIF/GPS metadata across JPEG, PNG, WebP", () => {
  const spoofed = Buffer.from("#!/bin/sh\necho fake photo pretending to be jpg\n", "utf8");
  assert.throws(() => inspectAndDecodeImage(spoofed), ImageValidationError);

  const jpegWithExif = buildMinimalJpegWithExif(320, 240);
  const sanitizedJpeg = sanitizeUploadedImage(jpegWithExif);
  assert.equal(sanitizedJpeg.inspection.format, "jpeg");
  assert.equal(sanitizedJpeg.inspection.width, 320);
  assert.equal(sanitizedJpeg.inspection.height, 240);
  assert.equal(sanitizedJpeg.inspection.hadExif, true);
  assert.equal(sanitizedJpeg.buffer.includes(Buffer.from("GPSLatitude")), false);
  assert.equal(inspectAndDecodeImage(sanitizedJpeg.buffer).hadExif, false);

  const pngWithExif = buildMinimalPng(128, 96, [
    { type: "eXIf", data: Buffer.from("MM\x00*GPSCoords") },
    { type: "tEXt", data: Buffer.from("Software\0PhoneCam") },
  ]);
  const sanitizedPng = sanitizeUploadedImage(pngWithExif);
  assert.equal(sanitizedPng.inspection.format, "png");
  assert.equal(sanitizedPng.inspection.hadExif, true);
  assert.equal(sanitizedPng.buffer.includes(Buffer.from("GPSCoords")), false);
  assert.equal(sanitizedPng.buffer.includes(Buffer.from("PhoneCam")), false);

  const webpWithExif = buildMinimalWebpWithExif(200, 150);
  const strippedWebp = stripExifMetadata(webpWithExif, "webp");
  assert.equal(strippedWebp.includes(Buffer.from("ExifGPSData")), false);
  assert.equal(inspectAndDecodeImage(strippedWebp).hadExif, false);
});

test("evidenceVerification handles all 9 required crisis/rejection/review/fallback scenarios plus injured person allowance", async () => {
  const png = buildMinimalPng(256, 256);
  const sanitized = sanitizeUploadedImage(png);

  const runCase = (
    incidentType: Incident["type"],
    modelOutput: Record<string, unknown> | null,
    throwErr = false
  ) =>
    verifyCrisisEvidenceImage({
      buffer: sanitized.buffer,
      inspection: sanitized.inspection,
      sha256: sanitized.sha256,
      incidentType,
      engine: scriptedVisionEngine(() => {
        if (throwErr) throw new Error("Vision provider offline");
        return JSON.stringify(modelOutput);
      }),
    });

  const crisis = (category: string, confidence: number, description: string) => ({
    relevance: "crisis_evidence",
    incident_category: category,
    detected_objects: [],
    visible_hazards: [],
    severity_estimate: "high",
    confidence,
    contains_person: false,
    people_appear_in_danger: false,
    image_quality: "good",
    description,
    recommended_actions: [],
  });
  const notCrisis = (relevance: string, confidence: number, description: string, contains_person = false) => ({
    relevance,
    incident_category: null,
    detected_objects: [],
    visible_hazards: [],
    severity_estimate: null,
    confidence,
    contains_person,
    people_appear_in_danger: false,
    image_quality: relevance === "uncertain" ? "poor" : "good",
    description,
    recommended_actions: [],
  });

  // 1. Flood photo -> accepted
  const flood = await runCase("flood", crisis("flood", 0.92, "Submerged street and floodwater visible."));
  assert.equal(flood.status, "verified");
  assert.ok(flood.evidence_token);
  assert.equal(flood.ai_analysis?.incident_category, "flood");
  assert.equal(flood.ai_analysis?.requires_human_verification, true);

  // Model output without a confidence value is invalid: never accepted, never given a made-up score
  const noConfidence = await runCase("flood", { ...crisis("flood", 0.9, "x"), confidence: undefined });
  assert.equal(noConfidence.status, "pending_review");
  assert.equal(noConfidence.confidence, 0);

  // Crisis photo of a different hazard than reported goes to review, not auto-accept
  const mismatch = await runCase("fire", crisis("flood", 0.93, "Flooded street."));
  assert.equal(mismatch.status, "requires_admin_review");

  // 2. Fire photo -> accepted
  const fire = await runCase("fire", crisis("urban_fire", 0.95, "Active flames and thick smoke plume."));
  assert.equal(fire.status, "verified");

  // 3. Damaged building -> accepted
  const building = await runCase("earthquake", crisis("building_collapse", 0.88, "Collapsed masonry wall and structural cracks."));
  assert.equal(building.status, "verified");

  // 4. Selfie -> rejected
  const selfie = await runCase("flood", notCrisis("selfie", 0.96, "Close-up front-camera selfie indoors.", true));
  assert.equal(selfie.status, "rejected");
  assert.equal(selfie.user_message, USER_MSG_REJECT_SELFIE);

  // 5. Family portrait -> rejected
  const portrait = await runCase("earthquake", notCrisis("personal_photo", 0.9, "Posed family group photo.", true));
  assert.equal(portrait.status, "rejected");
  assert.equal(portrait.user_message, USER_MSG_REJECT_SELFIE);

  // 6. Food photo -> rejected
  const food = await runCase("fire", notCrisis("unrelated", 0.94, "Plate of food on a table."));
  assert.equal(food.status, "rejected");
  assert.equal(food.user_message, USER_MSG_REJECT_UNRELATED);

  // 7. Random landscape -> rejected unless crisis visible
  const scenic = await runCase("landslide", notCrisis("unrelated", 0.89, "Calm sunny green valley with no damage."));
  assert.equal(scenic.status, "rejected");
  assert.equal(scenic.user_message, USER_MSG_REJECT_UNRELATED);

  const crisisLandscape = await runCase("landslide", crisis("landslide", 0.86, "Slope failure blocking mountain road."));
  assert.equal(crisisLandscape.status, "verified");

  // 8. Unclear photo -> manual review
  const unclear = await runCase("road_accident", notCrisis("uncertain", 0.42, "Dark blurry frame cannot confirm accident."));
  assert.equal(unclear.status, "requires_admin_review");
  assert.equal(unclear.user_message, USER_MSG_UNCLEAR);

  // 9. AI unavailable -> pending verification (never auto-accepted!)
  const unavailable = await runCase("flood", null, true);
  assert.equal(unavailable.status, "pending_review");
  assert.equal(unavailable.ai_available, false);
  assert.equal(unavailable.user_message, USER_MSG_AI_UNAVAILABLE);

  // 10. Person appearing in crisis scene must NOT cause auto-rejection
  const injuredPerson = decideEvidenceOutcome({
    classification: "VALID_CRISIS_EVIDENCE",
    confidence: 0.85,
    matches_category: true,
    contains_person: true,
    ai_available: true,
    reason: "Injured citizen assisted beside flooded street.",
  });
  assert.equal(injuredPerson.status, "verified");

  // Verify evidence token cryptographic binding to SHA-256 and incident category
  assert.ok(flood.evidence_token);
  assert.ok(verifyEvidenceToken(flood.evidence_token!, sanitized.sha256, "flood"));
  assert.equal(verifyEvidenceToken(flood.evidence_token!, sanitized.sha256, "fire"), null);
  assert.equal(verifyEvidenceToken(flood.evidence_token!, "0".repeat(64), "flood"), null);

  // Aggregate evidence status
  const baseMedia: StoredMedia = {
    id: 1,
    incident_id: 1,
    content_type: "image/png",
    sha256: sanitized.sha256,
    size: sanitized.buffer.length,
    width: 256,
    height: 256,
    data: sanitized.buffer,
    verification_status: "verified",
  };
  assert.equal(computeIncidentEvidenceStatus([]), "none");
  assert.equal(computeIncidentEvidenceStatus([baseMedia]), "verified");
  assert.equal(
    computeIncidentEvidenceStatus([baseMedia, { ...baseMedia, id: 2, verification_status: "requires_admin_review" }]),
    "requires_review"
  );
  assert.equal(
    computeIncidentEvidenceStatus([{ ...baseMedia, verification_status: "pending_review" }]),
    "pending_review"
  );
});

