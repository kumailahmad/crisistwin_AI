"use client";
import { IncidentTypeLabel } from "@/components/incidents/IncidentTypeIcon";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Forward,
  ExternalLink,
  HelpCircle,
  Inbox,
  MapPin,
  Mic,
  RefreshCw,
  Shield,
  Truck,
  UserCheck,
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
  Notice,
  PageHeader,
  Select,
  Skeleton,
  StatCard,
  Textarea,
  useToast,
} from "@/components/ui";
import { useT } from "@/lib/i18n/LanguageContext";
import { useAuth } from "@/lib/auth/AuthContext";
import { EvidencePhoto } from "@/components/incidents/Photos";
import { CancelledReports, ReportDoubts } from "@/components/incidents/ReportCheck";
import { VoiceNotePanel } from "@/components/incidents/VoiceNotePanel";
import { fmtDate, useAsync, usePolling } from "@/lib/hooks";
import { playAlert } from "@/lib/voice/chime";
import { departmentPortal, type DepartmentPortalItem } from "@/lib/services";
import { SEVERITY, type DepartmentResponseRecord, type Incident, type IncidentMediaMeta, type WorkflowStatus } from "@/lib/types";

const STATUS_BADGE: Record<WorkflowStatus, "amber" | "cyan" | "green" | "red" | "neutral"> = {
  submitted: "neutral",
  ai_processing: "cyan",
  awaiting_verification: "amber",
  assigned: "amber",
  notified: "cyan",
  accepted: "cyan",
  in_progress: "cyan",
  resolved: "green",
  rejected: "red",
  unassigned: "red",
};

