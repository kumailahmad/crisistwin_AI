import { API_URL } from "@/lib/config";
import { getToken, setToken } from "@/lib/auth/token";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function detail(body: unknown, fallback: string): string {
  const d = (body as { detail?: unknown })?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) {
    return d.map((e: { loc?: string[]; msg?: string }) => `${(e.loc ?? []).slice(1).join(".")}: ${e.msg}`).join("; ");
  }
  return fallback;
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const token = getToken();
  const timeoutMs = init.timeoutMs ?? 20_000;
  const method = (init.method ?? "GET").toUpperCase();
  const attempt = async (): Promise<Response> => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      return await fetch(`${API_URL}${path}`, {
        ...init,
        credentials: "include",
        signal: ctl.signal,
        body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
        headers: {
          ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...init.headers,
        },
      });
    } finally {
      clearTimeout(timer);
    }
  };
  let res: Response;
  try {
    try {
      res = await attempt();
    } catch (e) {
      if (method !== "GET") throw e;
      await new Promise((r) => setTimeout(r, 600));
      res = await attempt();
    }
  } catch (e) {
    if (typeof window !== "undefined") window.dispatchEvent(new Event("ct:offline"));
    const deviceOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    const timedOut = e instanceof DOMException && e.name === "AbortError";
    throw new ApiError(
      0,
      deviceOffline
        ? "You are offline. Check your internet connection, then retry."
        : timedOut
          ? `The server took too long to answer (over ${Math.round(timeoutMs / 1000)} seconds). It may be waiting on the database. Please retry shortly.`
          : "Cannot reach the CrisisTwin server right now. Please retry shortly."
    );
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("ct:online"));
  if (res.status === 401 && !path.startsWith("/auth/login")) {
    setToken(null);
    if (typeof window !== "undefined") window.dispatchEvent(new Event("ct:unauthorized"));
  }
  if (!res.ok) {
    const fallback = res.statusText || `Request failed (${res.status})`;
    throw new ApiError(res.status, detail(await res.json().catch(() => ({})), fallback));
  }
  if (res.status === 204) return undefined as T;
  const ctype = res.headers.get("content-type") || "";
  if (ctype.includes("json")) {
    try {
      return (await res.json()) as T;
    } catch {
      throw new ApiError(res.status || 502, "Received an invalid JSON response from the server. Please try again.");
    }
  }
  if (ctype.includes("text/html")) {
    throw new ApiError(res.status || 502, "The server returned an unexpected page response. Please refresh and try again.");
  }
  return (await res.blob()) as T;
}

export const isNetworkError = (e: unknown) => e instanceof ApiError && e.status === 0;
