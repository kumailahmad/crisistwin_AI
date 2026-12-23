export type Role = "user" | "department" | "admin";
export type InputStatus = "measured" | "estimate" | "assumption";
export type RiskCategory = "Low" | "Moderate" | "High" | "Severe" | "Insufficient data";

export interface NotificationPrefs {
  district_alerts: boolean;
  incident_updates: boolean;
  public_safety: boolean;
}

export interface PrivacyPrefs {
  share_approximate_only: boolean;
}

export interface User {
  id: number;
  email: string;
  full_name: string | null;
  role: Role;
  department_id?: number | null;
  department_name?: string | null;
  is_active: boolean;
  email_verified?: boolean;
  phone?: string | null;
  district_id?: number | null;
  notification_prefs?: NotificationPrefs;
  privacy_prefs?: PrivacyPrefs;
  created_at?: string;
}

export interface District {
  id: number;
  name: string;
  province: string;
  area_km2: number | null;
  population: number | null;
  data_source: string | null;
  verified: boolean;
  has_boundary: boolean;
}

export type ResourceType = "hospital" | "shelter" | "rescue_center" | "fire_service" | "ambulance" | "other";
export type AvailabilityStatus = "available" | "limited" | "full" | "offline";

export interface Resource {
  id: number;
  name: string;
  type: ResourceType;
  district_id: number | null;
  latitude: number;
  longitude: number;
  phone: string | null;
  address: string | null;
  source: string;
  verified: boolean;
  capacity?: number | null;
  availability_status?: AvailabilityStatus;
  distance_km?: number;
}
export type ResourceInput = Omit<Resource, "id" | "distance_km">;

export interface RiskFactor {
  name: string;
  value: number | null;
  normalised: number | null;
  weight: number;
  status: string;
}
export interface RiskResult {
  score: number | null;
  category: RiskCategory;
  coverage: number;
  factors: RiskFactor[];
  missing: string[];
  explanation: string;
  disclaimer: string;
  duration_note?: string | null;
}
export interface RiskInputs {
  district_id: number;
  rainfall_mm_24h?: number | null;
  duration_h?: number | null;
  elevation_m?: number | null;
  slope_deg?: number | null;
  flood_history_index?: number | null;
  exposure_index?: number | null;
  input_status: Record<string, InputStatus>;
}
export interface RiskAssessment {
  id: number;
  district_id: number;
  inputs: Record<string, number | null>;
  result: RiskResult;
  score: number | null;
  category: RiskCategory;
  created_at: string;
}

export interface SimulationInput {
  district_id: number;
  rainfall_intensity_mm_h: number;
  duration_h: number;
  elevation_m?: number | null;
  slope_deg?: number | null;
  flood_history_index?: number | null;
  exposure_index?: number | null;
  input_status: Record<string, InputStatus>;
}
export interface SimulationResults {
  total_rainfall_mm: number;
  risk_indicators: RiskResult;
  visualization: GeoJSON.Feature | null;
  visualization_note: string | null;
  assumptions: string[];
  limitations: string[];
  processing_status: string;
}
export interface Simulation {
  id: number;
  district_id: number;
  params: Record<string, unknown>;
  status: string;
  created_at: string;
  results?: SimulationResults | null;
}

export interface Dataset {
  id: number;
  name: string;
  kind: string;
  source: string;
  description: string | null;
  verified: boolean;
  created_at: string;
  updated_at?: string;
}
export interface AuditLog {
  id: number;
  user_id: number | null;
  action: string;
  entity: string;
  entity_id: number | null;
  detail: Record<string, unknown> | null;
  created_at: string;
}

export interface AlertItem {
  id: number;
  title: string;
  message: string;
  severity: "advisory" | "watch" | "warning" | "emergency";
  hazard_type: string;
  district_ids: number[];
  district_names?: string[];
  safety_instructions: string;
  status: "draft" | "published" | "expired";
  source: string;
  created_by: number | null;
  created_at: string;
  published_at: string | null;
  expires_at: string | null;
  delivery_count: number;
}

