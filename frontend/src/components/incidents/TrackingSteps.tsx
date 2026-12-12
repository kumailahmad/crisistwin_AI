"use client";

import { AlertCircle, CheckCircle2, Circle, Loader2, MinusCircle } from "lucide-react";
import type { TrackingStep } from "@/lib/types";
import { useT } from "@/lib/i18n/LanguageContext";

const ICON = {
  done: <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden />,
  current: <Loader2 className="h-4 w-4 animate-spin text-[#0b8a99] dark:text-[#21C7D9]" aria-hidden />,
  attention: <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden />,
  pending: <Circle className="h-4 w-4 text-ct-muted" aria-hidden />,
  skipped: <MinusCircle className="h-4 w-4 text-ct-muted" aria-hidden />,
} as const;

const STATE_TEXT = {
  done: "Done",
  current: "In progress",
  attention: "Needs attention",
  pending: "Not yet",
  skipped: "Skipped",
} as const;

/** Report progress as the reporter sees it: received, AI, location, verification, department. */
export function TrackingSteps({ steps }: { steps: TrackingStep[] | undefined }) {
  const { t } = useT();
  if (!steps?.length) return null;
  // Server details are fixed sentences, sometimes with a code or place name after a known prefix.
  const detail = (d: string) => {
    for (const prefix of ["Reference", "Located in", "Assigned to", "More information needed:"]) {
      if (d.startsWith(prefix + " ")) return `${t(prefix)} ${d.slice(prefix.length + 1)}`;
    }
    return t(d);
  };
  return (
    <ol className="space-y-0" aria-label={t("Report progress")}>
      {steps.map((s, i) => (
        <li key={s.key} className="relative flex gap-3 pb-4 last:pb-0">
          {i < steps.length - 1 && (
            <span className="absolute start-[7px] top-5 h-[calc(100%-1rem)] w-px bg-ct-border" aria-hidden />
          )}
          <span className="relative mt-0.5 shrink-0">{ICON[s.state]}</span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-ct-text">
              {t(s.label)}
              <span className="sr-only"> — {t(STATE_TEXT[s.state])}</span>
            </p>
            <p className="text-xs text-ct-muted">{detail(s.detail)}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
