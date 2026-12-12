/**
 * Human review workflow and citizen-facing tracking.
 *
 * AI output only ever produces a recommendation. An administrator approves, rejects, asks the
 * reporter for more information or corrects the classification. Approval runs the
 * deterministic routing rules and sends notifications through the integrations that are
 * actually configured. Every action is written to the audit log and the incident history.
 */
import type {
  AiJob,
  IncidentSeverity,
  IncidentType,
  TrackingStep,
} from "@/lib/types";
import { pointInGeometry, inBalochistan } from "./geo";
import { enqueueIncidentAnalysis } from "./jobs";
import { assignIncidentToDepartment, computeRoutingRecommendation } from "./routingAgent";
import { addAudit, notifyAdmins, pushNotification, type Store, type StoredIncident } from "./store";

export type ReviewAction = "approve" | "reject" | "request_info" | "correct";

export interface ReviewInput {
  action: ReviewAction;
  note?: string | null;
  /** approve: an existing active department chosen by the admin instead of the suggestion. */
  department_id?: number | null;
  /** correct: replacement classification. */
  type?: IncidentType;
  severity?: IncidentSeverity;
}

export type ReviewResult =
  | { ok: true; message: string }
  | { ok: false; status: number; error: string };

function appendHistory(inc: StoredIncident, status: StoredIncident["status"], note: string | null, team?: string | null) {
  inc.history = [
    ...(inc.history ?? []),
    { status, by_role: "admin", note, assigned_team: team ?? inc.assigned_team ?? null, at: new Date().toISOString() },
  ];
}

function notifyReporter(store: Store, inc: StoredIncident, title: string, body: string) {
  if (inc.user_id === null) return;
  const reporter = store.users.find((u) => u.id === inc.user_id);
  if (!reporter || !reporter.notification_prefs.incident_updates) return;
  pushNotification(store, { user_id: reporter.id, kind: "incident", title, body, link: "/report" });
}