export interface AppNotification {
  id: number;
  user_id: number;
  kind: "alert" | "incident" | "system";
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  created_at: string;
}

export interface AiLogEntry {
  id: number;
  user_id: number | null;
  language: string;
  provider: string;
  model: string;
  district_id: number | null;
  status: "ok" | "error";
  latency_ms: number;
  prompt_chars: number;
  reply_chars: number;
  error_message: string | null;
  created_at: string;
}

export interface AiConfig {
  enabled: boolean;
  provider_active: "groq" | "gemini" | null;
  provider_preference: "auto" | "groq" | "gemini";
  model: string;
  rate_limit_per_minute: number;
  groq_configured: boolean;
  gemini_configured: boolean;
}

export interface PlatformSettings {
  platform_name: string;
  tagline: string;
  support_email: string;
  emergency_primary_number: string;
  default_alert_notifications: boolean;
  allow_public_registration: boolean;
  smtp_configured: boolean;
  ai_provider_configured: boolean;
  persistence_mode: string;
  database_connected?: boolean;
  database_provider?: string;
  database_error?: string | null;
  admin_notify_configured?: boolean;
  updated_at: string;
}

export interface AdminStats {
  users: number;
  active_users: number;
  admins: number;
  districts: number;
  districts_verified: number;
  districts_with_boundary: number;
  resources: number;
  resources_verified: number;
  resources_by_type: Record<string, number>;
  datasets: number;
  datasets_verified: number;
  assessments: number;
  assessments_by_category: Record<string, number>;
  simulations: number;
  simulations_failed: number;
  incidents_total: number;
  incidents_pending: number;
  incidents_verified: number;
  alerts_active: number;
  ai_requests_total: number;
  ai_errors_total: number;
  persistence_mode?: string;
  database_connected?: boolean;
  database_provider?: string;
  database_error?: string | null;
}

export interface Overview {
  districts: number;
  risk_assessments: number;
  simulations: number;
  emergency_resources: number;
  verified_resources: number;
  verified_incidents?: number;
  active_alerts?: number;
  data_note: string;
}

export type AssistantLanguage = "en" | "ur" | "bal";

export interface ChatReply {
  reply: string;
  language: AssistantLanguage;
  context_used: Record<string, unknown>;
  disclaimer: string;
}

export const RISK_COLORS: Record<string, string> = {
  Low: "#34d399",
  Moderate: "#fbbf24",
  High: "#fb923c",
  Severe: "#ef4444",
  "Insufficient data": "#64748b",
  None: "#334766",
};

export const FACTOR_LABELS: Record<string, string> = {
  rainfall_mm_24h: "Rainfall (24 h)",
  elevation_m: "Elevation",
  slope_deg: "Slope",
  flood_history_index: "Flood history",
  exposure_index: "Exposure",
};

export type IncidentType =
  | "flood"
  | "fire"
  | "earthquake"
  | "landslide"
  | "building_collapse"
  | "road_accident"
  | "road_blocked"
  | "infrastructure_damage"
  | "flash_flood"
  | "heavy_rain"
  | "drought"
  | "medical"
  | "missing_person"
  | "other";

export type IncidentSeverity = "low" | "medium" | "high" | "critical";
export type IncidentStatus = "pending" | "under_review" | "verified" | "response_assigned" | "resolved" | "rejected";

export type EvidenceClassification =
  | "VALID_CRISIS_EVIDENCE"
  | "PERSONAL_SELFIE"
  | "PORTRAIT_OR_PERSONAL_PHOTO"
  | "UNRELATED_IMAGE"
  | "SCREENSHOT_OR_MEME"
  | "UNCLEAR_OR_UNVERIFIABLE";

