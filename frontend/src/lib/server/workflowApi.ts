import crypto from "crypto";
import type { NextRequest, NextResponse } from "next/server";
import { drainIncidentJobs, recoverStalePendingIncidents } from "./incidentJobs";
import { applyAdminReview, correctIncidentLocation, type ReviewAction, type ReviewInput } from "./incidentWorkflow";
import { jobCounts, retryFailedJob } from "./jobs";
import { noStoreJson } from "./responseCache";
import { addAudit, type Store, type StoredUser } from "./store";

function err(status: number, detail: string): NextResponse {
  return noStoreJson({ detail }, { status });
}

async function body<T>(req: NextRequest): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

/** Constant-time check of `Authorization: Bearer <CRON_SECRET>`. Disabled when unset. */
export function cronAuthorized(header: string | null, secret = process.env.CRON_SECRET): boolean {
  const expected = secret?.trim();
  if (!expected || expected.length < 16 || !header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice(7).trim());
  const want = Buffer.from(expected);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

const REVIEW_ACTIONS = new Set<ReviewAction>(["approve", "reject", "request_info", "correct"]);

/**
 * Job queue and human review endpoints:
 *   POST jobs/run                              scheduler entry point (Bearer CRON_SECRET)
 *   GET  admin/ai/jobs                         job list and counts
 *   POST admin/ai/jobs/run                     drain due jobs now
 *   POST admin/ai/jobs/{id}/retry              retry a failed job
 *   POST admin/incidents/{id}/review           approve | reject | request_info | correct
 *   POST incidents/{id}/location               reporter or admin sets/corrects coordinates
 */
export async function handleWorkflowRoutes(params: {
  req: NextRequest;
  segs: string[];
  method: string;
  store: Store;
  requireAdmin: () => StoredUser | NextResponse;
  requireUser: () => StoredUser | NextResponse;
  incidentTypes: Set<string>;
  incidentSeverities: Set<string>;
}): Promise<NextResponse | null> {
  const { req, segs, method, store } = params;
  const route = segs.join("/");

  if (route === "jobs/run" && (method === "POST" || method === "GET")) {
    if (!cronAuthorized(req.headers.get("authorization"))) return err(401, "Unauthorized");
    const processed = await recoverStalePendingIncidents(store, 5);
    return noStoreJson({ processed, counts: jobCounts(store) });
  }

  if (route === "admin/ai/jobs" && method === "GET") {
    const admin = params.requireAdmin();
    if ("headers" in admin) return admin;
    const status = req.nextUrl.searchParams.get("status");
    const rows = store.aiJobs.filter((j) => !status || j.status === status).slice(0, 200);
    return noStoreJson({ counts: jobCounts(store), jobs: rows });
  }

  if (route === "admin/ai/jobs/run" && method === "POST") {
    const admin = params.requireAdmin();
    if ("headers" in admin) return admin;
    const result = await drainIncidentJobs(store, { limit: 5 });
    addAudit(store, admin.id, "ai_jobs_run", "ai_job", null, { ...result });
    return noStoreJson({ ...result, counts: jobCounts(store) });
  }

  if (segs[0] === "admin" && segs[1] === "ai" && segs[2] === "jobs" && segs.length === 5 && segs[4] === "retry" && method === "POST") {
    const admin = params.requireAdmin();
    if ("headers" in admin) return admin;
    const job = store.aiJobs.find((j) => j.id === Number(segs[3]));
    if (!job) return err(404, "Job not found");
    if (!retryFailedJob(job, admin.full_name || admin.email)) return err(409, `Only failed jobs can be retried (this one is ${job.status}).`);
    addAudit(store, admin.id, "ai_job_retry", "ai_job", job.id, { incident_code: job.incident_code });
    const result = await drainIncidentJobs(store, { onlyIds: [job.id], limit: 5 });
    return noStoreJson({ job, result });
  }

  if (segs[0] === "admin" && segs[1] === "incidents" && segs.length === 4 && segs[3] === "review" && method === "POST") {
    const admin = params.requireAdmin();
    if ("headers" in admin) return admin;
    const inc = store.incidents.find((i) => i.id === Number(segs[2]));
    if (!inc) return err(404, "Report not found");
    const input = await body<ReviewInput>(req);
    if (!input || !REVIEW_ACTIONS.has(input.action)) return err(422, "action must be approve, reject, request_info or correct");
    const result = await applyAdminReview(store, inc, admin, input, params.incidentTypes, params.incidentSeverities);
    if (!result.ok) return err(result.status, result.error);
    return noStoreJson({ message: result.message, incident_id: inc.id, code: inc.code });
  }

  if (segs[0] === "incidents" && segs.length === 3 && segs[2] === "location" && method === "POST") {
    const user = params.requireUser();
    if ("headers" in user) return user;
    const inc = store.incidents.find((i) => i.id === Number(segs[1]));
    if (!inc || (inc.user_id !== user.id && user.role !== "admin")) return err(404, "Report not found");
    if (inc.status === "resolved" || inc.status === "rejected") return err(409, "This report is closed.");
    const input = await body<{ latitude?: number; longitude?: number; source?: string }>(req);
    if (!input || typeof input.latitude !== "number" || typeof input.longitude !== "number") {
      return err(422, "latitude and longitude are required");
    }
    const source = user.role === "admin" ? "corrected" : input.source === "gps" ? "gps" : "map_pin";
    const result = correctIncidentLocation(store, inc, { id: user.id, role: user.role }, input.latitude, input.longitude, source);
    if (!result.ok) return err(result.status, result.error);
    return noStoreJson({ message: result.message, district_name: inc.district_name, location_status: inc.location_status });
  }

  return null;
}
