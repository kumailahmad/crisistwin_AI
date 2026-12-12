"use client";
import { useState } from "react";
import { Copy, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
import { Badge, Button, Skeleton, useToast } from "@/components/ui";
import { fmtDate, useAsync } from "@/lib/hooks";
import { admin } from "@/lib/services";
import type { EvidenceFactStatus, IncidentAiAssessment } from "@/lib/types";
import { incidentTypeLabel } from "./IncidentTypeIcon";

const STATUS_STYLE: Record<EvidenceFactStatus, { label: string; tone: "green" | "cyan" | "neutral" | "red" }> = {
  confirmed: { label: "Confirmed", tone: "green" },
  ai_inferred: { label: "AI-inferred", tone: "cyan" },
  unverified: { label: "Unverified", tone: "neutral" },
  conflicting: { label: "Conflict", tone: "red" },
};

const FIELD_LABEL: Record<string, string> = {
  category: "Category",
  severity: "Severity",
  coordinates: "Coordinates",
  district: "District",
  visible_hazard: "Visible hazard",
  people_in_danger: "People in danger",
};

function pct(v: number | null | undefined): string {
  return v == null ? "–" : `${Math.round(v * 100)}%`;
}

function Facts({ a }: { a: IncidentAiAssessment }) {
  const facts = a.fused.facts.filter((f) => f.field !== "conflict");
  return (
    <ul className="divide-y divide-ct-border rounded-xl border border-ct-border">
      {facts.map((f, i) => {
        const s = STATUS_STYLE[f.status];
        return (
          <li key={`${f.field}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs">
            <span className="w-28 shrink-0 text-ct-muted">{FIELD_LABEL[f.field] ?? f.field}</span>
            <span className="min-w-0 flex-1 font-medium text-ct-text">{f.value.replace(/_/g, " ")}</span>
            <Badge tone={s.tone}>{s.label}</Badge>
            <span className="w-full text-[11px] text-ct-muted sm:w-auto">{f.source}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Admin-only view of the multi-evidence AI assessment for one incident. */
export function AiAssessmentPanel({ incidentId }: { incidentId: number }) {
  const toast = useToast();
  const q = useAsync(() => admin.incidentAssessment(incidentId), [incidentId]);
  const [running, setRunning] = useState(false);

  async function rerun() {
    setRunning(true);
    try {
      await admin.reanalyzeIncident(incidentId);
      toast("ok", "Analysis updated. Status and routing were not changed.");
      q.reload();
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setRunning(false);
    }
  }

  const a = q.data?.assessment ?? null;

  return (
    <section aria-labelledby={`ai-${incidentId}`} className="space-y-3 rounded-xl border border-ct-border bg-ct-soft/40 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`ai-${incidentId}`} className="flex items-center gap-1.5 text-sm font-semibold text-ct-text">
          <Sparkles className="h-4 w-4 text-[#0b8a99] dark:text-[#21C7D9]" aria-hidden /> AI assessment
        </h3>
        <Button size="sm" variant="outline" onClick={rerun} loading={running}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden /> {a ? "Re-run" : "Run analysis"}
        </Button>
      </div>

      {q.loading ? (
        <Skeleton className="h-24" />
      ) : !a ? (
        <p className="text-xs text-ct-muted">
          No AI assessment stored for this report. It runs automatically when AI is configured, or you can run it now.
        </p>
      ) : (
        <>
          <div className="grid gap-2 text-xs sm:grid-cols-3">
            <div className="rounded-lg border border-ct-border bg-ct-surface p-2.5">
              <p className="text-ct-muted">Suggested type</p>
              <p className="mt-0.5 font-semibold text-ct-text">
                {incidentTypeLabel(a.fused.suggested_type)}
                <span className="ml-1 font-normal text-ct-muted">({a.fused.type_source === "ai" ? "AI" : "as reported"})</span>
              </p>
            </div>
            <div className="rounded-lg border border-ct-border bg-ct-surface p-2.5">
              <p className="text-ct-muted">Suggested severity</p>
              <p className="mt-0.5 font-semibold capitalize text-ct-text">
                {a.fused.suggested_severity}
                <span className="ml-1 font-normal normal-case text-ct-muted">({a.fused.severity_source === "ai" ? "AI" : "as reported"})</span>
              </p>
            </div>
            <div className="rounded-lg border border-ct-border bg-ct-surface p-2.5">
              <p className="text-ct-muted">AI confidence</p>
              <p className="mt-0.5 font-semibold text-ct-text">{pct(a.fused.ai_confidence)}</p>
            </div>
          </div>

          {a.text?.summary && <p className="text-xs leading-relaxed text-ct-secondary">{a.text.summary}</p>}

          {a.fused.conflicts.length > 0 && (
            <ul className="space-y-1 rounded-lg border border-[#DC454D]/30 bg-[#DC454D]/5 p-2.5 text-xs text-ct-text">
              {a.fused.conflicts.map((c) => (
                <li key={c} className="flex gap-1.5">
                  <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#DC454D]" aria-hidden />
                  {c}
                </li>
              ))}
            </ul>
          )}

          {a.fused.possible_duplicates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <Copy className="h-3.5 w-3.5 text-ct-muted" aria-hidden />
              <span className="text-ct-muted">Possible duplicates:</span>
              {a.fused.possible_duplicates.map((d) => (
                <Badge key={d.id} tone="amber">
                  {d.code} · {d.distance_km} km · {d.hours_apart} h
                </Badge>
              ))}
            </div>
          )}

          <Facts a={a} />

          {a.text && (a.text.missing_information.length > 0 || a.text.assistance_needed.length > 0) && (
            <div className="grid gap-2 text-xs sm:grid-cols-2">
              {a.text.assistance_needed.length > 0 && (
                <p>
                  <span className="text-ct-muted">Help mentioned: </span>
                  <span className="text-ct-text">{a.text.assistance_needed.join(", ").replace(/_/g, " ")}</span>
                </p>
              )}
              {a.text.missing_information.length > 0 && (
                <p>
                  <span className="text-ct-muted">Missing from report: </span>
                  <span className="text-ct-text">{a.text.missing_information.join(", ").replace(/_/g, " ")}</span>
                </p>
              )}
            </div>
          )}

          {a.images.length > 0 && (
            <div className="space-y-1.5">
              {a.images.map((img, i) => (
                <div key={i} className="rounded-lg border border-ct-border bg-ct-surface p-2.5 text-xs">
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-ct-text">Photo {i + 1}</span>
                    <Badge tone={img.relevance === "crisis_evidence" ? "cyan" : "neutral"}>{img.relevance.replace(/_/g, " ")}</Badge>
                    <span className="text-ct-muted">{pct(img.confidence)}</span>
                  </p>
                  {img.description && <p className="mt-1 text-ct-secondary">{img.description}</p>}
                  {img.visible_hazards.length > 0 && (
                    <p className="mt-1 text-ct-muted">Hazards: {img.visible_hazards.join(", ")}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          <p className="text-[11px] text-ct-muted">
            Analysed {fmtDate(a.analyzed_at)}. AI output is a suggestion for staff review; it does not verify the report or
            dispatch a department.
            {a.errors.length > 0 && <span className="block text-[#DC454D]">Partial analysis: {a.errors.join("; ")}</span>}
          </p>
        </>
      )}
    </section>
  );
}