export type EvidenceVerificationStatus =
  | "checking"
  | "verified"
  | "rejected"
  | "requires_admin_review"
  | "pending_review"
  | "admin_approved"
  | "admin_rejected";

export interface EvidenceVerificationResult {
  status: "verified" | "rejected" | "requires_admin_review" | "pending_review";
  classification: EvidenceClassification;
  confidence: number;
  matches_category: boolean;
  contains_person: boolean;
  user_message: string;
  reason: string;
  provider: string | null;
  model: string | null;
  ai_available: boolean;
  detected_format: "jpeg" | "png" | "webp";
  width: number;
  height: number;
  size: number;
  sha256: string;
  exif_stripped: boolean;
  had_exif: boolean;
  evidence_token?: string;
  /** Structured AI image analysis, present only when a vision model actually analysed the photo. */
  ai_analysis?: ImageAnalysisSummary | null;
}

/** Public subset of the server-side image analysis. All fields are AI-inferred, never confirmed. */
export interface ImageAnalysisSummary {
  is_crisis_related: boolean;
  incident_category: string | null;
  detected_objects: string[];
  visible_hazards: string[];
  severity_estimate: IncidentSeverity | null;
  confidence: number;
  description: string;
  recommended_actions: string[];
  requires_human_verification: true;
}

export interface IncidentMediaMeta {
  id: number;
  width: number;
  height: number;
  size: number;
  sha256: string;
  content_type?: string;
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
  local?: string;
}

export interface AdminEvidenceItem {
  incident_id: number;
  incident_code: string;
  incident_type: IncidentType;
  incident_severity: IncidentSeverity;
  incident_status: IncidentStatus;
  incident_description: string;
  district_name: string | null;
  reporter_type: "citizen" | "guest" | "admin";
  submitted_at: string;
  media: IncidentMediaMeta;
}

export interface IncidentHistoryEntry {
  status: IncidentStatus;
  by_role: string;
  note: string | null;
  assigned_team?: string | null;
  at: string;
}

export interface Incident {
  id: number;
  code: string;
  type: IncidentType;
  severity: IncidentSeverity;
  description: string;
  /** Null when the reporter gave no coordinates (location_status "pending"). */
  latitude: number | null;
  longitude: number | null;
  place_text: string | null;
  district_id: number | null;
  district_name: string | null;
  status: IncidentStatus;
  created_at: string;
  observed_at: string | null;
  photo_count: number;
  location_status?: LocationStatus;
  verification_state?: VerificationState;
  routing_recommendation?: RoutingRecommendation | null;
  ai_job_status?: AiJobStatus | null;
  tracking?: TrackingStep[];
  evidence_status?: "none" | "verified" | "requires_review" | "pending_review" | "rejected";
  accuracy_m?: number | null;
  location_source?: string;
  contact_phone?: string | null;
  people_affected?: number | null;
  admin_note?: string | null;
  assigned_team?: string | null;
  duplicate_of_id?: number | null;
  flag_count?: number;
  reviewed_at?: string | null;
  user_id?: number | null;
  reporter_type?: "citizen" | "guest" | "admin";
  guest_tracking_code?: string;
  media?: IncidentMediaMeta[];
  history?: IncidentHistoryEntry[];
  similar_nearby?: number;
  workflow_status?: WorkflowStatus;
  ai_analysis_status?: "pending" | "processing" | "completed" | "failed" | "skipped";
  ai_recommended_category?: IncidentType | null;
  ai_recommended_severity?: IncidentSeverity | null;
  ai_confidence?: number | null;
  ai_image_summary?: string | null;
  ai_reasoning?: string | null;
  ai_processed_at?: string | null;
  assigned_department_id?: number | null;
  assigned_department_name?: string | null;
  escalated?: boolean;
  auto_cancel?: AutoCancel | null;
  ai_doubts?: ReportDoubt[];
  voice?: VoiceNoteInfo | null;
}

/** Why the automatic check cancelled a report. Only reports with nothing to act on are cancelled. */
export type AutoCancelCode = "empty" | "duplicate";

