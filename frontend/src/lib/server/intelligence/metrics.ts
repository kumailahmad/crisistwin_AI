import type { AiPurpose, ProviderId } from "./types";

export interface AiCallRecord {
  at: string;
  purpose: AiPurpose;
  provider: ProviderId;
  model: string;
  ok: boolean;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  error: string | null;
}

export interface ProviderModelStats {
  provider: ProviderId;
  model: string;
  calls: number;
  failures: number;
  failure_rate: number;
  p50_latency_ms: number | null;
  p95_latency_ms: number | null;
  input_tokens: number;
  output_tokens: number;
  last_error: string | null;
  last_call_at: string | null;
}

const MAX_RECORDS = 500;

/**
 * Bounded in-process record of AI calls for the Control Center and for structured logs.
 * Counts are per server instance; persistent usage history is written by the caller where
 * needed (see the AI log tables).
 */
export class AiMetrics {
  private records: AiCallRecord[] = [];

  record(entry: AiCallRecord): void {
    this.records.push(entry);
    if (this.records.length > MAX_RECORDS) this.records.splice(0, this.records.length - MAX_RECORDS);
    logAiCall(entry);
  }

  recent(limit = 50): AiCallRecord[] {
    return this.records.slice(-limit).reverse();
  }

  summary(): ProviderModelStats[] {
    const groups = new Map<string, AiCallRecord[]>();
    for (const r of this.records) {
      const key = `${r.provider}\u0000${r.model}`;
      const list = groups.get(key) ?? [];
      list.push(r);
      groups.set(key, list);
    }
    return Array.from(groups.values()).map((list) => {
      const latencies = list.filter((r) => r.ok).map((r) => r.latencyMs).sort((a, b) => a - b);
      const failures = list.filter((r) => !r.ok);
      const last = list[list.length - 1];
      return {
        provider: last.provider,
        model: last.model,
        calls: list.length,
        failures: failures.length,
        failure_rate: Math.round((failures.length / list.length) * 1000) / 1000,
        p50_latency_ms: percentile(latencies, 0.5),
        p95_latency_ms: percentile(latencies, 0.95),
        input_tokens: list.reduce((s, r) => s + (r.inputTokens ?? 0), 0),
        output_tokens: list.reduce((s, r) => s + (r.outputTokens ?? 0), 0),
        last_error: failures.length ? failures[failures.length - 1].error : null,
        last_call_at: last.at,
      };
    });
  }

  reset(): void {
    this.records = [];
  }
}

export function percentile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

function logAiCall(entry: AiCallRecord): void {
  if (process.env.AI_LOG_CALLS === "false") return;
  const line = JSON.stringify({ event: "ai_call", ...entry });
  if (entry.ok) console.info(line);
  else console.warn(line);
}

export const aiMetrics = new AiMetrics();
