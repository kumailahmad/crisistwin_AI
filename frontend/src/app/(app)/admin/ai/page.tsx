"use client";
import { useEffect, useState } from "react";
import { Activity, CircleCheck, CircleSlash, Eye, FlaskConical, Save, Type } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Notice,
  PageHeader,
  Select,
  Skeleton,
  useToast,
} from "@/components/ui";
import { fmtDate, useAsync } from "@/lib/hooks";
import { admin } from "@/lib/services";
import { AiProcessingPanel } from "@/components/admin/AiProcessingPanel";
import type { AiConfig, AiEngineProviderStatus, AiEngineTestResult, AiProviderId } from "@/lib/types";

const PROVIDER_NAME: Record<AiProviderId, string> = {
  groq: "Groq",
  gemini: "Google Gemini",
  openai_compatible: "OpenAI-compatible",
};

const PROVIDER_KEY_ENV: Record<AiProviderId, string> = {
  groq: "GROQ_API_KEY",
  gemini: "GEMINI_API_KEY",
  openai_compatible: "OPENAI_COMPAT_API_KEY",
};

function ms(v: number | null | undefined): string {
  return v == null ? "–" : `${v.toLocaleString()} ms`;
}

function ProviderCard({ p, textRank, visionRank }: { p: AiEngineProviderStatus; textRank: number; visionRank: number }) {
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-ct-text">{PROVIDER_NAME[p.id]}</p>
          <p className="mt-0.5 font-mono text-[11px] text-ct-muted">{PROVIDER_KEY_ENV[p.id]}</p>
        </div>
        {p.usable ? (
          <Badge tone="green">
            <CircleCheck className="h-3 w-3" aria-hidden /> Ready
          </Badge>
        ) : (
          <Badge tone="neutral">
            <CircleSlash className="h-3 w-3" aria-hidden /> {p.key_configured ? "Not usable" : "No key"}
          </Badge>
        )}
      </div>
      <dl className="mt-4 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <dt className="flex items-center gap-1.5 text-ct-muted">
            <Type className="h-3.5 w-3.5" aria-hidden /> Text model
          </dt>
          <dd className="truncate font-mono text-ct-text">{p.text_model ?? "not set"}</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="flex items-center gap-1.5 text-ct-muted">
            <Eye className="h-3.5 w-3.5" aria-hidden /> Vision model
          </dt>
          <dd className="truncate font-mono text-ct-text">{p.vision_model ?? "not set"}</dd>
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-ct-border pt-2">
          <dt className="text-ct-muted">Fallback position</dt>
          <dd className="text-ct-secondary">
            {textRank > 0 ? `text #${textRank}` : "text –"} · {visionRank > 0 ? `vision #${visionRank}` : "vision –"}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

export default function AdminAiPage() {
  const toast = useToast();
  const engineQ = useAsync(() => admin.aiEngine(), [], "admin-ai-engine");
  const cfgQ = useAsync(() => admin.aiConfig(), [], "admin-ai-cfg");
  const logsQ = useAsync(() => admin.aiLogs(100), [], "admin-ai-logs");

  const [enabled, setEnabled] = useState(true);
  const [pref, setPref] = useState<AiConfig["provider_preference"]>("auto");
  const [model, setModel] = useState("");
  const [rateLimit, setRateLimit] = useState("10");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<AiEngineTestResult | null>(null);

  useEffect(() => {
    if (!cfgQ.data) return;
    setEnabled(cfgQ.data.enabled);
    setPref(cfgQ.data.provider_preference);
    setModel(cfgQ.data.model);
    setRateLimit(String(cfgQ.data.rate_limit_per_minute));
  }, [cfgQ.data]);

  async function saveConfig() {
    setSaving(true);
    try {
      await admin.updateAiConfig({
        enabled,
        provider_preference: pref,
        model: model.trim(),
        rate_limit_per_minute: Number(rateLimit),
      });
      toast("ok", "AI settings saved");
      cfgQ.reload();
      engineQ.reload();
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function runTest() {
    setTesting(true);
    try {
      setTest(await admin.aiEngineTest());
      engineQ.reload();
    } catch (e) {
      toast("err", (e as Error).message);
    } finally {
      setTesting(false);
    }
  }

  if (engineQ.error) return <ErrorState message={engineQ.error} onRetry={engineQ.reload} />;
  const engine = engineQ.data;
  const settings = engine?.settings;
  const textReady = (settings?.text_targets.length ?? 0) > 0;
  const visionReady = (settings?.vision_targets.length ?? 0) > 0;
  const logs = logsQ.data?.logs ?? [];

  return (
    <>
      <PageHeader
        title="AI Control Center"
        subtitle="Providers, models, fallback order and live health of the AI used for incident analysis and the assistant."
        actions={
          <Button variant="outline" onClick={runTest} loading={testing} disabled={!textReady}>
            <FlaskConical className="h-4 w-4" aria-hidden /> Run live test
          </Button>
        }
      />

      {engineQ.loading || !settings ? (
        <Skeleton className="mb-6 h-24" />
      ) : (
        <div className="mb-6 grid gap-3 sm:grid-cols-3">
          <Card className="p-4">
            <p className="text-xs text-ct-muted">AI processing</p>
            <p className="mt-1 text-lg font-semibold text-ct-text">{settings.enabled ? "Enabled" : "Disabled"}</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-ct-muted">Text analysis and assistant</p>
            <p className={`mt-1 text-lg font-semibold ${textReady ? "text-ct-text" : "text-[#DC454D]"}`}>
              {textReady ? settings.text_targets.map((t) => PROVIDER_NAME[t.provider]).join(" → ") : "No provider configured"}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-ct-muted">Image analysis</p>
            <p className={`mt-1 text-lg font-semibold ${visionReady ? "text-ct-text" : "text-[#DC454D]"}`}>
              {visionReady ? settings.vision_targets.map((t) => PROVIDER_NAME[t.provider]).join(" → ") : "No vision model"}
            </p>
          </Card>
        </div>
      )}

      {settings && !textReady && (
        <div className="mb-6">
          <Notice>
            No AI provider is configured, so reports go straight to manual review and photos are held for an administrator.
            Set <code>GROQ_API_KEY</code> or <code>GEMINI_API_KEY</code> in the server environment and redeploy.
          </Notice>
        </div>
      )}

      {test && (
        <Card className="mb-6">
          <CardHeader title="Live test result" subtitle={`Run at ${fmtDate(test.tested_at)}`} />
          <ul className="divide-y divide-ct-border">
            {test.results.map((r) => (
              <li key={`${r.provider}-${r.model}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                <span className="text-ct-text">
                  {PROVIDER_NAME[r.provider]} <span className="font-mono text-xs text-ct-muted">{r.model}</span>
                </span>
                {r.ok ? (
                  <Badge tone="green">OK · {ms(r.latency_ms)}</Badge>
                ) : (
                  <span className="max-w-full truncate text-xs text-[#DC454D]">{r.error}</span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {settings && (
        <div className="mb-6 grid gap-4 md:grid-cols-3">
          {settings.providers.map((p) => (
            <ProviderCard
              key={p.id}
              p={p}
              textRank={settings.text_targets.findIndex((t) => t.provider === p.id) + 1}
              visionRank={settings.vision_targets.findIndex((t) => t.provider === p.id) + 1}
            />
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <Card className="h-fit">
          <CardHeader title="Settings" subtitle="Stored in the database. API keys stay in server environment variables." />
          {cfgQ.loading || !cfgQ.data ? (
            <Skeleton className="m-5 h-48" />
          ) : (
            <div className="space-y-4 p-5">
              <label className="flex items-center gap-2 text-sm text-ct-text">
                <input type="checkbox" className="accent-cyan-500" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                Enable AI processing
              </label>
              <Field label="Provider">
                <Select value={pref} onChange={(e) => setPref(e.target.value as AiConfig["provider_preference"])}>
                  <option value="auto">Automatic (server fallback order)</option>
                  <option value="groq">Groq only</option>
                  <option value="gemini">Gemini only</option>
                </Select>
              </Field>
              <Field label="Text model override" hint="Leave empty to use the server's configured model.">
                <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="Server default" />
              </Field>
              <Field label="Assistant limit (requests per minute per user)">
                <Input type="number" min={1} max={120} value={rateLimit} onChange={(e) => setRateLimit(e.target.value)} />
              </Field>
              <Button className="w-full" loading={saving} onClick={saveConfig}>
                <Save className="h-4 w-4" aria-hidden /> Save settings
              </Button>
              <p className="text-xs text-ct-muted">
                Classification confidence threshold, vision checks and auto-assignment are set under Department &amp; Agent
                Manager → Agent settings.
              </p>
            </div>
          )}
        </Card>

        <div className="min-w-0 space-y-6">
          <AiProcessingPanel />
          <Card>
            <CardHeader title="Model performance" subtitle={engine?.note} />
            {!engine?.metrics.length ? (
              <EmptyState icon={<Activity className="h-5 w-5" />} title="No AI calls yet" text="Statistics appear after the first analysis or assistant request." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-ct-muted">
                    <tr>
                      <th className="px-5 py-2.5 font-medium">Provider / model</th>
                      <th className="font-medium">Calls</th>
                      <th className="font-medium">Failure rate</th>
                      <th className="font-medium">p50</th>
                      <th className="font-medium">p95</th>
                      <th className="pr-5 font-medium">Tokens in / out</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ct-border">
                    {engine.metrics.map((m) => (
                      <tr key={`${m.provider}-${m.model}`} className="text-ct-secondary">
                        <td className="px-5 py-2.5">
                          <span className="text-ct-text">{PROVIDER_NAME[m.provider]}</span>
                          <span className="block font-mono text-[11px] text-ct-muted">{m.model}</span>
                        </td>
                        <td className="tabular-nums">{m.calls}</td>
                        <td className={`tabular-nums ${m.failure_rate > 0.2 ? "text-[#DC454D]" : ""}`}>{(m.failure_rate * 100).toFixed(1)}%</td>
                        <td className="tabular-nums">{ms(m.p50_latency_ms)}</td>
                        <td className="tabular-nums">{ms(m.p95_latency_ms)}</td>
                        <td className="pr-5 tabular-nums">
                          {m.input_tokens.toLocaleString()} / {m.output_tokens.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Recent AI calls" subtitle="All purposes: image analysis, text analysis, assistant, health checks" />
            {!engine?.recent_calls.length ? (
              <p className="px-5 py-6 text-sm text-ct-muted">No calls recorded on this server instance yet.</p>
            ) : (
              <ul className="max-h-80 divide-y divide-ct-border overflow-y-auto">
                {engine.recent_calls.map((c, i) => (
                  <li key={`${c.at}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-xs">
                    <Badge tone={c.ok ? "green" : "red"}>{c.ok ? "ok" : "failed"}</Badge>
                    <span className="text-ct-text">{c.purpose.replace(/_/g, " ")}</span>
                    <span className="font-mono text-ct-muted">
                      {c.provider}/{c.model}
                    </span>
                    <span className="tabular-nums text-ct-muted">{ms(c.latencyMs)}</span>
                    <span className="ml-auto text-ct-muted">{fmtDate(c.at)}</span>
                    {c.error && <span className="w-full truncate text-[#DC454D]">{c.error}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Assistant conversations" subtitle="Stored log of citizen assistant requests" />
            {logsQ.loading ? (
              <Skeleton className="m-5 h-24" />
            ) : !logs.length ? (
              <p className="px-5 py-6 text-sm text-ct-muted">No assistant requests logged yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-ct-muted">
                    <tr>
                      <th className="px-5 py-2.5 font-medium">Time</th>
                      <th className="font-medium">Language</th>
                      <th className="font-medium">Provider / model</th>
                      <th className="font-medium">Status</th>
                      <th className="pr-5 font-medium">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ct-border">
                    {logs.map((l) => (
                      <tr key={l.id} className="text-ct-secondary">
                        <td className="px-5 py-2.5 text-xs">{fmtDate(l.created_at)}</td>
                        <td className="uppercase">{l.language}</td>
                        <td className="text-xs">
                          {l.provider} <span className="block font-mono text-ct-muted">{l.model}</span>
                        </td>
                        <td>
                          <Badge tone={l.status === "ok" ? "green" : "red"}>{l.status}</Badge>
                        </td>
                        <td className="pr-5 tabular-nums text-xs">{ms(l.latency_ms)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