export interface AutoCancel {
  code: AutoCancelCode;
  duplicate_code: string | null;
  at: string;
  /** Department that can see and restore the cancelled report. */
  department_id: number | null;
  restored_at: string | null;
}

/** Things the automatic check is unsure about. They never stop a report. */
export type ReportDoubt =
  | "silent"
  | "unclear"
  | "not_checked"
  | "not_emergency"
  | "possible_duplicate"
  | "photo_unrelated"
  | "no_place";

/** What would help the department act faster and is not in the report yet. */
export type MissingReportInfo = "place" | "photo" | "phone";

export type VoiceLanguage = "ur" | "ps" | "bal" | "en";

/**
 * understood: transcript is usable. unclear: speech was heard but not understood well enough.
 * no_speech: silence or noise only. unavailable: no AI service handles this language here.
 */
export type VoiceStatus = "pending" | "understood" | "unclear" | "no_speech" | "unavailable" | "failed";

export interface VoiceNoteInfo {
  /** Language the reporter picked. */
  language: VoiceLanguage;
  content_type: "audio/webm" | "audio/ogg" | "audio/mp4" | "audio/mpeg" | "audio/wav";
  size: number;
  sha256: string;
  duration_s: number | null;
  status: VoiceStatus;
  transcript: string | null;
  translation_ur: string | null;
  translation_en: string | null;
  spoken_language: string | null;
  confidence: number | null;
  provider: string | null;
  model: string | null;
  analyzed_at: string | null;
  error: string | null;
}

/** What the person who sent a voice report sees while it is processed. */
export interface LiveReportStatus extends TrackedIncident {
  voice: Pick<VoiceNoteInfo, "status" | "transcript" | "translation_ur" | "language"> | null;
  workflow_status: WorkflowStatus;
  department_name: string | null;
  /** False when the department has no login and no working contact, so nobody there can see it. */
  department_reached: boolean;
  /** The department opened the report and answered. */
  acknowledged: boolean;
  cancelled: AutoCancelCode | null;
  missing: MissingReportInfo[];
}

export interface TrackedIncident {
  code: string;
  tracking?: TrackingStep[];
  location_status?: LocationStatus;
  type: IncidentType;
  severity: IncidentSeverity;
  status: IncidentStatus;
  district_name: string | null;
  assigned_team: string | null;
  admin_note: string | null;
  created_at: string;
  observed_at: string | null;
  photo_count: number;
  history: IncidentHistoryEntry[];
}

export const INCIDENT_TYPES: { value: IncidentType; label: string; emoji: string; citizenPrimary?: boolean }[] = [
  { value: "flood", label: "Flood", emoji: "🌊", citizenPrimary: true },
  { value: "fire", label: "Fire", emoji: "🔥", citizenPrimary: true },
  { value: "earthquake", label: "Earthquake", emoji: "🏚️", citizenPrimary: true },
  { value: "landslide", label: "Landslide", emoji: "⛰️", citizenPrimary: true },
  { value: "building_collapse", label: "Building Collapse", emoji: "🧱", citizenPrimary: true },
  { value: "road_accident", label: "Road Accident", emoji: "🚑", citizenPrimary: true },
  { value: "road_blocked", label: "Road Blockage", emoji: "🚧", citizenPrimary: true },
  { value: "infrastructure_damage", label: "Infrastructure Damage", emoji: "🏗️", citizenPrimary: true },
  { value: "other", label: "Other", emoji: "⚠️", citizenPrimary: true },
  { value: "flash_flood", label: "Flash flood", emoji: "💦" },
  { value: "heavy_rain", label: "Heavy rain / storm", emoji: "⛈️" },
  { value: "drought", label: "Drought / water shortage", emoji: "🏜️" },
  { value: "medical", label: "Medical emergency", emoji: "🏥" },
  { value: "missing_person", label: "Missing person", emoji: "🔎" },
];

