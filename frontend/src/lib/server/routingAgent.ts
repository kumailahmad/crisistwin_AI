import crypto from "crypto";
import { overridesFromAiConfig } from "./ai";
import { decryptSecret, maskSecretHint } from "./cryptoSecrets";
import {
  analyzeImage,
  analyzeReportText,
  assessLocation,
  fuseEvidence,
  relevanceToEvidenceClassification,
  toIncidentType,
  type FusedAssessment,
  type ImageAnalysis,
  type LocationAssessment,
  type TextAnalysis,
} from "./detection";
import { pointInGeometry } from "./geo";
import { getIntelligenceEngine, parseModelOverride, type EngineOverrides, type IntelligenceEngine } from "./intelligence";
import { invalidateCache } from "./responseCache";
import { autoCancelReport, screenReport } from "./screening";
import { evaluateRoutingRules, findEscalationCandidates } from "./routingEngine";
import {
  addAudit,
  notifyAdmins,
  pushNotification,
  saveStoreAsync,
  type Store,
  type StoredIncident,
  type StoredNotificationIntegration,
} from "./store";
import { redactDbError, validateHttpsExternalUrl } from "./supabaseDb";
import type { SyncScope } from "./supabaseDb";
import {
  analyzeIncidentVoice,
  departmentReached,
  isDirectVoiceReport,
  voiceDispatchBlockers,
  voiceFallbackDepartment,
  voiceNeedsAnalysis,
  withVoiceFallback,
} from "./voiceReports";
import type {
  AgentExecutionLog,
  Department,
  IncidentAssignment,
  IncidentSeverity,
  IncidentType,
  NotificationChannelType,
  NotificationIntegration,
  NotificationLog,
  RoutingRecommendation,
} from "@/lib/types";


export function integrationToPublic(i: StoredNotificationIntegration): NotificationIntegration {
  const { encrypted_api_key, encrypted_auth_token, ...rest } = i;
  return {
    ...rest,
    has_api_key: Boolean(encrypted_api_key),
    api_key_hint: maskSecretHint(encrypted_api_key) || null,
    has_auth_token: Boolean(encrypted_auth_token),
    auth_token_hint: maskSecretHint(encrypted_auth_token) || null,
  };
}

function appBaseUrl(): string {
  const raw = process.env.APP_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim() || "";
  if (raw.startsWith("https://") || raw.startsWith("http://")) return raw.replace(/\/$/, "");
  return "";
}

/** Photos of a voice report get this long before the report is sent on without their analysis. */
const VOICE_IMAGE_BUDGET_MS = 30_000;
const MAX_VISION_BYTES = 1_500_000;
const MAX_IMAGES_PER_INCIDENT = 2;
const VISION_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

export interface IncidentEvidenceAnalysis {
  images: ImageAnalysis[];
  text: TextAnalysis | null;
  location: LocationAssessment;
  fused: FusedAssessment;
  errors: string[];
  providers: string[];
  models: string[];
}

/**
 * Run image analysis, text analysis, location validation and evidence fusion for one incident.
 * Each AI step is independent: a failure in one is recorded and the others still run. Nothing
 * here assigns a department; that stays with the deterministic routing rules.
 */
export async function analyzeIncidentEvidence(
  store: Store,
  inc: StoredIncident,
  opts: {
    analyzeImages: boolean;
    confidenceThreshold: number;
    visionModel?: string;
    textModel?: string;
    /** Result already obtained from a voice recording. Null = not understood, so do not analyse the placeholder text. */
    textAnalysis?: TextAnalysis | null;
    imageSignal?: AbortSignal;
  },
  engine: IntelligenceEngine = getIntelligenceEngine()
): Promise<IncidentEvidenceAnalysis> {
  const errors: string[] = [];
  const baseOverrides = overridesFromAiConfig(store.aiConfig) ?? {};
  const vision = parseModelOverride(opts.visionModel);
  const text = parseModelOverride(opts.textModel);
  const overrides: EngineOverrides = {
    ...baseOverrides,
    ...(vision ? { visionModels: { [vision.provider]: vision.model } } : {}),
    ...(text ? { textModels: { ...baseOverrides.textModels, [text.provider]: text.model } } : {}),
  };

  const images: ImageAnalysis[] = [];
  if (opts.analyzeImages) {
    const blobs = inc.media_blobs
      .filter(
        (b) =>
          b.data.length > 0 &&
          b.data.length <= MAX_VISION_BYTES &&
          VISION_MIME.has(b.content_type) &&
          b.verification_status !== "rejected" &&
          b.verification_status !== "admin_rejected"
      )
      .slice(0, MAX_IMAGES_PER_INCIDENT);
    for (const blob of blobs) {
      try {
        const image = await analyzeImage(
          {
            base64: blob.data.toString("base64"),
            mimeType: blob.content_type as "image/jpeg" | "image/png" | "image/webp",
            reportedType: inc.type,
            reporterDescription: inc.description,
          },
          { engine, overrides, signal: opts.imageSignal }
        );
        images.push(image);
        // Voice reports skip the photo check at upload so nothing delays them; record it here.
        if (inc.voice_note && blob.verification_status === "pending_review") {
          blob.verification_status = image.is_crisis_related ? "verified" : "requires_admin_review";
          blob.ai_classification = relevanceToEvidenceClassification(image.relevance);
          blob.ai_confidence = image.confidence;
          blob.ai_matches_category = image.matches_reported_category;
          blob.ai_reason = image.description;
          blob.ai_provider = image.provider;
          blob.ai_model = image.model;
        }
      } catch (err) {
        errors.push(`image ${blob.id}: ${redactDbError(err)}`);
      }
    }
  }

  let textAnalysis: TextAnalysis | null = opts.textAnalysis ?? null;
  if (opts.textAnalysis === undefined && inc.description.trim().length >= 3) {
    try {
      textAnalysis = await analyzeReportText({ description: inc.description, reportedType: inc.type }, { engine, overrides });
    } catch (err) {
      errors.push(`text: ${redactDbError(err)}`);
    }
  }

  const districts = store.districts.map((d) => ({
    id: d.id,
    name: d.name,
    geometry: store.boundaries.get(d.id)?.geometry ?? null,
  }));
  const candidates = store.incidents
    .filter((other) => other.id !== inc.id && other.status !== "rejected")
    .map((other) => ({
      id: other.id,
      code: other.code,
      type: other.type,
      status: other.status,
      latitude: other.latitude,
      longitude: other.longitude,
      created_at: other.created_at,
    }));
  const location = assessLocation(
    {
      latitude: inc.latitude,
      longitude: inc.longitude,
      accuracyM: inc.accuracy_m ?? null,
      source: inc.location_source ?? null,
      textLocationReferences: textAnalysis?.location_references.map((r) => r.text) ?? [],
    },
    districts,
    candidates,
    { reportTime: new Date(inc.created_at) }
  );

  const fused = fuseEvidence({
    reportedType: inc.type,
    reportedSeverity: inc.severity,
    adminVerified: inc.status === "verified" || inc.status === "resolved",
    text: textAnalysis,
    images,
    location,
    confidenceThreshold: opts.confidenceThreshold,
  });

  const used = [...images, ...(textAnalysis ? [textAnalysis] : [])];
  return {
    images,
    text: textAnalysis,
    location,
    fused,
    errors,
    providers: Array.from(new Set(used.map((u) => u.provider))),
    models: Array.from(new Set(used.map((u) => u.model))),
  };
}

