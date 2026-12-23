import crypto from "crypto";
import fs from "fs";
import path from "path";
import { encodeMediaBufferCached } from "../utils/perf";
import { hashPassword } from "./auth";
import { LEGACY_STORED_MODEL_DEFAULTS, parseModelOverride } from "./intelligence";
import type { FusedAssessment, ImageAnalysis, LocationAssessment, TextAnalysis } from "./detection";
import {
  fetchRemoteAppStateVersion,
  getDbStatus,
  initAndLoadPostgresStore,
  isDatabaseConfigured,
  saveStoreToDatabase,
  type DbStatus,
  type SyncScope,
} from "./supabaseDb";
import type {
  AgentConfiguration,
  AgentExecutionLog,
  AiJob,
  AiConfig,
  AiLogEntry,
  AlertItem,
  AppNotification,
  AuditLog,
  Dataset,
  Department,
  DepartmentResponseRecord,
  District,
  EscalationLog,
  EscalationRule,
  EvidenceClassification,
  EvidenceVerificationStatus,
  Incident,
  IncidentAssignment,
  IncidentSeverity,
  IncidentType,
  NotificationIntegration,
  NotificationLog,
  NotificationPrefs,
  PlatformSettings,
  PrivacyPrefs,
  Resource,
  RiskAssessment,
  Role,
  RoutingRule,
  Simulation,
  VoiceNoteInfo,
  WorkflowStatus,
} from "@/lib/types";

export interface StoredAiAssessment {
  fused: FusedAssessment;
  location: LocationAssessment;
  text: TextAnalysis | null;
  images: ImageAnalysis[];
  errors: string[];
  analyzed_at: string;
}

export interface StoredUser {
  id: number;
  email: string;
  hashed_password: string;
  full_name: string | null;
  role: Role;
  department_id?: number | null;
  is_active: boolean;
  email_verified: boolean;
  email_verify_token_hash: string | null;
  reset_token_hash: string | null;
  reset_expires_at: number | null;
  phone: string | null;
  district_id: number | null;
  notification_prefs: NotificationPrefs;
  privacy_prefs: PrivacyPrefs;
  created_at: string;
}

export interface StoredBoundary {
  district_id: number;
  geometry: GeoJSON.Geometry;
  crs: string;
  source: string;
}

export interface StoredMedia {
  id: number;
  incident_id: number;
  content_type: string;
  sha256: string;
  size: number;
  width: number;
  height: number;
  data: Buffer;
  verification_status?: EvidenceVerificationStatus;
  ai_classification?: EvidenceClassification | null;
  ai_confidence?: number | null;
  ai_matches_category?: boolean | null;
  ai_reason?: string | null;
  ai_provider?: string | null;
  ai_model?: string | null;
  exif_stripped?: boolean;
  had_exif?: boolean;
  admin_decision?: "approved" | "rejected" | null;
  admin_decision_by?: number | null;
  admin_decision_by_name?: string | null;
  admin_decision_at?: string | null;
  admin_decision_note?: string | null;
  created_at?: string;
}

export function computeIncidentEvidenceStatus(
  media: StoredMedia[]
): Incident["evidence_status"] {
  if (!media || media.length === 0) return "none";
  const statuses = media.map((m) => m.verification_status ?? "pending_review");
  if (statuses.some((s) => s === "requires_admin_review")) return "requires_review";
  if (statuses.some((s) => s === "pending_review" || s === "checking")) return "pending_review";
  if (statuses.every((s) => s === "rejected" || s === "admin_rejected")) return "rejected";
  if (statuses.some((s) => s === "verified" || s === "admin_approved")) return "verified";
  return "pending_review";
}

export type StoredVoiceNote = VoiceNoteInfo & { data_b64: string };

/**
 * Safe to count or show publicly as a confirmed incident. Reports sent to a department
 * automatically have status "response_assigned" but nobody has checked them yet.
 */
export function isPubliclyConfirmed(inc: Pick<Incident, "status" | "verification_state">): boolean {
  if (inc.status === "verified" || inc.status === "resolved") return true;
  return inc.status === "response_assigned" && (inc.verification_state === undefined || inc.verification_state === "verified");
}

