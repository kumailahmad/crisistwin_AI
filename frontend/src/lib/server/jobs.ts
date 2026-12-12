/**
 * Durable AI job queue.
 *
 * Jobs live in the persisted Store (and are mirrored to the ct_ai_jobs table), so a job
 * survives a serverless instance being frozen or killed mid-run. Workers claim due jobs,
 * run them, and record every transition in the job's history. Transient failures are
 * retried with exponential backoff; a job that exhausts its attempts is marked FAILED and
 * stays visible to administrators until someone retries it. Nothing is silently dropped.
 */
import type { AiJob, AiJobStatus } from "@/lib/types";

export type { AiJob, AiJobStatus };

export const DEFAULT_MAX_ATTEMPTS = 4;
/** A processing job whose lock is older than this is assumed abandoned by a dead worker. */
export const STALE_LOCK_MS = 3 * 60_000;
const BASE_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 15 * 60_000;
const MAX_HISTORY = 30;
/** Completed jobs are pruned past this count; failed and active jobs are always kept. */
const MAX_COMPLETED_JOBS = 400;

export interface JobQueueHost {
  aiJobs: AiJob[];
  nextId: { aiJob: number };
}

export type JobOutcome =
  | { kind: "completed"; note?: string }
  | { kind: "retry"; error: string }
  | { kind: "failed"; error: string };

export type JobRunner = (job: AiJob) => Promise<JobOutcome>;

export function isActive(job: AiJob): boolean {
  return job.status === "queued" || job.status === "processing" || job.status === "retrying";
}

export function backoffMs(attempts: number): number {
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1));
}

function push(job: AiJob, status: AiJobStatus, note: string | null, at: string) {
  job.history.push({ status, at, note });
  if (job.history.length > MAX_HISTORY) job.history.splice(0, job.history.length - MAX_HISTORY);
}

function transition(job: AiJob, status: AiJobStatus, note: string | null, now: Date) {
  const at = now.toISOString();
  job.status = status;
  job.updated_at = at;
  push(job, status, note, at);
}

/**
 * Queue analysis for an incident. Idempotent: while an active job exists for the incident it
 * is returned unchanged, so double submits and concurrent triggers never create duplicates.
 */
export function enqueueIncidentAnalysis(
  host: JobQueueHost,
  incident: { id: number; code: string },
  opts: { reason?: string; force?: boolean; maxAttempts?: number; now?: Date } = {}
): { job: AiJob; created: boolean } {
  const now = opts.now ?? new Date();
  const existing = host.aiJobs.find((j) => j.incident_id === incident.id && j.kind === "incident_analysis" && isActive(j));
  if (existing) return { job: existing, created: false };
  if (!opts.force) {
    const done = host.aiJobs.find(
      (j) => j.incident_id === incident.id && j.kind === "incident_analysis" && j.status === "completed"
    );
    if (done) return { job: done, created: false };
  }
  const runNumber = host.aiJobs.filter((j) => j.incident_id === incident.id && j.kind === "incident_analysis").length + 1;
  const at = now.toISOString();
  const job: AiJob = {
    id: host.nextId.aiJob++,
    kind: "incident_analysis",
    incident_id: incident.id,
    incident_code: incident.code,
    idempotency_key: `incident:${incident.id}:analysis:${runNumber}`,
    status: "queued",
    attempts: 0,
    max_attempts: opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    next_run_at: at,
    locked_at: null,
    last_error: null,
    created_at: at,
    updated_at: at,
    completed_at: null,
    history: [{ status: "queued", at, note: opts.reason ?? "Report submitted" }],
  };
  host.aiJobs.unshift(job);
  return { job, created: true };
}

/** Jobs that a worker may pick up now: due queued/retrying jobs and abandoned processing jobs. */
export function dueJobs(host: JobQueueHost, now: Date = new Date(), limit = 5): AiJob[] {
  const t = now.getTime();
  return host.aiJobs
    .filter((j) => {
      if (j.status === "queued" || j.status === "retrying") return Date.parse(j.next_run_at) <= t;
      if (j.status === "processing") return !j.locked_at || t - Date.parse(j.locked_at) > STALE_LOCK_MS;
      return false;
    })
    .sort((a, b) => Date.parse(a.next_run_at) - Date.parse(b.next_run_at) || a.id - b.id)
    .slice(0, limit);
}