export const SEVERITY: Record<IncidentSeverity, { label: string; color: string }> = {
  low: { label: "Low", color: "#34d399" },
  medium: { label: "Medium", color: "#fbbf24" },
  high: { label: "High", color: "#fb923c" },
  critical: { label: "Critical", color: "#ef4444" },
};

export const STATUS_LABEL: Record<IncidentStatus, string> = {
  pending: "Submitted",
  under_review: "Under review",
  verified: "Verified",
  response_assigned: "Response assigned",
  resolved: "Resolved",
  rejected: "Rejected",
};

export interface AnalyticsReport {
  incidents_total: number;
  incidents_by_status: Record<string, number>;
  incidents_by_category: { name: string; value: number }[];
  incidents_by_district: { name: string; value: number }[];
  monthly_incident_trends: { month: string; submitted: number; verified: number }[];
  resources_by_type: { name: string; value: number; verified: number }[];
  risk_by_category: { name: string; value: number }[];
  alerts_summary: { total: number; published: number; expired: number; draft: number };
}

// ---- DEPARTMENT ROUTING AGENT & NO-CODE MANAGER TYPES ----

export type WorkflowStatus =
  | "submitted"
  | "ai_processing"
  | "awaiting_verification"
  | "assigned"
  | "notified"
  | "accepted"
  | "in_progress"
  | "resolved"
  | "rejected"
  | "unassigned";

export type NotificationChannelType = "email" | "webhook" | "sms" | "whatsapp" | "push";

export interface DepartmentContact {
  id: number;
  department_id: number;
  name: string;
  role_title: string | null;
  email: string | null;
  phone: string | null;
  channel_preference: NotificationChannelType;
  is_primary: boolean;
}

export interface Department {
  id: number;
  name: string;
  description: string | null;
  department_type: string;
  assigned_district_ids: number[];
  supported_categories: IncidentType[];
  primary_contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  notification_channel: NotificationChannelType;
  webhook_url: string | null;
  backup_department_id: number | null;
  priority_weight: number;
  is_active: boolean;
  contacts: DepartmentContact[];
  incident_count?: number;
  created_at: string;
  updated_at: string;
}

export interface RoutingRule {
  id: number;
  name: string;
  description: string | null;
  enabled: boolean;
  is_fallback: boolean;
  priority_order: number;
  incident_categories: IncidentType[];
  district_ids: number[];
  severities: IncidentSeverity[];
  min_people_affected: number | null;
  require_photos: boolean;
  keywords: string | null;
  target_department_id: number;
  backup_department_id: number | null;
  set_priority: IncidentSeverity | null;
  send_notification: boolean;
  escalation_minutes: number | null;
  created_at: string;
  updated_at: string;
}

export interface IncidentAssignment {
  id: number;
  incident_id: number;
  incident_code: string;
  incident_type: IncidentType;
  district_id: number | null;
  district_name: string | null;
  department_id: number;
  department_name: string;
  backup_department_id: number | null;
  routing_rule_id: number | null;
  routing_rule_name: string | null;
  status: WorkflowStatus;
  priority: IncidentSeverity;
  assigned_personnel: string | null;
  escalation_minutes: number | null;
  escalated: boolean;
  escalation_level: number;
  last_escalated_at: string | null;
  assigned_at: string;
  notified_at: string | null;
  acknowledged_at: string | null;
  resolved_at: string | null;
  updated_at: string;
}

export interface DepartmentResponseRecord {
  id: number;
  assignment_id: number;
  incident_id: number;
  department_id: number;
  user_id: number;
  user_name: string;
  action: "accepted" | "rejected" | "request_info" | "status_update" | "assigned_personnel" | "note" | "resolved" | "forwarded";
  status_after: WorkflowStatus;
  assigned_personnel: string | null;
  note: string | null;
  created_at: string;
}

