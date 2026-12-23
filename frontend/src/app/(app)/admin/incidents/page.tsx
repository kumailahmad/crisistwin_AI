"use client";
import { formatCoords } from "@/lib/utils/location";
import { AiAssessmentPanel } from "@/components/incidents/AiAssessmentPanel";
import { ReviewDecisionPanel } from "@/components/incidents/ReviewDecisionPanel";
import { IncidentTypeLabel } from "@/components/incidents/IncidentTypeIcon";
import { useState } from "react";
import { Archive, CheckCircle2, Clock, ExternalLink, Flag, Inbox, MapPin, ShieldCheck, Trash2, Truck, XCircle } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Select, Skeleton, StatCard, Textarea, useToast } from "@/components/ui";
import { EvidencePhoto, mediaVerificationBadge } from "@/components/incidents/Photos";
import { VoiceNotePanel } from "@/components/incidents/VoiceNotePanel";
import { fmtDate, useAsync, usePolling } from "@/lib/hooks";
import { adminEvidence, incidents } from "@/lib/services";
import { INCIDENT_TYPES, SEVERITY, STATUS_LABEL, type Incident, type IncidentStatus } from "@/lib/types";
import { slicePage } from "@/lib/utils/perf";

const tone: Record<IncidentStatus, "amber" | "green" | "red" | "cyan"> = {
  pending: "amber",
  under_review: "cyan",
  verified: "green",
  response_assigned: "cyan",
  resolved: "green",
  rejected: "red",
};

const FILTERS: { v: IncidentStatus | ""; l: string }[] = [
  { v: "pending", l: "Submitted" },
  { v: "under_review", l: "Under review" },
  { v: "verified", l: "Verified" },
  { v: "response_assigned", l: "Response assigned" },
  { v: "resolved", l: "Resolved" },
  { v: "rejected", l: "Rejected" },
  { v: "", l: "All" },
];

