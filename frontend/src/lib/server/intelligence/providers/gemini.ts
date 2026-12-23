import { InvalidModelOutputError, ProviderHttpError } from "../errors";
import { postJson, readSseData } from "../http";
import type { AiMessage, GenerateRequest, ProviderAdapter, ProviderCallOptions, TokenUsage } from "../types";

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

/** Adapter for the Google Gemini `generateContent` REST API. */
export class GeminiAdapter implements ProviderAdapter {
  readonly id = "gemini" as const;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly fetchImpl?: typeof fetch
  ) {}

  private buildBody(req: GenerateRequest) {
    return {
      ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
      generationConfig: {
        temperature: req.temperature ?? 0.2,
        maxOutputTokens: req.maxOutputTokens ?? 800,
        ...(req.json ? { responseMimeType: "application/json" } : {}),
      },
      contents: req.messages.map(toGeminiContent),
    };
  }

  private post(req: GenerateRequest, opts: ProviderCallOptions, stream: boolean) {
    const base = this.baseUrl.replace(/\/$/, "");
    const model = encodeURIComponent(opts.model);
    const url = stream
      ? `${base}/models/${model}:streamGenerateContent?alt=sse`
      : `${base}/models/${model}:generateContent`;
    return postJson({
      url,
      headers: { "x-goog-api-key": this.apiKey },
      body: this.buildBody(req),
      timeoutMs: opts.timeoutMs,
      maxRetries: opts.maxRetries,
      signal: opts.signal,
      fetchImpl: this.fetchImpl,
    });
  }

  async generate(req: GenerateRequest, opts: ProviderCallOptions) {
    const res = await this.post(req, opts, false);
    const data = (await res.json()) as GeminiResponse;
    const text = extractText(data).trim();
    if (!text) {
      const reason = data.promptFeedback?.blockReason ?? data.candidates?.[0]?.finishReason;
      throw new InvalidModelOutputError(`Empty response${reason ? ` (${reason})` : ""}`);
    }
    const usage: TokenUsage = {
      inputTokens: data.usageMetadata?.promptTokenCount ?? null,
      outputTokens: data.usageMetadata?.candidatesTokenCount ?? null,
    };
    return { text, provider: this.id, model: opts.model, usage };
  }

  async stream(req: GenerateRequest, opts: ProviderCallOptions) {
    const res = await this.post(req, opts, true);
    if (!res.body) throw new ProviderHttpError("Streaming body missing", res.status, true);
    const body = res.body;
    async function* deltas() {
      for await (const payload of readSseData(body)) {
        try {
          const text = extractText(JSON.parse(payload) as GeminiResponse);
          if (text) yield text;
        } catch {
          /* ignore malformed chunk */
        }
      }
    }
    return { stream: deltas(), model: opts.model };
  }
}

function extractText(data: GeminiResponse): string {
  return (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
}

/** Phones label AAC-in-MP4 recordings "audio/mp4"; Gemini documents the same data as "audio/m4a". */
function geminiAudioMime(mime: string): string {
  return mime === "audio/mp4" ? "audio/m4a" : mime;
}

function toGeminiContent(m: AiMessage) {
  const role = m.role === "assistant" ? "model" : "user";
  if (typeof m.content === "string") return { role, parts: [{ text: m.content }] };
  return {
    role,
    parts: m.content.map((part) =>
      part.type === "text"
        ? { text: part.text }
        : { inline_data: { mime_type: part.type === "audio" ? geminiAudioMime(part.mimeType) : part.mimeType, data: part.base64 } }
    ),
  };
}
