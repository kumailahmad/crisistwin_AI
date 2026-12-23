import { InvalidModelOutputError, ProviderHttpError, redactSecrets } from "./errors";
import type { AudioMimeType } from "./types";

export interface Transcription {
  text: string;
  /** 0 to 1, from the model's own per-segment log probabilities; null when it returned none. */
  confidence: number | null;
  noSpeechProbability: number | null;
  model: string;
}

const EXTENSION: Record<AudioMimeType, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
};

interface Segment {
  start?: number;
  end?: number;
  avg_logprob?: number;
  no_speech_prob?: number;
}

/** Average weighted by segment length, so a short noisy tail does not decide the score. */
function weighted(segments: Segment[], pick: (s: Segment) => number | undefined): number | null {
  let sum = 0;
  let weight = 0;
  for (const s of segments) {
    const v = pick(s);
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const w = Math.max(0.1, (s.end ?? 0) - (s.start ?? 0));
    sum += v * w;
    weight += w;
  }
  return weight > 0 ? sum / weight : null;
}

/** OpenAI-style `/audio/transcriptions` call, used with Groq's hosted Whisper. */
export async function transcribeAudio(input: {
  audio: Buffer;
  mimeType: AudioMimeType;
  /** ISO 639-1 code. */
  language: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}): Promise<Transcription> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(input.audio)], { type: input.mimeType }), `report.${EXTENSION[input.mimeType]}`);
  form.append("model", input.model);
  form.append("language", input.language);
  form.append("temperature", "0");
  form.append("response_format", "verbose_json");

  let res: Response;
  try {
    res = await (input.fetchImpl ?? fetch)(`${input.baseUrl.replace(/\/$/, "")}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${input.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(input.timeoutMs),
    });
  } catch (err) {
    throw new ProviderHttpError(redactSecrets(err instanceof Error ? err.message : "Network error"), null, true);
  }
  if (!res.ok) {
    const detail = redactSecrets((await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200));
    throw new ProviderHttpError(`HTTP ${res.status}${detail ? `: ${detail}` : ""}`, res.status, res.status === 429 || res.status >= 500);
  }
  const data = (await res.json()) as { text?: string; segments?: Segment[] };
  if (typeof data.text !== "string") throw new InvalidModelOutputError("Transcription response has no text");
  const segments = data.segments ?? [];
  const logprob = weighted(segments, (s) => s.avg_logprob);
  return {
    text: data.text.trim(),
    confidence: logprob === null ? null : Math.round(Math.min(1, Math.exp(logprob)) * 100) / 100,
    noSpeechProbability: weighted(segments, (s) => s.no_speech_prob),
    model: input.model,
  };
}