export interface DepartmentDispatchPayload {
  event_type: "incident_assigned" | "incident_escalated" | "integration_test";
  reference_id: string;
  category: string;
  severity: string;
  district: string;
  coordinates: { latitude: number; longitude: number } | null;
  map_link: string;
  dashboard_link: string;
  description: string;
  ai_image_summary: string | null;
  /** Set for voice reports. The recording itself is played in the portal after signing in. */
  voice: { language: string; transcript: string | null; translation_en: string | null; status: string } | null;
  submitted_at: string;
  department_name: string;
}

export function buildPrivacySafeDispatchPayload(
  inc: StoredIncident,
  dept: Department,
  eventType: DepartmentDispatchPayload["event_type"],
  effectiveSeverity: IncidentSeverity
): DepartmentDispatchPayload {
  const origin = appBaseUrl();
  const mapPath =
    inc.latitude !== null && inc.longitude !== null
      ? `/map?lat=${inc.latitude}&lon=${inc.longitude}&code=${encodeURIComponent(inc.code)}`
      : `/map?code=${encodeURIComponent(inc.code)}`;
  const deptPath = "/department";
  return {
    event_type: eventType,
    reference_id: inc.code,
    category: inc.type,
    severity: effectiveSeverity,
    district: inc.district_name || inc.place_text || "Balochistan",
    coordinates: inc.latitude !== null && inc.longitude !== null ? { latitude: inc.latitude, longitude: inc.longitude } : null,
    map_link: origin ? `${origin}${mapPath}` : mapPath,
    dashboard_link: origin ? `${origin}${deptPath}` : deptPath,
    description: inc.description,
    ai_image_summary: inc.ai_image_summary ?? null,
    voice: inc.voice_note
      ? {
          language: inc.voice_note.language,
          transcript: inc.voice_note.transcript,
          translation_en: inc.voice_note.translation_en,
          status: inc.voice_note.status,
        }
      : null,
    submitted_at: inc.created_at,
    department_name: dept.name,
  };
}