export interface StoredIncident extends Incident {
  /** Recording of a voice report. Base64, so it is saved with the rest of the incident. */
  voice_note?: StoredVoiceNote | null;
  user_id: number | null;
  reporter_type?: "citizen" | "guest" | "admin";
  guest_secret_hash?: string | null;
  reviewed_by: number | null;
  flagged_by: number[];
  media_blobs: StoredMedia[];
  evidence_status?: Incident["evidence_status"];
  workflow_status?: WorkflowStatus;
  ai_analysis_status?: "pending" | "processing" | "completed" | "failed" | "skipped";
  ai_recommended_category?: IncidentType | null;
  ai_recommended_severity?: IncidentSeverity | null;
  ai_confidence?: number | null;
  ai_image_summary?: string | null;
  ai_reasoning?: string | null;
  ai_processed_at?: string | null;
  /** Full multi-evidence AI assessment (admin-only; never sent to citizens or public endpoints). */
  ai_assessment?: StoredAiAssessment | null;
  assigned_department_id?: number | null;
  assigned_department_name?: string | null;
  escalated?: boolean;
  processing_lock_at?: number | null;
}

export interface StoredNotificationIntegration extends NotificationIntegration {
  encrypted_api_key?: string | null;
  encrypted_auth_token?: string | null;
}

export interface StoredRiskAssessment extends RiskAssessment {
  user_id: number;
}

export interface StoredSimulation extends Simulation {
  user_id: number;
}

export interface Store {
  users: StoredUser[];
  districts: District[];
  boundaries: Map<number, StoredBoundary>;
  assessments: StoredRiskAssessment[];
  simulations: StoredSimulation[];
  resources: Resource[];
  datasets: Dataset[];
  incidents: StoredIncident[];
  alerts: AlertItem[];
  notifications: AppNotification[];
  aiLogs: AiLogEntry[];
  aiConfig: AiConfig;
  settings: PlatformSettings;
  auditLogs: AuditLog[];
  departments: Department[];
  routingRules: RoutingRule[];
  incidentAssignments: IncidentAssignment[];
  departmentResponses: DepartmentResponseRecord[];
  notificationIntegrations: StoredNotificationIntegration[];
  notificationLogs: NotificationLog[];
  agentConfig: AgentConfiguration;
  escalationRules: EscalationRule[];
  escalationLogs: EscalationLog[];
  agentExecutionLogs: AgentExecutionLog[];
  aiJobs: AiJob[];
  nextId: {
    user: number;
    district: number;
    assessment: number;
    simulation: number;
    resource: number;
    dataset: number;
    incident: number;
    media: number;
    alert: number;
    notification: number;
    aiLog: number;
    audit: number;
    department: number;
    contact: number;
    routingRule: number;
    assignment: number;
    departmentResponse: number;
    integration: number;
    notificationLog: number;
    escalationRule: number;
    escalationLog: number;
    agentExecutionLog: number;
    aiJob: number;
  };
}

function readPublicJson<T>(relPath: string): T | null {
  const candidates = [
    path.join(process.cwd(), "public", relPath),
    path.join(process.cwd(), "frontend", "public", relPath),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        return JSON.parse(fs.readFileSync(p, "utf8")) as T;
      }
    } catch {
      /* try next */
    }
  }
  return null;
}

type ContactsJson = {
  disclaimer: string;
  helplines: { name: string; number: string; confidence: string; note: string }[];
  hospitals: { name: string; district: string; phone: string | null }[];
};

let contactsCache: ContactsJson | null = null;
export function getContacts(): ContactsJson {
  if (!contactsCache) {
    contactsCache = readPublicJson<ContactsJson>("data/emergency_contacts.json") ?? {
      disclaimer: "Numbers were not loaded.",
      helplines: [],
      hospitals: [],
    };
  }
  return contactsCache;
}

