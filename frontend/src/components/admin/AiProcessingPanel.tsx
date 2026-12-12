"use client";

import { Play, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Select, Skeleton, useToast } from "@/components/ui";
import { fmtDate, useAsync } from "@/lib/hooks";
import { admin, departmentManager } from "@/lib/services";
import type { AgentConfiguration, AiJobStatus } from "@/lib/types";

const STATUS_TONE: Record<AiJobStatus, "neutral" | "cyan" | "amber" | "green" | "red"> = {
  queued: "neutral",
  processing: "cyan",
  retrying: "amber",
  completed: "green",
  failed: "red",
};

const STATUS_LABEL: Record<AiJobStatus, string> = {
  queued: "Queued",
  processing: "Processing",
  retrying: "Retrying",
  completed: "Completed",
  failed: "Failed",
};

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-2">
      <input
        type="checkbox"
        className="mt-1 h-4 w-4 accent-[#0b8a99]"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span className="block text-sm font-semibold text-ct-text">{label}</span>
        <span className="block text-xs text-ct-muted">{hint}</span>
      </span>
    </label>
  );
}

/** Approval rules for automatic processing, plus the durable job queue with retry. */
export function AiProcessingPanel() {
  const toast = useToast();
  const [filter, setFilter] = useState<AiJobStatus | "">("");
  const jobsQ = useAsync(() => admin.aiJobs(filter || undefined), [filter], undefined, { ttlMs: 5_000 });
  const cfgQ = useAsync(() => departmentManager.getAgentConfig(), [], "agent-config");
  const [busy, setBusy] = useState<string | null>(null);

  async function updateCfg(patch: Partial<AgentConfiguration>) {
    setBusy("cfg");
    try {
      await departmentManager.updateAgentConfig(patch);
      cfgQ.reload();
      toast("ok", "Approval rules saved");
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function runNow() {
    setBusy("run");
    try {
      const r = await admin.runAiJobs();
      toast("ok", r.claimed ? `Ran ${r.claimed} job(s): ${r.completed} completed, ${r.retrying} retrying, ${r.failed} failed` : "No jobs were due");
      jobsQ.reload();
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function retry(id: number) {
    setBusy(`retry-${id}`);
    try {
      const r = await admin.retryAiJob(id);
      toast(r.job.status === "failed" ? "err" : "ok", `Job #${id}: ${STATUS_LABEL[r.job.status].toLowerCase()}`);
      jobsQ.reload();
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const cfg = cfgQ.data?.config;
  const counts = jobsQ.data?.counts;

  return (
    <>
      <Card>
        <CardHeader
          title="Automatic processing rules"
          subtitle="AI always analyses new reports. These rules decide whether anything is dispatched without a person."
        />
        {!cfg ? (
          <Skeleton className="m-5 h-24" />
        ) : (
          <div className="divide-y divide-ct-border px-5 py-2">
            <Toggle
              label="Analyse every new report with AI"
              hint="Classify, estimate severity, check photos, find duplicates and suggest a department."
              checked={cfg.enabled}
              disabled={busy === "cfg"}
              onChange={(v) => updateCfg({ enabled: v })}
            />
            <Toggle
              label="Require human verification before dispatch"
              hint="Recommended. Reports wait in the review queue as “AI analyzed · unverified” until an admin approves."
              checked={cfg.require_human_verification}
              disabled={busy === "cfg"}
              onChange={(v) => updateCfg({ require_human_verification: v })}
            />
            <Toggle
              label="Allow auto-assignment when no one is online"
              hint="Only when human verification is off, and only for located, non-duplicate reports with AI confidence above the threshold."
              checked={cfg.auto_assign}
              disabled={busy === "cfg"}
              onChange={(v) => updateCfg({ auto_assign: v })}
            />
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Processing queue"
          subtitle="Each report gets a saved AI job. Failed calls retry automatically with backoff; nothing is dropped."
          action={
            <Button size="sm" variant="outline" loading={busy === "run"} onClick={runNow}>
              <Play className="h-4 w-4" /> Run due jobs
            </Button>
          }
        />
        <div className="p-5">
        {counts && (
          <div className="mb-3 flex flex-wrap gap-2">
            {(Object.keys(STATUS_LABEL) as AiJobStatus[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setFilter(filter === s ? "" : s)}
                className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                aria-pressed={filter === s}
              >
                <Badge tone={filter === s ? "blue" : STATUS_TONE[s]}>
                  {STATUS_LABEL[s]} · {counts[s]}
                </Badge>
              </button>
            ))}
          </div>
        )}
        <div className="mb-3 sm:hidden">
          <Select value={filter} onChange={(e) => setFilter(e.target.value as AiJobStatus | "")} aria-label="Filter jobs">
            <option value="">All jobs</option>
            {(Object.keys(STATUS_LABEL) as AiJobStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </div>
        {jobsQ.error ? (
          <ErrorState message={jobsQ.error} onRetry={jobsQ.reload} />
        ) : !jobsQ.data ? (
          <Skeleton className="h-32" />
        ) : jobsQ.data.jobs.length === 0 ? (
          <EmptyState title="No jobs" text={filter ? "No jobs with this status." : "Jobs appear here when citizens submit reports."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-ct-muted">
                <tr>
                  <th className="py-2 pr-3 font-semibold">Report</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Attempts</th>
                  <th className="py-2 pr-3 font-semibold">Last error</th>
                  <th className="py-2 pr-3 font-semibold">Updated</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-ct-border">
                {jobsQ.data.jobs.map((j) => (
                  <tr key={j.id} className="align-top">
                    <td className="py-2 pr-3 font-mono text-ct-text">{j.incident_code}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={STATUS_TONE[j.status]}>{STATUS_LABEL[j.status]}</Badge>
                      {j.status === "retrying" && <div className="mt-1 text-ct-muted">next {fmtDate(j.next_run_at)}</div>}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {j.attempts}/{j.max_attempts}
                    </td>
                    <td className="max-w-[18rem] py-2 pr-3 text-ct-muted">
                      <span className="line-clamp-2" title={j.last_error ?? undefined}>
                        {j.last_error ?? "—"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 text-ct-muted">{fmtDate(j.updated_at)}</td>
                    <td className="py-2 text-right">
                      {j.status === "failed" && (
                        <Button size="sm" variant="outline" loading={busy === `retry-${j.id}`} onClick={() => retry(j.id)}>
                          <RotateCcw className="h-3.5 w-3.5" /> Retry
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        </div>
      </Card>
    </>
  );
}
