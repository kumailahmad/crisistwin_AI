import { ProviderHttpError, redactSecrets } from "./errors";

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

export interface PostJsonOptions {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  timeoutMs: number;
  maxRetries: number;
  signal?: AbortSignal;
  /** Injected in tests to avoid real waits. */
  sleep?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Exponential backoff with full jitter, honouring Retry-After when the provider sends it. */
export function backoffDelayMs(attempt: number, retryAfterHeader: string | null): number {
  const retryAfterSec = Number(retryAfterHeader);
  if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) return Math.min(retryAfterSec * 1000, 8_000);
  const cap = Math.min(400 * 2 ** attempt, 4_000);
  return Math.round(cap / 2 + Math.random() * (cap / 2));
}

async function readErrorDetail(res: Response): Promise<string> {
  try {
    const text = (await res.text()).slice(0, 400);
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      const msg =
        typeof parsed.error === "string" ? parsed.error : parsed.error?.message ?? parsed.message ?? "";
      if (msg.trim()) return redactSecrets(msg.trim().slice(0, 200));
    } catch {
      /* body was not JSON */
    }
    return redactSecrets(text.replace(/\s+/g, " ").trim().slice(0, 160));
  } catch {
    return "";
  }
}

/**
 * POST JSON with a per-attempt timeout. Retries only transient failures (network errors,
 * timeouts, 408/429/5xx). Client errors such as 400/401/404 fail immediately.
 */
export async function postJson(opts: PostJsonOptions): Promise<Response> {
  const sleep = opts.sleep ?? defaultSleep;
  const doFetch = opts.fetchImpl ?? fetch;
  const payload = JSON.stringify(opts.body);
  let lastError: ProviderHttpError | null = null;

  for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
    if (opts.signal?.aborted) throw new ProviderHttpError("Request cancelled", null, false);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    const onOuterAbort = () => controller.abort();
    opts.signal?.addEventListener("abort", onOuterAbort, { once: true });

    let retryAfter: string | null = null;
    try {
      const res = await doFetch(opts.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...opts.headers },
        body: payload,
        signal: controller.signal,
      });
      if (res.ok) return res;
      retryAfter = res.headers.get("retry-after");
      const detail = await readErrorDetail(res);
      lastError = new ProviderHttpError(
        detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`,
        res.status,
        RETRYABLE_STATUS.has(res.status)
      );
    } catch (err) {
      if (err instanceof ProviderHttpError) throw err;
      const timedOut = controller.signal.aborted && !opts.signal?.aborted;
      lastError = new ProviderHttpError(
        timedOut ? `Timed out after ${opts.timeoutMs} ms` : redactSecrets(err instanceof Error ? err.message : "Network error"),
        null,
        !opts.signal?.aborted
      );
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onOuterAbort);
    }

    if (!lastError.retryable || attempt === opts.maxRetries) throw lastError;
    await sleep(backoffDelayMs(attempt, retryAfter));
  }
  throw lastError ?? new ProviderHttpError("Request failed", null, false);
}

/** Parse a Server-Sent Events body into the JSON payloads of its `data:` lines. */
export async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const payload = dataPayload(line);
        if (payload) yield payload;
      }
    }
    const tail = dataPayload(buffer);
    if (tail) yield tail;
  } finally {
    reader.releaseLock();
  }
}

function dataPayload(rawLine: string): string | null {
  const line = rawLine.trim();
  if (!line.startsWith("data:")) return null;
  const payload = line.slice(5).trim();
  return payload && payload !== "[DONE]" ? payload : null;
}
