"use client";
import { useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  FileClock,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  PageHeader,
  Skeleton,
  StatCard,
  useToast,
} from "@/components/ui";
import { EvidencePhoto, mediaVerificationBadge } from "@/components/incidents/Photos";
import { fmtDate, useAsync } from "@/lib/hooks";
import { adminEvidence } from "@/lib/services";
import { INCIDENT_TYPES, SEVERITY, type AdminEvidenceItem, type Incident } from "@/lib/types";

const FILTERS = [
  { v: "needs_review", l: "Needs review" },
  { v: "pending_review", l: "Pending AI" },
  { v: "verified", l: "Verified" },
  { v: "rejected", l: "Rejected" },
  { v: "", l: "All photos" },
];

export default function AdminEvidencePage() {
  const toast = useToast();
  const [filter, setFilter] = useState("needs_review");
  const q = useAsync(() => adminEvidence.list(filter || undefined), [filter]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);

  const typeLabel = (v: string) => INCIDENT_TYPES.find((t) => t.value === v);

  async function decide(item: AdminEvidenceItem, decision: "approved" | "rejected") {
    const key = `${item.incident_id}-${item.media.id}`;
    setBusyKey(key);
    try {
      await adminEvidence.decide(item.incident_id, item.media.id, {
        decision,
        note: (notes[key] || "").trim() || undefined,
      });
      toast("ok", `Photo #${item.media.id} ${decision}`);
      q.reload();
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setBusyKey(null);
    }
  }

  function itemAsIncident(item: AdminEvidenceItem): Incident {
    return {
      id: item.incident_id,
      code: item.incident_code,
      type: item.incident_type,
      severity: item.incident_severity,
      description: item.incident_description,
      latitude: 0,
      longitude: 0,
      place_text: null,
      district_id: null,
      district_name: item.district_name,
      status: item.incident_status,
      created_at: item.submitted_at,
      observed_at: null,
      photo_count: 1,
    };
  }

  const counts = q.data?.counts;
  const items = q.data?.items ?? [];
  const audit = q.data?.audit ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Evidence Verification"
        subtitle="Inspect uploaded crisis photographs, review AI classification and confidence, and record administrator approval or rejection decisions."
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Needs Admin Review"
          value={counts?.requires_review ?? "—"}
          icon={<AlertTriangle className="h-4 w-4" />}
          accent="#fbbf24"
        />
        <StatCard
          label="Pending AI Verification"
          value={counts?.pending_review ?? "—"}
          icon={<Clock className="h-4 w-4" />}
          accent="#22d3ee"
        />
        <StatCard
          label="Verified / Approved"
          value={counts?.verified ?? "—"}
          icon={<ShieldCheck className="h-4 w-4" />}
          accent="#34d399"
        />
        <StatCard
          label="Rejected Photos"
          value={counts?.rejected ?? "—"}
          icon={<XCircle className="h-4 w-4" />}
          accent="#f87171"
        />
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Evidence verification status filter">
        {FILTERS.map((f) => (
          <button
            key={f.l}
            role="tab"
            aria-selected={filter === f.v}
            onClick={() => setFilter(f.v)}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
              filter === f.v
                ? "border-cyan-400 bg-cyan-400/15 text-cyan-200"
                : "border-line text-slate-400 hover:text-white"
            }`}
          >
            {f.l}
          </button>
        ))}
      </div>

      {q.loading ? (
        <Skeleton className="h-48 w-full" />
      ) : q.error ? (
        <ErrorState message={q.error} onRetry={q.reload} />
      ) : !items.length ? (
        <EmptyState
          title="No evidence images in this queue"
          text="Uploaded incident photos matching the selected filter will appear here for verification."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {items.map((item) => {
            const key = `${item.incident_id}-${item.media.id}`;
            const statusBadge = mediaVerificationBadge(item.media.verification_status);
            const tMeta = typeLabel(item.incident_type);
            return (
              <Card key={key} className="p-4">
                <div className="flex flex-col gap-4 sm:flex-row">
                  <div className="w-full shrink-0 sm:w-40">
                    <EvidencePhoto
                      incident={itemAsIncident(item)}
                      media={item.media}
                      onOpen={setZoom}
                      showStatusBadge={false}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-cyan-300">{item.incident_code}</span>
                      <Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <Badge>
                        {tMeta?.emoji} {tMeta?.label ?? item.incident_type}
                      </Badge>
                      <Badge tone="neutral">{SEVERITY[item.incident_severity].label}</Badge>
                      {item.district_name && <Badge tone="cyan">{item.district_name}</Badge>}
                      {item.media.exif_stripped && <Badge tone="green">EXIF stripped</Badge>}
                    </div>

                    <p className="line-clamp-2 text-slate-300">{item.incident_description}</p>

                    <div className="rounded-xl border border-line bg-ink-900 p-2.5 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-200">
                          AI Classification: {item.media.ai_classification ?? "Pending"}
                        </span>
                        {item.media.ai_confidence !== null && item.media.ai_confidence !== undefined && (
                          <span className="font-mono text-cyan-300">
                            {Math.round(item.media.ai_confidence * 100)}% confidence
                          </span>
                        )}
                      </div>
                      {item.media.ai_reason && <p className="text-slate-400">{item.media.ai_reason}</p>}
                      <p className="text-[11px] text-slate-500">
                        Submitted {fmtDate(item.submitted_at)} · {item.media.width}×{item.media.height} ·{" "}
                        {(item.media.size / 1024).toFixed(0)} KB
                      </p>
                    </div>

                    {item.media.admin_decision && (
                      <div className="rounded-lg border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] text-cyan-100">
                        Admin decision: <strong>{item.media.admin_decision}</strong> by{" "}
                        {item.media.admin_decision_by_name} ({fmtDate(item.media.admin_decision_at ?? "")})
                        {item.media.admin_decision_note ? ` — ${item.media.admin_decision_note}` : ""}
                      </div>
                    )}

                    <div className="space-y-2 pt-1">
                      <Field label="Review note (optional)">
                        <Input
                          value={notes[key] ?? ""}
                          onChange={(e) => setNotes((prev) => ({ ...prev, [key]: e.target.value }))}
                          maxLength={300}
                          placeholder="Reason for approval or rejection"
                        />
                      </Field>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          loading={busyKey === key}
                          onClick={() => decide(item, "approved")}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approve Evidence
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          loading={busyKey === key}
                          onClick={() => decide(item, "rejected")}
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Reject Evidence
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Card className="p-4">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
          <FileClock className="h-4 w-4 text-cyan-300" />
          Evidence Verification Audit Log
        </h2>
        {!audit.length ? (
          <p className="text-xs text-slate-400">No evidence audit records yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">User / Admin</th>
                  <th className="py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {audit.slice(0, 25).map((a) => (
                  <tr key={a.id}>
                    <td className="whitespace-nowrap py-2 pr-3 text-slate-400">{fmtDate(a.created_at)}</td>
                    <td className="py-2 pr-3 font-mono text-cyan-300">{a.action}</td>
                    <td className="py-2 pr-3 text-slate-300">{a.user_id ? `#${a.user_id}` : "Citizen/Guest"}</td>
                    <td className="py-2 text-slate-400">
                      {a.detail
                        ? Object.entries(a.detail)
                            .map(([k, v]) => `${k}: ${String(v)}`)
                            .join(" · ")
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={!!zoom} onClose={() => setZoom(null)} title="Evidence Photo" wide>
        {zoom && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={zoom} alt="Evidence full preview" className="max-h-[75vh] w-full rounded-lg object-contain" />
        )}
      </Modal>
    </div>
  );
}
