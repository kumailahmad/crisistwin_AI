"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Check, Loader2, MapPin, MapPinOff, Mic, Phone, RotateCcw, Send, Square, Volume2, WifiOff, X } from "lucide-react";
import { IncidentTypeIcon } from "@/components/incidents/IncidentTypeIcon";
import { isNetworkError } from "@/lib/api/client";
import { useAuth } from "@/lib/auth/AuthContext";
import { saveGuestReceipt } from "@/lib/auth/token";
import { cn } from "@/lib/cn";
import { useCitizenLocation } from "@/lib/hooks/useCitizenLocation";
import { shrinkImage } from "@/lib/image";
import { incidents } from "@/lib/services";
import type { Incident, VoiceLanguage } from "@/lib/types";
import {
  VOICE_COPY,
  VOICE_LANGUAGE_ORDER,
  loadVoiceLanguage,
  loadVoicePhone,
  saveVoiceLanguage,
  saveVoicePhone,
  type VoiceCopy,
} from "@/lib/voice/copy";
import { speak, stopSpeaking } from "@/lib/voice/speak";
import { MAX_SECONDS, useRecorder } from "@/lib/voice/useRecorder";
import { VoiceSent } from "./VoiceSent";

const TYPE_PICTURES = ["flood", "fire", "earthquake", "road_accident", "medical", "missing_person"] as const;
type PictureType = (typeof TYPE_PICTURES)[number];
const PHONE_RE = /^[+0-9][0-9 \-()]{5,24}$/;
const MAX_PHOTOS = 2;
const LOCATION_WAIT_MS = 6_000;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** One-button emergency report for people who cannot read or type: speak, listen, send. */
export function VoiceReport() {
  const { user } = useAuth();
  const [language, setLanguage] = useState<VoiceLanguage | null>(null);
  const [type, setType] = useState<PictureType | null>(null);
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]);
  const [phone, setPhone] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "offline" | "failed">("idle");
  const [done, setDone] = useState<Incident | null>(null);
  const rec = useRecorder();
  const loc = useCitizenLocation();
  const locating = useRef<ReturnType<typeof loc.requestGps> | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLanguage(loadVoiceLanguage());
    setPhone(loadVoicePhone());
    return stopSpeaking;
  }, []);

  const c = language ? VOICE_COPY[language] : VOICE_COPY.ur;
  const result = rec.result;

  function chooseLanguage(l: VoiceLanguage) {
    setLanguage(l);
    saveVoiceLanguage(l);
    speak(l, "pressToSpeak");
  }

  // Ask for the place only after the recording, so two permission questions never appear together.
  useEffect(() => {
    if (!result || !language) return;
    speak(language, result.quiet ? "tooQuiet" : "review");
    if (!result.quiet && !locating.current) locating.current = loc.requestGps();
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (rec.error && language) speak(language, "allowMic");
  }, [rec.error, language]);

  const send = useCallback(async () => {
    if (!result || !language) return;
    stopSpeaking();
    setState("sending");
    const fix = await Promise.race([
      locating.current ?? Promise.resolve(null),
      new Promise<null>((r) => setTimeout(() => r(null), LOCATION_WAIT_MS)),
    ]);
    const cleanPhone = phone.trim();
    if (PHONE_RE.test(cleanPhone)) saveVoicePhone(cleanPhone);
    try {
      const inc = await incidents.submitVoice({
        audio: result.blob,
        language,
        seconds: result.seconds,
        type: type ?? undefined,
        location: fix ? { latitude: fix.lat, longitude: fix.lon, accuracy_m: Math.min(fix.accuracy, 100_000) } : null,
        phone: PHONE_RE.test(cleanPhone) ? cleanPhone : undefined,
        photos: photos.map((p) => p.file),
      });
      if (inc.guest_tracking_code) {
        saveGuestReceipt({
          code: inc.code,
          verification_code: inc.guest_tracking_code,
          type: inc.type,
          district_name: inc.district_name,
          created_at: inc.created_at,
        });
      }
      setState("idle");
      setDone(inc);
      window.scrollTo({ top: 0 });
    } catch (err) {
      const next = isNetworkError(err) ? "offline" : "failed";
      setState(next);
      speak(language, next);
    }
  }, [result, language, phone, photos, type]);

  // No signal: keep the recording and send it as soon as there is a connection.
  useEffect(() => {
    if (state !== "offline") return;
    const retry = () => void send();
    window.addEventListener("online", retry);
    const id = setInterval(retry, 20_000);
    return () => {
      window.removeEventListener("online", retry);
      clearInterval(id);
    };
  }, [state, send]);

  async function addPhoto(files: FileList | null) {
    const picked = Array.from(files ?? []).slice(0, MAX_PHOTOS - photos.length);
    for (const f of picked) {
      try {
        const file = await shrinkImage(f);
        setPhotos((p) => [...p, { file, url: URL.createObjectURL(file) }]);
      } catch {
        /* unreadable picture: the voice report still goes */
      }
    }
  }

  function reset() {
    photos.forEach((p) => URL.revokeObjectURL(p.url));
    setPhotos([]);
    setType(null);
    setDone(null);
    setState("idle");
    locating.current = null;
    rec.reset();
  }

  if (!language) return <LanguageChoice onChoose={chooseLanguage} />;
  if (done) return <VoiceSent incident={done} language={language} onNew={reset} />;

  return (
    <div dir={c.dir} lang={language} className={cn("mx-auto flex max-w-md flex-col gap-4 pb-6", c.dir === "rtl" && "ct-urdu")}>
      <LanguageBar value={language} disabled={rec.recording || state === "sending"} onChoose={chooseLanguage} />

      {!result ? (
        <section className="flex flex-col items-center gap-5 rounded-3xl border border-ct-border bg-ct-surface px-4 py-7 text-center">
          <Heading
            text={rec.recording ? c.listening : c.pressToSpeak}
            onSpeak={rec.recording ? undefined : () => speak(language, "pressToSpeak")}
          />
          <MicButton
            label={rec.recording ? c.pressToFinish : c.pressToSpeak}
            recording={rec.recording}
            starting={rec.starting}
            level={rec.level}
            onClick={() => {
              stopSpeaking();
              if (rec.recording) rec.stop();
              else void rec.start();
            }}
          />
          {rec.recording ? (
            <>
              <p className="font-mono text-3xl font-black tabular-nums text-ct-text" dir="ltr" aria-live="off">
                {clock(rec.seconds)}
                <span className="text-base font-semibold text-ct-muted"> / {clock(MAX_SECONDS)}</span>
              </p>
              <p className="text-lg font-bold text-ct-text">{c.pressToFinish}</p>
            </>
          ) : (
            <p className="text-lg text-ct-secondary">{c.whatToSay}</p>
          )}
          {rec.error && (
            <div role="alert" className="w-full rounded-2xl bg-[#DC454D]/10 p-4 text-lg font-bold text-[#991b1b] dark:text-red-200">
              {c.allowMic}
              <button
                type="button"
                onClick={() => audioInput.current?.click()}
                className="mx-auto mt-3 flex min-h-[52px] items-center gap-2 rounded-2xl border-2 border-current px-5"
              >
                <Mic className="h-6 w-6" aria-hidden /> {c.again}
              </button>
              <input
                ref={audioInput}
                type="file"
                accept="audio/*"
                capture
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) rec.useFile(f);
                }}
              />
            </div>
          )}
        </section>
      ) : (
        <section className="flex flex-col gap-4 rounded-3xl border border-ct-border bg-ct-surface p-4">
          <Heading text={result.quiet ? c.tooQuiet : c.review} onSpeak={() => speak(language, result.quiet ? "tooQuiet" : "review")} />
          <audio src={result.url} controls className="w-full" dir="ltr" />

          {!result.quiet && (
            <>
              <TypePictures copy={c} value={type} onChange={setType} />
              <div className="grid grid-cols-[auto_1fr] gap-3">
                <button
                  type="button"
                  onClick={() => photoInput.current?.click()}
                  disabled={photos.length >= MAX_PHOTOS}
                  className="flex min-h-[64px] flex-col items-center justify-center rounded-2xl border-2 border-ct-border px-5 text-sm font-bold text-ct-text disabled:opacity-40"
                >
                  <Camera className="h-7 w-7" aria-hidden /> {c.photo}
                </button>
                <label className="flex min-h-[64px] items-center gap-3 rounded-2xl border-2 border-ct-border px-4 focus-within:border-[#0b8a99]">
                  <Phone className="h-6 w-6 shrink-0 text-ct-muted" aria-hidden />
                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="03xx xxxxxxx"
                    aria-label={c.phone}
                    className="w-full min-w-0 bg-transparent text-xl font-bold text-ct-text outline-none placeholder:font-normal placeholder:text-ct-muted"
                  />
                </label>
              </div>
              <input ref={photoInput} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void addPhoto(e.target.files)} />
              {photos.length > 0 && (
                <ul className="flex gap-3">
                  {photos.map((p) => (
                    <li key={p.url} className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.url} alt="" className="h-24 w-24 rounded-2xl object-cover" />
                      <button
                        type="button"
                        aria-label="✕"
                        onClick={() => {
                          URL.revokeObjectURL(p.url);
                          setPhotos((all) => all.filter((x) => x !== p));
                        }}
                        className="absolute -end-2 -top-2 grid h-9 w-9 place-items-center rounded-full bg-[#0B1424] text-white"
                      >
                        <X className="h-5 w-5" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <PlaceStatus copy={c} locating={loc.locating} found={loc.lat !== null} />
            </>
          )}

          {(state === "offline" || state === "failed") && (
            <p role="alert" className="flex items-start gap-3 rounded-2xl bg-[#E9A23B]/15 p-4 text-lg font-bold text-ct-text">
              <WifiOff className="mt-1 h-6 w-6 shrink-0" aria-hidden /> {state === "offline" ? c.offline : c.failed}
            </p>
          )}

          <div className="grid grid-cols-[1fr_2fr] gap-3">
            <button
              type="button"
              onClick={() => {
                setState("idle");
                rec.reset();
              }}
              disabled={state === "sending"}
              className="flex min-h-[84px] flex-col items-center justify-center gap-1 rounded-2xl border-2 border-ct-border text-base font-bold text-ct-text disabled:opacity-40"
            >
              <RotateCcw className="h-7 w-7" aria-hidden /> {c.again}
            </button>
            <button
              type="button"
              onClick={() => void send()}
              disabled={state === "sending" || result.quiet}
              data-testid="voice-send"
              className="flex min-h-[84px] items-center justify-center gap-3 rounded-2xl bg-[#15803d] text-2xl font-extrabold text-white transition hover:bg-[#166534] disabled:opacity-50"
            >
              {state === "sending" ? (
                <>
                  <Loader2 className="h-8 w-8 animate-spin" aria-hidden /> {c.sending}
                </>
              ) : (
                <>
                  <Send className="h-8 w-8 rtl:-scale-x-100" aria-hidden /> {c.send}
                </>
              )}
            </button>
          </div>
        </section>
      )}

      <CallRescue text={c.call} />
      {user?.role === "admin" || user?.role === "department" ? (
        <p dir="ltr" className="text-center text-xs text-ct-muted">Signed in as staff. This sends a real report.</p>
      ) : null}
    </div>
  );
}

