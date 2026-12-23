/**
 * Automatic check of new reports.
 *
 * Only reports with nothing to act on are cancelled without a person: an empty recording from
 * someone who left no other trace, or the same report sent again. Everything else that looks
 * wrong is only a doubt: the report still reaches the department, marked unverified, because a
 * cancelled real emergency costs far more than a false one that a person looks at.
 */
import type { AutoCancelCode, ReportDoubt } from "@/lib/types";
import type { TextAnalysis } from "./detection";
import { addAudit, type Store, type StoredIncident } from "./store";

const HOUR = 3_600_000;
/** The identical audio file, byte for byte, cannot be a second recording. */
const SAME_RECORDING_MS = 24 * HOUR;
const SAME_TEXT_MS = 2 * HOUR;
const MIN_TEXT_CONFIDENCE = 0.6;

export interface Screening {
  cancel: { code: AutoCancelCode; original: StoredIncident | null } | null;
  doubts: ReportDoubt[];
}

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").replace(/^(0092|92|0)/, "");
const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function sameReporter(a: StoredIncident, b: StoredIncident): boolean {
  if (a.user_id !== null && a.user_id === b.user_id) return true;
  const phone = digits(a.contact_phone);
  return phone.length >= 9 && phone === digits(b.contact_phone);
}

/** An earlier, still open report that this one repeats exactly. */
function findOriginal(store: Store, inc: StoredIncident): StoredIncident | null {
  const at = Date.parse(inc.created_at);
  return (
    store.incidents.find((o) => {
      if (o.id >= inc.id || o.status === "rejected" || o.status === "resolved") return false;
      const age = at - Date.parse(o.created_at);
      if (inc.voice_note) return age <= SAME_RECORDING_MS && o.voice_note?.sha256 === inc.voice_note.sha256;
      return (
        !o.voice_note &&
        age <= SAME_TEXT_MS &&
        o.type === inc.type &&
        sameReporter(o, inc) &&
        normalize(o.description) === normalize(inc.description)
      );
    }) ?? null
  );
}

/** The repeat brings something the first report does not have, so someone should see it. */
function addsInformation(inc: StoredIncident, original: StoredIncident): boolean {
  const known = new Set(original.media_blobs.map((m) => m.sha256));
  return (
    inc.media_blobs.some((m) => !known.has(m.sha256)) ||
    (inc.latitude !== null && original.latitude === null) ||
    (Boolean(inc.contact_phone) && digits(inc.contact_phone) !== digits(original.contact_phone))
  );
}

export function screenReport(store: Store, inc: StoredIncident, text: TextAnalysis | null): Screening {
  const doubts: ReportDoubt[] = [];
  const original = findOriginal(store, inc);
  if (original && !addsInformation(inc, original)) return { cancel: { code: "duplicate", original }, doubts };

  const voice = inc.voice_note?.status;
  if (voice === "no_speech") {
    // Someone hiding or hurt may be unable to talk. A tapped picture, a photo or a phone number
    // is enough for a person to look at the report or call back.
    const nothingElse = inc.type === "other" && inc.media_blobs.length === 0 && !inc.contact_phone;
    if (nothingElse) return { cancel: { code: "empty", original: null }, doubts };
    doubts.push("silent");
  }
  if (voice === "unclear") doubts.push("unclear");
  if (voice === "unavailable" || voice === "failed") doubts.push("not_checked");
  if (text && !text.is_emergency_report && text.confidence >= MIN_TEXT_CONFIDENCE) doubts.push("not_emergency");

  const fused = inc.ai_assessment?.fused;
  if (original || fused?.possible_duplicates?.length) doubts.push("possible_duplicate");
  if (inc.media_blobs.length > 0 && inc.ai_assessment?.images?.length && fused?.crisis_images === 0) doubts.push("photo_unrelated");
  if (inc.latitude === null && !inc.place_text && !text?.location_references.length) doubts.push("no_place");
  return { cancel: null, doubts };
}

export const AUTO_CANCEL_NOTE: Record<AutoCancelCode, string> = {
  empty: "Cancelled automatically: nobody was heard in the recording. Please speak again.",
  duplicate: "Cancelled automatically: the same report was already received.",
};

export function autoCancelReport(
  store: Store,
  inc: StoredIncident,
  cancel: NonNullable<Screening["cancel"]>,
  departmentId: number | null
): void {
  const at = new Date().toISOString();
  inc.auto_cancel = {
    code: cancel.code,
    duplicate_code: cancel.original?.code ?? null,
    at,
    department_id: departmentId,
    restored_at: null,
  };
  inc.duplicate_of_id = cancel.original?.id ?? null;
  inc.status = "rejected";
  inc.workflow_status = "rejected";
  inc.verification_state = "rejected";
  inc.admin_note = AUTO_CANCEL_NOTE[cancel.code];
  inc.history = [...(inc.history ?? []), { status: "rejected", by_role: "agent", note: inc.admin_note, assigned_team: null, at }];
  addAudit(store, null, "auto_cancel", "incident", inc.id, { code: inc.code, reason: cancel.code, duplicate_of: inc.duplicate_of_id });
}

/** Cancelled by the automatic check and not brought back by a person. */
export const isAutoCancelled = (inc: StoredIncident): boolean => Boolean(inc.auto_cancel && !inc.auto_cancel.restored_at);