export function defaultAgentConfig(): AgentConfiguration {
  return {
    id: 1,
    enabled: true,
    auto_assign: true,
    require_human_verification: true,
    analyze_images_with_vision: true,
    // Empty = use the server's AI engine configuration. Overrides use the form `provider:model`.
    classification_model: "",
    vision_model: "",
    confidence_threshold: 0.55,
    max_notification_retries: 2,
    notify_admin_on_unassigned: true,
    notify_admin_on_ai_failure: true,
    direct_voice_dispatch: true,
    auto_cancel_invalid: true,
    voice_department_id: null,
    updated_at: new Date().toISOString(),
  };
}

export function defaultAiConfig(): AiConfig {
  const groq = Boolean(process.env.GROQ_API_KEY?.trim());
  const gemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const prefRaw = (process.env.AI_PROVIDER || "auto").toLowerCase();
  const pref: AiConfig["provider_preference"] = prefRaw === "groq" || prefRaw === "gemini" ? prefRaw : "auto";
  const active: AiConfig["provider_active"] =
    pref === "groq" ? (groq ? "groq" : null) : pref === "gemini" ? (gemini ? "gemini" : null) : groq ? "groq" : gemini ? "gemini" : null;
  // Empty = the engine's configured text model for the active provider (see intelligence/config.ts).
  const model = "";
  return {
    enabled: true,
    provider_active: active,
    provider_preference: pref,
    model,
    rate_limit_per_minute: Math.max(1, Number(process.env.AI_RATE_LIMIT_PER_MINUTE || "10")),
    groq_configured: groq,
    gemini_configured: gemini,
  };
}

function storeFilePath(): string {
  return process.env.STORE_PATH?.trim() || "/tmp/crisistwin-store.json";
}

type PersistedMedia = Omit<StoredMedia, "data"> & { data_b64: string };
type PersistedIncident = Omit<StoredIncident, "media_blobs"> & { media_blobs: PersistedMedia[] };
type PersistedStore = Omit<Store, "boundaries" | "incidents"> & {
  boundaries: [number, StoredBoundary][];
  incidents: PersistedIncident[];
};

function buildPersistedStore(store: Store): PersistedStore {
  return {
    ...store,
    boundaries: Array.from(store.boundaries.entries()),
    incidents: store.incidents.map((inc) => ({
      ...inc,
      media_blobs: inc.media_blobs.map(({ data, ...rest }) => ({
        ...rest,
        data_b64: encodeMediaBufferCached(data),
      })),
    })),
  };
}

export function saveStore(store: Store): void {
  try {
    const file = storeFilePath();
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(buildPersistedStore(store)), "utf8");
    fs.renameSync(tmp, file);
  } catch {
    /* keep in-memory store functional if filesystem is read-only */
  }
}

let fileWriteQueue: Promise<void> = Promise.resolve();
async function saveStoreFileAsync(store: Store): Promise<void> {
  const payloadStr = JSON.stringify(buildPersistedStore(store));
  const file = storeFilePath();
  const tmp = `${file}.tmp`;
  fileWriteQueue = fileWriteQueue
    .then(async () => {
      await fs.promises.writeFile(tmp, payloadStr, "utf8");
      await fs.promises.rename(tmp, file);
    })
    .catch(() => {
      /* keep in-memory store functional if filesystem is read-only */
    });
  return fileWriteQueue;
}

function loadPersistedStore(): Store | null {
  try {
    const file = storeFilePath();
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as PersistedStore;
    if (!raw || !Array.isArray(raw.users) || !Array.isArray(raw.districts) || !raw.nextId) return null;
    return {
      ...raw,
      boundaries: new Map<number, StoredBoundary>(raw.boundaries ?? []),
      incidents: (raw.incidents ?? []).map((inc) => ({
        ...inc,
        media_blobs: (inc.media_blobs ?? []).map(({ data_b64, ...rest }) => ({
          ...rest,
          data: Buffer.from(data_b64 || "", "base64"),
        })),
      })),
    };
  } catch {
    return null;
  }
}