export function CallRescue({ text }: { text: string }) {
  return (
    <a
      href="tel:1122"
      className="flex min-h-[64px] items-center justify-center gap-3 rounded-2xl bg-[#b91c25] px-4 text-center text-lg font-extrabold text-white hover:bg-[#991b1b]"
    >
      <Phone className="h-7 w-7 shrink-0" aria-hidden /> {text}
    </a>
  );
}

function LanguageChoice({ onChoose }: { onChoose: (l: VoiceLanguage) => void }) {
  return (
    <div className="mx-auto flex max-w-md flex-col gap-3 pb-6">
      <h1 className="sr-only">Report by voice: choose your language</h1>
      <span className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-[#b91c25] text-white">
        <Mic className="h-10 w-10" aria-hidden />
      </span>
      {VOICE_LANGUAGE_ORDER.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          onClick={() => onChoose(l)}
          className={cn(
            "min-h-[88px] rounded-3xl border-2 border-ct-border bg-ct-surface text-3xl font-extrabold text-ct-text transition hover:border-[#0b8a99]",
            l === "en" ? "min-h-[60px] text-xl" : "ct-urdu"
          )}
        >
          {VOICE_COPY[l].name}
        </button>
      ))}
    </div>
  );
}

function LanguageBar({ value, disabled, onChoose }: { value: VoiceLanguage; disabled: boolean; onChoose: (l: VoiceLanguage) => void }) {
  return (
    <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-ct-border bg-ct-surface p-1.5">
      {VOICE_LANGUAGE_ORDER.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          disabled={disabled}
          aria-pressed={value === l}
          onClick={() => onChoose(l)}
          className={cn(
            "min-h-[48px] rounded-xl font-bold transition",
            value === l ? "bg-[#0B1424] text-white dark:bg-[#21C7D9] dark:text-[#0B1424]" : "text-ct-secondary disabled:opacity-40",
            l === "en" ? "text-sm" : "text-lg"
          )}
        >
          {VOICE_COPY[l].name}
        </button>
      ))}
    </div>
  );
}