export function hasDueJobs(host: JobQueueHost, now: Date = new Date()): boolean {
  return dueJobs(host, now, 1).length > 0;
}

/** Mark a job as claimed by this worker. An abandoned lock counts as a failed attempt. */
export function claimJob(job: AiJob, now: Date = new Date()): boolean {
  if (job.status === "processing") {
    if (job.locked_at && now.getTime() - Date.parse(job.locked_at) <= STALE_LOCK_MS) return false;
    job.last_error = "Worker stopped before finishing; recovered by the queue.";
    if (job.attempts >= job.max_attempts) {
      transition(job, "failed", job.last_error, now);
      job.locked_at = null;
      return false;
    }
  } else if (job.status !== "queued" && job.status !== "retrying") {
    return false;
  }
  job.attempts += 1;
  job.locked_at = now.toISOString();
  transition(job, "processing", `Attempt ${job.attempts} of ${job.max_attempts}`, now);
  return true;
}

export function applyOutcome(job: AiJob, outcome: JobOutcome, now: Date = new Date()): void {
  job.locked_at = null;
  if (outcome.kind === "completed") {
    job.last_error = null;
    job.completed_at = now.toISOString();
    transition(job, "completed", outcome.note ?? null, now);
    return;
  }
  job.last_error = outcome.error.slice(0, 500);
  if (outcome.kind === "retry" && job.attempts < job.max_attempts) {
    const wait = backoffMs(job.attempts);
    job.next_run_at = new Date(now.getTime() + wait).toISOString();
    transition(job, "retrying", `${job.last_error} Next attempt in ${Math.round(wait / 1000)}s.`, now);
    return;
  }
  transition(job, "failed", job.last_error, now);
}

/** Administrator-initiated retry of a failed job. Attempts restart from zero; history is kept. */
export function retryFailedJob(job: AiJob, actor: string, now: Date = new Date()): boolean {
  if (job.status !== "failed") return false;
  job.attempts = 0;
  job.next_run_at = now.toISOString();
  job.locked_at = null;
  transition(job, "queued", `Manual retry by ${actor}`, now);
  return true;
}

export function pruneJobs(host: JobQueueHost): void {
  let completed = 0;
  host.aiJobs = host.aiJobs.filter((j) => j.status !== "completed" || ++completed <= MAX_COMPLETED_JOBS);
}

export interface DrainResult {
  claimed: number;
  completed: number;
  retrying: number;
  failed: number;
}

/**
 * Run due jobs one at a time. `persist` is called after claiming (so other workers see the
 * lock) and after each job finishes, which keeps the stored state accurate even if this
 * worker is killed between jobs.
 */
export async function drainJobs(
  host: JobQueueHost,
  runner: JobRunner,
  persist: () => Promise<void>,
  opts: { limit?: number; now?: () => Date; onlyIds?: number[] } = {}
): Promise<DrainResult> {
  const clock = opts.now ?? (() => new Date());
  const result: DrainResult = { claimed: 0, completed: 0, retrying: 0, failed: 0 };
  let candidates = dueJobs(host, clock(), opts.limit ?? 5);
  if (opts.onlyIds) candidates = candidates.filter((j) => opts.onlyIds!.includes(j.id));
  const claimed = candidates.filter((j) => claimJob(j, clock()));
  if (claimed.length === 0) return result;
  result.claimed = claimed.length;
  await persist();
  for (const job of claimed) {
    let outcome: JobOutcome;
    try {
      outcome = await runner(job);
    } catch (e) {
      outcome = { kind: "retry", error: e instanceof Error ? e.message : String(e) };
    }
    applyOutcome(job, outcome, clock());
    if (job.status === "completed") result.completed++;
    else if (job.status === "retrying") result.retrying++;
    else if (job.status === "failed") result.failed++;
    pruneJobs(host);
    await persist();
  }
  return result;
}

export function jobCounts(host: JobQueueHost): Record<AiJobStatus, number> {
  const counts: Record<AiJobStatus, number> = { queued: 0, processing: 0, retrying: 0, completed: 0, failed: 0 };
  for (const j of host.aiJobs) counts[j.status]++;
  return counts;
}