function syncEnvAdmin(store: Store): void {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPw = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPw || adminPw.length < 10) return;

  const existing = store.users.find((u) => u.email === adminEmail);
  if (existing) {
    existing.hashed_password = hashPassword(adminPw);
    existing.role = "admin";
    existing.is_active = true;
    existing.email_verified = true;
    return;
  }

  store.users.push({
    id: store.nextId.user++,
    email: adminEmail,
    hashed_password: hashPassword(adminPw),
    full_name: "Administrator",
    role: "admin",
    is_active: true,
    email_verified: true,
    email_verify_token_hash: null,
    reset_token_hash: null,
    reset_expires_at: null,
    phone: null,
    district_id: null,
    notification_prefs: { district_alerts: true, incident_updates: true, public_safety: true },
    privacy_prefs: { share_approximate_only: false },
    created_at: new Date().toISOString(),
  });
}

/** Older versions stored retired provider model IDs as defaults; reset those to "server default". */
function clearRetiredModelSettings(s: Store): void {
  if (s.aiConfig?.model && LEGACY_STORED_MODEL_DEFAULTS.has(s.aiConfig.model)) s.aiConfig.model = "";
  for (const key of ["classification_model", "vision_model"] as const) {
    const value = s.agentConfig[key];
    if (value && !parseModelOverride(value)) s.agentConfig[key] = "";
  }
}

function ensureStoreExtensions(s: Store): void {
  if (!Array.isArray(s.departments)) s.departments = [];
  if (!Array.isArray(s.routingRules)) s.routingRules = [];
  if (!Array.isArray(s.incidentAssignments)) s.incidentAssignments = [];
  if (!Array.isArray(s.departmentResponses)) s.departmentResponses = [];
  if (!Array.isArray(s.notificationIntegrations)) s.notificationIntegrations = [];
  if (!Array.isArray(s.notificationLogs)) s.notificationLogs = [];
  if (!s.agentConfig) s.agentConfig = defaultAgentConfig();
  clearRetiredModelSettings(s);
  if (!Array.isArray(s.escalationRules)) s.escalationRules = [];
  if (!Array.isArray(s.escalationLogs)) s.escalationLogs = [];
  if (!Array.isArray(s.agentExecutionLogs)) s.agentExecutionLogs = [];
  if (!Array.isArray(s.aiJobs)) s.aiJobs = [];
  s.nextId = {
    ...s.nextId,
    department: s.nextId?.department ?? 1,
    contact: s.nextId?.contact ?? 1,
    routingRule: s.nextId?.routingRule ?? 1,
    assignment: s.nextId?.assignment ?? 1,
    departmentResponse: s.nextId?.departmentResponse ?? 1,
    integration: s.nextId?.integration ?? 1,
    notificationLog: s.nextId?.notificationLog ?? 1,
    escalationRule: s.nextId?.escalationRule ?? 1,
    escalationLog: s.nextId?.escalationLog ?? 1,
    agentExecutionLog: s.nextId?.agentExecutionLog ?? 1,
    aiJob: s.nextId?.aiJob ?? 1,
  };
}

