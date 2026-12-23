"use client";
import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, Mic } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { useT } from "@/lib/i18n/LanguageContext";
import { incidents } from "@/lib/services";
import type { VoiceLanguage, VoiceNoteInfo } from "@/lib/types";

const LANGUAGE: Record<VoiceLanguage, string> = { ur: "Urdu", ps: "Pashto", bal: "Balochi", en: "English" };

/** The reporter's recording, with what the AI understood. The recording is the source of truth. */
export function VoiceNotePanel({ incidentId, voice }: { incidentId: number; voice: VoiceNoteInfo }) {
  const { t } = useT();
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let url: string | null = null;
    let live = true;
    setSrc(null);
    setFailed(false);
    incidents
      .voice(incidentId)
      .then((u) => {
        url = u;
        if (live) setSrc(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [incidentId, attempt]);

  const understood = voice.status === "understood";
  return (
    <section className="space-y-3 rounded-xl border-2 border-[#21C7D9]/50 bg-ct-soft p-3" data-testid="voice-note">
      <div className="flex flex-wrap items-center gap-2">
        <Mic className="h-5 w-5 text-[#0b7280] dark:text-[#21C7D9]" aria-hidden />
        <h3 className="text-sm font-bold text-ct-text">{t("Voice report")}</h3>
        <Badge tone="cyan">{t(LANGUAGE[voice.language])}</Badge>
        {voice.confidence !== null && understood && <Badge>{t("AI confidence")} {Math.round(voice.confidence * 100)}%</Badge>}
      </div>

      {src ? (
        <audio src={src} controls preload="auto" className="w-full" />
      ) : failed ? (
        <div className="flex items-center gap-3 text-sm text-ct-text">
          {t("Could not load the recording.")}
          <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            {t("Try again")}
          </Button>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-ct-secondary">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {t("Loading recording")}
        </p>
      )}

      {voice.status === "pending" ? (
        <p className="text-sm text-ct-secondary">{t("AI is still writing down what was said. You can listen now.")}</p>
      ) : understood ? (
        <div className="space-y-2">
          <Line label={t("What was said")} text={voice.transcript} />
          {voice.language !== "ur" && <Line label={t("In Urdu")} text={voice.translation_ur} />}
          {voice.language !== "en" && <Line label={t("In English")} text={voice.translation_en} />}
          <p className="text-xs text-ct-secondary">{t("Written by AI and may be wrong. Listen to the recording before acting.")}</p>
        </div>
      ) : (
        <p className="flex items-start gap-2 text-sm font-semibold text-ct-text">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
          {t("AI could not understand this recording. Please listen to it.")}
        </p>
      )}
    </section>
  );
}

function Line({ label, text }: { label: string; text: string | null }) {
  if (!text) return null;
  return (
    <div>
      <p className="text-xs font-semibold text-ct-secondary">{label}</p>
      <p dir="auto" className="whitespace-pre-wrap text-base text-ct-text">
        {text}
      </p>
    </div>
  );
}
