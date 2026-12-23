"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Building2, Check, CheckCircle2, Ear, Eye, Loader2, Mic, MicOff } from "lucide-react";
import { cn } from "@/lib/cn";
import { usePolling } from "@/lib/hooks";
import { UR } from "@/lib/i18n/ur";
import { incidents } from "@/lib/services";
import type { Incident, LiveReportStatus, VoiceLanguage } from "@/lib/types";
import { VOICE_COPY, scriptLang } from "@/lib/voice/copy";
import { speak } from "@/lib/voice/speak";
import { AddInfo } from "./AddInfo";
import { CallRescue } from "./VoiceReport";

type StepState = "done" | "busy" | "warn";

/** After sending: shows, live, what is happening to the report. */
export function VoiceSent({ incident, language, onNew }: { incident: Incident; language: VoiceLanguage; onNew: () => void }) {
  const c = VOICE_COPY[language];
  const [live, setLive] = useState<LiveReportStatus | null>(null);
  const [slow, setSlow] = useState(false);
  const announced = useRef(false);

  const refresh = useCallback(() => {
    incidents
      .live({ code: incident.code, verification_code: incident.guest_tracking_code ?? "" })
      .then(setLive)
      .catch(() => undefined); // keep the last known state; the next poll tries again
  }, [incident.code, incident.guest_tracking_code]);

  useEffect(() => {
    speak(language, "received");
    refresh();
    const id = setTimeout(() => setSlow(true), 90_000);
    return () => clearTimeout(id);
  }, [language, refresh]);

  const acknowledged = Boolean(live?.acknowledged);
  const cancelled = live?.cancelled ?? null;
  usePolling(refresh, live?.department_reached ? 10_000 : 3_000, !acknowledged && !cancelled);

  const name = live?.department_name ?? null;
  const dept = name && c.dir === "rtl" ? UR[name] ?? name : name;
  const reached = Boolean(live?.department_reached);
  // Never let someone in danger believe help is coming when no one has the report.
  const stuck = !reached && !cancelled && (Boolean(dept) || slow || live?.workflow_status === "unassigned" || live?.workflow_status === "awaiting_verification");

  useEffect(() => {
    if (cancelled) speak(language, cancelled === "empty" ? "cancelledEmpty" : "cancelledRepeat");
  }, [cancelled, language]);

  useEffect(() => {
    if (announced.current || (!reached && !stuck)) return;
    announced.current = true;
    if (reached) speak(language, "sentTo", { dept: dept ?? "" });
    else speak(language, "notReached");
  }, [reached, stuck, dept, language]);

  const voice = live?.voice ?? null;
  const analysed = Boolean(voice && voice.status !== "pending");
  const heard = voice?.status === "understood" ? voice.transcript ?? voice.translation_ur : null;

  if (cancelled) {
    const empty = cancelled === "empty";
    return (
      <div dir={c.dir} lang={language} className={cn("mx-auto flex max-w-md flex-col gap-4 pb-6", c.dir === "rtl" && "ct-urdu")}>
        <section role="alert" className="rounded-3xl border border-ct-border bg-ct-surface p-6 text-center" data-testid="voice-cancelled">
          {empty ? <MicOff className="mx-auto h-20 w-20 text-amber-600" aria-hidden /> : <CheckCircle2 className="mx-auto h-20 w-20 text-[#15803d]" aria-hidden />}
          <h1 className="mt-3 text-2xl font-extrabold text-ct-text">{empty ? c.cancelledEmpty : c.cancelledRepeat}</h1>
          <button
            type="button"
            onClick={onNew}
            className={cn("mt-5 flex min-h-[84px] w-full items-center justify-center gap-3 rounded-2xl text-2xl font-extrabold", empty ? "bg-[#b91c25] text-white" : "border-2 border-ct-border text-ct-text")}
          >
            <Mic className="h-8 w-8" aria-hidden /> {empty ? c.again : c.newReport}
          </button>
        </section>
        <CallRescue text={c.call} />
      </div>
    );
  }

  return (
    <div dir={c.dir} lang={language} className={cn("mx-auto flex max-w-md flex-col gap-4 pb-6", c.dir === "rtl" && "ct-urdu")}>
      <section className="rounded-3xl border border-ct-border bg-ct-surface p-5 text-center" data-testid="voice-sent">
        <CheckCircle2 className="mx-auto h-24 w-24 text-[#15803d]" aria-hidden />
        <h1 className="mt-2 text-2xl font-extrabold text-ct-text">{c.received}</h1>
        <dl className={cn("mt-4 grid gap-3", incident.guest_tracking_code ? "grid-cols-2" : "grid-cols-1")}>
          <Code label={c.number} value={incident.code} />
          {incident.guest_tracking_code && <Code label={c.pin} value={incident.guest_tracking_code} />}
        </dl>
      </section>

      <ol className="flex flex-col gap-2 rounded-3xl border border-ct-border bg-ct-surface p-4" aria-live="polite">
        <Step icon={Mic} state="done" text={c.received} />
        <Step
          icon={Ear}
          state={!analysed ? "busy" : heard ? "done" : "warn"}
          text={!analysed ? c.understanding : heard ? c.heard : c.unclear}
          detail={heard}
        />
        <Step
          icon={Building2}
          state={reached ? "done" : stuck ? "warn" : "busy"}
          text={reached ? c.sentTo.replace("{dept}", dept ?? "") : stuck ? c.notReached : c.waitingDepartment}
        />
        {reached && <Step icon={Eye} state={acknowledged ? "done" : "busy"} text={acknowledged ? c.seen : c.waitingSeen} />}
      </ol>

      {live && live.missing.length > 0 && (
        <AddInfo incident={incident} missing={live.missing} copy={c} onAdded={refresh} />
      )}

      <CallRescue text={c.call} />
      <button type="button" onClick={onNew} className="min-h-[56px] rounded-2xl border-2 border-ct-border text-lg font-bold text-ct-text">
        {c.newReport}
      </button>
    </div>
  );
}

function Code({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-ct-soft p-3">
      <dt className="text-sm font-bold text-ct-secondary">{label}</dt>
      <dd className="font-mono text-3xl font-black tracking-[0.12em] text-ct-text" dir="ltr">
        {value}
      </dd>
    </div>
  );
}

const TONE: Record<StepState, string> = {
  done: "bg-[#15803d] text-white",
  busy: "bg-ct-soft text-ct-text",
  warn: "bg-[#E9A23B] text-[#0B1424]",
};

function Step({ icon: Icon, state, text, detail }: { icon: typeof Mic; state: StepState; text: string; detail?: string | null }) {
  return (
    <li className="flex items-start gap-3 py-1.5">
      <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-full", TONE[state])}>
        <Icon className="h-6 w-6" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 pt-2">
        <p className="text-lg font-bold text-ct-text">{text}</p>
        {detail && <p lang={scriptLang(detail)} className="mt-1 text-base text-ct-secondary">{detail}</p>}
      </div>
      <span className="pt-3" aria-hidden>
        {state === "done" ? (
          <Check className="h-6 w-6 text-[#15803d]" />
        ) : state === "busy" ? (
          <Loader2 className="h-6 w-6 animate-spin text-ct-muted" />
        ) : (
          <AlertTriangle className="h-6 w-6 text-amber-600" />
        )}
      </span>
    </li>
  );
}