export async function applyAdminReview(
  store: Store,
  inc: StoredIncident,
  admin: { id: number; full_name?: string | null },
  input: ReviewInput,
  validTypes: Set<string>,
  validSeverities: Set<string>
): Promise<ReviewResult> {
  const note = input.note?.toString().trim().slice(0, 1000) || null;
  const nowIso = new Date().toISOString();
  inc.reviewed_by = admin.id;
  inc.reviewed_at = nowIso;

  switch (input.action) {
    case "reject": {
      if (!note) return { ok: false, status: 422, error: "Give a reason for rejecting the report." };
      inc.status = "rejected";
      inc.workflow_status = "rejected";
      inc.verification_state = "rejected";
      inc.admin_note = note;
      appendHistory(inc, "rejected", note);
      addAudit(store, admin.id, "review_reject", "incident", inc.id, { code: inc.code, note });
      notifyReporter(store, inc, `Report ${inc.code} was not accepted`, note);
      return { ok: true, message: "Report rejected." };
    }

    case "request_info": {
      if (!note) return { ok: false, status: 422, error: "Write what information you need from the reporter." };
      inc.status = "under_review";
      inc.workflow_status = "awaiting_verification";
      inc.verification_state = "info_requested";
      inc.admin_note = note;
      appendHistory(inc, "under_review", `More information requested: ${note}`);
      addAudit(store, admin.id, "review_request_info", "incident", inc.id, { code: inc.code, note });
      notifyReporter(store, inc, `More information needed for ${inc.code}`, note);
      return {
        ok: true,
        message:
          inc.user_id === null
            ? "Request saved. This was a guest report, so the reporter will see it only when they track the report."
            : "Request sent to the reporter.",
      };
    }

    case "correct": {
      const changes: Record<string, unknown> = {};
      if (input.type) {
        if (!validTypes.has(input.type)) return { ok: false, status: 422, error: "Unknown incident type." };
        changes.type = { from: inc.type, to: input.type };
        inc.type = input.type;
      }
      if (input.severity) {
        if (!validSeverities.has(input.severity)) return { ok: false, status: 422, error: "Unknown severity." };
        changes.severity = { from: inc.severity, to: input.severity };
        inc.severity = input.severity;
      }
      if (Object.keys(changes).length === 0) return { ok: false, status: 422, error: "Choose a new type or severity." };
      // The admin's classification now outranks the AI suggestion for routing.
      inc.ai_confidence = null;
      inc.routing_recommendation = computeRoutingRecommendation(store, inc);
      inc.routing_recommendation.basis = "reporter_classification";
      appendHistory(inc, inc.status, `Classification corrected by administrator${note ? `: ${note}` : ""}`);
      addAudit(store, admin.id, "review_correct", "incident", inc.id, { code: inc.code, ...changes, note });
      return { ok: true, message: "Classification corrected. The suggested department was recalculated." };
    }

    case "approve": {
      if (inc.status === "rejected") return { ok: false, status: 409, error: "This report was rejected. Reopen it first." };
      if (inc.assigned_department_id) {
        return { ok: false, status: 409, error: `Already assigned to ${inc.assigned_department_name}.` };
      }
      inc.verification_state = "verified";
      inc.status = "verified";
      if (note) inc.admin_note = note;
      const rec = computeRoutingRecommendation(store, inc);
      inc.routing_recommendation = rec;
      const deptId = input.department_id ?? rec.department_id;
      const dept = deptId ? store.departments.find((d) => d.id === deptId && d.is_active) : undefined;
      if (input.department_id && !dept) {
        return { ok: false, status: 422, error: "That department does not exist or is not active." };
      }
      if (!dept) {
        // Verified, but nothing to dispatch to. Never invent a contact: leave it unassigned.
        inc.workflow_status = "unassigned";
        appendHistory(inc, "verified", note ?? "Verified by administrator. No department matched; assign one manually.");
        addAudit(store, admin.id, "review_approve", "incident", inc.id, { code: inc.code, department_id: null, note });
        notifyAdmins(store, {
          kind: "incident",
          title: `${inc.code} verified but unassigned`,
          body: "No routing rule matched this report. Choose a department to dispatch it.",
          link: "/admin/incidents",
        });
        notifyReporter(store, inc, `Report ${inc.code} verified`, "An administrator verified your report.");
        return { ok: true, message: "Verified. No department matched, so the report is marked unassigned." };
      }
      const usingSuggestion = dept.id === rec.department_id;
      const rule = usingSuggestion && rec.rule_id ? store.routingRules.find((r) => r.id === rec.rule_id) ?? null : null;
      appendHistory(inc, "verified", note ?? "Verified by administrator.");
      await assignIncidentToDepartment(store, inc, dept, {
        actorId: admin.id,
        byRole: "admin",
        ruleId: rule?.id ?? null,
        ruleName: rule?.name ?? null,
        backupDepartmentId: usingSuggestion ? rec.backup_department_id : dept.backup_department_id ?? null,
        priority: ((usingSuggestion ? rec.priority : null) as IncidentSeverity | null) ?? inc.severity,
        escalationMinutes: rule?.escalation_minutes ?? null,
        note: `Approved by administrator and assigned to ${dept.name}${usingSuggestion && rule ? ` (rule "${rule.name}")` : " (chosen manually)"}.`,
        sendNotification: rule?.send_notification ?? true,
      });
      addAudit(store, admin.id, "review_approve", "incident", inc.id, { code: inc.code, department_id: dept.id, note });
      notifyReporter(store, inc, `Report ${inc.code} verified`, `Your report was verified and sent to ${dept.name}.`);
      return { ok: true, message: `Approved and assigned to ${dept.name}.` };
    }
  }
}

/**
 * Set or correct the location. Only validated coordinates resolve a district; the previous
 * value is kept in the audit log. Re-queues AI analysis so duplicates and routing use it.
 */
