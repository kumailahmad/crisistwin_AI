"use client";

import { Check, HelpCircle, PencilLine, X } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Field, Select, Textarea, useToast } from "@/components/ui";
import { useAsync } from "@/lib/hooks";
import { admin, departmentManager } from "@/lib/services";
import { INCIDENT_TYPES, SEVERITY, type Incident, type IncidentSeverity, type IncidentType } from "@/lib/types";

type Mode = "approve" | "request_info" | "reject" | "correct" | null;

const VERIFICATION_BADGE: Record<string, { label: string; tone: "amber" | "cyan" | "green" | "red" | "neutral" }> = {
  unverified: { label: "Unverified", tone: "amber" },
  ai_analyzed: { label: "AI analyzed · unverified", tone: "cyan" },
  info_requested: { label: "Waiting for reporter", tone: "amber" },
  verified: { label: "Verified by admin", tone: "green" },
  rejected: { label: "Rejected", tone: "red" },
};

const JOB_LABEL: Record<string, string> = {
  queued: "AI queued",
  processing: "AI running",
  retrying: "AI retrying",
  completed: "AI done",
  failed: "AI failed",
};

/**
 * The administrator's decision on a report. AI output is shown as a suggestion; only these
 * actions verify, reject or dispatch a report.
 */
export function ReviewDecisionPanel({ incident, onDone }: { incident: Incident; onDone: () => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<Mode>(null);
  const [note, setNote] = useState("");
  const [deptId, setDeptId] = useState<string>("");
  const [type, setType] = useState<IncidentType>(incident.type);
  const [severity, setSeverity] = useState<IncidentSeverity>(incident.severity);
  const [busy, setBusy] = useState(false);
  const depts = useAsync(() => departmentManager.listDepartments(), [], "departments-list", {
    enabled: mode === "approve",
    ttlMs: 60_000,
  });

  const v = VERIFICATION_BADGE[incident.verification_state ?? "unverified"] ?? VERIFICATION_BADGE.unverified;
  const rec = incident.routing_recommendation;
  const closed = incident.status === "rejected" || incident.status === "resolved" || Boolean(incident.assigned_department_id);

  async function submit() {
    if (!mode) return;
    setBusy(true);
    try {
      const r = await admin.reviewIncident(incident.id, {
        action: mode,
        note: note.trim() || undefined,
        ...(mode === "approve" && deptId ? { department_id: Number(deptId) } : {}),
        ...(mode === "correct" ? { type: type !== incident.type ? type : undefined, severity: severity !== incident.severity ? severity : undefined } : {}),
      });
      toast("ok", r.message);
      setMode(null);
      onDone();
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-ct-border bg-ct-soft p-3.5" aria-label="Review decision">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={v.tone}>{v.label}</Badge>
        {incident.ai_job_status && <Badge tone={incident.ai_job_status === "failed" ? "red" : "neutral"}>{JOB_LABEL[incident.ai_job_status]}</Badge>}
        {incident.location_status === "pending" && <Badge tone="amber">Location pending</Badge>}
      </div>

      <div className="text-xs text-ct-muted">
        {rec?.department_name ? (
          <p>
            Suggested department: <span className="font-semibold text-ct-text">{rec.department_name}</span>
            {rec.rule_name ? ` (rule “${rec.rule_name}”, ${rec.basis === "ai_classification" ? "AI classification" : "reporter's classification"})` : ""}.
            Nothing is dispatched until you approve.
          </p>
        ) : rec ? (
          <p>No routing rule matched. Approving will mark the report verified but unassigned unless you pick a department.</p>
        ) : (
          <p>No routing suggestion yet.</p>
        )}
      </div>

      {!closed && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setMode("approve")} variant={mode === "approve" ? "primary" : "outline"}>
            <Check className="h-4 w-4" /> Approve
          </Button>
          <Button size="sm" onClick={() => setMode("request_info")} variant={mode === "request_info" ? "primary" : "outline"}>
            <HelpCircle className="h-4 w-4" /> Request info
          </Button>
          <Button size="sm" onClick={() => setMode("correct")} variant={mode === "correct" ? "primary" : "outline"}>
            <PencilLine className="h-4 w-4" /> Correct classification
          </Button>
          <Button size="sm" onClick={() => setMode("reject")} variant={mode === "reject" ? "danger" : "outline"}>
            <X className="h-4 w-4" /> Reject
          </Button>
        </div>
      )}

      {mode === "approve" && (
        <Field label="Department" hint="Leave on the suggestion, or choose another active department.">
          <Select value={deptId} onChange={(e) => setDeptId(e.target.value)}>
            <option value="">{rec?.department_name ? `Suggested: ${rec.department_name}` : "No suggestion (leave unassigned)"}</option>
            {(depts.data ?? [])
              .filter((d) => d.is_active)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </Select>
        </Field>
      )}

      {mode === "correct" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Type">
            <Select value={type} onChange={(e) => setType(e.target.value as IncidentType)}>
              {INCIDENT_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Severity">
            <Select value={severity} onChange={(e) => setSeverity(e.target.value as IncidentSeverity)}>
              {(Object.keys(SEVERITY) as IncidentSeverity[]).map((s) => (
                <option key={s} value={s}>
                  {SEVERITY[s].label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      )}

      {mode && (
        <>
          <Field
            label={mode === "reject" ? "Reason (shown to the reporter)" : mode === "request_info" ? "What do you need from the reporter?" : "Note (optional)"}
          >
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} />
          </Field>
          <div className="flex gap-2">
            <Button
              size="sm"
              loading={busy}
              variant={mode === "reject" ? "danger" : "primary"}
              disabled={(mode === "reject" || mode === "request_info") && note.trim().length < 3}
              onClick={submit}
            >
              {mode === "approve" ? (deptId || rec?.department_id ? "Approve and dispatch" : "Approve (no dispatch)") : mode === "reject" ? "Reject report" : mode === "request_info" ? "Send request" : "Save correction"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setMode(null)}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
