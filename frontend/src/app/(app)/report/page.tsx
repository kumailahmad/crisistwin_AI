"use client";
import { TrackingSteps } from "@/components/incidents/TrackingSteps";
import { PendingLocationFix } from "@/components/incidents/PendingLocationFix";
import { formatCoords } from "@/lib/utils/location";
import { IncidentTypeIcon } from "@/components/incidents/IncidentTypeIcon";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  Flag,
  MapPin,
  Mic,
  Phone,
  Save,
  ShieldAlert,
  Trash2,
  UploadCloud,
  WifiOff,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Modal,
  Notice,
  PageHeader,
  Select,
  Skeleton,
  Textarea,
  useToast,
} from "@/components/ui";
import type { Picked } from "@/components/incidents/LocationPicker";
import {
  EvidencePhoto,
  MAX_PHOTOS,
  mediaVerificationBadge,
  type EvidencePhotoItem,
} from "@/components/incidents/Photos";
import { useAuth } from "@/lib/auth/AuthContext";
import { saveGuestReceipt } from "@/lib/auth/token";
import { cn } from "@/lib/cn";
import { STATIC_DISTRICTS } from "@/lib/data/districtsStatic";
import { fmtDate, useAsync } from "@/lib/hooks";
import { incidents } from "@/lib/services";
import { slicePage } from "@/lib/utils/perf";
import { useT } from "@/lib/i18n/LanguageContext";

const LocationPicker = dynamic(
  () => import("@/components/incidents/LocationPicker").then((m) => m.LocationPicker),
  { ssr: false, loading: () => <Skeleton className="h-[360px] w-full" /> }
);
const PhotoPicker = dynamic(
  () => import("@/components/incidents/Photos").then((m) => m.PhotoPicker),
  { ssr: false, loading: () => <Skeleton className="h-44 w-full" /> }
);
const TrackReportBox = dynamic(
  () => import("@/components/incidents/TrackReportBox").then((m) => m.TrackReportBox),
  { ssr: false, loading: () => <Skeleton className="h-44 w-full" /> }
);
import {
  INCIDENT_TYPES,
  SEVERITY,
  STATUS_LABEL,
  type Incident,
  type IncidentSeverity,
  type IncidentStatus,
  type IncidentType,
} from "@/lib/types";
import {
  createOfflineDraft,
  loadOfflineDrafts,
  removeOfflineDraft,
  saveOfflineDraft,
  type OfflineIncidentDraft,
} from "@/lib/utils/offlineDrafts";

const statusTone: Record<IncidentStatus, "amber" | "green" | "red" | "cyan"> = {
  pending: "amber",
  under_review: "cyan",
  verified: "green",
  response_assigned: "cyan",
  resolved: "green",
  rejected: "red",
};

const PRIMARY_TYPES = INCIDENT_TYPES.filter((t) => t.citizenPrimary);
const typeLabel = (t: string) => INCIDENT_TYPES.find((x) => x.value === t);

const STEP_TITLES = ["What happened?", "Photo", "Where?", "Details", "Send"] as const;

