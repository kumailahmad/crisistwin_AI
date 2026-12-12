/**
 * Connects the durable job queue to the incident intelligence pipeline.
 *
 * Every citizen report gets a queued analysis job saved in the same write as the report.
 * Jobs are drained right after the response (via Next `after()`), opportunistically on later
 * requests from anyone (no admin needs to be online), and by the secured jobs/run endpoint
 * that an external scheduler can call.
 */
import type { IntelligenceEngine } from "./intelligence";
import {
  drainJobs,
  enqueueIncidentAnalysis,
  hasDueJobs,
  type AiJob,
  type DrainResult,
  type JobOutcome,
} from "./jobs";
import { runIncidentIntelligencePipeline, type PipelineOutcome } from "./routingAgent";
import { saveStoreAsync, type Store } from "./store";
import type { SyncScope } from "./supabaseDb";

export const JOB_SAVE_SCOPES: SyncScope[] = [
  "jobs",
  "incidents",
  "assignments",
  "notifications",
  "integrations",
  "agent",
  "audit",
];

export function pipelineOutcomeToJobOutcome(outcome: PipelineOutcome): JobOutcome {
  switch (outcome.status) {
    case "completed":
      return { kind: "completed", note: outcome.note };
    case "skipped":
      return { kind: "completed", note: `Skipped: ${outcome.reason}` };
    case "busy":
      return { kind: "retry", error: "Another worker is processing this report." };
    case "ai_unavailable":
      return { kind: "failed", error: outcome.error };
    case "ai_failed":
      return outcome.retryable ? { kind: "retry", error: outcome.error } : { kind: "failed", error: outcome.error };
  }
}

export function incidentJobRunner(store: Store, engine?: IntelligenceEngine) {
  return async (job: AiJob): Promise<JobOutcome> => {
    const outcome = await runIncidentIntelligencePipeline(store, job.incident_id, {
      engine,
      persist: false,
      finalAttempt: job.attempts >= job.max_attempts,
      // The job claim is the lock; an earlier attempt's incident lock must not block a retry.
      ignoreLock: true,
    });
    return pipelineOutcomeToJobOutcome(outcome);
  };
}

/** Queue jobs for reports that predate the queue or whose job record was lost. */
export function backfillIncidentJobs(store: Store, limit = 20): number {
  let added = 0;
  for (const inc of store.incidents) {
    if (added >= limit) break;
    if (inc.status === "rejected") continue;
    if (inc.ai_analysis_status !== "pending" && inc.ai_analysis_status !== "processing") continue;
    if (store.aiJobs.some((j) => j.incident_id === inc.id)) continue;
    if (store.incidentAssignments.some((a) => a.incident_id === inc.id && a.status !== "rejected")) continue;
    enqueueIncidentAnalysis(store, inc, { reason: "Recovered report without a job" });
    added++;
  }
  return added;
}

export async function drainIncidentJobs(
  store: Store,
  opts: { limit?: number; engine?: IntelligenceEngine; persist?: boolean; onlyIds?: number[]; now?: () => Date } = {}
): Promise<DrainResult> {
  const persist = opts.persist ?? true;
  return drainJobs(
    store,
    incidentJobRunner(store, opts.engine),
    async () => {
      if (persist) await saveStoreAsync(store, { scopes: JOB_SAVE_SCOPES });
    },
    { limit: opts.limit ?? 3, onlyIds: opts.onlyIds, now: opts.now }
  );
}

/**
 * Backfill and drain, used by views and the scheduler. Returns how many jobs ran.
 * Kept under the old name so existing callers keep working.
 */
export async function recoverStalePendingIncidents(store: Store, maxBatch = 3): Promise<number> {
  if (!store.agentConfig?.enabled) return 0;
  const added = backfillIncidentJobs(store);
  if (added > 0) await saveStoreAsync(store, { scopes: ["jobs"] });
  if (!hasDueJobs(store)) return 0;
  const res = await drainIncidentJobs(store, { limit: maxBatch });
  return res.claimed;
}

const OPPORTUNISTIC_INTERVAL_MS = 30_000;
const g = globalThis as unknown as { __ctLastJobDrainAt?: number; __ctJobDrainRunning?: boolean };

/**
 * Called on ordinary requests: if jobs are due and this instance has not drained recently,
 * returns a task to run after the response. Throttled per instance so traffic does not
 * multiply AI calls.
 */
export function opportunisticDrainTask(store: Store, nowMs = Date.now()): (() => Promise<void>) | null {
  if (g.__ctJobDrainRunning) return null;
  if (g.__ctLastJobDrainAt && nowMs - g.__ctLastJobDrainAt < OPPORTUNISTIC_INTERVAL_MS) return null;
  if (!hasDueJobs(store) && !store.incidents.some((i) => i.ai_analysis_status === "pending")) return null;
  g.__ctLastJobDrainAt = nowMs;
  return async () => {
    g.__ctJobDrainRunning = true;
    try {
      await recoverStalePendingIncidents(store, 3);
    } finally {
      g.__ctJobDrainRunning = false;
    }
  };
}
