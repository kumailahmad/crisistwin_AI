/** Details a reporter adds after sending, so the first step can stay as short as "speak and send". */
import type { MissingReportInfo } from "@/lib/types";
import { getEvidenceLimits, ImageValidationError, sanitizeUploadedImage } from "./imageSecurity";
import { correctIncidentLocation } from "./incidentWorkflow";
import { addAudit, computeIncidentEvidenceStatus, type Store, type StoredIncident } from "./store";

const PHONE_RE = /^[+0-9][0-9 \-()]{5,24}$/;

const isClosed = (inc: StoredIncident) => inc.status === "rejected" || inc.status === "resolved";

export function missingReportInfo(inc: StoredIncident): MissingReportInfo[] {
  if (isClosed(inc)) return [];
  const missing: MissingReportInfo[] = [];
  if (inc.latitude === null) missing.push("place");
  if (inc.media_blobs.length === 0) missing.push("photo");
  if (!inc.contact_phone) missing.push("phone");
  return missing;
}

export function addReportInfo(
  store: Store,
  inc: StoredIncident,
  input: { latitude: string | null; longitude: string | null; phone: string | null; photo: Buffer | null }
): { ok: true } | { ok: false; status: number; error: string } {
  if (isClosed(inc)) return { ok: false, status: 409, error: "This report is already closed." };
  const added: string[] = [];

  if (input.phone) {
    if (!PHONE_RE.test(input.phone)) return { ok: false, status: 422, error: "Enter a valid phone number." };
    inc.contact_phone = input.phone;
    added.push("phone number");
  }

  if (input.photo) {
    const limits = getEvidenceLimits();
    if (inc.media_blobs.length >= limits.maxImages) return { ok: false, status: 422, error: "No more photos can be added." };
    let image: ReturnType<typeof sanitizeUploadedImage>;
    try {
      image = sanitizeUploadedImage(input.photo, limits.maxBytes);
    } catch (e) {
      return { ok: false, status: 422, error: e instanceof ImageValidationError ? e.message : "Invalid image file." };
    }
    if (!inc.media_blobs.some((m) => m.sha256 === image.sha256)) {
      inc.media_blobs.push({
        id: store.nextId.media++,
        incident_id: inc.id,
        content_type: image.inspection.contentType,
        sha256: image.sha256,
        size: image.buffer.length,
        width: image.inspection.width,
        height: image.inspection.height,
        data: image.buffer,
        verification_status: "pending_review",
        ai_classification: null,
        ai_confidence: null,
        ai_matches_category: null,
        ai_reason: "",
        ai_provider: null,
        ai_model: null,
        exif_stripped: true,
        had_exif: image.inspection.hadExif,
        admin_decision: null,
        admin_decision_by: null,
        admin_decision_by_name: null,
        admin_decision_at: null,
        admin_decision_note: null,
        created_at: new Date().toISOString(),
      });
      inc.photo_count = inc.media_blobs.length;
      inc.evidence_status = computeIncidentEvidenceStatus(inc.media_blobs);
      added.push("photo");
    }
  }

  if (input.latitude && input.longitude) {
    const res = correctIncidentLocation(store, inc, { id: null, role: "reporter" }, Number(input.latitude), Number(input.longitude), "gps");
    if (!res.ok) return res;
    inc.ai_doubts = inc.ai_doubts?.filter((d) => d !== "no_place");
    for (const a of store.incidentAssignments) {
      if (a.incident_id === inc.id) Object.assign(a, { district_id: inc.district_id, district_name: inc.district_name });
    }
  }

  if (added.length > 0) {
    inc.history = [
      ...(inc.history ?? []),
      { status: inc.status, by_role: "reporter", note: `Reporter added: ${added.join(", ")}.`, assigned_team: inc.assigned_team ?? null, at: new Date().toISOString() },
    ];
    addAudit(store, null, "reporter_add_info", "incident", inc.id, { code: inc.code, added });
  }
  return { ok: true };
}
