/**
 * Voice reports go straight to a department without waiting for an administrator. The recording
 * itself is the report: AI only adds a transcript and helps choose the department, so an AI
 * failure or an unsupported dialect never holds a report back.
 */
import type { Department, RoutingRecommendation, VoiceNoteInfo, VoiceStatus, VoiceLanguage } from "@/lib/types";
import { analyzeVoice, type TextAnalysis } from "./detection";
import { AiUnavailableError, type EngineOverrides, type IntelligenceEngine } from "./intelligence";
import type { Store, StoredIncident } from "./store";
import { redactDbError } from "./supabaseDb";

export const VOICE_LANGUAGES: ReadonlySet<string> = new Set<VoiceLanguage>(["ur", "ps", "bal", "en"]);
const LANGUAGE_NAME: Record<VoiceLanguage, string> = { ur: "Urdu", ps: "Pashto", bal: "Balochi", en: "English" };

export function voicePlaceholderDescription(language: VoiceLanguage): string {
  return `Voice report in ${LANGUAGE_NAME[language]}. Listen to the recording.`;
}

/** Voice note as sent to signed-in staff and the reporter: everything except the audio bytes. */
export function voiceNoteInfo(inc: StoredIncident): VoiceNoteInfo | null {
  if (!inc.voice_note) return null;
  const { data_b64: _audio, ...info } = inc.voice_note;
  return info;
}

export function isDirectVoiceReport(store: Store, inc: StoredIncident): boolean {
  return Boolean(inc.voice_note) && store.agentConfig.direct_voice_dispatch !== false;
}

/** The recording still has to be turned into text. */
export function voiceNeedsAnalysis(inc: StoredIncident): boolean {
  const s = inc.voice_note?.status;
  return s === "pending" || s === "failed";
}

export interface VoiceStepResult {
  text: TextAnalysis | null;
  error: string | null;
  retryable: boolean;
}

/** Listen to the recording once and store what was understood on the incident. */
export async function analyzeIncidentVoice(
  inc: StoredIncident,
  engine: IntelligenceEngine,
  overrides: EngineOverrides
): Promise<VoiceStepResult> {
  const note = inc.voice_note;
  if (!note) return { text: null, error: null, retryable: false };
  const finish = (status: VoiceStatus, error: string | null) => {
    note.status = status;
    note.error = error;
    note.analyzed_at = new Date().toISOString();
  };
  try {
    const res = await analyzeVoice(
      { audio: Buffer.from(note.data_b64, "base64"), mimeType: note.content_type, language: note.language },
      { engine, overrides }
    );
    note.transcript = res.transcript || null;
    note.translation_ur = res.translation_ur || null;
    note.translation_en = res.translation_en || null;
    note.spoken_language = res.spoken_language;
    note.confidence = res.confidence;
    note.provider = res.provider;
    note.model = res.model;
    finish(!res.speech_present ? "no_speech" : res.understood ? "understood" : "unclear", null);
    if (res.understood) {
      const lines = [res.translation_ur || res.transcript, res.translation_en].filter(Boolean);
      inc.description = Array.from(new Set(lines)).join("\n").slice(0, 2000);
    }
    return { text: res.text, error: null, retryable: false };
  } catch (err) {
    const error = redactDbError(err);
    const unavailable = err instanceof AiUnavailableError;
    finish(unavailable ? "unavailable" : "failed", error);
    return { text: null, error, retryable: !unavailable };
  }
}

/** Department that takes voice reports no routing rule covers: the admin's choice, else PDMA. */
export function voiceFallbackDepartment(store: Store): Department | null {
  const active = store.departments.filter((d) => d.is_active);
  const chosen = active.find((d) => d.id === store.agentConfig.voice_department_id);
  if (chosen) return chosen;
  return (
    active.find((d) => /\bpdma\b|provincial disaster/i.test(d.name)) ??
    active.find((d) => d.department_type === "disaster_management") ??
    null
  );
}

export function withVoiceFallback(store: Store, rec: RoutingRecommendation): RoutingRecommendation {
  if (rec.department_id) return rec;
  const dept = voiceFallbackDepartment(store);
  if (!dept) return rec;
  return {
    ...rec,
    department_id: dept.id,
    department_name: dept.name,
    backup_department_id: dept.backup_department_id ?? null,
    rule_name: "Voice reports",
    reasons: ["No routing rule matched, sent to the voice report department"],
  };
}

/** Why a voice report cannot be sent on automatically. Unclear speech is not a reason. */
export function voiceDispatchBlockers(inc: StoredIncident): string[] {
  const blockers: string[] = [];
  if (!inc.routing_recommendation?.department_id) {
    blockers.push("No PDMA or other department is set up to receive voice reports.");
  }
  if (inc.voice_note?.status === "no_speech" && inc.media_blobs.length === 0) {
    blockers.push("Nobody was heard speaking in the recording and no photo was sent.");
  }
  return blockers;
}

/** Whether anyone at the department can see the report: a portal login or a delivered message. */
export function departmentReached(store: Store, inc: StoredIncident): boolean {
  const deptId = inc.assigned_department_id;
  if (!deptId) return false;
  return (
    store.users.some((u) => u.is_active && u.role === "department" && u.department_id === deptId) ||
    store.notificationLogs.some((l) => l.incident_id === inc.id && l.department_id === deptId && l.status === "sent")
  );
}