async function deliverViaIntegration(
  integration: StoredNotificationIntegration | null,
  channel: NotificationChannelType,
  recipient: string,
  payload: DepartmentDispatchPayload,
  directWebhookUrl?: string | null
): Promise<{ ok: boolean; responseText: string | null; error: string | null }> {
  const apiKey = decryptSecret(integration?.encrypted_api_key);
  const authToken = decryptSecret(integration?.encrypted_auth_token);

  try {
    if (channel === "webhook") {
      const targetUrl = validateHttpsExternalUrl(directWebhookUrl || integration?.endpoint_url || recipient);
      if (!targetUrl) {
        return { ok: false, responseText: null, error: "Invalid or non-HTTPS webhook URL (private IPs blocked)." };
      }
      const bodyStr = JSON.stringify(payload);
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (apiKey) {
        const sig = crypto.createHmac("sha256", apiKey).update(bodyStr).digest("hex");
        headers["X-CrisisTwin-Signature"] = `sha256=${sig}`;
      }
      const res = await fetch(targetUrl.toString(), { method: "POST", headers, body: bodyStr });
      const txt = (await res.text()).slice(0, 200);
      return res.ok
        ? { ok: true, responseText: `HTTP ${res.status}`, error: null }
        : { ok: false, responseText: txt || `HTTP ${res.status}`, error: `Webhook returned HTTP ${res.status}` };
    }

    if (channel === "email") {
      if (!/^\S+@\S+\.\S+$/.test(recipient)) {
        return { ok: false, responseText: null, error: "Invalid recipient email address." };
      }
      const key = apiKey || process.env.RESEND_API_KEY?.trim() || "";
      if (integration?.endpoint_url) {
        const customUrl = validateHttpsExternalUrl(integration.endpoint_url);
        if (!customUrl) return { ok: false, responseText: null, error: "Email endpoint must use public HTTPS." };
        const res = await fetch(customUrl.toString(), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(key ? { Authorization: `Bearer ${key}` } : {}),
          },
          body: JSON.stringify({ to: recipient, from: integration.sender_identity, payload }),
        });
        return res.ok
          ? { ok: true, responseText: `HTTP ${res.status}`, error: null }
          : { ok: false, responseText: null, error: `Email relay returned HTTP ${res.status}` };
      }
      if (!key) return { ok: false, responseText: null, error: "Missing Email / Resend API key." };
      const fromAddr =
        integration?.sender_identity?.trim() ||
        process.env.RESEND_FROM_EMAIL?.trim() ||
        "CrisisTwin AI <onboarding@resend.dev>";
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: fromAddr,
          to: [recipient],
          subject: `[${payload.severity.toUpperCase()}] ${payload.reference_id} · ${payload.category.replace(/_/g, " ")} (${payload.district})`,
          text: [
            `Department: ${payload.department_name}`,
            `Reference ID: ${payload.reference_id}`,
            `Category: ${payload.category}`,
            `Severity: ${payload.severity}`,
            `District: ${payload.district}`,
            `Coordinates: ${payload.coordinates ? `${payload.coordinates.latitude}, ${payload.coordinates.longitude}` : "Location pending (not yet confirmed)"}`,
            `Map: ${payload.map_link}`,
            `Description: ${payload.description}`,
            payload.ai_image_summary ? `AI Image Analysis: ${payload.ai_image_summary}` : "",
            payload.voice ? `Voice recording (${payload.voice.language}): listen in the portal` : "",
            `Submitted: ${payload.submitted_at}`,
            `Portal: ${payload.dashboard_link}`,
          ]
            .filter(Boolean)
            .join("\n"),
        }),
      });
      const resText = (await res.text()).slice(0, 180);
      return res.ok
        ? { ok: true, responseText: `Resend HTTP ${res.status}`, error: null }
        : { ok: false, responseText: resText, error: `Email provider returned HTTP ${res.status}` };
    }

    if (channel === "sms") {
      if (!recipient) return { ok: false, responseText: null, error: "Missing SMS recipient phone number." };
      const customUrl = validateHttpsExternalUrl(integration?.endpoint_url || undefined);
      if (customUrl) {
        const res = await fetch(customUrl.toString(), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            to: recipient,
            from: integration?.sender_identity,
            message: `[CrisisTwin ${payload.severity.toUpperCase()}] ${payload.reference_id} (${payload.category}) in ${payload.district}. Open: ${payload.dashboard_link}`,
            payload,
          }),
        });
        return res.ok
          ? { ok: true, responseText: `HTTP ${res.status}`, error: null }
          : { ok: false, responseText: null, error: `SMS gateway returned HTTP ${res.status}` };
      }
      const sid = integration?.account_sid?.trim() || "";
      const token = authToken || apiKey;
      const fromNum = integration?.sender_identity?.trim() || "";
      if (!sid || !token || !fromNum) {
        return { ok: false, responseText: null, error: "Configure Twilio Account SID, Auth Token, and From number (or custom HTTPS SMS endpoint)." };
      }
      const twilioEndpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;
      const form = new URLSearchParams({
        To: recipient,
        From: fromNum,
        Body: `[CrisisTwin ${payload.severity.toUpperCase()}] ${payload.reference_id} ${payload.category} · ${payload.district}. ${payload.description.slice(0, 100)}`,
      });
      const res = await fetch(twilioEndpoint, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
      });
      return res.ok
        ? { ok: true, responseText: `Twilio HTTP ${res.status}`, error: null }
        : { ok: false, responseText: null, error: `Twilio SMS returned HTTP ${res.status}` };
    }

    if (channel === "whatsapp") {
      if (!recipient) return { ok: false, responseText: null, error: "Missing WhatsApp recipient number." };
      const customUrl = validateHttpsExternalUrl(integration?.endpoint_url || undefined);
      if (customUrl) {
        const res = await fetch(customUrl.toString(), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({ to: recipient, from: integration?.sender_identity, payload }),
        });
        return res.ok
          ? { ok: true, responseText: `HTTP ${res.status}`, error: null }
          : { ok: false, responseText: null, error: `WhatsApp gateway returned HTTP ${res.status}` };
      }
      const phoneId = integration?.account_sid?.trim() || "";
      if (!phoneId || !apiKey) {
        return { ok: false, responseText: null, error: "Configure WhatsApp Phone Number ID and API Token (or custom HTTPS WhatsApp endpoint)." };
      }
      const graphUrl = `https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`;
      const res = await fetch(graphUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: recipient.replace(/[^0-9]/g, ""),
          type: "text",
          text: {
            body: `[CrisisTwin ${payload.severity.toUpperCase()}] ${payload.reference_id} (${payload.category}) in ${payload.district}\n${payload.description.slice(0, 200)}\nPortal: ${payload.dashboard_link}`,
          },
        }),
      });
      return res.ok
        ? { ok: true, responseText: `WhatsApp HTTP ${res.status}`, error: null }
        : { ok: false, responseText: null, error: `WhatsApp Cloud API returned HTTP ${res.status}` };
    }

    if (channel === "push") {
      const pushUrl = validateHttpsExternalUrl(integration?.endpoint_url || undefined);
      if (!pushUrl) {
        return { ok: false, responseText: null, error: "Configure a valid HTTPS Push gateway endpoint." };
      }
      const res = await fetch(pushUrl.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({ recipient, payload }),
      });
      return res.ok
        ? { ok: true, responseText: `Push HTTP ${res.status}`, error: null }
        : { ok: false, responseText: null, error: `Push provider returned HTTP ${res.status}` };
    }

    return { ok: false, responseText: null, error: "Unsupported channel" };
  } catch (err) {
    return { ok: false, responseText: null, error: redactDbError(err) };
  }
}