function createInitialStore(seededFromDb?: Store | null): Store {
  const persisted = seededFromDb ?? loadPersistedStore();
  if (persisted) {
    ensureStoreExtensions(persisted);
    // Re-sync environment-derived provider/SMTP flags and env admin credentials without wiping user data
    const freshAi = defaultAiConfig();
    const dbStatus = getDbStatus();
    persisted.aiConfig = {
      ...persisted.aiConfig,
      provider_active: freshAi.provider_active,
      groq_configured: freshAi.groq_configured,
      gemini_configured: freshAi.gemini_configured,
    };
    persisted.settings.smtp_configured = Boolean(process.env.SMTP_HOST?.trim() || process.env.RESEND_API_KEY?.trim());
    persisted.settings.ai_provider_configured = Boolean(persisted.aiConfig.provider_active);
    persisted.settings.persistence_mode = dbStatus.connected ? dbStatus.mode : "file-backed-tmp";
    syncEnvAdmin(persisted);
    saveStore(persisted);
    return persisted;
  }

  const aiCfg = defaultAiConfig();
  const dbStatus = getDbStatus();
  const store: Store = {
    users: [],
    districts: [],
    boundaries: new Map(),
    assessments: [],
    simulations: [],
    resources: [],
    datasets: [],
    incidents: [],
    alerts: [],
    notifications: [],
    aiLogs: [],
    aiConfig: aiCfg,
    settings: {
      platform_name: "CrisisTwin AI",
      tagline: "Predict Risks. Simulate Disasters. Save Lives.",
      support_email: process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim() || "",
      emergency_primary_number: "15",
      default_alert_notifications: true,
      allow_public_registration: true,
      smtp_configured: Boolean(process.env.SMTP_HOST?.trim() || process.env.RESEND_API_KEY?.trim()),
      ai_provider_configured: Boolean(aiCfg.provider_active),
      persistence_mode: dbStatus.connected ? dbStatus.mode : "file-backed-tmp",
      updated_at: new Date().toISOString(),
    },
    auditLogs: [],
    departments: [],
    routingRules: [],
    incidentAssignments: [],
    departmentResponses: [],
    notificationIntegrations: [],
    notificationLogs: [],
    agentConfig: defaultAgentConfig(),
    escalationRules: [],
    escalationLogs: [],
    agentExecutionLogs: [],
    aiJobs: [],
    nextId: {
      user: 1,
      district: 1,
      assessment: 1,
      simulation: 1,
      resource: 1,
      dataset: 1,
      incident: 1,
      media: 1,
      alert: 1,
      notification: 1,
      aiLog: 1,
      audit: 1,
      department: 1,
      contact: 1,
      routingRule: 1,
      assignment: 1,
      departmentResponse: 1,
      integration: 1,
      notificationLog: 1,
      escalationRule: 1,
      escalationLog: 1,
      agentExecutionLog: 1,
      aiJob: 1,
    },
  };

  // Seed 26 Balochistan districts + boundaries from bundled geoBoundaries open data
  const fc = readPublicJson<{
    features: {
      geometry: GeoJSON.Geometry;
      properties: { name: string; area_km2_approx?: number; source?: string };
    }[];
  }>("data/districts.geojson");

  if (fc?.features) {
    for (const f of fc.features) {
      const id = store.nextId.district++;
      const source = f.properties.source ?? "geoBoundaries gbOpen PAK ADM2 (CC BY 4.0), simplified";
      store.districts.push({
        id,
        name: f.properties.name,
        province: "Balochistan",
        area_km2: f.properties.area_km2_approx ?? null,
        population: null,
        data_source: source,
        verified: false,
        has_boundary: true,
      });
      store.boundaries.set(id, {
        district_id: id,
        geometry: f.geometry,
        crs: "EPSG:4326",
        source,
      });
    }
  }

  // Register default open-data boundary dataset truthfully so Data Management reflects reality
  if (store.districts.length > 0) {
    store.datasets.push({
      id: store.nextId.dataset++,
      name: "Balochistan ADM2 District Boundaries",
      kind: "boundary",
      source: "geoBoundaries gbOpen PAK ADM2 (CC BY 4.0), simplified",
      description: "26 Balochistan district polygon geometries loaded at startup as unverified open data pending administrator review.",
      verified: false,
      created_at: new Date().toISOString(),
    });
  }

  syncEnvAdmin(store);

  saveStore(store);
  return store;
}

interface StoreSyncMeta {
  fromDb: boolean;
  dbVersion: number;
  updatedAt: string | null;
  lastCheckAt: number;
}

const storeSyncMeta = new WeakMap<Store, StoreSyncMeta>();

function getStoreSyncMeta(store: Store): StoreSyncMeta {
  return (
    storeSyncMeta.get(store) ?? {
      fromDb: false,
      dbVersion: 0,
      updatedAt: null,
      lastCheckAt: 0,
    }
  );
}

function setStoreSyncMeta(store: Store, meta: StoreSyncMeta): void {
  storeSyncMeta.set(store, meta);
}

const g = globalThis as unknown as {
  __ctStore?: Store;
  __ctStoreInitPromise?: Promise<Store>;
  __ctSyncCheckPromise?: Promise<Store>;
};

export function invalidateStoreCache(): void {
  delete g.__ctStore;
  delete g.__ctStoreInitPromise;
  delete g.__ctSyncCheckPromise;
}

export function getStore(): Store {
  if (!g.__ctStore) {
    g.__ctStore = createInitialStore();
  }
  return g.__ctStore;
}

