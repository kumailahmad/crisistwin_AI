import type { Store, StoredBoundary, StoredIncident } from "./store";
import type { SyncScope } from "./supabaseDb";

function mergeByIdNewestFirst<T extends { id: number }>(remote: T[], local: T[], limit?: number): T[] {
  const byId = new Map<number, T>();
  for (const item of remote) byId.set(item.id, item);
  for (const item of local) byId.set(item.id, item);
  const merged = Array.from(byId.values()).sort((a, b) => b.id - a.id);
  return limit && merged.length > limit ? merged.slice(0, limit) : merged;
}

/** A job is only ever advanced, so the copy with the longer history is the newer one. */
function mergeJobs(remote: Store["aiJobs"], local: Store["aiJobs"]): Store["aiJobs"] {
  const byId = new Map<number, Store["aiJobs"][number]>();
  for (const j of remote) byId.set(j.id, j);
  for (const j of local) {
    const prev = byId.get(j.id);
    if (!prev || j.history.length >= prev.history.length) byId.set(j.id, j);
  }
  return Array.from(byId.values()).sort((a, b) => b.id - a.id);
}

function mergeIncidents(remote: StoredIncident[], local: StoredIncident[]): StoredIncident[] {
  const byId = new Map<number, StoredIncident>();
  for (const inc of remote) byId.set(inc.id, inc);
  for (const inc of local) {
    const prev = byId.get(inc.id);
    if (!prev) {
      byId.set(inc.id, inc);
      continue;
    }
    const prevHist = prev.history?.length ?? 0;
    const nextHist = inc.history?.length ?? 0;
    if (nextHist >= prevHist) {
      byId.set(inc.id, inc);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.id - a.id);
}

export function shouldAbortOverwriteEmptyFallback(params: {
  dbConfigured: boolean;
  localFromDb: boolean;
  remoteExists: boolean;
  remoteHasUserData: boolean;
  allowInitialSeed?: boolean;
}): boolean {
  if (!params.dbConfigured || params.allowInitialSeed) return false;
  if (!params.localFromDb && params.remoteExists && params.remoteHasUserData) {
    return true;
  }
  return false;
}

export function hasSubstantialUserData(store: Pick<Store, "users" | "assessments" | "simulations" | "incidents" | "resources" | "alerts" | "departments">): boolean {
  return (
    store.users.length > 1 ||
    store.assessments.length > 0 ||
    store.simulations.length > 0 ||
    store.incidents.length > 0 ||
    store.resources.length > 0 ||
    store.alerts.length > 0 ||
    store.departments.length > 0
  );
}

/**
 * Merges concurrent serverless instance mutations onto the latest remote Store snapshot
 * so stale in-memory caches on one instance never overwrite records created on another.
 */
export function mergeStoreStates(
  remote: Store,
  local: Store,
  scopes: SyncScope[] = []
): Store {
  const dirty = new Set<SyncScope>(scopes);
  const mergeAll = dirty.size === 0;

  const maxNextId = { ...remote.nextId };
  for (const key of Object.keys(local.nextId) as (keyof Store["nextId"])[]) {
    maxNextId[key] = Math.max(remote.nextId[key] ?? 1, local.nextId[key] ?? 1);
  }

  const pickList = <T>(scope: SyncScope, remoteArr: T[], localArr: T[]): T[] =>
    mergeAll || dirty.has(scope) ? localArr : remoteArr;

  const boundaries = new Map<number, StoredBoundary>(
    mergeAll || dirty.has("districts") ? local.boundaries.entries() : remote.boundaries.entries()
  );

  return {
    users:
      mergeAll || dirty.has("users")
        ? mergeByIdNewestFirst(remote.users, local.users).sort((a, b) => a.id - b.id)
        : remote.users,
    districts: pickList("districts", remote.districts, local.districts),
    boundaries,
    assessments:
      mergeAll || dirty.has("assessments")
        ? mergeByIdNewestFirst(remote.assessments, local.assessments)
        : remote.assessments,
    simulations:
      mergeAll || dirty.has("simulations")
        ? mergeByIdNewestFirst(remote.simulations, local.simulations)
        : remote.simulations,
    resources: pickList("resources", remote.resources, local.resources),
    datasets: pickList("datasets", remote.datasets, local.datasets),
    incidents:
      mergeAll || dirty.has("incidents")
        ? mergeIncidents(remote.incidents, local.incidents)
        : remote.incidents,
    alerts: pickList("alerts", remote.alerts, local.alerts),
    notifications:
      mergeAll || dirty.has("notifications")
        ? mergeByIdNewestFirst(remote.notifications, local.notifications, 2000)
        : remote.notifications,
    aiLogs:
      mergeAll || dirty.has("aiLogs")
        ? mergeByIdNewestFirst(remote.aiLogs, local.aiLogs, 500)
        : remote.aiLogs,
    aiConfig: mergeAll || dirty.has("agent") || dirty.has("settings") ? local.aiConfig : remote.aiConfig,
    settings: mergeAll || dirty.has("settings") ? local.settings : remote.settings,
    auditLogs:
      mergeAll || dirty.has("audit")
        ? mergeByIdNewestFirst(remote.auditLogs, local.auditLogs, 500)
        : remote.auditLogs,
    departments: pickList("departments", remote.departments, local.departments),
    routingRules: pickList("routingRules", remote.routingRules, local.routingRules),
    incidentAssignments:
      mergeAll || dirty.has("assignments")
        ? mergeByIdNewestFirst(remote.incidentAssignments, local.incidentAssignments)
        : remote.incidentAssignments,
    departmentResponses:
      mergeAll || dirty.has("assignments")
        ? mergeByIdNewestFirst(remote.departmentResponses, local.departmentResponses, 1000)
        : remote.departmentResponses,
    notificationIntegrations: pickList("integrations", remote.notificationIntegrations, local.notificationIntegrations),
    notificationLogs:
      mergeAll || dirty.has("integrations")
        ? mergeByIdNewestFirst(remote.notificationLogs, local.notificationLogs, 500)
        : remote.notificationLogs,
    agentConfig: mergeAll || dirty.has("agent") ? local.agentConfig : remote.agentConfig,
    escalationRules: pickList("agent", remote.escalationRules, local.escalationRules),
    escalationLogs:
      mergeAll || dirty.has("agent")
        ? mergeByIdNewestFirst(remote.escalationLogs, local.escalationLogs, 300)
        : remote.escalationLogs,
    agentExecutionLogs:
      mergeAll || dirty.has("agent")
        ? mergeByIdNewestFirst(remote.agentExecutionLogs, local.agentExecutionLogs, 300)
        : remote.agentExecutionLogs,
    aiJobs:
      mergeAll || dirty.has("jobs")
        ? mergeJobs(remote.aiJobs ?? [], local.aiJobs ?? [])
        : remote.aiJobs ?? [],
    nextId: maxNextId,
  };
}