export default function AdminIncidents() {
  const toast = useToast();
  const [status, setStatus] = useState<IncidentStatus | "">("pending");
  const [visibleCount, setVisibleCount] = useState(20);
  const [sel, setSel] = useState<Incident | null>(null);
  const list = useAsync(() => incidents.list(status), [status]);
  const allInc = useAsync(() => incidents.minimal(), [], "incidents-minimal", { enabled: Boolean(sel), ttlMs: 30_000 });
  const stats = useAsync(() => incidents.stats(), []);
  usePolling(() => {
    list.reload();
    stats.reload();
  }, 10_000);
  const pagedList = slicePage(list.data ?? [], visibleCount);
  const [note, setNote] = useState("");
  const [team, setTeam] = useState("");
  const [dupOf, setDupOf] = useState("");
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState<Incident | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);

  async function act(s: IncidentStatus) {
    if (!sel) return;
    setBusy(true);
    try {
      await incidents.review(sel.id, {
        status: s,
        admin_note: note.trim() || undefined,
        assigned_team: team.trim() || null,
        duplicate_of_id: dupOf ? Number(dupOf) : null,
      });
      toast("ok", `Marked ${STATUS_LABEL[s].toLowerCase()}`);
      setSel(null);
      list.reload();
      allInc.reload();
      stats.reload();
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function decideMedia(mediaId: number, decision: "approved" | "rejected") {
    if (!sel) return;
    setBusy(true);
    try {
      const res = await adminEvidence.decide(sel.id, mediaId, { decision, note: note.trim() || undefined });
      toast("ok", `Evidence photo #${mediaId} ${decision}`);
      setSel((prev) =>
        prev
          ? {
              ...prev,
              evidence_status: res.evidence_status,
              media: prev.media?.map((m) =>
                m.id === mediaId
                  ? {
                      ...m,
                      verification_status: res.media.verification_status,
                      admin_decision: res.media.admin_decision,
                      admin_decision_by_name: res.media.admin_decision_by_name,
                      admin_decision_at: res.media.admin_decision_at,
                      admin_decision_note: res.media.admin_decision_note,
                    }
                  : m
              ),
            }
          : null
      );
      list.reload();
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const t = (v: string) => INCIDENT_TYPES.find((x) => x.value === v);

  return (
    <div>
      <PageHeader
        title="Incident management"
        subtitle="Triage crisis reports, inspect GPS and photos, assign response teams, mark duplicates, and maintain an immutable verification history."
      />
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Submitted / Review" value={(stats.data?.pending ?? 0) + (stats.data?.under_review ?? 0)} icon={<Inbox className="h-4 w-4" />} accent="#fbbf24" />
        <StatCard label="Verified" value={stats.data?.verified ?? "—"} icon={<ShieldCheck className="h-4 w-4" />} accent="#34d399" />
        <StatCard label="Response assigned" value={stats.data?.response_assigned ?? "—"} icon={<Truck className="h-4 w-4" />} accent="#22d3ee" />
        <StatCard label="Resolved / Rejected" value={`${stats.data?.resolved ?? 0} / ${stats.data?.rejected ?? 0}`} icon={<Archive className="h-4 w-4" />} accent="#a5b4fc" />
      </div>

      <div className="mb-4 flex flex-wrap gap-2" role="tablist">
        {FILTERS.map((f) => (
          <button
            key={f.l}
            role="tab"
            aria-selected={status === f.v}
            onClick={() => {
              setStatus(f.v);
              setVisibleCount(20);
            }}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
              status === f.v ? "border-cyan-400 bg-cyan-400/15 text-cyan-200" : "border-line text-slate-400 hover:text-white"
            }`}
          >
            {f.l}
          </button>
        ))}
      </div>

      {list.loading && !list.data ? (
        <Skeleton className="h-40 w-full" />
      ) : list.error && !list.data ? (
        <ErrorState message={list.error} onRetry={list.reload} />
      ) : !list.data?.length ? (
        <EmptyState title="Nothing here" text="No reports match this filter." />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 lg:grid-cols-2">
            {pagedList.visible.map((i) => (
              <Card
                key={i.id}
                className="cursor-pointer p-4 transition hover:border-cyan-400/50"
                onClick={() => {
                  setSel(i);
                  setNote(i.admin_note ?? "");
                  setTeam(i.assigned_team ?? "");
                  setDupOf(i.duplicate_of_id ? String(i.duplicate_of_id) : "");
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-cyan-300">{i.code}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {i.voice && <Badge tone="cyan">Voice</Badge>}
                    {i.reporter_type === "guest" && <Badge tone="neutral">Guest</Badge>}
                    {!!i.flag_count && (
                      <Badge tone="amber">
                        <Flag className="h-3 w-3" /> {i.flag_count} flag(s)
                      </Badge>
                    )}
                    {i.assigned_team && <Badge tone="cyan">{i.assigned_team}</Badge>}
                    <span
                      className="rounded-full border px-2 py-0.5 text-[11px] font-medium"
                      style={{ color: SEVERITY[i.severity].color, borderColor: SEVERITY[i.severity].color + "66" }}
                    >
                      {SEVERITY[i.severity].label}
                    </span>
                    <Badge tone={tone[i.status]}>{STATUS_LABEL[i.status]}</Badge>
                  </div>
                </div>
                <p className="mt-2 font-medium text-white">
                  <IncidentTypeLabel type={i.type} />
                </p>
                <p className="mt-1 line-clamp-2 text-sm text-slate-400">{i.description}</p>
                <p className="mt-2 flex items-center gap-1 text-[11px] text-slate-500">
                  <MapPin className="h-3 w-3" />
                  {i.district_name ?? "Unknown district"} · {fmtDate(i.created_at)} · {i.photo_count} photo(s)
                  {i.duplicate_of_id ? ` · Duplicate of #${i.duplicate_of_id}` : ""}
                </p>
              </Card>
            ))}
          </div>
          {pagedList.hasMore && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={() => setVisibleCount((n) => n + 20)}>
                Show more reports ({pagedList.remaining} remaining)
              </Button>
            </div>
          )}
        </div>
      )}

      <Modal open={!!sel} onClose={() => setSel(null)} title={sel ? `Report ${sel.code}` : ""} wide>
        {sel && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge tone={tone[sel.status]}>{STATUS_LABEL[sel.status]}</Badge>
              {sel.reporter_type === "guest" && <Badge tone="neutral">Guest reporter</Badge>}
              <Badge>{t(sel.type)?.label}</Badge>
              <Badge>{SEVERITY[sel.severity].label} (reporter)</Badge>
              {sel.district_name && <Badge tone="cyan">{sel.district_name}</Badge>}
                {sel.assigned_team && <Badge tone="cyan">Team: {sel.assigned_team}</Badge>}
                {sel.assigned_department_name && <Badge tone="blue">Dept: {sel.assigned_department_name}</Badge>}
                {sel.ai_recommended_category && (
                  <Badge tone="neutral">
                    AI: {sel.ai_recommended_category} ({sel.ai_recommended_severity})
                  </Badge>
                )}
                {!!sel.flag_count && <Badge tone="amber">{sel.flag_count} citizen flag(s)</Badge>}
              </div>
            {sel.voice ? (
              <VoiceNotePanel key={sel.id} incidentId={sel.id} voice={sel.voice} />
            ) : (
              <p className="whitespace-pre-wrap text-ct-text">{sel.description}</p>
            )}
            <ReviewDecisionPanel
              incident={sel}
              onDone={() => {
                setSel(null);
                list.reload();
                allInc.reload();
                stats.reload();
              }}
            />
            <AiAssessmentPanel incidentId={sel.id} />
            <dl className="grid gap-2 rounded-xl border border-line bg-ink-900 p-3 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-slate-500">Location</dt>
                <dd className="font-mono text-slate-200">
                  {formatCoords(sel.latitude, sel.longitude, 5)}{" "}
                  {sel.latitude !== null && (
                  <a
                    className="ml-1 inline-flex items-center gap-0.5 text-cyan-300 hover:underline"
                    target="_blank"
                    rel="noreferrer"
                    href={`https://www.openstreetmap.org/?mlat=${sel.latitude}&mlon=${sel.longitude}#map=16/${sel.latitude}/${sel.longitude}`}
                  >
                    OSM
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">How located</dt>
                <dd className="text-slate-200">
                  {sel.location_source}
                  {sel.accuracy_m ? ` · ±${Math.round(sel.accuracy_m)} m` : ""}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Landmark</dt>
                <dd className="text-slate-200">{sel.place_text ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-slate-500">People affected</dt>
                <dd className="text-slate-200">{sel.people_affected ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Reporter phone</dt>
                <dd className="text-slate-200">
                  {sel.contact_phone ? (
                    <a className="text-cyan-300" href={`tel:${sel.contact_phone}`}>
                      {sel.contact_phone}
                    </a>
                  ) : (
                    "—"
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Submitted</dt>
                <dd className="text-slate-200">{fmtDate(sel.created_at)}</dd>
              </div>
            </dl>
            {sel.media?.length ? (
              <div className="space-y-2.5">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Uploaded Evidence ({sel.media.length})
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {sel.media.map((m) => {
                    const badge = mediaVerificationBadge(m.verification_status);
                    return (
                      <div key={m.id} className="flex gap-3 rounded-xl border border-line bg-ink-900 p-2.5 text-xs">
                        <div className="w-24 shrink-0">
                          <EvidencePhoto incident={sel} media={m} onOpen={setZoom} showStatusBadge={false} />
                        </div>
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={badge.tone}>{badge.label}</Badge>
                            {m.exif_stripped && <Badge tone="green">EXIF stripped</Badge>}
                          </div>
                          {m.ai_classification && (
                            <p className="text-slate-300">
                              AI: <span className="font-semibold">{m.ai_classification}</span>
                              {m.ai_confidence !== null && m.ai_confidence !== undefined
                                ? ` (${Math.round(m.ai_confidence * 100)}%)`
                                : ""}
                            </p>
                          )}
                          {m.ai_reason && <p className="line-clamp-2 text-slate-400">{m.ai_reason}</p>}
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => decideMedia(m.id, "approved")}
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={busy}
                              onClick={() => decideMedia(m.id, "rejected")}
                            >
                              Reject
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-xs text-amber-300">No photo evidence attached — verify by another source (call the reporter, local officials).</p>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Assigned response team">
                <Input value={team} onChange={(e) => setTeam(e.target.value)} maxLength={120} placeholder="e.g. PDMA Rescue Unit 4 / Levies" />
              </Field>
              <Field label="Mark duplicate of (optional)">
                <Select value={dupOf} onChange={(e) => setDupOf(e.target.value)}>
                  <option value="">Not a duplicate</option>
                  {(allInc.data ?? [])
                    .filter((x) => x.id !== sel.id)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.code} · {t(x.type)?.label} ({x.district_name ?? "Balochistan"})
                      </option>
                    ))}
                </Select>
              </Field>
            </div>

            <Field label="Note (shown to the reporter)">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
            </Field>

            {!!sel.history?.length && (
              <div className="rounded-xl border border-line bg-ink-900 p-3">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <Clock className="h-3.5 w-3.5 text-cyan-300" /> Verification history
                </p>
                <ol className="space-y-1.5 text-xs">
                  {sel.history.map((h, idx) => (
                    <li key={idx} className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-cyan-400/40 pl-3">
                      <span>
                        <b className="text-white">{STATUS_LABEL[h.status]}</b>
                        <span className="ml-1.5 text-slate-400">({h.by_role})</span>
                        {h.assigned_team && <span className="ml-1.5 text-cyan-300">· {h.assigned_team}</span>}
                        {h.note && <span className="ml-1.5 text-slate-300">— {h.note}</span>}
                      </span>
                      <span className="text-slate-500">{fmtDate(h.at)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <div className="flex flex-wrap justify-between gap-2 pt-2">
              <Button variant="danger" size="sm" onClick={() => setDel(sel)}>
                <Trash2 className="h-4 w-4" />
                Delete
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" loading={busy} onClick={() => act("rejected")}>
                  <XCircle className="h-3.5 w-3.5" />
                  Reject
                </Button>
                <Button variant="outline" size="sm" loading={busy} onClick={() => act("under_review")}>
                  Under review
                </Button>
                <Button variant="outline" size="sm" loading={busy} onClick={() => act("response_assigned")}>
                  <Truck className="h-3.5 w-3.5" /> Assign team
                </Button>
                <Button variant="outline" size="sm" loading={busy} onClick={() => act("resolved")}>
                  Mark resolved
                </Button>
                <Button size="sm" loading={busy} onClick={() => act("verified")}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Verify
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={!!del}
        title="Delete report"
        message="This permanently removes the report and its photos."
        onClose={() => setDel(null)}
        onConfirm={async () => {
          await incidents.remove(del!.id);
          toast("ok", "Deleted");
          setDel(null);
          setSel(null);
          list.reload();
          allInc.reload();
          stats.reload();
        }}
      />
      <Modal open={!!zoom} onClose={() => setZoom(null)} title="Photo" wide>
        {zoom && /* eslint-disable-next-line @next/next/no-img-element */ <img src={zoom} alt="Evidence" className="max-h-[75vh] w-full rounded-lg object-contain" />}
      </Modal>
    </div>
  );
}