async function refreshStoreIfRemoteChanged(current: Store): Promise<Store> {
  const remote = await fetchRemoteAppStateVersion();
  const meta = getStoreSyncMeta(current);
  const now = Date.now();
  if (!remote.connected) {
    setStoreSyncMeta(current, { ...meta, lastCheckAt: now });
    return current;
  }

  const versionMismatch =
    !meta.fromDb ||
    (remote.version !== null && remote.version !== meta.dbVersion) ||
    (remote.version === null && remote.updatedAt !== null && remote.updatedAt !== meta.updatedAt);

  if (!versionMismatch) {
    setStoreSyncMeta(current, { ...meta, lastCheckAt: now });
    return current;
  }

  const fresh = await initAndLoadPostgresStore();
  if (fresh.status.connected && fresh.store) {
    const hydrated = createInitialStore(fresh.store);
    hydrated.settings.persistence_mode = fresh.status.mode;
    setStoreSyncMeta(hydrated, {
      fromDb: true,
      dbVersion: fresh.version,
      updatedAt: fresh.updatedAt,
      lastCheckAt: Date.now(),
    });
    g.__ctStore = hydrated;
    return hydrated;
  }
  return current;
}

export async function getStoreAsync(opts: { forWrite?: boolean; forceRefresh?: boolean } = {}): Promise<Store> {
  if (!g.__ctStore) {
    if (!g.__ctStoreInitPromise) {
      g.__ctStoreInitPromise = (async () => {
        const { store: dbStore, status, version, updatedAt } = await initAndLoadPostgresStore();
        const dbConfigured = isDatabaseConfigured();
        if (dbConfigured && !status.connected) {
          // Do not permanently cache an unreachable fallback store; retry DB on future requests
          delete g.__ctStoreInitPromise;
        }
        const s = createInitialStore(dbStore);
        s.settings.persistence_mode = status.connected ? status.mode : "file-backed-tmp";
        if (status.connected && !dbStore) {
          // Brand-new empty Supabase DB: seed initial Balochistan districts & env admin safely
          const seedStatus = await saveStoreToDatabase(s, { allowInitialSeed: true });
          setStoreSyncMeta(s, {
            fromDb: seedStatus.connected,
            dbVersion: seedStatus.version ?? 1,
            updatedAt: seedStatus.updatedAt ?? null,
            lastCheckAt: Date.now(),
          });
        } else {
          setStoreSyncMeta(s, {
            fromDb: status.connected && Boolean(dbStore),
            dbVersion: version,
            updatedAt,
            lastCheckAt: Date.now(),
          });
        }
        g.__ctStore = s;
        return s;
      })();
    }
    return g.__ctStoreInitPromise;
  }

  const current = g.__ctStore;
  if (!isDatabaseConfigured()) return current;

  const meta = getStoreSyncMeta(current);
  const needsCheck =
    opts.forWrite ||
    opts.forceRefresh ||
    !meta.fromDb ||
    Date.now() - meta.lastCheckAt > 2000;

  if (!needsCheck) return current;

  if (!g.__ctSyncCheckPromise) {
    g.__ctSyncCheckPromise = refreshStoreIfRemoteChanged(current).finally(() => {
      delete g.__ctSyncCheckPromise;
    });
  }
  return g.__ctSyncCheckPromise;
}

export async function saveStoreAsync(
  store: Store,
  opts: { scopes?: SyncScope[]; allowInitialSeed?: boolean } = {}
): Promise<DbStatus> {
  const meta = getStoreSyncMeta(store);
  const [, status] = await Promise.all([
    saveStoreFileAsync(store),
    saveStoreToDatabase(store, {
      scopes: opts.scopes,
      expectedVersion: meta.dbVersion,
      localFromDb: meta.fromDb,
      allowInitialSeed: opts.allowInitialSeed,
    }),
  ]);
  store.settings.persistence_mode = status.connected ? status.mode : "file-backed-tmp";
  if (status.connected) {
    setStoreSyncMeta(store, {
      fromDb: true,
      dbVersion: status.version ?? meta.dbVersion + 1,
      updatedAt: status.updatedAt ?? meta.updatedAt,
      lastCheckAt: Date.now(),
    });
  } else if (isDatabaseConfigured()) {
    setStoreSyncMeta(store, { ...meta, lastCheckAt: 0 });
  }
  return status;
}

