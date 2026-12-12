"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/LanguageContext";
import { Activity, CloudRain, Languages, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
import { Skeleton } from "@/components/ui";
import { cn } from "@/lib/cn";
import { useAsync } from "@/lib/hooks";
import { alerts } from "@/lib/services";
import type { BriefingFact } from "@/lib/server/alertBriefing";

const FACT_META: Record<BriefingFact["kind"], { label: string; Icon: typeof Activity; cls: string }> = {
  official_alert: { label: "Official alert", Icon: ShieldAlert, cls: "text-red-500" },
  forecast_watch: { label: "Forecast", Icon: CloudRain, cls: "text-sky-500" },
  earthquake: { label: "USGS", Icon: Activity, cls: "text-orange-500" },
};

/**
 * "AI safety briefing" for the Alerts page. The server summarises only real published alerts,
 * Open-Meteo forecast watches and USGS earthquakes, and lists every fact it used below the text.
 */
export function AiBriefingCard({ districtId, districtName }: { districtId: number | null; districtName: string | null }) {
  const q = useAsync(() => alerts.aiBrief(districtId), [districtId], `ai-brief-${districtId ?? "all"}`, { ttlMs: 5 * 60_000 });
  const { t, lang } = useT();
  const [urdu, setUrdu] = useState(lang === "ur");
  useEffect(() => setUrdu(lang === "ur"), [lang]);
  const b = q.data;

  return (
    <section
      aria-labelledby="ai-brief-heading"
      className="relative overflow-hidden rounded-2xl border border-ct-border bg-ct-surface shadow-sm"
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-cyan-400 via-indigo-500 to-fuchsia-500" aria-hidden />
      <div className="flex flex-wrap items-center gap-3 border-b border-ct-border px-4 py-3 sm:px-5">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-cyan-500 to-indigo-600 text-white shadow">
          <Sparkles className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="ai-brief-heading" className="text-sm font-bold text-ct-text sm:text-base">
            {t("AI safety briefing")} · {districtName ?? t("All Balochistan")}
          </h2>
          <p className="text-[11px] text-ct-muted">
            {b?.ai ? t("Written by AI ({model}) from the facts below", { model: b.ai.model }) : t("Summary of official alerts, forecasts and earthquakes")}
            {b ? ` · ${new Date(b.generated_at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : ""}
          </p>
        </div>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setUrdu((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-ct-border px-2.5 py-1.5 text-xs font-semibold text-ct-secondary hover:bg-ct-soft"
            aria-pressed={urdu}
          >
            <Languages className="h-3.5 w-3.5" aria-hidden /> {urdu ? "English" : "اردو"}
          </button>
          <button
            type="button"
            onClick={q.reload}
            className="inline-flex items-center gap-1 rounded-lg border border-ct-border px-2.5 py-1.5 text-xs font-semibold text-ct-secondary hover:bg-ct-soft"
            aria-label={t("Refresh briefing")}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", q.loading && "animate-spin")} aria-hidden />
          </button>
        </div>
      </div>

      <div className="space-y-3 p-4 sm:p-5">
        {q.error && !b ? (
          <p className="rounded-xl bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">{q.error}</p>
        ) : !b ? (
          <div className="space-y-2">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-16" />
          </div>
        ) : (
          <>
            {!urdu && (
              <p className={cn("text-base font-bold text-ct-text", b.status === "quiet" && "text-emerald-700 dark:text-emerald-300")}>{b.headline}</p>
            )}
            <p dir={urdu ? "rtl" : "ltr"} className={cn("text-sm leading-relaxed text-ct-secondary", urdu && "ct-urdu text-base text-ct-text")}>
              {urdu ? b.summary_ur : b.summary_en}
            </p>
            {b.actions.length > 0 && (
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {b.actions.map((a, i) => (
                  <li key={i} className="flex items-start gap-2 rounded-xl bg-ct-soft px-3 py-2 text-xs text-ct-text">
                    <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-cyan-500 text-[10px] font-bold text-white">{i + 1}</span>
                    {a}
                  </li>
                ))}
              </ul>
            )}
            {b.facts.length > 0 && (
              <details className="group rounded-xl border border-ct-border">
                <summary className="cursor-pointer select-none px-3 py-2 text-xs font-semibold text-ct-secondary">
                  {t("Based on {n} facts (tap to see sources)", { n: b.facts.length })}
                </summary>
                <ul className="divide-y divide-ct-border text-xs">
                  {b.facts.map((f) => {
                    const m = FACT_META[f.kind];
                    return (
                      <li key={f.id} className="flex items-start gap-2 px-3 py-2">
                        <m.Icon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", m.cls)} aria-hidden />
                        <span className="text-ct-secondary">
                          <span className="font-semibold text-ct-text">
                            [{f.id}] {t(m.label)}
                            {b.cited.includes(f.id) ? ` · ${t("used")}` : ""}:
                          </span>{" "}
                          {f.text}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
            {b.sources_missing.length > 0 && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300">{t("Not covered (source unreachable)")}: {b.sources_missing.join(", ")}.</p>
            )}
            <p className="text-[11px] text-ct-muted">{t(b.disclaimer)}</p>
          </>
        )}
      </div>
    </section>
  );
}
