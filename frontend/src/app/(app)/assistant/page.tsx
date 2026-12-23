"use client";
import { SimpleMarkdown } from "@/components/ui/SimpleMarkdown";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Square,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { ConfirmDialog, Textarea } from "@/components/ui";
import { useT } from "@/lib/i18n/LanguageContext";
import { useAuth } from "@/lib/auth/AuthContext";
import { cn } from "@/lib/cn";
import { STATIC_DISTRICT_OPTIONS } from "@/lib/data/districtsStatic";
import { useCitizenLocation } from "@/lib/hooks/useCitizenLocation";
import { assistant } from "@/lib/services";
import type { AssistantLanguage } from "@/lib/types";

type Msg = {
  id: string;
  role: "user" | "assistant";
  text: string;
  lang: AssistantLanguage;
  error?: boolean;
  retryPrompt?: string;
};

type QuickAction = {
  label: string;
  prompt: string;
};

const QUICK_ACTIONS: Record<AssistantLanguage, QuickAction[]> = {
  en: [
    { label: "Explain an emergency alert.", prompt: "Explain an emergency alert." },
    { label: "What should I do during a flood?", prompt: "What should I do during a flood?" },
    { label: "How can I prepare for an earthquake?", prompt: "How can I prepare for an earthquake?" },
    { label: "Show disaster safety instructions.", prompt: "Show disaster safety instructions." },
    { label: "How do I report an emergency?", prompt: "How do I report an emergency?" },
  ],
  ur: [
    { label: "ہنگامی الرٹ کی وضاحت کریں۔", prompt: "ہنگامی الرٹ کی وضاحت کریں۔" },
    { label: "سیلاب کے دوران مجھے کیا کرنا چاہیے؟", prompt: "سیلاب کے دوران مجھے کیا کرنا چاہیے؟" },
    { label: "زلزلے سے بچاؤ کی تیاری کیسے کروں؟", prompt: "زلزلے سے بچاؤ کی تیاری کیسے کروں؟" },
    { label: "قدرتی آفات سے بچاؤ کی ہدایات دکھائیں۔", prompt: "قدرتی آفات سے بچاؤ کی ہدایات دکھائیں۔" },
    { label: "میں ہنگامی صورتحال کی اطلاع کیسے دوں؟", prompt: "میں ہنگامی صورتحال کی اطلاع کیسے دوں؟" },
  ],
  bal: [
    { label: "ہنگامی الرٹ ءِ مطلب ءَ بیان بہ کن ات۔", prompt: "ہنگامی الرٹ ءِ مطلب ءَ بیان بہ کن ات۔" },
    { label: "ھور ءُ ہار ءِ وھد ءَ من چے بہ کناں؟", prompt: "ھور ءُ ہار ءِ وھد ءَ من چے بہ کناں؟" },
    { label: "زمین چنڈ ءِ واستہ چوں تیاری بہ کناں؟", prompt: "زمین چنڈ ءِ واستہ چوں تیاری بہ کناں؟" },
    { label: "آفت ءَ چہ رکّگ ءِ ہدایت پیش بہ دار ات۔", prompt: "آفت ءَ چہ رکّگ ءِ ہدایت پیش بہ دار ات۔" },
    { label: "من ہنگامی حال ءِ رپورٹ چوں درج بہ کناں؟", prompt: "من ہنگامی حال ءِ رپورٹ چوں درج کناں؟" },
  ],
};

const WELCOME: Record<AssistantLanguage, string> = {
  en: "Ask for clear safety steps, alert explanations, or emergency guidance across Balochistan.",
  ur: "بلوچستان میں حفاظتی اقدامات، الرٹ کی وضاحت اور ہنگامی رہنمائی کے لیے سوال پوچھیں۔",
  bal: "بلوچستان ءَ سلامتی ءِ گامگیج، الرٹ ءِ مطلب ءُ ایمرجنسی رہنمائی ءِ بارہ ءَ جُست بہ کن ات۔",
};

const PLACEHOLDER: Record<AssistantLanguage, string> = {
  en: "Ask a safety question…",
  ur: "اپنا حفاظتی سوال لکھیں…",
  bal: "سلامتی ءِ جُست ءَ نبیس ات…",
};

