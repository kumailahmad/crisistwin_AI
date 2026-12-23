import { InvalidModelOutputError, ProviderHttpError } from "../errors";
import { postJson, readSseData } from "../http";
import type {
  AiMessage,
  GenerateRequest,
  ProviderAdapter,
  ProviderCallOptions,
  ProviderId,
  TokenUsage,
} from "../types";

/**
 * Adapter for OpenAI-compatible chat completion APIs. Groq uses this, and so can any other
 * provider exposing `/chat/completions` (configured as `openai_compatible`).
 */
export class OpenAiCompatibleAdapter implements ProviderAdapter {
  constructor(
    readonly id: ProviderId,
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly fetchImpl?: typeof fetch
  ) {}

  private buildBody(req: GenerateRequest, model: string, stream: boolean, plain = false) {
    const messages: Record<string, unknown>[] = [];
    if (req.system) messages.push({ role: "system", content: req.system });
    for (const m of req.messages) messages.push(toChatMessage(m));
    const wanted = req.maxOutputTokens ?? 800;
    const reasoning = isReasoningModel(model);
    return {
      model,
      messages,
      temperature: req.temperature ?? 0.2,
      // Reasoning models spend completion tokens on hidden reasoning first. With a small budget
      // they ran out before writing any answer (empty reply, finish_reason=length), which is why
      // the assistant "did not answer". Give them room for both and keep reasoning short.
      max_tokens: reasoning ? wanted + REASONING_TOKEN_HEADROOM : wanted,
      ...(!plain && reasoning && this.id === "groq" && /gpt-oss/i.test(model)
        ? { reasoning_effort: "low", include_reasoning: false }
        : {}),
      ...(req.json ? { response_format: { type: "json_object" } } : {}),
      ...(stream ? { stream: true } : {}),
    };
  }

  private send(req: GenerateRequest, opts: ProviderCallOptions, stream: boolean, plain: boolean) {
    return postJson({
      url: `${this.baseUrl.replace(/\/$/, "")}/chat/completions`,
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: this.buildBody(req, opts.model, stream, plain),
      timeoutMs: opts.timeoutMs,
      maxRetries: opts.maxRetries,
      signal: opts.signal,
      fetchImpl: this.fetchImpl,
    });
  }

  private async post(req: GenerateRequest, opts: ProviderCallOptions, stream: boolean) {
    const sub = modelSubstitutes.get(`${this.id}|${opts.model}`);
    if (sub && Date.now() - sub.at < MODEL_LIST_TTL_MS) opts.model = sub.model;
    try {
      return await this.postOnce(req, opts, stream);
    } catch (e) {
      // The configured model was retired or is not enabled for this key: pick one the provider
      // lists as active right now and try once more. Never invents a model name.
      // Text only: a vision request must not silently switch to a model that cannot see images.
      const hasImages = req.messages.some((m) => typeof m.content !== "string");
      if (e instanceof ProviderHttpError && isModelMissing(e) && !hasImages) {
        const alt = await this.availableTextModel(opts, opts.model);
        if (alt) {
          console.warn(`[ai] model "${opts.model}" is not available on ${this.id}; using "${alt}" from the provider's model list`);
          modelSubstitutes.set(`${this.id}|${opts.model}`, { at: Date.now(), model: alt });
          opts.model = alt;
          return this.postOnce(req, opts, stream);
        }
      }
      throw e;
    }
  }

  private async postOnce(req: GenerateRequest, opts: ProviderCallOptions, stream: boolean) {
    try {
      return await this.send(req, opts, stream, false);
    } catch (e) {
      // If a provider refuses the optional reasoning settings, ask again without them.
      if (e instanceof ProviderHttpError && e.status === 400 && /reason/i.test(e.message)) {
        return this.send(req, opts, stream, true);
      }
      throw e;
    }
  }

