"use client";
import { Building2, ExternalLink, Mail, MapPin, Phone } from "lucide-react";
import { PDMA, pdmaTel } from "@/lib/data/pdma";
import { useT } from "@/lib/i18n/LanguageContext";

/** How to reach PDMA Balochistan directly. */
export function PdmaContact() {
  const { t } = useT();
  return (
    <section aria-labelledby="pdma-heading" className="rounded-2xl border border-ct-border bg-ct-surface p-4 shadow-sm" data-testid="pdma-contact">
      <div className="flex items-center gap-3">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#15803d]/15 text-[#15803d] dark:text-emerald-300">
          <Building2 className="h-6 w-6" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 id="pdma-heading" className="text-base font-bold text-ct-text">{t("PDMA Balochistan")}</h2>
          <p className="text-sm text-ct-secondary">{t("Provincial Disaster Management Authority")}</p>
        </div>
      </div>
      <div className="mt-3 grid gap-2">
        <Call label={t("Control room")} number={PDMA.controlRoom} main />
        <Call label={t("Office")} number={PDMA.office} />
      </div>
      <p className="mt-3 flex items-start gap-2 text-sm text-ct-secondary">
        <MapPin className="mt-1.5 h-4 w-4 shrink-0" aria-hidden /> {t("Airport Road, Shaikh Manda, Quetta")}
      </p>
      <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-semibold text-[#0b7280] dark:text-[#21C7D9]">
        <a href={`mailto:${PDMA.email}`} className="inline-flex min-h-[40px] items-center gap-2 hover:underline">
          <Mail className="h-4 w-4 shrink-0" aria-hidden /> <span dir="ltr">{PDMA.email}</span>
        </a>
        <a href={PDMA.website} target="_blank" rel="noreferrer" className="inline-flex min-h-[40px] items-center gap-2 hover:underline">
          <ExternalLink className="h-4 w-4 shrink-0" aria-hidden /> {t("PDMA website")}
        </a>
      </p>
    </section>
  );
}

function Call({ label, number, main = false }: { label: string; number: string; main?: boolean }) {
  return (
    <a
      href={pdmaTel(number)}
      className={`flex min-h-[56px] items-center gap-3 rounded-xl px-4 font-bold ${main ? "bg-[#15803d] text-white hover:bg-[#166534]" : "border border-ct-border text-ct-text hover:border-[#15803d]"}`}
    >
      <Phone className="h-5 w-5 shrink-0" aria-hidden />
      <span className="flex-1">{label}</span>
      <span dir="ltr" className="font-mono text-lg tabular-nums">{number}</span>
    </a>
  );
}
