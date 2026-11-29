const mediaB64Cache = new WeakMap<Buffer, string>();

/**
 * Memoize Base64 encoding per immutable Buffer reference so repeated store saves
 * do not re-encode previously uploaded media blobs on unrelated mutations.
 */
export function encodeMediaBufferCached(buf: Buffer): string {
  const cached = mediaB64Cache.get(buf);
  if (cached !== undefined) return cached;
  const encoded = buf.toString("base64");
  mediaB64Cache.set(buf, encoded);
  return encoded;
}

/** Build an O(1) lookup map from district ID to district name. */
export function buildDistrictNameMap(districts: readonly { id: number; name: string }[]): Map<number, string> {
  const map = new Map<number, string>();
  for (const d of districts) {
    map.set(d.id, d.name);
  }
  return map;
}

/** Compute an O(N) set of incident IDs that currently have an active (non-rejected) assignment. */
export function activeAssignedIncidentIdSet(
  assignments: readonly { incident_id: number; status: string }[]
): Set<number> {
  const ids = new Set<number>();
  for (const a of assignments) {
    if (a.status !== "rejected") ids.add(a.incident_id);
  }
  return ids;
}

/** Deterministically slice a client-side list for incremental "Show more" pagination. */
export function slicePage<T>(
  items: readonly T[],
  visibleCount: number
): { visible: T[]; remaining: number; hasMore: boolean } {
  const limit = Math.max(0, Math.floor(visibleCount));
  const visible = items.slice(0, limit);
  const remaining = Math.max(0, items.length - visible.length);
  return { visible, remaining, hasMore: remaining > 0 };
}