export default function DepartmentPortalPage() {
  const { t } = useT();
  const toast = useToast();
  const { user } = useAuth();
  const [adminDeptId, setAdminDeptId] = useState<string>("");
  const q = useAsync(
    () => departmentPortal.listAssignments(adminDeptId ? Number(adminDeptId) : undefined),
    [adminDeptId]
  );

  usePolling(q.reload, 5_000);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  // Read from the live list, so a transcript that arrives while the report is open shows up.
  const selected = q.data?.items.find((x) => x.assignment.id === selectedId) ?? null;
  const [forwardTo, setForwardTo] = useState("");
  const [zoom, setZoom] = useState<string | null>(null);

  // Sound and message for reports that arrive while the page is open.
  const known = useRef<{ dept: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!q.data) return;
    // A report forwarded back here gets a new time, so it counts as new again.
    const keys = q.data.items.map((x) => `${x.assignment.id}:${x.assignment.assigned_at}`);
    const before = known.current;
    if (before && before.dept === adminDeptId) {
      const fresh = q.data.items.filter((_, i) => !before.ids.has(keys[i]));
      if (fresh.length > 0) {
        playAlert();
        toast("ok", fresh.length === 1 ? t("New report {code}", { code: fresh[0].assignment.incident_code }) : t("{n} new reports", { n: fresh.length }));
      }
    }
    known.current = { dept: adminDeptId, ids: new Set(keys) };
  }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const [personnel, setPersonnel] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  function openItem(item: DepartmentPortalItem) {
    setSelectedId(item.assignment.id);
    setForwardTo("");
    setPersonnel(item.assignment.assigned_personnel ?? "");
    setNote("");
  }

  async function respond(action: DepartmentResponseRecord["action"], status?: WorkflowStatus) {
    if (!selected) return;
    if (action === "rejected" && note.trim().length < 3) {
      toast("err", t("Please enter a brief rejection reason in the note box first."));
      return;
    }
    setBusy(true);
    try {
      const res = await departmentPortal.respond(selected.assignment.id, {
        action,
        status,
        assigned_personnel: personnel.trim() || null,
        note: note.trim() || null,
      });
      toast("ok", `${t("Updated {code}", { code: selected.assignment.incident_code })}: ${t(res.assignment.status.replace(/_/g, " "))}`);
      setSelectedId(null);
      q.reload();
    } catch (err) {
      toast("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function forward() {
    if (!selected || !forwardTo) return;
    setBusy(true);
    try {
      const res = await departmentPortal.forward(selected.assignment.id, {
        department_id: Number(forwardTo),
        note: note.trim() || null,
      });
      toast("ok", t("{code} sent to {dept}", { code: selected.assignment.incident_code, dept: t(res.assignment.department_name) }));
      setSelectedId(null);
      q.reload();
    } catch (err) {
      toast("err", (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function restore(incidentId: number) {
    try {
      await departmentPortal.restore(incidentId);
      q.reload();
    } catch (err) {
      toast("err", (err as Error).message);
    }
  }

  const items = q.data?.items ?? [];
  const pendingCount = items.filter(
    (x) => x.assignment.status === "assigned" || x.assignment.status === "notified"
  ).length;
  const activeCount = items.filter(
    (x) => x.assignment.status === "accepted" || x.assignment.status === "in_progress"
  ).length;
  const resolvedCount = items.filter((x) => x.assignment.status === "resolved").length;
  const escalatedCount = items.filter((x) => x.assignment.escalated && x.assignment.status !== "resolved").length;


  return (
    <div className="space-y-5">
      <PageHeader
        title={q.data?.department ? `${t(q.data.department.name)} · ${t("Department Portal")}` : t("Department Response Portal")}
        subtitle={t("Inspect assigned emergency incidents, assign field personnel, update response progress, and acknowledge SLA dispatches. Private citizen identities are redacted.")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {user?.role === "admin" && (q.data?.departments?.length ?? 0) > 0 && (
              <Select
                className="w-56"
                aria-label={t("Filter department")}
                value={adminDeptId}
                onChange={(e) => setAdminDeptId(e.target.value)}
              >
                <option value="">{t("All Departments (Admin View)")}</option>
                {(q.data?.departments ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            )}
            {user?.role === "admin" && (
              <Link
                href="/admin/departments"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-ct-border bg-ct-surface px-3 py-1.5 text-xs font-medium text-ct-text hover:border-[#21C7D9]"
              >
                <Shield className="h-3.5 w-3.5 text-[#21C7D9]" /> {t("Department Manager")}
              </Link>
            )}
            <Button size="sm" variant="outline" onClick={q.reload} loading={q.loading}>
              <RefreshCw className="h-3.5 w-3.5" /> {t("Refresh")}
            </Button>
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={t("Pending Acknowledgement")} value={pendingCount} icon={<Inbox className="h-4 w-4" />} accent="#fbbf24" />
        <StatCard label={t("Active / In Progress")} value={activeCount} icon={<Truck className="h-4 w-4" />} accent="#21C7D9" />
        <StatCard label={t("Escalated Alerts")} value={escalatedCount} icon={<Clock className="h-4 w-4" />} accent="#ef4444" />
        <StatCard label={t("Resolved Dispatches")} value={resolvedCount} icon={<CheckCircle2 className="h-4 w-4" />} accent="#34d399" />
      </div>

      {q.error && q.data && <Notice tone="amber">{t("Live updates stopped:")} {q.error} {t("Trying again.")}</Notice>}

      {q.loading && !q.data ? (
        <Skeleton className="h-44 w-full" />
      ) : q.error && !q.data ? (
        <ErrorState message={q.error} onRetry={q.reload} />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Inbox className="h-5 w-5" />}
            title={t("No assigned incidents")}
            text={t("New emergency reports routed to your department will appear here immediately.")}
          />
        </Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {items.map((item) => {
            const { assignment: a, incident: inc } = item;
            return (
              <Card
                key={a.id}
                onClick={() => openItem(item)}
                className="cursor-pointer p-4 transition hover:border-cyan-400/50"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-cyan-300">{a.incident_code}</span>
                    <span className="text-xs text-slate-400">· {t(a.department_name)}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {inc?.voice && (
                      <Badge tone="cyan">
                        <Mic className="h-3 w-3" aria-hidden /> {t("Voice")}
                      </Badge>
                    )}
                    {inc && !inc.verified && <Badge tone="amber">{t("Unverified")}</Badge>}
                    {a.escalated && <Badge tone="red">{t("Escalated L")}{a.escalation_level}</Badge>}
                    <span
                      className="rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase"
                      style={{
                        color: SEVERITY[a.priority]?.color ?? "#21C7D9",
                        borderColor: (SEVERITY[a.priority]?.color ?? "#21C7D9") + "55",
                      }}
                    >
                      {t(a.priority)}
                    </span>
                    <Badge tone={STATUS_BADGE[a.status]}>{t(a.status.replace(/_/g, " "))}</Badge>
                  </div>
                </div>

                <p className="mt-2 font-medium text-white">
                  <IncidentTypeLabel type={a.incident_type} />
                </p>
                <p className="mt-1 line-clamp-2 text-sm text-slate-300">
                  {inc ? t(inc.description) : t("Incident details unavailable.")}
                </p>

                {inc?.ai_image_summary && (
                  <p className="mt-1.5 text-xs text-cyan-200/90">{t("AI Image Note:")} {inc.ai_image_summary}</p>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="flex items-center gap-1">
                    <MapPin className="h-3 w-3" />
                    {t(a.district_name ?? "Balochistan")} {t("· Assigned")} {fmtDate(a.assigned_at)}
                    {a.assigned_personnel ? ` · Unit: ${a.assigned_personnel}` : ""}
                  </span>
                  <span className="font-semibold text-cyan-300">{t("Respond →")}</span>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <CancelledReports reports={q.data?.cancelled ?? []} onRestore={restore} />

      <Modal
        open={!!selected}
        onClose={() => setSelectedId(null)}
        title={selected ? `${t("Report {code}", { code: selected.assignment.incident_code })} · ${t(selected.assignment.department_name)}` : ""}
        wide
      >
        {selected && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge tone={STATUS_BADGE[selected.assignment.status]}>
                {t(selected.assignment.status.replace(/_/g, " "))}
              </Badge>
              <Badge>{t(selected.assignment.priority)}</Badge>
              {selected.assignment.district_name && <Badge tone="cyan">{t(selected.assignment.district_name)}</Badge>}
              {selected.assignment.escalated && <Badge tone="red">{t("Escalated")}</Badge>}
              {selected.incident && !selected.incident.verified && <Badge tone="amber">{t("Unverified report")}</Badge>}
            </div>

            {selected.incident ? (
              <>
                {selected.incident.voice && (
                  <VoiceNotePanel key={selected.incident.id} incidentId={selected.incident.id} voice={selected.incident.voice} />
                )}
                <ReportDoubts doubts={selected.incident.doubts} />
                {!selected.incident.voice && (
                  <p className="whitespace-pre-wrap text-slate-200">{t(selected.incident.description)}</p>
                )}
                {selected.incident.media.length > 0 && (
                  <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {selected.incident.media.map((m) => (
                      <li key={m.id}>
                        <EvidencePhoto
                          incident={{ id: selected.incident!.id, code: selected.incident!.code } as Incident}
                          media={{ id: m.id } as IncidentMediaMeta}
                          onOpen={setZoom}
                          showStatusBadge={false}
                        />
                        {!m.checked && <p className="mt-1 text-[11px] text-ct-secondary">{t("Photo not checked yet")}</p>}
                      </li>
                    ))}
                  </ul>
                )}
                {selected.incident.ai_image_summary && (
                  <Notice tone="cyan">
                    <b>{t("AI Photo Analysis:")}</b> {selected.incident.ai_image_summary}
                  </Notice>
                )}
                <dl className="grid gap-2 rounded-xl border border-line bg-ink-900 p-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-slate-500">{t("Coordinates")}</dt>
                    <dd className="font-mono text-slate-200">
                      {selected.incident.latitude !== null && selected.incident.longitude !== null ? (
                        <>
                          {selected.incident.latitude.toFixed(5)}, {selected.incident.longitude.toFixed(5)}{" "}
                          <a
                            className="ml-1 inline-flex items-center gap-0.5 text-cyan-300 hover:underline"
                            target="_blank"
                            rel="noreferrer"
                            href={`https://www.openstreetmap.org/?mlat=${selected.incident.latitude}&mlon=${selected.incident.longitude}#map=16/${selected.incident.latitude}/${selected.incident.longitude}`}
                          >
                            {t("Map")} <ExternalLink className="h-3 w-3" />
                          </a>
                        </>
                      ) : (
                        t("No GPS. Listen for the place or call the reporter.")
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">{t("Landmark / Place")}</dt>
                    <dd className="text-slate-200">{selected.incident.place_text ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">{t("People Affected")}</dt>
                    <dd className="text-slate-200">{selected.incident.people_affected ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">{t("Reporter Contact Phone")}</dt>
                    <dd className="text-slate-200">
                      {selected.incident.contact_phone ? (
                        <a className="text-cyan-300" href={`tel:${selected.incident.contact_phone}`}>
                          {selected.incident.contact_phone}
                        </a>
                      ) : (
                        t("Redacted / Not provided")
                      )}
                    </dd>
                  </div>
                </dl>
              </>
            ) : (
              <Notice tone="amber">{t("Incident record is unavailable.")}</Notice>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("Assigned Response Personnel / Unit")}>
                <Input
                  value={personnel}
                  onChange={(e) => setPersonnel(e.target.value)}
                  placeholder={t("e.g. Squad Bravo · Inspector Tariq")}
                />
              </Field>
              <Field label={t("Note / Progress Update / Rejection Reason")}>
                <Textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t("Enter dispatch update, field status, or reason if rejecting...")}
                />
              </Field>
            </div>

            {(q.data?.forward_to ?? []).some((d) => d.id !== selected.assignment.department_id) &&
              selected.assignment.status !== "resolved" &&
              selected.assignment.status !== "rejected" && (
                <div className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-ink-900 p-3">
                  <div className="min-w-[200px] flex-1">
                    <Field label={t("Send to another department")}>
                      <Select value={forwardTo} onChange={(e) => setForwardTo(e.target.value)}>
                        <option value="">{t("Choose a department")}</option>
                        {(q.data?.forward_to ?? [])
                          .filter((d) => d.id !== selected.assignment.department_id)
                          .map((d) => (
                            <option key={d.id} value={d.id}>
                              {t(d.name)}
                            </option>
                          ))}
                      </Select>
                    </Field>
                  </div>
                  <Button size="sm" variant="outline" disabled={!forwardTo} loading={busy} onClick={forward}>
                    <Forward className="h-3.5 w-3.5" /> {t("Forward")}
                  </Button>
                </div>
              )}

            {selected.responses.length > 0 && (
              <div className="rounded-xl border border-line bg-ink-900 p-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {t("Response Audit Trail")}
                </p>
                <ol className="space-y-1.5 text-xs">
                  {selected.responses.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line/40 pb-1.5">
                      <span>
                        <b className="text-white">{r.user_name}</b> ·{" "}
                        <span className="text-cyan-300">{r.action.replace(/_/g, " ")}</span>{" "}
                        <span className="text-slate-400">→ {r.status_after.replace(/_/g, " ")}</span>
                        {r.assigned_personnel && <span className="text-slate-300"> {t("· Unit:")} {r.assigned_personnel}</span>}
                        {r.note && <span className="text-slate-300"> — {r.note}</span>}
                      </span>
                      <span className="text-slate-500">{fmtDate(r.created_at)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" size="sm" loading={busy} onClick={() => respond("rejected")}>
                  <XCircle className="h-3.5 w-3.5" /> {t("Reject")}
                </Button>
                <Button variant="outline" size="sm" loading={busy} onClick={() => respond("request_info")}>
                  <HelpCircle className="h-3.5 w-3.5" /> {t("Request Info")}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" loading={busy} onClick={() => respond("assigned_personnel")}>
                  <UserCheck className="h-3.5 w-3.5" /> {t("Save Personnel / Note")}
                </Button>
                <Button variant="outline" size="sm" loading={busy} onClick={() => respond("accepted")}>
                  {t("Accept")}
                </Button>
                <Button variant="outline" size="sm" loading={busy} onClick={() => respond("status_update", "in_progress")}>
                  {t("In Progress")}
                </Button>
                <Button size="sm" loading={busy} onClick={() => respond("resolved")}>
                  <CheckCircle2 className="h-3.5 w-3.5" /> {t("Mark Resolved")}
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>
      <Modal open={!!zoom} onClose={() => setZoom(null)} title={t("Photo")} wide>
        {zoom && /* eslint-disable-next-line @next/next/no-img-element */ <img src={zoom} alt={t("Sent by the reporter")} className="max-h-[75vh] w-full rounded-lg object-contain" />}
      </Modal>
    </div>
  );
}