export default function ReportEmergencyPage() {
  const { demo, user } = useAuth();
  const toast = useToast();
  const { t } = useT();

  const [step, setStep] = useState(1);
  const [type, setType] = useState<IncidentType>("flood");
  const [severity, setSeverity] = useState<IncidentSeverity>("high");
  const [evidenceItems, setEvidenceItems] = useState<EvidencePhotoItem[]>([]);
  const [evidenceLimits, setEvidenceLimits] = useState({ maxImages: MAX_PHOTOS, maxBytes: 8 * 1024 * 1024 });
  const verifySeqRef = useRef<Record<string, number>>({});
  const evidenceItemsRef = useRef<EvidencePhotoItem[]>([]);
  evidenceItemsRef.current = evidenceItems;
  const [loc, setLoc] = useState<Picked | null>(null);
  const [manualDistrict, setManualDistrict] = useState("");
  const [desc, setDesc] = useState("");
  const [place, setPlace] = useState("");
  const [phone, setPhone] = useState("");
  const [people, setPeople] = useState("");
  const [busy, setBusy] = useState(false);
  const [stepErr, setStepErr] = useState<string | null>(null);

  const [done, setDone] = useState<Incident | null>(null);
  const [view, setView] = useState<Incident | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);

  const [online, setOnline] = useState(true);
  const [drafts, setDrafts] = useState<OfflineIncidentDraft[]>([]);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const [flagTarget, setFlagTarget] = useState<Incident | null>(null);
  const [flagReason, setFlagReason] = useState("");
  const [flagBusy, setFlagBusy] = useState(false);

  const mine = useAsync(
    () => (user ? incidents.mine().catch(() => []) : Promise.resolve([])),
    [user?.id],
    user ? `my-incidents-${user.id}` : undefined,
    { enabled: Boolean(user), ttlMs: 15_000 }
  );
  const [pubVisibleCount, setPubVisibleCount] = useState(10);
  const pub = useAsync(() => incidents.public().catch(() => []), [], "public-incidents", {
    ttlMs: 30_000,
  });
  const pagedPublic = slicePage(pub.data ?? [], pubVisibleCount);

  useEffect(() => {
    setDrafts(loadOfflineDrafts());
    if (typeof navigator !== "undefined") setOnline(navigator.onLine);
    const onUp = () => setOnline(true);
    const onDown = () => setOnline(false);
    window.addEventListener("online", onUp);
    window.addEventListener("offline", onDown);
    incidents
      .evidenceConfig()
      .then((cfg) => {
        if (cfg?.max_images && cfg?.max_bytes) {
          setEvidenceLimits({ maxImages: cfg.max_images, maxBytes: cfg.max_bytes });
        }
      })
      .catch(() => undefined);
    return () => {
      window.removeEventListener("online", onUp);
      window.removeEventListener("offline", onDown);
      evidenceItemsRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    };
  }, []);

  async function runEvidenceCheck(itemId: string, file: File, targetType: IncidentType, contextDesc: string) {
    const seq = (verifySeqRef.current[itemId] ?? 0) + 1;
    verifySeqRef.current[itemId] = seq;
    setEvidenceItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? { ...it, status: "checking", progress: 45, message: null, verification: null }
          : it
      )
    );
    try {
      if (demo || (typeof navigator !== "undefined" && !navigator.onLine)) {
        if (verifySeqRef.current[itemId] !== seq) return;
        setEvidenceItems((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? {
                  ...it,
                  status: "pending_review",
                  progress: 100,
                  message: "Offline or preview mode: photo will be verified when submitted.",
                  verification: null,
                }
              : it
          )
        );
        return;
      }

      const res = await incidents.verifyEvidence(file, targetType, contextDesc.trim() || undefined);
      if (verifySeqRef.current[itemId] !== seq) return;
      setEvidenceItems((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? {
                ...it,
                status: res.status,
                progress: 100,
                message: res.user_message,
                verification: res,
              }
            : it
        )
      );
    } catch (err) {
      if (verifySeqRef.current[itemId] !== seq) return;
      const apiStatus = (err as { status?: number })?.status ?? 0;
      const errMsg = (err as Error)?.message || "Could not verify image automatically.";
      const isValidationRejection = apiStatus === 422 || apiStatus === 400;
      setEvidenceItems((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? {
                ...it,
                status: isValidationRejection ? "rejected" : "pending_review",
                progress: 100,
                message: isValidationRejection
                  ? errMsg
                  : "Automatic image check is temporarily unavailable. This photo will be held for manual administrator review.",
                verification: null,
              }
            : it
        )
      );
    }
  }

  function handleAddEvidenceFiles(prepared: { file: File; originalName: string }[]) {
    setStepErr(null);
    const created: EvidencePhotoItem[] = prepared.map(({ file, originalName }) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      originalName,
      previewUrl: URL.createObjectURL(file),
      status: "checking",
      progress: 25,
      message: null,
      verification: null,
    }));
    setEvidenceItems((prev) => [...prev, ...created]);
    for (const item of created) {
      void runEvidenceCheck(item.id, item.file, type, desc);
    }
  }

  function handleReplaceEvidenceFile(id: string, prepared: { file: File; originalName: string }) {
    setStepErr(null);
    const nextUrl = URL.createObjectURL(prepared.file);
    setEvidenceItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        URL.revokeObjectURL(it.previewUrl);
        return {
          ...it,
          file: prepared.file,
          originalName: prepared.originalName,
          previewUrl: nextUrl,
          status: "checking",
          progress: 25,
          message: null,
          verification: null,
        };
      })
    );
    void runEvidenceCheck(id, prepared.file, type, desc);
  }

  function handleRemoveEvidenceFile(id: string) {
    setStepErr(null);
    delete verifySeqRef.current[id];
    setEvidenceItems((prev) => {
      const target = prev.find((x) => x.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((x) => x.id !== id);
    });
  }

  function handleSelectType(nextType: IncidentType) {
    setType(nextType);
    if (evidenceItemsRef.current.length > 0 && nextType !== type) {
      for (const item of evidenceItemsRef.current) {
        void runEvidenceCheck(item.id, item.file, nextType, desc);
      }
    }
  }

  function applyManualDistrict(name: string) {
    setManualDistrict(name);
    setStepErr(null);
    if (!name) return;
    // A district alone is not a location. Keep coordinates empty (the report is marked
    // "location pending") instead of placing a pin at the district centre.
    if (!place.trim() || place.endsWith("(selected by reporter)")) setPlace(`${name} district (selected by reporter)`);
  }

  function validateStep(targetStep = step): string | null {
    if (targetStep === 3 && !loc && place.trim().length < 3) {
      return "Share your GPS location, tap the map, or select your district and describe the place.";
    }
    if (targetStep === 4) {
      if (desc.trim().length < 10) {
        return "Please enter a short description of at least 10 characters.";
      }
      if (phone.trim() && !/^[+0-9][0-9 \-()]{5,24}$/.test(phone.trim())) {
        return "Enter a valid follow-up phone number or leave it blank.";
      }
    }
    return null;
  }

  function nextStep() {
    const err = validateStep(step);
    if (err) {
      setStepErr(err);
      return;
    }
    setStepErr(null);
    setStep((s) => Math.min(5, s + 1));
  }

  function prevStep() {
    setStepErr(null);
    setStep((s) => Math.max(1, s - 1));
  }

  function saveLocalDraft() {
    const errLoc = validateStep(3);
    const errDesc = validateStep(4);
    if (errLoc || errDesc) {
      setStepErr(errLoc || errDesc);
      return;
    }
    const draft = createOfflineDraft({
      type,
      severity,
      description: desc.trim(),
      latitude: loc?.lat ?? null,
      longitude: loc?.lon ?? null,
      accuracy_m: loc?.accuracy ?? null,
      location_source: loc?.source ?? "none",
      place_text: place.trim() || undefined,
      contact_phone: phone.trim() || undefined,
      people_affected: people ? Number(people) : null,
    });
    setDrafts(saveOfflineDraft(draft));
    resetWizard();
    toast("ok", t("Saved locally on this device as an unsubmitted draft."));
  }

  async function submitReport() {
    const errLoc = validateStep(3);
    const errDesc = validateStep(4);
    if (errLoc || errDesc) {
      setStepErr(errLoc || errDesc);
      return;
    }
    if (evidenceItems.some((i) => i.status === "checking")) {
      setStepErr("Please wait a moment while uploaded evidence images finish checking.");
      return;
    }
    if (evidenceItems.some((i) => i.status === "rejected")) {
      setStepErr("Please remove or replace rejected photo(s) in Step 2 before submitting.");
      return;
    }
    if (!online && !demo) {
      saveLocalDraft();
      return;
    }
    setBusy(true);
    setStepErr(null);
    try {
      const tokens = evidenceItems.map((i) => i.verification?.evidence_token || "");
      const r = await incidents.submit(
        {
          type,
          severity,
          description: desc.trim(),
          latitude: loc?.lat ?? null,
          longitude: loc?.lon ?? null,
          accuracy_m: loc?.accuracy ?? null,
          location_source: loc?.source ?? "none",
          place_text: place.trim() || undefined,
          contact_phone: phone.trim() || undefined,
          people_affected: people ? Number(people) : null,
        },
        evidenceItems.map((i) => i.file),
        tokens.some(Boolean) ? tokens : undefined
      );
      if (r.guest_tracking_code) {
        saveGuestReceipt({
          code: r.code,
          verification_code: r.guest_tracking_code,
          type: r.type,
          district_name: r.district_name,
          created_at: r.created_at,
        });
      }
      setDone(r);
      if (user) mine.reload();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      toast("err", (err as Error).message);
      setStepErr((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function retryDraft(d: OfflineIncidentDraft) {
    if (!online && !demo) {
      toast("err", t("Still offline. Connect to the internet to submit."));
      return;
    }
    setRetryingId(d.local_id);
    try {
      const r = await incidents.submit(
        {
          type: d.type,
          severity: d.severity,
          description: d.description,
          latitude: d.latitude,
          longitude: d.longitude,
          accuracy_m: d.accuracy_m,
          location_source: d.location_source,
          place_text: d.place_text,
          contact_phone: d.contact_phone,
          people_affected: d.people_affected,
        },
        []
      );
      setDrafts(removeOfflineDraft(d.local_id));
      if (r.guest_tracking_code) {
        saveGuestReceipt({
          code: r.code,
          verification_code: r.guest_tracking_code,
          type: r.type,
          district_name: r.district_name,
          created_at: r.created_at,
        });
      }
      setDone(r);
      if (user) mine.reload();
      toast("ok", `Draft submitted (${r.code})`);
    } catch (err) {
      toast("err", (err as Error).message);
    } finally {
      setRetryingId(null);
    }
  }

  async function submitFlag() {
    if (!flagTarget || flagReason.trim().length < 5) return;
    setFlagBusy(true);
    try {
      await incidents.flag(flagTarget.id, flagReason.trim());
      toast("ok", t("Feedback flagged for administrator review"));
      setFlagTarget(null);
      setFlagReason("");
      pub.reload();
    } catch (err) {
      toast("err", (err as Error).message);
    } finally {
      setFlagBusy(false);
    }
  }

  function resetWizard() {
    evidenceItems.forEach((it) => URL.revokeObjectURL(it.previewUrl));
    verifySeqRef.current = {};
    setDone(null);
    setStep(1);
    setType("flood");
    setSeverity("high");
    setEvidenceItems([]);
    setLoc(null);
    setManualDistrict("");
    setDesc("");
    setPlace("");
    setPhone("");
    setPeople("");
    setStepErr(null);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        title={t("Report Emergency")}
        subtitle={t("5 easy steps. Takes about 1 minute.")}
      />

      <Link
        href="/voice"
        className="flex min-h-[72px] items-center gap-4 rounded-2xl bg-[#b91c25] px-5 text-lg font-extrabold text-white hover:bg-[#991b1b]"
      >
        <Mic className="h-9 w-9 shrink-0" aria-hidden />
        <span>
          {t("Press and speak")}
          <span className="ct-urdu block text-sm font-semibold" dir="rtl">
            اردو · <span lang="ps">پښتو</span> · بلوچی
          </span>
        </span>
      </Link>

      {/* Immediate Danger Banner */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#DC454D]/40 bg-[#DC454D]/10 p-3.5 text-sm text-ct-text">
        <ShieldAlert className="h-5 w-5 shrink-0 text-[#DC454D]" />
        <p className="min-w-[200px] flex-1">
          <strong>{t("Life in danger?")}</strong> {t("Call 1122 or 15 first.")}
        </p>
        <a
          href="tel:1122"
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#DC454D] px-4 py-2 font-bold text-white hover:bg-[#c53a42]"
        >
          <Phone className="h-4 w-4" />
          1122
        </a>
        <a
          href="tel:15"
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#DC454D] px-4 py-2 font-bold text-[#b91c25] hover:bg-[#DC454D]/10 dark:text-red-200"
        >
          <Phone className="h-4 w-4" />
          15
        </a>
      </div>

      {!online && (
        <Notice>
          <span className="flex items-center gap-2 font-semibold">
            <WifiOff className="h-4 w-4 shrink-0" /> {t("Offline mode: saved drafts stay in this browser until connectivity returns.")}
          </span>
        </Notice>
      )}

      {/* Offline Drafts Queue */}
      {drafts.length > 0 && (
        <Card className="border-[#E9A23B]/50">
          <CardHeader
            title={`Saved Offline Drafts (${drafts.length})`}
            subtitle={t("Stored locally on this device — not submitted yet")}
          />
          <ul className="divide-y divide-ct-border">
            {drafts.map((d) => (
              <li key={d.local_id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Badge tone="amber">{t("Unsubmitted Draft")}</Badge>
                    <span className="text-xs font-medium text-ct-secondary">
                      {typeLabel(d.type)?.label ?? d.type}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-1 text-ct-text">{d.description}</p>
                  <p className="text-[11px] text-ct-muted tabular-nums">
                    {t("Saved")} {fmtDate(d.saved_at)} · {formatCoords(d.latitude, d.longitude, 3)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDrafts(removeOfflineDraft(d.local_id))}
                    aria-label={t("Discard draft")}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="sm" loading={retryingId === d.local_id} onClick={() => retryDraft(d)}>
                    <UploadCloud className="h-3.5 w-3.5" />
                    {t("Submit now")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Confirmation or 5-Step Wizard */}
      {done ? (
        <Card className="animate-fadeUp border-emerald-500/40 p-5 text-center sm:p-7">
          <CheckCircle2 className="mx-auto h-14 w-14 text-[#16A34A]" />
          <h2 className="mt-2 text-2xl font-extrabold text-ct-text">{t("Report sent")}</h2>
          <p className="mt-1 text-sm text-ct-secondary">{t("Write these down or take a screenshot.")}</p>

          <div className={cn("mx-auto mt-4 grid max-w-md gap-3", done.guest_tracking_code ? "grid-cols-2" : "grid-cols-1")}>
            <div className="rounded-2xl border-2 border-[#21C7D9] bg-[#21C7D9]/10 p-3">
              <p className="text-xs font-bold text-[#0b7280] dark:text-[#21C7D9]">{t("Tracking number")}</p>
              <p
                className="mt-1 font-mono text-3xl font-black tracking-[0.15em] text-ct-text sm:text-4xl"
                data-testid="ref-code"
                dir="ltr"
              >
                {done.code}
              </p>
            </div>
            {done.guest_tracking_code && (
              <div className="rounded-2xl border-2 border-[#E9A23B] bg-[#E9A23B]/10 p-3">
                <p className="text-xs font-bold text-amber-800 dark:text-amber-200">{t("PIN")}</p>
                <p
                  className="mt-1 font-mono text-3xl font-black tracking-[0.2em] text-ct-text sm:text-4xl"
                  data-testid="guest-pin"
                  dir="ltr"
                >
                  {done.guest_tracking_code}
                </p>
              </div>
            )}
          </div>
          {done.guest_tracking_code && (
            <p className="mx-auto mt-2 max-w-md text-xs text-ct-secondary">
              {t("Keep the PIN private. You need both to check your report.")}
            </p>
          )}

          <div className="mx-auto mt-5 max-w-md rounded-xl border border-ct-border bg-ct-soft p-3.5 text-start">
            <p className="text-sm font-semibold text-ct-text">
              {t("Status")}: {t(STATUS_LABEL[done.status])}
            </p>
            <p className="mt-1 text-xs text-ct-secondary">
              {t("A person will check your report. Watch the status below.")}
            </p>
            {Boolean(done.district_name || done.photo_count) && (
              <p className="mt-1 text-xs text-ct-muted">
                {done.district_name ? `${t("District")}: ${t(done.district_name)}. ` : ""}
                {done.photo_count ? t("{n} photo(s) attached.", { n: done.photo_count }) : ""}
              </p>
            )}
          </div>

          {!!done.similar_nearby && (
            <p className="mx-auto mt-3 max-w-md rounded-xl border border-[#E9A23B]/45 bg-[#E9A23B]/12 p-2.5 text-xs font-medium text-ct-text">
              {t("{n} similar report(s) were filed nearby in the last 24 hours.", { n: done.similar_nearby })}
            </p>
          )}

          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button onClick={resetWizard}>{t("Send another report")}</Button>
            {user && (
              <Button variant="outline" onClick={() => setView(done)}>
                {t("See progress")}
              </Button>
            )}
          </div>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          {/* Stepper Progress Header */}
          <div className="border-b border-ct-border bg-ct-soft/60 px-5 py-4">
            <div className="flex items-center justify-between text-xs font-semibold text-ct-secondary">
              <span>{t("Step {n} of 5", { n: step })}</span>
              <span>{t(STEP_TITLES[step - 1])}</span>
            </div>
            <div className="mt-2.5 grid grid-cols-5 gap-1.5" aria-label={t("Reporting progress")}>
              {STEP_TITLES.map((title, idx) => {
                const n = idx + 1;
                const doneStep = n < step;
                const activeStep = n === step;
                return (
                  <button
                    key={title}
                    type="button"
                    onClick={() => {
                      if (n < step) {
                        setStepErr(null);
                        setStep(n);
                      }
                    }}
                    aria-label={`${t("Step {n} of 5", { n })}: ${t(title)}`}
                    className={cn(
                      "h-2.5 rounded-full transition",
                      activeStep
                        ? "bg-[#21C7D9]"
                        : doneStep
                          ? "bg-[#16A34A] cursor-pointer"
                          : "bg-ct-border cursor-default"
                    )}
                  />
                );
              })}
            </div>
          </div>

          <div className="p-5 sm:p-7">
            {/* STEP 1: Select emergency type */}
            {step === 1 && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold text-ct-text">{t("What happened?")}</h2>
                  <p className="mt-1 text-sm text-ct-muted">{t("Tap one picture.")}</p>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {PRIMARY_TYPES.map((it) => (
                    <button
                      type="button"
                      key={it.value}
                      onClick={() => handleSelectType(it.value)}
                      aria-pressed={type === it.value}
                      className={cn(
                        "flex min-h-[104px] flex-col items-center justify-center gap-2 rounded-2xl border-2 p-3 text-center text-base font-bold transition",
                        type === it.value
                          ? "border-[#21C7D9] bg-[#21C7D9]/15 text-ct-text ring-2 ring-[#21C7D9]/30"
                          : "border-ct-border bg-ct-surface text-ct-secondary hover:border-[#21C7D9]/60 hover:text-ct-text"
                      )}
                    >
                      <IncidentTypeIcon type={it.value} className="h-9 w-9" />
                      <span>{t(it.label)}</span>
                    </button>
                  ))}
                </div>

                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-ct-muted">
                    {t("How serious?")}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(Object.keys(SEVERITY) as IncidentSeverity[]).map((s) => (
                      <button
                        type="button"
                        key={s}
                        onClick={() => setSeverity(s)}
                        aria-pressed={severity === s}
                        className={cn(
                          "inline-flex min-h-[48px] flex-1 items-center justify-center whitespace-nowrap rounded-xl border-2 px-4 py-2 text-sm font-bold transition",
                          severity === s
                            ? "border-ct-text bg-[#0B1424] text-white dark:bg-[#21C7D9] dark:text-[#0B1424]"
                            : "border-ct-border bg-ct-surface text-ct-secondary hover:border-[#21C7D9]"
                        )}
                      >
                        <span className="me-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: SEVERITY[s].color }} aria-hidden />
                        {t(SEVERITY[s].label)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* STEP 2: Upload photograph or use phone camera */}
            {step === 2 && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-xl font-bold text-ct-text">{t("Add a photo (optional)")}</h2>
                  <p className="mt-1 text-sm text-ct-muted">{t("Take a photo of the problem. No photo? Press Next.")}</p>
                </div>
                <PhotoPicker
                  items={evidenceItems}
                  maxImages={evidenceLimits.maxImages}
                  maxBytes={evidenceLimits.maxBytes}
                  onAddFiles={handleAddEvidenceFiles}
                  onReplaceFile={handleReplaceEvidenceFile}
                  onRemove={handleRemoveEvidenceFile}
                  onError={(m) => toast("err", m)}
                />
              </div>
            )}

            {/* STEP 3: Get current GPS location */}
            {step === 3 && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-xl font-bold text-ct-text">{t("Where is it?")}</h2>
                  <p className="mt-1 text-sm text-ct-muted">{t("Press the location button, or pick your district below.")}</p>
                </div>

                <LocationPicker
                  value={loc}
                  onChange={(p) => {
                    setLoc(p);
                    setStepErr(null);
                  }}
                />

                <div className="rounded-2xl border border-ct-border bg-ct-soft/60 p-4">
                  <Field
                    label={t("No GPS? Select your district")}
                    hint={t("Without a pin your report is marked “location pending”. Responders will ask you for the exact place.")}
                  >
                    <Select
                      value={manualDistrict}
                      onChange={(e) => applyManualDistrict(e.target.value)}
                      aria-label={t("Manually select district")}
                    >
                      <option value="">{t("Select a Balochistan district…")}</option>
                      {[...STATIC_DISTRICTS]
                        .map((d) => d.name)
                        .sort((a, b) => a.localeCompare(b))
                        .map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                    </Select>
                  </Field>
                </div>
              </div>
            )}

            {/* STEP 4: Short description */}
            {step === 4 && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-xl font-bold text-ct-text">{t("Tell us a little")}</h2>
                  <p className="mt-1 text-sm text-ct-muted">{t("What happened? How many people? What help is needed? Urdu or English is fine.")}</p>
                </div>
                <Field
                  label={t("What is happening?")}
                  hint={t("Minimum 10 characters.")}
                >
                  <Textarea
                    value={desc}
                    onChange={(e) => {
                      setDesc(e.target.value);
                      setStepErr(null);
                    }}
                    maxLength={2000}
                    placeholder={t("e.g. Heavy floodwater entered homes near the main bridge; families need rescue.")}
                  />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t("Landmark or street (optional)")}>
                    <Input
                      value={place}
                      onChange={(e) => setPlace(e.target.value)}
                      maxLength={255}
                      placeholder={t("e.g. Near Sibi Road bridge")}
                    />
                  </Field>
                  <Field label={t("People affected (optional)")}>
                    <Input
                      inputMode="numeric"
                      value={people}
                      onChange={(e) => setPeople(e.target.value.replace(/\D/g, "").slice(0, 7))}
                      placeholder={t("Approximate count")}
                    />
                  </Field>
                </div>
                <Field
                  label={t("Contact phone for responders (optional)")}
                  hint={t("Visible only to response administrators.")}
                >
                  <Input
                    type="tel"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      setStepErr(null);
                    }}
                    placeholder="+92 3xx xxxxxxx"
                  />
                </Field>
              </div>
            )}

            {/* STEP 5: Submit emergency report */}
            {step === 5 && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-xl font-bold text-ct-text">{t("Check and send")}</h2>
                  <p className="mt-1 text-sm text-ct-muted">{t("Is everything right? Then press the red button.")}</p>
                </div>
                <dl className="divide-y divide-ct-border rounded-2xl border border-ct-border bg-ct-soft/40 text-sm">
                  <div className="flex justify-between gap-4 px-4 py-3">
                    <dt className="text-ct-muted">{t("What happened?")}</dt>
                    <dd className="font-semibold text-ct-text">
                      {t(typeLabel(type)?.label ?? "Other")} ({t(SEVERITY[severity].label)})
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 px-4 py-3">
                    <dt className="text-ct-muted">{t("Photo")}</dt>
                    <dd className="font-semibold text-ct-text">{evidenceItems.length}</dd>
                  </div>
                  <div className="flex justify-between gap-4 px-4 py-3">
                    <dt className="text-ct-muted">{t("Where?")}</dt>
                    <dd className="text-right font-mono text-xs font-semibold text-ct-text tabular-nums">
                      {loc ? `${loc.lat.toFixed(4)}°N, ${loc.lon.toFixed(4)}°E` : t("Location pending")}
                      {place ? ` · ${place}` : ""}
                    </dd>
                  </div>
                  <div className="px-4 py-3">
                    <dt className="text-ct-muted">{t("Details")}</dt>
                    <dd className="mt-1 whitespace-pre-wrap text-ct-text">{desc.trim()}</dd>
                  </div>
                </dl>

                {evidenceItems.length > 0 && (
                  <div className="space-y-2 rounded-2xl border border-ct-border bg-ct-soft/30 p-3.5">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-ct-text">{t("Evidence Verification Status")}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setStepErr(null);
                          setStep(2);
                        }}
                        className="text-xs font-semibold text-[#0b8a99] hover:underline dark:text-[#21C7D9]"
                      >
                        {t("Manage photos")}
                      </button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {evidenceItems.map((it) => {
                        const meta = mediaVerificationBadge(it.status);
                        return (
                          <div
                            key={it.id}
                            className="flex items-center gap-2.5 rounded-xl border border-ct-border bg-ct-surface p-2 text-xs"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={it.previewUrl} alt={it.originalName} className="h-11 w-11 shrink-0 rounded-lg object-cover" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium text-ct-text">{it.originalName}</p>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                <Badge tone={meta.tone}>{t(meta.label)}</Badge>
                              </div>
                              {it.message && it.status !== "verified" && (
                                <p className="mt-0.5 line-clamp-2 text-[11px] text-ct-muted">{it.message}</p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {stepErr && (
              <div
                role="alert"
                className="mt-5 rounded-xl border border-[#DC454D]/40 bg-[#DC454D]/10 px-4 py-3 text-sm font-medium text-[#b91c25] dark:text-red-200"
              >
                {t(stepErr)}
              </div>
            )}

            {/* Wizard Navigation Footer */}
            <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-ct-border pt-5">
              {step > 1 ? (
                <Button type="button" variant="outline" onClick={prevStep}>
                  <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
                  {t("Back")}
                </Button>
              ) : (
                <span className="text-xs text-ct-muted">{t("False reports delay emergency help.")}</span>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {step === 5 && !demo && (
                  <Button type="button" variant="outline" onClick={saveLocalDraft}>
                    <Save className="h-4 w-4" />
                    {t("Save Offline Draft")}
                  </Button>
                )}

                {step < 5 ? (
                  <Button type="button" variant="navy" size="lg" onClick={nextStep} className="min-w-[140px]">
                    {step === 2 && evidenceItems.length === 0 ? t("Skip") : t("Next")}
                    <ArrowRight className="h-5 w-5 rtl:rotate-180" />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="emergency"
                    size="lg"
                    loading={busy}
                    disabled={evidenceItems.some((i) => i.status === "checking" || i.status === "rejected")}
                    onClick={submitReport}
                  >
                    <ShieldAlert className="h-5 w-5" />
                    {evidenceItems.some((i) => i.status === "checking")
                      ? t("Checking evidence…")
                      : online || demo
                        ? t("Send report")
                        : t("Save Offline Draft")}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* My Submitted Reports / Track Guest Report */}
      <section id="track" aria-labelledby="mine-h" className="scroll-mt-20 space-y-3">
        <h2 id="mine-h" className="flex items-center gap-2 text-lg font-bold text-ct-text">
          <ClipboardList className="h-5 w-5 text-[#0b8a99] dark:text-[#21C7D9]" />
          {user ? t("My Reports & Progress") : t("Track My Report")}
        </h2>
        {!user ? (
          <TrackReportBox
            initialCode={done?.code ?? ""}
            initialPin={done?.guest_tracking_code ?? ""}
          />
        ) : mine.loading ? (
          <Skeleton className="h-24 w-full" />
        ) : mine.data?.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {mine.data.map((i) => (
              <button
                key={i.id}
                onClick={() => setView(i)}
                className="rounded-2xl border border-ct-border bg-ct-surface p-4 text-left shadow-card transition hover:border-[#21C7D9]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-[#0b8a99] dark:text-[#21C7D9] tabular-nums">
                    {i.code}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {i.assigned_team && <Badge tone="cyan">{i.assigned_team}</Badge>}
                    <Badge tone={statusTone[i.status]}>{STATUS_LABEL[i.status]}</Badge>
                  </div>
                </div>
                <p className="mt-2 font-semibold text-ct-text">
                  {typeLabel(i.type)?.label ?? i.type.replace(/_/g, " ")}
                </p>
                <p className="mt-1 line-clamp-2 text-sm text-ct-secondary">{i.description}</p>
                <p className="mt-2 flex items-center gap-1 text-[11px] text-ct-muted tabular-nums">
                  <MapPin className="h-3 w-3 shrink-0" />
                  {(i.district_name && t(i.district_name)) ?? i.place_text ?? formatCoords(i.latitude, i.longitude, 3)} ·{" "}
                  {fmtDate(i.created_at)}
                  {i.photo_count ? ` · ${i.photo_count} photo(s)` : ""}
                </p>
              </button>
            ))}
          </div>
        ) : (
          <Card>
            <EmptyState
              title={t("No submitted reports yet")}
              text={t("Reports you submit appear here with their tracking number and progress.")}
            />
          </Card>
        )}
      </section>

      {/* Verified Public Incidents */}
      {!demo && (
        <section aria-labelledby="pub-h" className="space-y-3">
          <div>
            <h2 id="pub-h" className="text-lg font-bold text-ct-text">
              {t("Verified Community Reports")}
            </h2>
            <p className="text-xs text-ct-muted">
              {t("Only administrator-verified incidents appear here without reporter personal details.")}
            </p>
          </div>
          {pub.loading ? (
            <Skeleton className="h-20 w-full" />
          ) : pub.data?.length ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                {pagedPublic.visible.map((inc) => (
                  <Card key={inc.id} className="p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ct-text">
                        {typeLabel(inc.type)?.label ?? inc.type.replace(/_/g, " ")}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Badge tone={statusTone[inc.status]}>{STATUS_LABEL[inc.status]}</Badge>
                        {inc.assigned_team && <Badge tone="cyan">{inc.assigned_team}</Badge>}
                      </div>
                    </div>
                    <p className="mt-1.5 text-sm text-ct-secondary">{inc.description}</p>
                    <div className="mt-3 flex items-center justify-between text-xs text-ct-muted">
                      <span className="tabular-nums">
                        {(inc.district_name && t(inc.district_name)) ?? t("Balochistan")} · {fmtDate(inc.created_at)}
                      </span>
                      {user && (
                        <button
                          type="button"
                          onClick={() => {
                            setFlagTarget(inc);
                            setFlagReason("");
                          }}
                          className="inline-flex items-center gap-1 font-medium text-amber-700 hover:underline dark:text-amber-300"
                        >
                          <Flag className="h-3 w-3" /> {t("Flag update")}
                        </button>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
              {pagedPublic.hasMore && (
                <div className="flex justify-center">
                  <Button variant="outline" size="sm" onClick={() => setPubVisibleCount((n) => n + 10)}>
                    {t("Show more reports (")}{pagedPublic.remaining} {t("remaining)")}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <Card>
              <EmptyState
                title={t("No verified community incidents")}
                text={t("Verified incidents approved by administrators appear here.")}
              />
            </Card>
          )}
        </section>
      )}

      {/* Report Detail Modal */}
      <Modal open={!!view} onClose={() => setView(null)} title={view ? `Report ${view.code}` : ""} wide>
        {view && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge tone={statusTone[view.status]}>{STATUS_LABEL[view.status]}</Badge>
              <Badge>{typeLabel(view.type)?.label ?? view.type}</Badge>
              <Badge>{t(SEVERITY[view.severity].label)} {t("urgency")}</Badge>
              {view.assigned_team && <Badge tone="cyan">{t("Team:")} {view.assigned_team}</Badge>}
            </div>
            <p className="whitespace-pre-wrap text-ct-text">{view.description}</p>
            {view.tracking && view.tracking.length > 0 && (
              <div className="rounded-xl border border-ct-border bg-ct-soft p-3.5">
                <TrackingSteps steps={view.tracking} />
              </div>
            )}
            {view.latitude === null && view.status !== "rejected" && view.status !== "resolved" && (
              <PendingLocationFix
                incidentId={view.id}
                onSaved={(msg) => {
                  toast("ok", msg);
                  setView(null);
                  if (user) mine.reload();
                }}
                onError={(m) => toast("err", m)}
              />
            )}
            <p className="font-mono text-xs text-ct-muted tabular-nums">
              {formatCoords(view.latitude, view.longitude, 5)}
              {view.accuracy_m ? ` · ±${Math.round(view.accuracy_m)} m` : ""} · {view.location_source}
            </p>
            {view.admin_note && (
              <div className="rounded-xl border border-[#21C7D9]/35 bg-[#21C7D9]/10 p-3.5">
                <p className="text-xs font-bold text-[#0b8a99] dark:text-[#21C7D9]">
                  {t("Response Coordinator Note")}
                </p>
                <p className="mt-1 text-ct-text">{t(view.admin_note)}</p>
              </div>
            )}
            {!!view.history?.length && (
              <div className="rounded-xl border border-ct-border bg-ct-soft p-3.5">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ct-muted">
                  <Clock className="h-3.5 w-3.5 text-[#0b8a99] dark:text-[#21C7D9]" />
                  {t("Progress Timeline")}
                </p>
                <ol className="space-y-2.5 text-xs">
                  {view.history.map((h, idx) => (
                    <li key={idx} className="flex flex-wrap items-center justify-between gap-2 pl-1">
                      <div>
                        <span className="font-semibold text-ct-text">{STATUS_LABEL[h.status]}</span>
                        {h.assigned_team && (
                          <span className="ml-2 text-[#0b8a99] dark:text-[#21C7D9]">· {h.assigned_team}</span>
                        )}
                        {h.note && <p className="text-ct-secondary">{h.note}</p>}
                      </div>
                      <span className="text-ct-muted tabular-nums">{fmtDate(h.at)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {!!view.media?.length && (
              <div className="grid grid-cols-4 gap-2">
                {view.media.map((m) => (
                  <EvidencePhoto key={m.id} incident={view} media={m} onOpen={setZoom} />
                ))}
              </div>
            )}
            <div className="flex justify-end border-t border-ct-border pt-3">
              <Link href="/map" className="text-xs font-semibold text-[#0b8a99] hover:underline dark:text-[#21C7D9]">
                {t("View Public Map")}
              </Link>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!flagTarget} onClose={() => setFlagTarget(null)} title={t("Flag incident report")}>
        <div className="space-y-4">
          <p className="text-xs text-ct-muted">
            {t("Tell administrators why this incident should be re-checked or marked resolved.")}
          </p>
          <Field label={t("Reason (min 5 characters)")}>
            <Textarea
              value={flagReason}
              onChange={(e) => setFlagReason(e.target.value)}
              maxLength={300}
              placeholder={t("Explain what changed or appears inaccurate")}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setFlagTarget(null)}>
              {t("Cancel")}
            </Button>
            <Button loading={flagBusy} disabled={flagReason.trim().length < 5} onClick={submitFlag}>
              {t("Submit Flag")}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={!!zoom} onClose={() => setZoom(null)} title={t("Evidence Photo")} wide>
        {zoom && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={zoom} alt={t("Evidence")} className="max-h-[75vh] w-full rounded-lg object-contain" />
        )}
      </Modal>
    </div>
  );
}