export interface NotificationIntegration {
  id: number;
  name: string;
  channel: NotificationChannelType;
  provider_name: string;
  enabled: boolean;
  connection_status: "unverified" | "verified" | "error";
  last_verified_at: string | null;
  last_error: string | null;
  endpoint_url: string | null;
  sender_identity: string | null;
  default_recipients: string[];
  event_triggers: string[];
  department_ids: number[];
  has_api_key: boolean;
  api_key_hint: string | null;
  has_auth_token: boolean;
  auth_token_hint: string | null;
  account_sid: string | null;
  created_at: string;
  updated_at: string;
}

export interface NotificationLog {
  id: number;
  incident_id: number | null;
  incident_code: string | null;
  assignment_id: number | null;
  department_id: number | null;
  department_name: string | null;
  integration_id: number | null;
  channel: NotificationChannelType;
  recipient: string;
  event_type: string;
  status: "sent" | "failed" | "retrying" | "skipped";
  attempt_count: number;
  dedupe_key: string;
  provider_response: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentConfiguration {
  id: number;
  enabled: boolean;
  auto_assign: boolean;
  require_human_verification: boolean;
  analyze_images_with_vision: boolean;
  classification_model: string;
  vision_model: string;
  confidence_threshold: number;
  max_notification_retries: number;
  notify_admin_on_unassigned: boolean;
  notify_admin_on_ai_failure: boolean;
  /** Send voice reports to a department at once, without administrator approval. Default on. */
  direct_voice_dispatch?: boolean;
  /** Cancel empty and repeated reports automatically. Departments can restore them. */
  auto_cancel_invalid?: boolean;
  /** Department for voice reports no rule matches. Null = PDMA / disaster management. */
  voice_department_id?: number | null;
  updated_at: string;
}

export interface EscalationRule {
  id: number;
  name: string;
  enabled: boolean;
  severity: IncidentSeverity;
  department_id: number | null;
  timeout_minutes: number;
  notify_admins: boolean;
  notify_backup_department: boolean;
  created_at: string;
  updated_at: string;
}

export interface EscalationLog {
  id: number;
  rule_id: number | null;
  rule_name: string | null;
  assignment_id: number;
  incident_id: number;
  incident_code: string;
  department_id: number;
  department_name: string;
  backup_department_id: number | null;
  backup_department_name: string | null;
  reason: string;
  created_at: string;
}

export interface AgentExecutionLog {
  id: number;
  incident_id: number;
  incident_code: string;
  idempotency_key: string;
  status: "completed" | "failed" | "skipped" | "unassigned";
  provider: string | null;
  model: string | null;
  recommended_category: IncidentType | null;
  recommended_severity: IncidentSeverity | null;
  confidence: number | null;
  image_summary: string | null;
  matched_rule_id: number | null;
  matched_rule_name: string | null;
  assigned_department_id: number | null;
  assigned_department_name: string | null;
  duration_ms: number;
  error_message: string | null;
  created_at: string;
}

export interface DepartmentAnalytics {
  total_reports: number;
  auto_assigned_reports: number;
  unassigned_reports: number;
  pending_acknowledgements: number;
  active_escalations: number;
  resolved_incidents: number;
  notification_failures: number;
  ai_classification_failures: number;
  by_department: { department_id: number; department_name: string; total: number; pending: number; resolved: number; escalated: number }[];
}


/* ---------- AI Intelligence Engine (admin views) ---------- */
export type AiProviderId = "groq" | "gemini" | "openai_compatible";

export interface AiEngineProviderStatus {
  id: AiProviderId;
  key_configured: boolean;
  usable: boolean;
  text_model: string | null;
  vision_model: string | null;
}

export interface AiModelStats {
  provider: AiProviderId;
  model: string;
  calls: number;
  failures: number;
  failure_rate: number;
  p50_latency_ms: number | null;
  p95_latency_ms: number | null;
  input_tokens: number;
  output_tokens: number;
  last_error: string | null;
  last_call_at: string | null;
}

export interface AiCallRecord {
  at: string;
  purpose: string;
  provider: AiProviderId;
  model: string;
  ok: boolean;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  error: string | null;
}

export interface AiEngineStatus {
  settings: {
    enabled: boolean;
    text_order: AiProviderId[];
    vision_order: AiProviderId[];
    timeout_ms: number;
    vision_timeout_ms: number;
    max_retries: number;
    providers: AiEngineProviderStatus[];
    text_targets: { provider: AiProviderId; model: string }[];
    vision_targets: { provider: AiProviderId; model: string }[];
  };
  metrics: AiModelStats[];
  recent_calls: AiCallRecord[];
  note: string;
}

export interface AiEngineTestResult {
  tested_at: string;
  results: { provider: AiProviderId; model: string; ok: boolean; latency_ms: number | null; error: string | null }[];
}

export type EvidenceFactStatus = "confirmed" | "ai_inferred" | "unverified" | "conflicting";

export interface IncidentAiAssessment {
  fused: {
    suggested_type: IncidentType;
    suggested_category: string | null;
    suggested_severity: IncidentSeverity;
    type_source: "reporter" | "ai";
    severity_source: "reporter" | "ai";
    ai_confidence: number | null;
    facts: { field: string; value: string; status: EvidenceFactStatus; source: string }[];
    conflicts: string[];
    possible_duplicates: { id: number; code: string; type: IncidentType; distance_km: number; hours_apart: number }[];
    related_incidents: { id: number; code: string; type: IncidentType; distance_km: number; hours_apart: number }[];
    crisis_images: number;
    rejected_or_uncertain_images: number;
  };
  location: {
    district_name: string | null;
    district_method: "boundary_match" | "user_selected" | "none";
    inside_balochistan: boolean;
    accuracy_m: number | null;
    coordinates_source: string;
    location_pending?: boolean;
  };
  text: {
    summary: string;
    urgency: string;
    missing_information: string[];
    assistance_needed: string[];
    people_in_danger: { mentioned: boolean; estimated_count: number | null; details: string };
    confidence: number;
    model: string;
  } | null;
  images: {
    relevance: string;
    incident_category: string | null;
    visible_hazards: string[];
    detected_objects: string[];
    severity_estimate: IncidentSeverity | null;
    confidence: number;
    description: string;
    recommended_actions: string[];
    model: string;
  }[];
  errors: string[];
  analyzed_at: string;
}

export type AiJobStatus = "queued" | "processing" | "retrying" | "completed" | "failed";

export interface AiJob {
  id: number;
  kind: "incident_analysis";
  incident_id: number;
  incident_code: string;
  idempotency_key: string;
  status: AiJobStatus;
  attempts: number;
  max_attempts: number;
  next_run_at: string;
  locked_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  history: { status: AiJobStatus; at: string; note: string | null }[];
}

/** Where an incident's coordinates came from. "pending" means no coordinates were given. */
export type LocationStatus = "gps" | "map_pin" | "search" | "manual" | "corrected" | "pending";

/** Verification state shown to admins: AI output is never treated as verified by itself. */
export type VerificationState = "unverified" | "ai_analyzed" | "info_requested" | "verified" | "rejected";

/** Department suggested by the deterministic routing rules. Not dispatched until approved. */
export interface RoutingRecommendation {
  department_id: number | null;
  department_name: string | null;
  backup_department_id: number | null;
  rule_id: number | null;
  rule_name: string | null;
  priority: string | null;
  basis: "ai_classification" | "reporter_classification";
  reasons: string[];
  evaluated_at: string;
}

export type TrackingStepState = "done" | "current" | "pending" | "attention" | "skipped";

export interface TrackingStep {
  key: "received" | "ai_analysis" | "location" | "verification" | "department";
  label: string;
  state: TrackingStepState;
  detail: string;
}