export async function testNotificationIntegration(
  store: Store,
  integration: StoredNotificationIntegration,
  testRecipient?: string
): Promise<{ ok: boolean; error: string | null; response: string | null }> {
  const recipient = (testRecipient?.trim() || integration.default_recipients[0] || integration.endpoint_url || "").trim();
  const samplePayload: DepartmentDispatchPayload = {
    event_type: "integration_test",
    reference_id: "CT-TEST-VERIFY",
    category: "flood",
    severity: "high",
    district: "Quetta",
    coordinates: { latitude: 30.1798, longitude: 66.975 },
    map_link: appBaseUrl() ? `${appBaseUrl()}/map` : "/map",
    dashboard_link: appBaseUrl() ? `${appBaseUrl()}/department` : "/department",
    description: "Verification test delivery from CrisisTwin AI Notification Integration Manager.",
    ai_image_summary: null,
    voice: null,
    submitted_at: new Date().toISOString(),
    department_name: integration.name,
  };
  const result = await deliverViaIntegration(integration, integration.channel, recipient, samplePayload);
  const nowIso = new Date().toISOString();
  integration.connection_status = result.ok ? "verified" : "error";
  integration.last_verified_at = result.ok ? nowIso : integration.last_verified_at;
  integration.last_error = result.ok ? null : result.error;
  integration.updated_at = nowIso;

  store.notificationLogs.unshift({
    id: store.nextId.notificationLog++,
    incident_id: null,
    incident_code: "CT-TEST-VERIFY",
    assignment_id: null,
    department_id: null,
    department_name: integration.name,
    integration_id: integration.id,
    channel: integration.channel,
    recipient: recipient || integration.name,
    event_type: "integration_test",
    status: result.ok ? "sent" : "failed",
    attempt_count: 1,
    dedupe_key: `test:${integration.id}:${Date.now()}`,
    provider_response: result.responseText,
    error_message: result.error,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (store.notificationLogs.length > 500) store.notificationLogs.length = 500;
  return { ok: result.ok, error: result.error, response: result.responseText };
}

export async function dispatchDepartmentNotifications(
  store: Store,
  inc: StoredIncident,
  dept: Department,
  assignment: IncidentAssignment,
  eventType: "incident_assigned" | "incident_escalated" = "incident_assigned"
): Promise<{ sentCount: number; failedCount: number }> {
  const payload = buildPrivacySafeDispatchPayload(inc, dept, eventType, assignment.priority);
  const maxRetries = Math.max(1, store.agentConfig?.max_notification_retries ?? 2);
  let sentCount = 0;
  let failedCount = 0;

  // Always create in-app portal notification for department-role users assigned to this department
  for (const u of store.users) {
    if (u.is_active && u.role === "department" && u.department_id === dept.id) {
      pushNotification(store, {
        user_id: u.id,
        kind: "incident",
        title: `${eventType === "incident_escalated" ? "[ESCALATED] " : ""}${inc.code} assigned to ${dept.name}`,
        body: `${inc.type.replace(/_/g, " ")} (${assignment.priority}) · ${inc.district_name || "Balochistan"}`,
        link: "/department",
      });
    }
  }

  // Gather configured delivery targets from department & verified/enabled integrations
  const targets: { channel: NotificationChannelType; recipient: string; integration: StoredNotificationIntegration | null; webhookUrl?: string | null }[] = [];

  if (dept.notification_channel === "webhook" && dept.webhook_url) {
    targets.push({ channel: "webhook", recipient: dept.webhook_url, integration: null, webhookUrl: dept.webhook_url });
  }
  if (dept.contact_email && (dept.notification_channel === "email" || dept.contacts.some((c) => c.channel_preference === "email"))) {
    const emailInt =
      store.notificationIntegrations.find(
        (i) => i.enabled && i.channel === "email" && (i.department_ids.length === 0 || i.department_ids.includes(dept.id))
      ) ?? null;
    targets.push({ channel: "email", recipient: dept.contact_email, integration: emailInt });
  }
  if (dept.contact_phone && (dept.notification_channel === "sms" || dept.notification_channel === "whatsapp")) {
    const chInt =
      store.notificationIntegrations.find(
        (i) => i.enabled && i.channel === dept.notification_channel && (i.department_ids.length === 0 || i.department_ids.includes(dept.id))
      ) ?? null;
    targets.push({ channel: dept.notification_channel, recipient: dept.contact_phone, integration: chInt });
  }

  // Also include enabled integrations scoped to this department / event trigger
  for (const intg of store.notificationIntegrations) {
    if (!intg.enabled) continue;
    if (intg.department_ids.length > 0 && !intg.department_ids.includes(dept.id)) continue;
    if (intg.event_triggers.length > 0 && !intg.event_triggers.includes(eventType)) continue;
    const recips = intg.default_recipients.length
      ? intg.default_recipients
      : intg.channel === "webhook" && intg.endpoint_url
        ? [intg.endpoint_url]
        : dept.contact_email && intg.channel === "email"
          ? [dept.contact_email]
          : dept.contact_phone && (intg.channel === "sms" || intg.channel === "whatsapp")
            ? [dept.contact_phone]
            : [];
    for (const r of recips) {
      if (!targets.some((t) => t.channel === intg.channel && t.recipient === r && t.integration?.id === intg.id)) {
        targets.push({ channel: intg.channel, recipient: r, integration: intg });
      }
    }
  }

  const nowIso = new Date().toISOString();
  for (const t of targets) {
    const dedupeKey = `${eventType}:${inc.id}:${dept.id}:${t.channel}:${t.recipient.toLowerCase()}`;
    if (store.notificationLogs.some((l) => l.dedupe_key === dedupeKey && l.status === "sent")) {
      continue;
    }

    let attempts = 0;
    let finalRes: { ok: boolean; responseText: string | null; error: string | null } = {
      ok: false,
      responseText: null,
      error: "Not attempted",
    };

    while (attempts < maxRetries) {
      attempts++;
      finalRes = await deliverViaIntegration(t.integration, t.channel, t.recipient, payload, t.webhookUrl);
      if (finalRes.ok) break;
    }

    const logEntry: NotificationLog = {
      id: store.nextId.notificationLog++,
      incident_id: inc.id,
      incident_code: inc.code,
      assignment_id: assignment.id,
      department_id: dept.id,
      department_name: dept.name,
      integration_id: t.integration?.id ?? null,
      channel: t.channel,
      recipient: t.recipient,
      event_type: eventType,
      status: finalRes.ok ? "sent" : "failed",
      attempt_count: attempts,
      dedupe_key: dedupeKey,
      provider_response: finalRes.responseText,
      error_message: finalRes.error,
      created_at: nowIso,
      updated_at: nowIso,
    };
    store.notificationLogs.unshift(logEntry);
    if (store.notificationLogs.length > 500) store.notificationLogs.length = 500;
    if (finalRes.ok) sentCount++;
    else failedCount++;
  }

  if (sentCount > 0) {
    assignment.notified_at = nowIso;
    if (assignment.status === "assigned") {
      assignment.status = "notified";
      inc.workflow_status = "notified";
    }
    assignment.updated_at = nowIso;
  }

  return { sentCount, failedCount };
}

export async function retryNotificationLog(store: Store, log: NotificationLog): Promise<NotificationLog> {
  const inc = log.incident_id ? store.incidents.find((i) => i.id === log.incident_id) : null;
  const dept = log.department_id ? store.departments.find((d) => d.id === log.department_id) : null;
  const intg = log.integration_id
    ? store.notificationIntegrations.find((i) => i.id === log.integration_id) ?? null
    : null;
  if (!inc || !dept) {
    log.error_message = "Associated incident or department no longer exists.";
    log.updated_at = new Date().toISOString();
    return log;
  }
  const payload = buildPrivacySafeDispatchPayload(inc, dept, "incident_assigned", inc.severity);
  const res = await deliverViaIntegration(intg, log.channel, log.recipient, payload, dept.webhook_url);
  log.attempt_count += 1;
  log.status = res.ok ? "sent" : "failed";
  log.provider_response = res.responseText;
  log.error_message = res.error;
  log.updated_at = new Date().toISOString();
  return log;
}

/** Clear abandoned processing locks when a previous serverless invocation terminated mid-run. */
export function recoverStaleProcessingIncidents(store: Store, staleMs = 60_000, nowMs = Date.now()): number {
  let recovered = 0;
  for (const inc of store.incidents) {
    if (
      inc.processing_lock_at &&
      nowMs - inc.processing_lock_at > staleMs &&
      inc.ai_analysis_status === "processing"
    ) {
      inc.processing_lock_at = null;
      inc.ai_analysis_status = "pending";
      if (inc.workflow_status === "ai_processing") {
        inc.workflow_status = "awaiting_verification";
      }
      recovered++;
    }
  }
  return recovered;
}

export type PipelineOutcome =
  | { status: "completed"; workflow: string; note: string }
  | { status: "skipped"; reason: string }
  | { status: "busy" }
  | { status: "ai_unavailable"; error: string }
  | { status: "ai_failed"; error: string; retryable: boolean };

export interface PipelineOptions {
  forceReprocess?: boolean;
  /** Skip the per-incident lock check (the job queue already holds a claim). */
  ignoreLock?: boolean;
  engine?: IntelligenceEngine;
  /** Persist after the run. The job worker persists itself, so it passes false. */
  persist?: boolean;
  /** Only the last attempt of a job alerts admins about AI failure, to avoid repeated alerts. */
  finalAttempt?: boolean;
  now?: () => Date;
}

function pushExecutionLog(
  store: Store,
  inc: StoredIncident,
  entry: Omit<AgentExecutionLog, "id" | "incident_id" | "incident_code" | "created_at">
) {
  store.agentExecutionLogs.unshift({
    id: store.nextId.agentExecutionLog++,
    incident_id: inc.id,
    incident_code: inc.code,
    created_at: new Date().toISOString(),
    ...entry,
  });
  if (store.agentExecutionLogs.length > 300) store.agentExecutionLogs.length = 300;
}

/** Resolve the district from validated coordinates only. Never guesses from text. */
export function resolveDistrictFromCoordinates(store: Store, inc: StoredIncident): void {
  if (inc.district_id || inc.latitude === null || inc.longitude === null) return;
  for (const b of store.boundaries.values()) {
    if (pointInGeometry(inc.latitude, inc.longitude, b.geometry)) {
      inc.district_id = b.district_id;
      inc.district_name = store.districts.find((d) => d.id === b.district_id)?.name ?? null;
      return;
    }
  }
}

/**
 * Ask the deterministic routing rules which department should handle the report. This is a
 * recommendation only: nothing is dispatched here. AI classification is used only when its
 * confidence clears the configured threshold; otherwise the reporter's own category is used.
 */
export function computeRoutingRecommendation(store: Store, inc: StoredIncident): RoutingRecommendation {
  const threshold = store.agentConfig.confidence_threshold;
  const useAi =
    inc.ai_analysis_status === "completed" &&
    inc.ai_confidence !== null &&
    inc.ai_confidence !== undefined &&
    inc.ai_confidence >= threshold;
  const category = useAi && inc.ai_recommended_category ? inc.ai_recommended_category : inc.type;
  const severity = useAi && inc.ai_recommended_severity ? inc.ai_recommended_severity : inc.severity;
  const decision = evaluateRoutingRules(
    {
      category,
      district_id: inc.district_id,
      severity,
      people_affected: inc.people_affected ?? null,
      photo_count: inc.media_blobs.length,
      description: inc.description,
      ai_summary: inc.ai_image_summary ?? "",
    },
    store.routingRules,
    store.departments
  );
  const matched = decision.matched && decision.department && decision.rule;
  return {
    department_id: matched ? decision.department!.id : null,
    department_name: matched ? decision.department!.name : null,
    backup_department_id: matched ? decision.backup_department?.id ?? null : null,
    rule_id: matched ? decision.rule!.id : null,
    rule_name: matched ? decision.rule!.name : null,
    priority: decision.effective_priority,
    basis: useAi ? "ai_classification" : "reporter_classification",
    reasons: matched ? decision.reasons : ["No active routing rule matched. A coordinator must assign this report."],
    evaluated_at: new Date().toISOString(),
  };
}

/**
 * Reasons the report must wait for a person even when auto-assignment is switched on.
 * Auto-dispatch is only allowed for clear, located, non-duplicate reports.
 */
export function autoRouteBlockers(store: Store, inc: StoredIncident): string[] {
  const cfg = store.agentConfig;
  const blockers: string[] = [];
  if (!cfg.auto_assign) blockers.push("Auto-assignment is switched off.");
  if (cfg.require_human_verification) blockers.push("Human verification is required before dispatch.");
  if (inc.ai_analysis_status !== "completed") blockers.push("AI analysis did not complete.");
  if (inc.ai_confidence === null || inc.ai_confidence === undefined || inc.ai_confidence < cfg.confidence_threshold) {
    blockers.push("AI confidence is below the configured threshold.");
  }
  if (inc.location_status === "pending" || inc.latitude === null) blockers.push("Location is pending.");
  const fused = inc.ai_assessment?.fused;
  if (fused?.possible_duplicates?.length) blockers.push("Possible duplicate of an earlier report.");
  if (fused?.conflicts?.length) blockers.push("Evidence has conflicts.");
  if (inc.media_blobs.length > 0 && fused && fused.crisis_images === 0) {
    blockers.push("No uploaded photo was recognised as crisis evidence.");
  }
  if (!inc.routing_recommendation?.department_id) blockers.push("No routing rule matched.");
  return blockers;
}

/**
 * Create the department assignment and send notifications through configured integrations.
 * Used by auto-routing and by an administrator approving a report.
 */
export async function assignIncidentToDepartment(
  store: Store,
  inc: StoredIncident,
  dept: Department,
  opts: {
    actorId: number | null;
    byRole: "agent" | "admin" | "department";
    ruleId: number | null;
    ruleName: string | null;
    backupDepartmentId: number | null;
    priority: IncidentSeverity;
    escalationMinutes: number | null;
    note: string;
    sendNotification: boolean;
  }
): Promise<IncidentAssignment> {
  const nowIso = new Date().toISOString();
  const assignment: IncidentAssignment = {
    id: store.nextId.assignment++,
    incident_id: inc.id,
    incident_code: inc.code,
    incident_type: inc.type,
    district_id: inc.district_id,
    district_name: inc.district_name,
    department_id: dept.id,
    department_name: dept.name,
    backup_department_id: opts.backupDepartmentId,
    routing_rule_id: opts.ruleId,
    routing_rule_name: opts.ruleName,
    status: "assigned",
    priority: opts.priority,
    assigned_personnel: null,
    escalation_minutes: opts.escalationMinutes,
    escalated: false,
    escalation_level: 0,
    last_escalated_at: null,
    assigned_at: nowIso,
    notified_at: null,
    acknowledged_at: null,
    resolved_at: null,
    updated_at: nowIso,
  };
  store.incidentAssignments.unshift(assignment);
  inc.status = "response_assigned";
  inc.workflow_status = "assigned";
  inc.assigned_team = dept.name;
  inc.assigned_department_id = dept.id;
  inc.assigned_department_name = dept.name;
  inc.history = [
    ...(inc.history ?? []),
    { status: "response_assigned", by_role: opts.byRole, note: opts.note, assigned_team: dept.name, at: nowIso },
  ];
  addAudit(store, opts.actorId, opts.byRole === "agent" ? "auto_assign" : "approve_assign", "incident_assignment", assignment.id, {
    incident_code: inc.code,
    department_id: dept.id,
    rule_id: opts.ruleId,
  });
  if (opts.sendNotification) {
    await dispatchDepartmentNotifications(store, inc, dept, assignment, "incident_assigned");
  }
  invalidateCache("incidents_public");
  return assignment;
}

/**
 * Incident intelligence pipeline. AI only recommends a category, severity and department;
 * deterministic rules pick the department, and dispatch happens automatically only when the
 * administrator has allowed it and the report has no blockers. Otherwise the report waits in
 * the human review queue marked AI-analyzed but unverified.
 */
export async function runIncidentIntelligencePipeline(
  store: Store,
  incidentId: number,
  opts: PipelineOptions = {}
): Promise<PipelineOutcome> {
  recoverStaleProcessingIncidents(store);
  const persist = opts.persist ?? true;
  const save = async (scopes: SyncScope[]) => {
    if (persist) await saveStoreAsync(store, { scopes });
  };
  const inc = store.incidents.find((i) => i.id === incidentId);
  if (!inc) return { status: "skipped", reason: "Report no longer exists." };
  const cfg = store.agentConfig;

  const nowMs = Date.now();
  if (!opts.forceReprocess && !opts.ignoreLock && inc.processing_lock_at && nowMs - inc.processing_lock_at < 30_000) {
    return { status: "busy" };
  }
  if (!opts.forceReprocess && store.incidentAssignments.some((a) => a.incident_id === inc.id && a.status !== "rejected")) {
    if (cfg.enabled && voiceNeedsAnalysis(inc)) return finishVoiceTranscript(store, inc, opts, save);
    return { status: "skipped", reason: "Report is already assigned to a department." };
  }
  if (inc.status === "rejected") return { status: "skipped", reason: "Report was rejected by an administrator." };

  inc.processing_lock_at = nowMs;
  const startMs = Date.now();
  const idempotencyKey = `inc:${inc.id}:${opts.forceReprocess ? nowMs : "initial"}`;
  resolveDistrictFromCoordinates(store, inc);
  if (!inc.verification_state) inc.verification_state = "unverified";

  const direct = isDirectVoiceReport(store, inc);
  if (!cfg.enabled && !direct) {
    inc.ai_analysis_status = "skipped";
    inc.workflow_status = "awaiting_verification";
    inc.routing_recommendation = computeRoutingRecommendation(store, inc);
    pushExecutionLog(store, inc, {
      idempotency_key: idempotencyKey,
      status: "skipped",
      provider: null,
      model: null,
      recommended_category: null,
      recommended_severity: null,
      confidence: null,
      image_summary: null,
      matched_rule_id: null,
      matched_rule_name: null,
      assigned_department_id: null,
      assigned_department_name: null,
      duration_ms: Date.now() - startMs,
      error_message: "AI processing is switched off in the AI Control Center.",
    });
    inc.processing_lock_at = null;
    await save(["incidents", "agent"]);
    return { status: "skipped", reason: "AI processing is switched off." };
  }

  inc.ai_analysis_status = "processing";
  inc.workflow_status = "ai_processing";

  const engine = opts.engine ?? getIntelligenceEngine();
  let usedProvider: string | null = null;
  let usedModel: string | null = null;
  let failure: { error: string; retryable: boolean; unavailable: boolean } | null = null;
  let imageSummary = "";

  const aiOverrides = overridesFromAiConfig(store.aiConfig) ?? {};
  const voice = inc.voice_note && cfg.enabled ? await analyzeIncidentVoice(inc, engine, aiOverrides) : null;

  if (!cfg.enabled) {
    // Switching AI off must not stop voice reports: the department listens to the recording.
    failure = { error: "AI processing is switched off.", retryable: false, unavailable: true };
  } else if (!engine.isAvailable("text", aiOverrides)) {
    failure = { error: "No AI provider is configured. The report is waiting for human review.", retryable: false, unavailable: true };
  } else {
    const analysis = await analyzeIncidentEvidence(
      store,
      inc,
      {
        analyzeImages: cfg.analyze_images_with_vision,
        confidenceThreshold: cfg.confidence_threshold,
        visionModel: cfg.vision_model,
        textModel: cfg.classification_model,
        ...(voice ? { textAnalysis: voice.text, imageSignal: AbortSignal.timeout(VOICE_IMAGE_BUDGET_MS) } : {}),
      },
      engine
    );
    if (voice?.error) analysis.errors.push(`voice: ${voice.error}`);
    const { fused } = analysis;
    usedProvider = analysis.providers.join(",") || null;
    usedModel = analysis.models.join(",") || null;
    imageSummary = analysis.images.map((img) => img.description).filter(Boolean).join(" ").slice(0, 500);
    inc.ai_assessment = {
      fused,
      location: analysis.location,
      text: analysis.text,
      images: analysis.images,
      errors: analysis.errors,
      analyzed_at: new Date().toISOString(),
    };
    if (analysis.text || analysis.images.length) {
      inc.ai_analysis_status = "completed";
      inc.ai_recommended_category = fused.suggested_type;
      inc.ai_recommended_severity = fused.suggested_severity;
      // Confidence comes only from a model; when no model produced one it stays null.
      inc.ai_confidence = fused.ai_confidence;
      inc.ai_reasoning = [analysis.text?.summary, ...fused.conflicts].filter(Boolean).join(" ").slice(0, 600) || null;
      inc.verification_state = inc.verification_state === "unverified" ? "ai_analyzed" : inc.verification_state;
      if (voice) adoptAiClassification(inc, fused);
    } else {
      failure = {
        error:
          analysis.errors.join("; ").slice(0, 500) ||
          (voice ? "The recording could not be understood automatically." : "AI providers returned no usable analysis."),
        // Hearing the same unclear recording again would give the same answer.
        retryable: voice ? voice.retryable : true,
        unavailable: false,
      };
    }
  }

  inc.ai_image_summary = imageSummary || null;
  inc.ai_processed_at = new Date().toISOString();
  if (failure) {
    inc.ai_analysis_status = "failed";
    inc.ai_confidence = null;
  }
  inc.routing_recommendation = computeRoutingRecommendation(store, inc);
  if (direct) inc.routing_recommendation = withVoiceFallback(store, inc.routing_recommendation);
  const rec = inc.routing_recommendation;
  const blockers = direct ? voiceDispatchBlockers(inc) : autoRouteBlockers(store, inc);
  const screening = screenReport(store, inc, inc.ai_assessment?.text ?? null);
  inc.ai_doubts = screening.doubts;

  const baseLog = {
    idempotency_key: idempotencyKey,
    provider: usedProvider,
    model: usedModel,
    recommended_category: inc.ai_recommended_category ?? null,
    recommended_severity: inc.ai_recommended_severity ?? null,
    confidence: inc.ai_confidence ?? null,
    image_summary: imageSummary || null,
    matched_rule_id: rec.rule_id,
    matched_rule_name: rec.rule_name,
  };

  // A restored report keeps its auto_cancel record, so it is never cancelled a second time.
  if (screening.cancel && cfg.auto_cancel_invalid !== false && !inc.auto_cancel) {
    autoCancelReport(store, inc, screening.cancel, rec.department_id ?? voiceFallbackDepartment(store)?.id ?? null);
    pushExecutionLog(store, inc, {
      ...baseLog,
      status: "completed",
      assigned_department_id: null,
      assigned_department_name: null,
      duration_ms: Date.now() - startMs,
      error_message: inc.admin_note ?? null,
    });
    inc.processing_lock_at = null;
    await save(["incidents", "agent", "audit"]);
    return { status: "completed", workflow: "rejected", note: inc.admin_note ?? "Cancelled automatically." };
  }

  if (blockers.length > 0) {
    inc.workflow_status = rec.department_id ? "awaiting_verification" : "unassigned";
    const finalFailure = failure && (opts.finalAttempt ?? true);
    if (finalFailure && cfg.notify_admin_on_ai_failure) {
      notifyAdmins(store, {
        kind: "system",
        title: `AI analysis failed for ${inc.code}`,
        body: `${failure!.error} The report is in the human review queue.`,
        link: "/admin/incidents",
      });
    } else if (!failure && !rec.department_id && cfg.notify_admin_on_unassigned) {
      notifyAdmins(store, {
        kind: "incident",
        title: `No department matched ${inc.code}`,
        body: `No active routing rule matched ${inc.type.replace(/_/g, " ")}${inc.district_name ? ` in ${inc.district_name}` : ""}. Assign it manually.`,
        link: "/admin/incidents",
      });
    }
    pushExecutionLog(store, inc, {
      ...baseLog,
      status: failure ? "failed" : rec.department_id ? "completed" : "unassigned",
      assigned_department_id: null,
      assigned_department_name: null,
      duration_ms: Date.now() - startMs,
      error_message: failure ? failure.error : `Waiting for human review: ${blockers.join(" ")}`.slice(0, 500),
    });
    inc.processing_lock_at = null;
    await save(["incidents", "notifications", "agent"]);
    if (failure) {
      return failure.unavailable
        ? { status: "ai_unavailable", error: failure.error }
        : { status: "ai_failed", error: failure.error, retryable: failure.retryable };
    }
    return {
      status: "completed",
      workflow: inc.workflow_status,
      note: rec.department_id ? `Suggested ${rec.department_name}; waiting for human review.` : "No department matched; waiting for human review.",
    };
  }

  // All checks passed and auto-assignment is allowed (always the case for direct voice reports).
  const dept = store.departments.find((d) => d.id === rec.department_id && d.is_active)!;
  const rule = store.routingRules.find((r) => r.id === rec.rule_id) ?? null;
  await assignIncidentToDepartment(store, inc, dept, {
    actorId: null,
    byRole: "agent",
    ruleId: rec.rule_id,
    ruleName: rec.rule_name,
    backupDepartmentId: rec.backup_department_id,
    priority: (rec.priority as IncidentSeverity) ?? inc.severity,
    escalationMinutes: rule?.escalation_minutes ?? null,
    note: `Auto-assigned to ${dept.name} via rule "${rec.rule_name}" (${rec.reasons.join(", ") || "rule match"}). Not yet verified by a person.`,
    sendNotification: rule?.send_notification ?? true,
  });
  if (direct && !departmentReached(store, inc)) {
    notifyAdmins(store, {
      kind: "incident",
      title: `${inc.code}: nobody at ${dept.name} can see this voice report`,
      body: `${dept.name} has no portal login and no message was delivered. Create a department login or add a contact.`,
      link: "/admin/departments",
    });
  }
  pushExecutionLog(store, inc, {
    ...baseLog,
    status: failure ? "failed" : "completed",
    assigned_department_id: dept.id,
    assigned_department_name: dept.name,
    duration_ms: Date.now() - startMs,
    error_message: failure ? failure.error : null,
  });
  inc.processing_lock_at = null;
  await save(["incidents", "assignments", "notifications", "integrations", "agent", "audit"]);
  // The report is with the department; a retry only adds the missing transcript.
  if (failure?.retryable) return { status: "ai_failed", error: failure.error, retryable: true };
  return { status: "completed", workflow: "assigned", note: `Auto-assigned to ${dept.name}.` };
}

/**
 * A voice reporter picks no category, so take the one AI heard. A type the reporter tapped
 * stays as it is.
 */
function adoptAiClassification(inc: StoredIncident, fused: FusedAssessment): void {
  if (inc.type === "other" && fused.type_source === "ai") inc.type = fused.suggested_type;
  if (fused.severity_source === "ai") inc.severity = fused.suggested_severity;
}

/** Later attempt for a voice report that was already sent on without a transcript. */
async function finishVoiceTranscript(
  store: Store,
  inc: StoredIncident,
  opts: PipelineOptions,
  save: (scopes: SyncScope[]) => Promise<void>
): Promise<PipelineOutcome> {
  const engine = opts.engine ?? getIntelligenceEngine();
  const res = await analyzeIncidentVoice(inc, engine, overridesFromAiConfig(store.aiConfig) ?? {});
  if (res.error) {
    await save(["incidents"]);
    return { status: "ai_failed", error: res.error, retryable: res.retryable };
  }
  const text = res.text;
  inc.ai_doubts = screenReport(store, inc, text).doubts;
  if (text && text.incident_category && text.confidence >= store.agentConfig.confidence_threshold) {
    if (inc.type === "other") inc.type = toIncidentType(text.incident_category);
    inc.ai_analysis_status = "completed";
    inc.ai_recommended_category = toIncidentType(text.incident_category);
    inc.ai_confidence = text.confidence;
    inc.ai_reasoning = text.summary || null;
    for (const a of store.incidentAssignments) if (a.incident_id === inc.id) a.incident_type = inc.type;
  }
  inc.history = [
    ...(inc.history ?? []),
    { status: inc.status, by_role: "agent", note: "Automatic transcript of the recording added.", assigned_team: inc.assigned_team ?? null, at: new Date().toISOString() },
  ];
  await save(["incidents", "assignments"]);
  return { status: "completed", workflow: inc.workflow_status ?? "assigned", note: "Transcript added after dispatch." };
}

/**
 * Evaluate active escalation rules against unacknowledged assignments.
 * Never claims a department responded without an actual acknowledgement record.
 */
export async function runEscalationCheck(store: Store): Promise<number> {
  const candidates = findEscalationCandidates(store.incidentAssignments, store.escalationRules);
  if (candidates.length === 0) return 0;

  let triggered = 0;
  const nowIso = new Date().toISOString();
  for (const { assignment, rule, elapsedMinutes } of candidates) {
    const inc = store.incidents.find((i) => i.id === assignment.incident_id);
    const dept = store.departments.find((d) => d.id === assignment.department_id);
    if (!inc || !dept) continue;

    const backupId = assignment.backup_department_id ?? dept.backup_department_id ?? null;
    const backupDept = backupId ? store.departments.find((d) => d.id === backupId && d.is_active) ?? null : null;

    assignment.escalated = true;
    assignment.escalation_level += 1;
    assignment.last_escalated_at = nowIso;
    assignment.updated_at = nowIso;
    inc.escalated = true;

    const reason = `No acknowledgement from ${dept.name} after ${elapsedMinutes} min (threshold ${rule.timeout_minutes} min for ${rule.severity}).`;
    store.escalationLogs.unshift({
      id: store.nextId.escalationLog++,
      rule_id: rule.id,
      rule_name: rule.name,
      assignment_id: assignment.id,
      incident_id: inc.id,
      incident_code: inc.code,
      department_id: dept.id,
      department_name: dept.name,
      backup_department_id: backupDept?.id ?? null,
      backup_department_name: backupDept?.name ?? null,
      reason,
      created_at: nowIso,
    });
    if (store.escalationLogs.length > 300) store.escalationLogs.length = 300;

    inc.history = [
      ...(inc.history ?? []),
      {
        status: inc.status,
        by_role: "escalation_engine",
        note: reason + (backupDept ? ` Backup notified: ${backupDept.name}.` : ""),
        assigned_team: dept.name,
        at: nowIso,
      },
    ];

    if (rule.notify_admins) {
      notifyAdmins(store, {
        kind: "incident",
        title: `ESCALATED: ${inc.code} (${rule.severity.toUpperCase()})`,
        body: reason,
        link: "/admin/departments?tab=escalations",
      });
    }
    if (rule.notify_backup_department && backupDept) {
      await dispatchDepartmentNotifications(store, inc, backupDept, assignment, "incident_escalated");
    }

    addAudit(store, null, "escalate", "incident_assignment", assignment.id, {
      incident_code: inc.code,
      rule_id: rule.id,
      backup_department_id: backupDept?.id ?? null,
    });
    triggered++;
  }

  if (triggered > 0) {
    await saveStoreAsync(store, { scopes: ["assignments", "incidents", "notifications", "integrations", "agent", "audit"] });
  }
  return triggered;
}
