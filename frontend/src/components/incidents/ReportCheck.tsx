"use client";
import { useState } from "react";
import { AlertTriangle, Ban, RotateCcw } from "lucide-react";
import { Badge, Button, Card, CardHeader } from "@/components/ui";
import { fmtDate } from "@/lib/hooks";
import { useT } from "@/lib/i18n/LanguageContext";
import type { DepartmentPortalItem } from "@/lib/services";
import type { ReportDoubt } from "@/lib/types";
import { VoiceNotePanel } from "./VoiceNotePanel";

const DOUBT_TEXT: Record<ReportDoubt, string> = {
  silent: "Nobody was heard in the recording",
  unclear: "AI did not understand all of it. Listen yourself.",
  not_checked: "AI has not checked this recording",
  not_emergency: "It may not be an emergency",
  possible_duplicate: "It may be a repeat of another report",
  photo_unrelated: "The photo does not show an emergency",
  no_place: "No place given",
};

/** What the automatic check was unsure about. The report was delivered anyway. */
export function ReportDoubts({ doubts }: { doubts: ReportDoubt[] }) {
  const { t } = useT();
  if (doubts.length === 0) return null;
  return (
    <section className="rounded-xl border border-[#E9A23B]/60 bg-[#E9A23B]/10 p-3" data-testid="report-doubts">
      <h3 className="flex items-center gap-2 text-sm font-bold text-ct-text">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden /> {t("Automatic check")}
      </h3>
      <ul className="mt-1 list-disc space-y-0.5 ps-6 text-sm text-ct-text">
        {doubts.map((d) => (
          <li key={d}>{t(DOUBT_TEXT[d])}</li>
        ))}
      </ul>
    </section>
  );
}

type Report = NonNullable<DepartmentPortalItem["incident"]>;

/** Reports the automatic check cancelled, so a person can listen and bring a real one back. */
export function CancelledReports({ reports, onRestore }: { reports: Report[]; onRestore: (id: number) => Promise<void> }) {
  const { t } = useT();
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  if (reports.length === 0) return null;
  return (
    <Card data-testid="cancelled-reports">
      <CardHeader
        title={`${t("Cancelled by AI")} (${reports.length})`}
        subtitle={t("Only empty recordings and exact repeats are cancelled. If one is real, bring it back.")}
      />
      <ul className="divide-y divide-ct-border">
        {reports.map((r) => (
          <li key={r.id} className="space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <Ban className="h-5 w-5 shrink-0 text-ct-muted" aria-hidden />
              <span className="font-mono text-sm font-bold text-ct-text">{r.code}</span>
              <Badge tone="amber">
                {r.auto_cancel?.code === "duplicate" ? t("Repeat of {code}", { code: r.auto_cancel.duplicate_code ?? "" }) : t("Empty recording")}
              </Badge>
              <span className="text-xs text-ct-muted">{fmtDate(r.created_at)}</span>
              <span className="ms-auto flex gap-2">
                {r.voice && (
                  <Button size="sm" variant="ghost" onClick={() => setOpen(open === r.id ? null : r.id)}>
                    {t("Listen")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  loading={busy === r.id}
                  onClick={async () => {
                    setBusy(r.id);
                    await onRestore(r.id);
                    setBusy(null);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden /> {t("Bring back")}
                </Button>
              </span>
            </div>
            {!r.voice && <p className="text-sm text-ct-secondary">{r.description}</p>}
            {open === r.id && r.voice && <VoiceNotePanel incidentId={r.id} voice={r.voice} />}
          </li>
        ))}
      </ul>
    </Card>
  );
}
