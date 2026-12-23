import type { VoiceLanguage } from "@/lib/types";
import { VOICE_COPY, type VoiceCopy } from "./copy";

type Phrase = Exclude<keyof VoiceCopy, "types" | "dir" | "name">;

function findVoice(prefix: string): SpeechSynthesisVoice | null {
  return window.speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().split(/[-_]/)[0] === prefix) ?? null;
}

export function stopSpeaking() {
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
}

/**
 * Read a phrase aloud with a voice installed on the phone. Few phones have Pashto and none have
 * Balochi, so those fall back to Urdu speech, which helps more than silence. Says nothing when
 * the phone has no suitable voice.
 */
export function speak(language: VoiceLanguage, phrase: Phrase, vars: Record<string, string> = {}) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  let voice = findVoice(language);
  let textLanguage = language;
  if (!voice && (language === "ps" || language === "bal")) {
    voice = findVoice("ur");
    textLanguage = "ur";
  }
  if (!voice) return;
  const text = VOICE_COPY[textLanguage][phrase].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = 0.9;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
}