const STORE_KEY = "ct_chat";

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechConstructor(): (new () => SpeechRecLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecLike;
    webkitSpeechRecognition?: new () => SpeechRecLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function makeMsgId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeStoredMsgs(raw: unknown): Msg[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((m): m is Partial<Msg> => Boolean(m && typeof m === "object" && typeof (m as Msg).text === "string"))
    .map((m, idx) => ({
      id: typeof m.id === "string" && m.id ? m.id : `restored-${idx}`,
      role: m.role === "user" ? "user" : "assistant",
      text: String(m.text),
      lang: m.lang === "ur" || m.lang === "bal" ? m.lang : "en",
      error: Boolean(m.error),
      retryPrompt: typeof m.retryPrompt === "string" ? m.retryPrompt : undefined,
    }));
}

function formatChatError(err: { status?: number; message?: string }): string {
  if (err.status === 503) {
    return err.message || "The AI assistant is temporarily unavailable or not configured right now.";
  }
  if (err.status === 429) {
    return "Too many requests right now. Please wait a minute and tap Retry.";
  }
  if (err.status === 504) {
    return "The assistant took too long to respond. Please tap Retry.";
  }
  if (err.status === 0) {
    return "Could not reach the assistant service. Check your connection and tap Retry.";
  }
  return err.message || "The AI assistant could not answer right now. Please tap Retry.";
}

function AssistantContent() {
  const { t, lang: appLang } = useT();
  const { user } = useAuth();
  const router = useRouter();
  const sp = useSearchParams();
  const loc = useCitizenLocation(STATIC_DISTRICT_OPTIONS);

  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [text, setText] = useState("");
  const [lang, setLang] = useState<AssistantLanguage>("en");
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [speechSupported, setSpeechSupported] = useState(false);

  const recRef = useRef<SpeechRecLike | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const storeKey = `${STORE_KEY}_${user?.id ?? "guest"}`;

  useEffect(() => {
    const q = sp.get("q");
    if (q) setText(q);
  }, [sp]);

  useEffect(() => {
    setSpeechSupported(Boolean(getSpeechConstructor()));
    return () => {
      abortRef.current?.abort();
      try {
        recRef.current?.stop();
      } catch {
        /* ignore */
      }
    };
  }, []);

  useEffect(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(storeKey) ?? "[]");
      setMsgs(normalizeStoredMsgs(parsed));
    } catch {
      setMsgs([]);
    } finally {
      setHydrated(true);
    }
  }, [storeKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(storeKey, JSON.stringify(msgs.slice(-60)));
    } catch {
      /* ignore */
    }
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs, storeKey, hydrated]);

  // Start in the app's language; the buttons above still switch it.
  useEffect(() => setLang(appLang), [appLang]);

  const isRtl = lang === "ur" || lang === "bal";

  function handleBack() {
    abortRef.current?.abort();
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push("/");
    }
  }

  function handleClearChat() {
    abortRef.current?.abort();
    setBusy(false);
    setMsgs([]);
    setConfirmClear(false);
    try {
      localStorage.removeItem(storeKey);
    } catch {
      /* ignore */
    }
  }

  function toggleVoice() {
    if (listening) {
      try {
        recRef.current?.stop();
      } catch {
        /* ignore */
      }
      setListening(false);
      return;
    }
    const Ctor = getSpeechConstructor();
    if (!Ctor) {
      setVoiceNote(t("Voice input is not supported in this browser. Type your message below."));
      return;
    }
    setVoiceNote(null);
    try {
      const rec = new Ctor();
      rec.lang = lang === "ur" ? "ur-PK" : "en-US";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setText((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      rec.onerror = (ev) => {
        setListening(false);
        setVoiceNote(
          ev.error === "not-allowed"
            ? t("Microphone permission denied. Allow mic access or type below.")
            : t("Could not capture voice input. Please type your message.")
        );
      };
      rec.onend = () => setListening(false);
      recRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setVoiceNote(t("Voice input could not be started."));
    }
  }

  async function runStream(promptText: string, promptLang: AssistantLanguage, replaceErrorId?: string) {
    abortRef.current?.abort();
    const ctl = new AbortController();
    abortRef.current = ctl;

    setBusy(true);
    let assistantId: string | null = null;
    try {
      await assistant.chatStream(
        {
          message: promptText,
          language: promptLang,
          district_id: loc.selectedDistrictId ?? null,
          latitude: loc.lat ?? null,
          longitude: loc.lon ?? null,
        },
        (delta) => {
          if (!assistantId) {
            const nextId = makeMsgId();
            assistantId = nextId;
            setMsgs((prev) => {
              const base = replaceErrorId ? prev.filter((m) => m.id !== replaceErrorId) : prev;
              return [...base, { id: nextId, role: "assistant", text: delta, lang: promptLang }];
            });
          } else {
            const targetId = assistantId;
            setMsgs((prev) =>
              prev.map((m) => (m.id === targetId && !m.error ? { ...m, text: m.text + delta } : m))
            );
          }
        },
        ctl.signal
      );
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") {
        return;
      }
      const errMsg = formatChatError(e as { status?: number; message?: string });
      setMsgs((prev) => {
        if (assistantId) {
          return prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  error: true,
                  retryPrompt: promptText,
                  text: m.text ? `${m.text}\n\n${errMsg}` : errMsg,
                }
              : m
          );
        }
        if (replaceErrorId) {
          return prev.map((m) =>
            m.id === replaceErrorId
              ? { ...m, error: true, retryPrompt: promptText, text: errMsg, lang: promptLang }
              : m
          );
        }
        return [
          ...prev,
          {
            id: makeMsgId(),
            role: "assistant",
            lang: promptLang,
            error: true,
            retryPrompt: promptText,
            text: errMsg,
          },
        ];
      });
    } finally {
      if (abortRef.current === ctl) {
        abortRef.current = null;
      }
      setBusy(false);
    }
  }

  async function send(t = text) {
    const clean = t.trim();
    if (!clean || busy) return;
    setMsgs((m) => [...m, { id: makeMsgId(), role: "user", text: clean, lang }]);
    setText("");
    await runStream(clean, lang);
  }

  async function retryMessage(msg: Msg) {
    if (busy || !msg.retryPrompt) return;
    await runStream(msg.retryPrompt, msg.lang, msg.id);
  }

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-ct-bg">
      {/* Clean Minimal Sticky Header */}
      <header className="shrink-0 border-b border-ct-border bg-ct-surface/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-2 px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={handleBack}
              aria-label={t("Back to dashboard")}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-ct-border bg-ct-surface text-ct-text transition hover:border-[#21C7D9] hover:bg-ct-soft"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="hidden h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#21C7D9]/15 text-cyan-700 dark:text-[#21C7D9] sm:grid">
              <Bot className="h-4 w-4" />
            </div>
            <h1 className="truncate text-sm font-bold tracking-tight text-ct-text sm:text-base">
              <span className="sm:hidden">{t("AI Assistant")}</span>
              <span className="hidden sm:inline">{t("CRISISTWIN AI Assistant")}</span>
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="flex rounded-xl border border-ct-border bg-ct-bg p-0.5 text-[11px]">
              {(
                [
                  { id: "en", label: "EN" },
                  { id: "ur", label: "اردو" },
                  { id: "bal", label: "بلوچی" },
                ] as const
              ).map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setLang(l.id)}
                  className={cn(
                    "min-h-[32px] rounded-lg px-2 py-1 font-semibold transition sm:px-2.5",
                    lang === l.id
                      ? "bg-[#21C7D9]/20 text-cyan-800 dark:text-[#21C7D9]"
                      : "text-ct-muted hover:text-ct-text"
                  )}
                >
                  {l.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              disabled={!msgs.length && !busy}
              aria-label={t("Clear conversation")}
              title={t("Clear conversation")}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-ct-border bg-ct-surface text-ct-secondary transition hover:border-[#DC454D]/60 hover:text-[#DC454D] disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Pure Scrollable Chat Feed */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-live="polite">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 px-3 py-5 sm:px-6 sm:py-8">
          {msgs.length === 0 ? (
            <div className="my-auto flex flex-col items-center text-center">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-[#21C7D9]/15 text-cyan-700 dark:text-[#21C7D9]">
                <Bot className="h-6 w-6" />
              </div>
              <h2 className="mt-3 text-base font-bold text-ct-text sm:text-lg">
                {t("Welcome to CRISISTWIN AI")}
              </h2>
              <p
                dir={isRtl ? "rtl" : "ltr"}
                className={cn(
                  "mt-1.5 max-w-md text-sm leading-relaxed text-ct-secondary",
                  isRtl && "font-urdu leading-loose"
                )}
              >
                {WELCOME[lang]}
              </p>

              <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
                {QUICK_ACTIONS[lang].map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    disabled={busy}
                    dir={isRtl ? "rtl" : "ltr"}
                    onClick={() => send(q.prompt)}
                    className={cn(
                      "min-h-[44px] rounded-xl border border-ct-border bg-ct-surface px-3.5 py-2.5 text-sm font-medium text-ct-text transition hover:border-[#21C7D9] hover:bg-[#21C7D9]/10 disabled:opacity-50",
                      isRtl ? "font-urdu text-right" : "text-left"
                    )}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            msgs.map((m) => (
              <div key={m.id} className={cn("flex gap-2.5 sm:gap-3", m.role === "user" && "flex-row-reverse")}>
                <div
                  className={cn(
                    "grid h-8 w-8 shrink-0 place-items-center rounded-full border sm:h-9 sm:w-9",
                    m.role === "user"
                      ? "border-ct-border bg-[#0B1424] text-[#EDF5FA] dark:bg-[#21C7D9] dark:text-[#0B1424]"
                      : "border-[#21C7D9]/35 bg-[#21C7D9]/15 text-cyan-700 dark:text-[#21C7D9]"
                  )}
                >
                  {m.role === "user" ? <UserIcon className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                </div>
                <div
                  dir="auto"
                  className={cn(
                    "max-w-[85%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed sm:max-w-[78%]",
                    (m.lang === "ur" || m.lang === "bal") && "font-urdu leading-loose",
                    m.role === "user"
                      ? "bg-[#0B1424] text-[#EDF5FA] dark:bg-[#21C7D9] dark:text-[#0B1424]"
                      : m.error
                        ? "border border-[#DC454D]/40 bg-[#DC454D]/10 text-[#991b1b] dark:text-red-200"
                        : "border border-ct-border bg-ct-surface text-ct-text shadow-sm"
                  )}
                >
                  {m.role === "assistant" && !m.error ? (
                    <SimpleMarkdown text={m.text} />
                  ) : (
                    <p className="whitespace-pre-wrap">{m.text}</p>
                  )}
                  {m.error && m.retryPrompt && (
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => retryMessage(m)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#DC454D]/50 bg-ct-surface px-3 py-1 text-xs font-semibold text-[#991b1b] transition hover:bg-[#DC454D]/15 disabled:opacity-50 dark:text-red-100"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        {t("Retry")}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}

          {busy && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-ct-border bg-ct-surface/70 px-3.5 py-2.5 text-xs text-ct-muted">
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-cyan-700 dark:text-[#21C7D9]" />
                {t("Thinking…")}
              </span>
              <button
                type="button"
                onClick={() => {
                  abortRef.current?.abort();
                  setBusy(false);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-ct-border px-2.5 py-1 text-[11px] font-semibold text-ct-text hover:border-[#DC454D]"
              >
                <Square className="h-3 w-3" /> {t("Stop")}
              </button>
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      {/* Clean Fixed Bottom Composer */}
      <footer className="pb-safe shrink-0 border-t border-ct-border bg-ct-surface/95 backdrop-blur">
        {voiceNote && (
          <div className="border-b border-ct-border bg-ct-soft px-4 py-1.5 text-center text-xs text-ct-secondary">
            {voiceNote}
          </div>
        )}
        <div className="mx-auto max-w-3xl px-3 py-3 sm:px-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
            className="flex items-end gap-2"
          >
            {speechSupported && (
              <button
                type="button"
                onClick={toggleVoice}
                disabled={busy}
                aria-label={listening ? t("Stop voice input") : t("Voice input")}
                title={listening ? t("Stop voice input") : t("Speak your question")}
                className={cn(
                  "grid h-11 w-11 shrink-0 place-items-center rounded-xl border transition disabled:opacity-45",
                  listening
                    ? "border-[#DC454D] bg-[#DC454D] text-white"
                    : "border-ct-border bg-ct-bg text-ct-secondary hover:border-[#21C7D9] hover:text-ct-text"
                )}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
            )}
            <Textarea
              dir="auto"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              maxLength={2000}
              placeholder={PLACEHOLDER[lang]}
              className={cn("min-h-[44px] max-h-32 flex-1 resize-none py-2.5 text-sm", isRtl && "font-urdu")}
              rows={1}
              aria-label={t("Message")}
            />
            <button
              type="submit"
              disabled={busy || !text.trim()}
              aria-label={t("Send message")}
              className="grid h-11 min-w-[48px] shrink-0 place-items-center rounded-xl bg-[#0B1424] px-3.5 text-white transition hover:bg-[#11243A] disabled:opacity-40 dark:bg-[#21C7D9] dark:text-[#0B1424] dark:hover:bg-[#3ad3e4]"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>
        </div>
      </footer>

      <ConfirmDialog
        open={confirmClear}
        title={t("Clear conversation?")}
        confirmLabel={t("Clear chat")}
        message={t("This deletes your local chat messages for this session.")}
        onClose={() => setConfirmClear(false)}
        onConfirm={handleClearChat}
      />
    </div>
  );
}

export default function AssistantPage() {
  return (
    <Suspense>
      <AssistantContent />
    </Suspense>
  );
}
