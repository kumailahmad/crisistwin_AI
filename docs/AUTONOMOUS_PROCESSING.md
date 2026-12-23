# Autonomous incident processing

Every citizen report is analysed by AI without an administrator having to be online. AI only
recommends. A person, or an explicit approval rule set by an administrator, decides whether
anything is dispatched.

## Flow

1. **Submit.** The report and an `incident_analysis` job are saved in the same database write.
   If that write fails the citizen gets an error and no reference ID, so no report or job is
   ever half-saved.
2. **Run the job.** Workers pick up due jobs from three places:
   - right after the response, through Next.js `after()`;
   - on any later request to the API, at most once every 30 seconds per server instance
     (`opportunisticDrainTask`), so traffic from anyone keeps the queue moving;
   - `POST /api/v1/jobs/run` with `Authorization: Bearer $CRON_SECRET`, for an external
     scheduler. `.github/workflows/ai-jobs.yml` calls it every 10 minutes when the
     repository secrets `APP_URL` and `CRON_SECRET` are set. Vercel Hobby only allows daily
     crons, which is why the GitHub schedule is provided.
3. **Analyse.** The pipeline (`runIncidentIntelligencePipeline`) runs text and image analysis,
   location checks, evidence fusion and duplicate detection, then asks the deterministic
   routing rules for a suggested department (`routing_recommendation`).
4. **Decide.** The report is auto-assigned only if *all* of these hold; otherwise it waits in
   the review queue as **AI analyzed · unverified**:
   - "Require human verification before dispatch" is **off** (it is **on** by default for new
     installs) and "Allow auto-assignment" is on;
   - AI analysis completed with confidence at or above the threshold;
   - the location is not pending;
   - no possible duplicate and no evidence conflicts;
   - if photos were uploaded, at least one was recognised as crisis evidence;
   - a routing rule matched an active department.

   Even an auto-assigned report stays unverified until an administrator approves it.

## Voice reports

`/voice` lets people who cannot read or type report by speaking. These reports take a shorter path:

- The recording is the report. It is saved first, then analysed.
- They do not wait for an administrator. After analysis (or its failure) the report goes to the
  department chosen by the routing rules, otherwise to the department set in Department Manager >
  AI Agent, otherwise to the active PDMA / disaster management department.
- AI failure, an unknown dialect, low confidence, a possible duplicate or a missing location do not
  hold it back. It is held only if no department exists, or if nobody speaks and there is no photo.
- It stays **unverified** and is never shown publicly until someone verifies it.
- If the department has no login and no delivered notification, admins are alerted and the
  citizen's screen tells them to call 1122. Nobody is told that help has the report when it does not.
- A department can forward a report to another one. The sender stays on it as backup.

An administrator can turn direct dispatch off in Department Manager > AI Agent.

## Job states

| State | Meaning |
|---|---|
| `queued` | Saved and waiting for a worker |
| `processing` | Claimed by a worker (lock time stored) |
| `retrying` | Last attempt failed with a transient error; next attempt after backoff (30 s, 60 s, 120 s… up to 15 min) |
| `completed` | Analysis finished (or was skipped for a recorded reason, such as an already-assigned report) |
| `failed` | Attempts used up, or no AI provider is configured. Stays visible in AI Control Center → Processing queue with the error and a **Retry** button |

A `processing` job whose lock is older than 3 minutes is treated as abandoned by a stopped
worker and is picked up again; that counts as an attempt. Enqueueing is idempotent per report
while a job is active. Every transition is kept in the job's `history`.

While AI retries or after it fails, the report is already in the human review queue.

## Location

Priority: device GPS, then a map pin or search result, then the citizen's own text. If no
coordinates are given, the report is accepted with `location_status: "pending"` and
`latitude`/`longitude` set to `null`. No coordinates are invented, including district
centroids: choosing a district in the form only fills the place description. Districts named
in the report text are shown to admins as unverified mentions and never become the location.

The reporter (from My Reports) or an administrator can add or correct coordinates with
`POST /api/v1/incidents/{id}/location`. The district is then resolved by point-in-polygon on
the stored boundaries, the change is audited, and analysis is queued again.

Reverse geocoding to tehsil level is not implemented: the repository has no tehsil
boundaries, and calling a third-party geocoder needs a provider with terms that permit it.

## Administrator review

`POST /api/v1/admin/incidents/{id}/review` with `action`:

| Action | Effect |
|---|---|
| `approve` | Marks verified, then assigns the suggested department (or one the admin picks from active departments) and sends notifications through configured integrations. If nothing matches, the report is verified but **unassigned**; no contact is invented. |
| `reject` | Requires a reason, which the reporter sees. |
| `request_info` | Requires a message. Registered reporters get a notification; guests see it when they track the report. |
| `correct` | Changes type and/or severity. The admin's classification then outranks the AI suggestion and the suggested department is recalculated. |

Each action writes an audit log entry and a history entry on the report.

## Citizen tracking

Reports return `tracking`: received, AI analysis, location, verification, department. AI
completion is described as a suggestion, never as verification.

## Storage

Jobs live in the persisted store (`aiJobs`, sync scope `jobs`) and are mirrored to the
`ct_ai_jobs` table, created by `ensureSchema` with row level security enabled and no policies,
so only the server (service role / direct Postgres) can read it. `ct_incidents.latitude` and
`longitude` became nullable for location-pending reports.

## Tests

`src/lib/__tests__/workflow.test.ts` covers scenarios A–J (flood with GPS, fire without GPS,
selfie, unclear evidence, duplicates, admin offline, provider failure, retry, approve/reject,
routing and notifications) with scripted AI providers. They test the platform's handling of
model output, not the accuracy of any real model.