function Heading({ text, onSpeak }: { text: string; onSpeak?: () => void }) {
  return (
    <div className="flex items-center justify-center gap-3">
      <h1 className="text-2xl font-extrabold text-ct-text">{text}</h1>
      {onSpeak && (
        <button
          type="button"
          onClick={onSpeak}
          aria-label={text}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-ct-soft text-ct-text"
        >
          <Volume2 className="h-6 w-6" aria-hidden />
        </button>
      )}
    </div>
  );
}

function MicButton(p: { label: string; recording: boolean; starting: boolean; level: number; onClick: () => void }) {
  return (
    <div className="relative grid h-56 w-56 place-items-center">
      {p.recording && (
        <span
          className="absolute inset-4 rounded-full bg-[#b91c25]/25 transition-transform duration-100 motion-reduce:transition-none"
          style={{ transform: `scale(${1 + p.level * 0.28})` }}
          aria-hidden
        />
      )}
      <button
        type="button"
        onClick={p.onClick}
        disabled={p.starting}
        aria-label={p.label}
        data-testid="voice-mic"
        className={cn(
          "relative grid h-44 w-44 place-items-center rounded-full text-white shadow-lg transition active:scale-95",
          p.recording ? "bg-[#0B1424]" : "bg-[#b91c25] hover:bg-[#991b1b]"
        )}
      >
        {p.starting ? (
          <Loader2 className="h-20 w-20 animate-spin" aria-hidden />
        ) : p.recording ? (
          <Square className="h-16 w-16 fill-current" aria-hidden />
        ) : (
          <Mic className="h-24 w-24" aria-hidden />
        )}
      </button>
    </div>
  );
}