export function correctIncidentLocation(
  store: Store,
  inc: StoredIncident,
  actor: { id: number | null; role: string },
  latitude: number,
  longitude: number,
  source: "map_pin" | "gps" | "corrected"
): ReviewResult {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !inBalochistan(latitude, longitude)) {
    return { ok: false, status: 422, error: "Location is outside the Balochistan study area." };
  }
  const previous = { latitude: inc.latitude, longitude: inc.longitude, district_id: inc.district_id };
  inc.latitude = Math.round(latitude * 1e6) / 1e6;
  inc.longitude = Math.round(longitude * 1e6) / 1e6;
  inc.location_status = source;
  inc.location_source = source;
  inc.district_id = null;
  inc.district_name = null;
  for (const b of store.boundaries.values()) {
    if (pointInGeometry(inc.latitude, inc.longitude, b.geometry)) {
      inc.district_id = b.district_id;
      inc.district_name = store.districts.find((d) => d.id === b.district_id)?.name ?? null;
      break;
    }
  }
  inc.history = [
    ...(inc.history ?? []),
    {
      status: inc.status,
      by_role: actor.role,
      note: `Location ${previous.latitude === null ? "added" : "corrected"}${inc.district_name ? ` (${inc.district_name})` : ""}.`,
      assigned_team: inc.assigned_team ?? null,
      at: new Date().toISOString(),
    },
  ];
  addAudit(store, actor.id, "location_update", "incident", inc.id, { code: inc.code, previous, source });
  if (!inc.assigned_department_id && inc.status !== "rejected" && store.agentConfig.enabled) {
    enqueueIncidentAnalysis(store, inc, { reason: "Location updated", force: true });
  }
  return { ok: true, message: inc.district_name ? `Location saved in ${inc.district_name}.` : "Location saved." };
}

function latestJob(store: Store, incidentId: number): AiJob | undefined {
  return store.aiJobs.find((j) => j.incident_id === incidentId);
}

/** Plain-language progress for the reporter. Never says a report is verified when it is not. */
export function buildTrackingSteps(store: Store, inc: StoredIncident): TrackingStep[] {
  const job = latestJob(store, inc.id);
  const steps: TrackingStep[] = [];
  steps.push({ key: "received", label: "Report received", state: "done", detail: `Reference ${inc.code}` });

  let ai: TrackingStep;
  if (inc.ai_analysis_status === "completed") {
    ai = { key: "ai_analysis", label: "AI analysis", state: "done", detail: "Automatic analysis finished. It is a suggestion, not a verification." };
  } else if (inc.ai_analysis_status === "skipped") {
    ai = { key: "ai_analysis", label: "AI analysis", state: "skipped", detail: "Automatic analysis is off. A person will review your report." };
  } else if (job?.status === "retrying") {
    ai = { key: "ai_analysis", label: "AI analysis", state: "current", detail: "The AI service did not respond. Trying again automatically." };
  } else if (inc.ai_analysis_status === "failed" || job?.status === "failed") {
    ai = { key: "ai_analysis", label: "AI analysis", state: "attention", detail: "Automatic analysis was not possible. A person will review your report." };
  } else {
    ai = { key: "ai_analysis", label: "AI analysis", state: "current", detail: "Your report is being analysed." };
  }
  steps.push(ai);

  const pending = inc.latitude === null || inc.location_status === "pending";
  steps.push(
    pending
      ? { key: "location", label: "Location", state: "attention", detail: "Location pending. Add a pin from My Reports, or a coordinator will ask you for the exact place." }
      : {
          key: "location",
          label: "Location",
          state: "done",
          detail: inc.district_name ? `Located in ${inc.district_name}` : "Coordinates received",
        }
  );

  const v = inc.verification_state ?? "unverified";
  steps.push(
    v === "verified"
      ? { key: "verification", label: "Verification", state: "done", detail: "Verified by an administrator." }
      : v === "rejected"
        ? { key: "verification", label: "Verification", state: "attention", detail: inc.admin_note || "The report was not accepted." }
        : v === "info_requested"
          ? { key: "verification", label: "Verification", state: "attention", detail: `More information needed: ${inc.admin_note ?? ""}`.trim() }
          : { key: "verification", label: "Verification", state: "current", detail: "Waiting for a person to verify the report." }
  );

  steps.push(
    inc.assigned_department_name
      ? { key: "department", label: "Department", state: "done", detail: `Assigned to ${inc.assigned_department_name}` }
      : v === "rejected"
        ? { key: "department", label: "Department", state: "skipped", detail: "Not dispatched." }
        : { key: "department", label: "Department", state: "pending", detail: "Not assigned yet." }
  );
  return steps;
}

export function incidentJobStatus(store: Store, incidentId: number): AiJob["status"] | null {
  return latestJob(store, incidentId)?.status ?? null;
}
