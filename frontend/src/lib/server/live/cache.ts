/**
 * Per-instance cache for live public feeds. Serves fresh data within the TTL, and on upstream
 * failure keeps serving the last good copy marked stale (with its real fetch time) instead of
 * inventing values. With no good copy at all, the error is passed on.
 */
export interface LiveResult<T> {
  data: T;
  fetched_at: string;
  stale: boolean;
  error: string | null;
}

interface Entry<T> {
  data: T;
  fetchedAt: number;
}

const g = globalThis as unknown as {
  __ctLiveCache?: Map<string, Entry<unknown>>;
  __ctLiveInflight?: Map<string, Promise<unknown>>;
};

const MAX_ENTRIES = 300;

export function clearLiveCache(): void {
  g.__ctLiveCache?.clear();
  g.__ctLiveInflight?.clear();
}

export async function cachedFeed<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  now: () => number = Date.now
): Promise<LiveResult<T>> {
  const cache = (g.__ctLiveCache ??= new Map());
  const inflight = (g.__ctLiveInflight ??= new Map());
  const hit = cache.get(key) as Entry<T> | undefined;
  if (hit && now() - hit.fetchedAt < ttlMs) {
    return { data: hit.data, fetched_at: new Date(hit.fetchedAt).toISOString(), stale: false, error: null };
  }
  let p = inflight.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load();
    inflight.set(key, p);
  }
  try {
    const data = await p;
    const fetchedAt = now();
    cache.delete(key);
    cache.set(key, { data, fetchedAt });
    // Per-location keys could grow without bound; drop the oldest entries (Map keeps insertion order).
    while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
    return { data, fetched_at: new Date(fetchedAt).toISOString(), stale: false, error: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (hit) {
      return { data: hit.data, fetched_at: new Date(hit.fetchedAt).toISOString(), stale: true, error: message };
    }
    throw e;
  } finally {
    inflight.delete(key);
  }
}

export async function fetchJson(url: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctl.signal, headers: { Accept: "application/json", "User-Agent": "CrisisTwinAI/1.0" } });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