/** Optional. Helps choose the department even when the computer cannot follow the speech. */
function TypePictures({ copy, value, onChange }: { copy: VoiceCopy; value: PictureType | null; onChange: (t: PictureType | null) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-lg font-bold text-ct-text">{copy.whatIsIt}</legend>
      <div className="grid grid-cols-3 gap-2">
        {TYPE_PICTURES.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={value === t}
            onClick={() => onChange(value === t ? null : t)}
            className={cn(
              "relative flex min-h-[92px] flex-col items-center justify-center gap-1 rounded-2xl border-2 p-2 text-base font-bold text-ct-text",
              value === t ? "border-[#15803d] bg-[#15803d]/10" : "border-ct-border"
            )}
          >
            {value === t && <Check className="absolute end-1.5 top-1.5 h-5 w-5 text-[#15803d]" aria-hidden />}
            <IncidentTypeIcon type={t} className="h-9 w-9" />
            {copy.types[t]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function PlaceStatus({ copy, locating, found }: { copy: VoiceCopy; locating: boolean; found: boolean }) {
  if (locating && !found) {
    return (
      <p className="flex items-center gap-2 text-ct-muted">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
        <MapPin className="h-5 w-5" aria-hidden />
      </p>
    );
  }
  return found ? (
    <p className="flex items-center gap-2 font-bold text-[#15803d] dark:text-emerald-300">
      <MapPin className="h-6 w-6 shrink-0" aria-hidden /> {copy.placeFound}
    </p>
  ) : (
    <p className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-200">
      <MapPinOff className="h-6 w-6 shrink-0" aria-hidden /> {copy.placeMissing}
    </p>
  );
}