export async function getPublicAlertsCached(): Promise<(AlertItem & { district_names?: string[] })[]> {
  const store = await getStoreAsync();
  const dMap = new Map(store.districts.map((d) => [d.id, d.name]));
  const now = Date.now();
  return store.alerts
    .filter((a) => a.status === "published" && (!a.expires_at || new Date(a.expires_at).getTime() > now))
    .slice(0, 20)
    .map((a) => ({
      ...a,
      district_names: a.district_ids.map((id) => dMap.get(id) ?? `District ${id}`),
    }));
}

export function addAudit(
  store: Store,
  user_id: number | null,
  action: string,
  entity: string,
  entity_id: number | null = null,
  detail: Record<string, unknown> | null = null
): void {
  store.auditLogs.unshift({
    id: store.nextId.audit++,
    user_id,
    action,
    entity,
    entity_id,
    detail,
    created_at: new Date().toISOString(),
  });
  if (store.auditLogs.length > 500) store.auditLogs.length = 500;
}

export function pushNotification(
  store: Store,
  n: { user_id: number; kind: AppNotification["kind"]; title: string; body: string; link?: string | null }
): AppNotification {
  const row: AppNotification = {
    id: store.nextId.notification++,
    user_id: n.user_id,
    kind: n.kind,
    title: n.title,
    body: n.body,
    link: n.link ?? null,
    read: false,
    created_at: new Date().toISOString(),
  };
  store.notifications.unshift(row);
  if (store.notifications.length > 2000) store.notifications.length = 2000;
  return row;
}

/** Notify all active administrator accounts of new citizen signups or incoming reports. */
export function notifyAdmins(
  store: Store,
  n: { kind: AppNotification["kind"]; title: string; body: string; link?: string | null }
): number {
  let count = 0;
  for (const u of store.users) {
    if (u.role === "admin" && u.is_active) {
      pushNotification(store, { user_id: u.id, ...n });
      count++;
    }
  }
  return count;
}

/** Fan out notifications ONLY for published alerts to active users whose preferences allow it. */
export function notifyPublishedAlert(store: Store, alert: AlertItem): number {
  if (alert.status !== "published") return 0;
  let delivered = 0;
  for (const u of store.users) {
    if (!u.is_active) continue;
    if (!u.notification_prefs.district_alerts) continue;
    const matchesDistrict =
      alert.district_ids.length === 0 ||
      u.district_id === null ||
      alert.district_ids.includes(u.district_id);
    if (!matchesDistrict) continue;
    pushNotification(store, {
      user_id: u.id,
      kind: "alert",
      title: `[${alert.severity.toUpperCase()}] ${alert.title}`,
      body: alert.message.slice(0, 180),
      link: "/alerts",
    });
    delivered++;
  }
  alert.delivery_count += delivered;
  return delivered;
}

/** Easy to read aloud and type: no 0/O, 1/I/L, 2/Z, 5/S, 8/B look-alikes. */
export const TRACK_CODE_ALPHABET = "ACDEFHJKMNPRTUVWXY3479";

/** Short public tracking number for a report, 5 characters (e.g. "K7RX4"). */
export function newIncidentCode(store: Store): string {
  const make = (len: number) => {
    let out = "";
    for (let i = 0; i < len; i++) out += TRACK_CODE_ALPHABET[crypto.randomInt(0, TRACK_CODE_ALPHABET.length)];
    return out;
  };
  const taken = new Set(store.incidents.map((inc) => normalizeTrackCode(inc.code)));
  for (let i = 0; i < 40; i++) {
    const code = make(5);
    if (!taken.has(code)) return code;
  }
  for (;;) {
    const code = make(7);
    if (!taken.has(code)) return code;
  }
}

/** Compare tracking numbers ignoring case, spaces and dashes (older codes look like CT-261126-A1B2). */
export function normalizeTrackCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}
