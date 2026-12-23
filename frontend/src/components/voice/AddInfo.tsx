"use client";
import { useRef, useState } from "react";
import { Camera, Check, Loader2, MapPin, Phone } from "lucide-react";
import { useCitizenLocation } from "@/lib/hooks/useCitizenLocation";
import { shrinkImage } from "@/lib/image";
import { incidents } from "@/lib/services";
import type { Incident, MissingReportInfo } from "@/lib/types";
import { saveVoicePhone, type VoiceCopy } from "@/lib/voice/copy";

/** Asks the reporter for what the department still needs. Each item is one tap and optional. */
export function AddInfo({
  incident,
  missing,
  copy: c,
  onAdded,
}: {
  incident: Incident;
  missing: MissingReportInfo[];
  copy: VoiceCopy;
  onAdded: () => void;
}) {
  const loc = useCitizenLocation();
  const photoInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<MissingReportInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const who = { code: incident.code, verification_code: incident.guest_tracking_code ?? "" };

  async function add(kind: MissingReportInfo, failText: string, work: () => Promise<unknown>) {
    setBusy(kind);
    setError(null);
    try {
      await work();
      onAdded();
    } catch {
      setError(failText);
    } finally {
      setBusy(null);
    }
  }

  const addPlace = () =>
    add("place", c.placeMissing, async () => {
      const fix = await loc.requestGps();
      if (!fix) throw new Error("no position");
      await incidents.addInfo(who, { place: { latitude: fix.lat, longitude: fix.lon } });
    });

  const addPhoto = (file: File | undefined) => {
    if (file) void add("photo", c.failed, async () => incidents.addInfo(who, { photo: await shrinkImage(file) }));
  };

  const addPhone = () =>
    add("phone", c.failed, async () => {
      await incidents.addInfo(who, { phone: phone.trim() });
      saveVoicePhone(phone.trim());
    });

  const button = "flex min-h-[64px] items-center justify-center gap-3 rounded-2xl border-2 border-ct-border px-4 text-lg font-bold text-ct-text disabled:opacity-50";
  return (
    <section className="flex flex-col gap-3 rounded-3xl border-2 border-[#E9A23B]/60 bg-ct-surface p-4" data-testid="add-info">
      <h2 className="text-lg font-extrabold text-ct-text">{c.addMore}</h2>
      {missing.includes("place") && (
        <button type="button" onClick={() => void addPlace()} disabled={busy !== null} className={button}>
          {busy === "place" ? <Loader2 className="h-7 w-7 animate-spin" aria-hidden /> : <MapPin className="h-7 w-7" aria-hidden />} {c.sendPlace}
        </button>
      )}
      {missing.includes("photo") && (
        <>
          <button type="button" onClick={() => photoInput.current?.click()} disabled={busy !== null} className={button}>
            {busy === "photo" ? <Loader2 className="h-7 w-7 animate-spin" aria-hidden /> : <Camera className="h-7 w-7" aria-hidden />} {c.photo}
          </button>
          <input ref={photoInput} type="file" accept="image/*" capture="environment" hidden onChange={(e) => addPhoto(e.target.files?.[0])} />
        </>
      )}
      {missing.includes("phone") && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void addPhone();
          }}
        >
          <label className="flex min-h-[64px] min-w-0 flex-1 items-center gap-3 rounded-2xl border-2 border-ct-border px-4 focus-within:border-[#0b8a99]">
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
          <button
            type="submit"
            aria-label={c.send}
            disabled={busy !== null || phone.replace(/\D/g, "").length < 7}
            className="grid min-h-[64px] w-16 shrink-0 place-items-center rounded-2xl bg-[#15803d] text-white disabled:opacity-40"
          >
            {busy === "phone" ? <Loader2 className="h-7 w-7 animate-spin" aria-hidden /> : <Check className="h-8 w-8" aria-hidden />}
          </button>
        </form>
      )}
      {error && <p role="alert" className="text-lg font-bold text-[#991b1b] dark:text-red-200">{error}</p>}
    </section>
  );
}
