"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { UR } from "./ur";

export type Lang = "en" | "ur";
const KEY = "ct_lang";
/** The app opens in Urdu. People who switch to English keep that choice on their device. */
export const DEFAULT_LANG: Lang = "ur";

type Ctx = {
  lang: Lang;
  dir: "ltr" | "rtl";
  setLang: (l: Lang) => void;
  /** Translate an English UI string. Unknown strings stay in English rather than being guessed. */
  t: (en: string, vars?: Record<string, string | number>) => string;
};

function fill(s: string, vars?: Record<string, string | number>) {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

const LanguageCtx = createContext<Ctx>({
  lang: "en",
  dir: "ltr",
  setLang: () => {},
  t: (en, vars) => fill(en, vars),
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [chosen, setLangState] = useState<Lang>(DEFAULT_LANG);
  // The platform admin area is written in English only, so it keeps the left-to-right layout.
  const adminArea = /^\/(admin|staff-access)(\/|$)/.test(usePathname() ?? "");
  const lang: Lang = adminArea ? "en" : chosen;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved === "ur" || saved === "en") setLangState(saved);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const el = document.documentElement;
    el.lang = lang;
    el.dir = lang === "ur" ? "rtl" : "ltr";
  }, [lang]);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(KEY, l);
    } catch {
      /* ignore */
    }
  }, []);

  const value = useMemo<Ctx>(
    () => ({
      lang,
      dir: lang === "ur" ? "rtl" : "ltr",
      setLang,
      t: (en, vars) => fill(lang === "ur" ? (UR[en] ?? en) : en, vars),
    }),
    [lang, setLang]
  );
  return <LanguageCtx.Provider value={value}>{children}</LanguageCtx.Provider>;
}

export function useT() {
  return useContext(LanguageCtx);
}

/** Big, obvious language switch: "اردو" when in English, "English" when in Urdu. */
export function LanguageToggle({ className = "" }: { className?: string }) {
  const { lang, setLang } = useT();
  return (
    <button
      type="button"
      onClick={() => setLang(lang === "ur" ? "en" : "ur")}
      className={`inline-flex min-h-[38px] items-center justify-center rounded-xl border border-ct-border bg-ct-surface px-3 text-sm font-bold text-ct-text transition hover:border-[#21C7D9] ${className}`}
      aria-label={lang === "ur" ? "Switch to English" : "اردو میں دیکھیں"}
      lang={lang === "ur" ? "en" : "ur"}
    >
      {lang === "ur" ? "English" : "اردو"}
    </button>
  );
}