  /** First active chat model from the provider's own /models list, in a sensible preference order. */
  private async availableTextModel(opts: ProviderCallOptions, failed: string): Promise<string | null> {
    const key = `${this.id}|${this.baseUrl}`;
    const cached = modelListCache.get(key);
    let ids: string[] | null = cached && Date.now() - cached.at < MODEL_LIST_TTL_MS ? cached.ids : null;
    if (!ids) {
      try {
        const doFetch = this.fetchImpl ?? fetch;
        const res = await doFetch(`${this.baseUrl.replace(/\/$/, "")}/models`, {
          headers: { Authorization: `Bearer ${this.apiKey}` },
          signal: AbortSignal.timeout(Math.min(opts.timeoutMs, 8000)),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { data?: { id?: string; active?: boolean }[] };
        ids = (data.data ?? []).filter((m) => m.id && m.active !== false).map((m) => m.id as string);
        modelListCache.set(key, { at: Date.now(), ids });
      } catch {
        return null;
      }
    }
    return pickTextModel(ids, failed);
  }

  async generate(req: GenerateRequest, opts: ProviderCallOptions) {
    const res = await this.post(req, opts, false);
    const data = (await res.json()) as {
      model?: string;
      choices?: { message?: { content?: string | null }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = data.choices?.[0]?.message?.content?.trim() ?? "";
    if (!text) {
      const reason = data.choices?.[0]?.finish_reason;
      throw new InvalidModelOutputError(
        reason === "length"
          ? `Empty response: the model used its whole token budget before answering (finish_reason=length, model=${opts.model})`
          : `Empty response${reason ? ` (finish_reason=${reason})` : ""}`
      );
    }
    const usage: TokenUsage = {
      inputTokens: data.usage?.prompt_tokens ?? null,
      outputTokens: data.usage?.completion_tokens ?? null,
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
          const j = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[] };
          const delta = j.choices?.[0]?.delta?.content;
          if (delta) yield delta;
        } catch {
          /* ignore keep-alive or malformed chunks */
        }
      }
    }
    return { stream: deltas(), model: opts.model };
  }
}

const MODEL_LIST_TTL_MS = 60 * 60_000;
const modelListCache = new Map<string, { at: number; ids: string[] }>();
const modelSubstitutes = new Map<string, { at: number; model: string }>();

/** 404 / model_not_found / decommissioned: the model name itself is the problem. */
export function isModelMissing(e: ProviderHttpError): boolean {
  if (e.status === 404) return true;
  return (e.status === 400 || e.status === 403) && /model_not_found|model_decommissioned|decommissioned|does not exist|not found|no longer supported/i.test(e.message);
}

/** Preferred general chat models first, then any other chat model; skips audio, guard and embedding models. */
export function pickTextModel(ids: string[], failed: string): string | null {
  const usable = ids.filter((id) => id !== failed && !/whisper|tts|playai|orpheus|guard|safeguard|embed|compound|distil/i.test(id));
  const prefs = [/^openai\/gpt-oss-120b$/i, /^openai\/gpt-oss-20b$/i, /qwen/i, /llama/i, /gemma|mistral|kimi|deepseek/i];
  for (const re of prefs) {
    const hit = usable.find((id) => re.test(id));
    if (hit) return hit;
  }
  return usable[0] ?? null;
}

/** Extra completion tokens for models that reason before answering. */
export const REASONING_TOKEN_HEADROOM = 1536;

/** Models that produce hidden reasoning tokens before the visible answer. */
export function isReasoningModel(model: string): boolean {
  return /gpt-oss|deepseek-r1|qwen3|qwq|\bo[134](-|$)|magistral|reason/i.test(model);
}

function toChatMessage(m: AiMessage): Record<string, unknown> {
  if (typeof m.content === "string") return { role: m.role, content: m.content };
  return {
    role: m.role,
    content: m.content.map((part) => {
      if (part.type === "text") return { type: "text", text: part.text };
      if (part.type === "audio") throw new ProviderHttpError("This provider does not accept recordings", null, false);
      return { type: "image_url", image_url: { url: `data:${part.mimeType};base64,${part.base64}` } };
    }),
  };
}
