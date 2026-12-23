"use client";
import { useT } from "@/lib/i18n/LanguageContext";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  ImagePlus,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { shrinkImage } from "@/lib/image";
import { incidents } from "@/lib/services";
import type { EvidenceVerificationResult, EvidenceVerificationStatus, Incident, IncidentMediaMeta } from "@/lib/types";
import { Badge, Button, Skeleton } from "@/components/ui";

export const MAX_PHOTOS = 4;

export interface EvidencePhotoItem {
  id: string;
  file: File;
  originalName: string;
  previewUrl: string;
  status: "checking" | "verified" | "rejected" | "requires_admin_review" | "pending_review";
  progress: number;
  message: string | null;
  verification: EvidenceVerificationResult | null;
}

export const EVIDENCE_POLICY_NOTICE =
  "Upload real photos showing evidence of the reported emergency. Selfies, personal photos and unrelated images are not allowed.";

function statusMeta(status: EvidencePhotoItem["status"]): {
  label: string;
  tone: "cyan" | "green" | "red" | "amber";
} {
  switch (status) {
    case "checking":
      return { label: "Checking image", tone: "cyan" };
    case "verified":
      return { label: "Verified evidence", tone: "green" };
    case "rejected":
      return { label: "Rejected", tone: "red" };
    case "requires_admin_review":
    case "pending_review":
      return { label: "Requires admin review", tone: "amber" };
  }
}

export function mediaVerificationBadge(status?: EvidenceVerificationStatus): {
  label: string;
  tone: "cyan" | "green" | "red" | "amber" | "neutral";
} {
  switch (status) {
    case "verified":
      return { label: "Verified evidence", tone: "green" };
    case "admin_approved":
      return { label: "Admin approved", tone: "green" };
    case "rejected":
    case "admin_rejected":
      return { label: "Rejected", tone: "red" };
    case "requires_admin_review":
      return { label: "Requires admin review", tone: "amber" };
    case "pending_review":
      return { label: "Pending review", tone: "amber" };
    case "checking":
      return { label: "Checking image", tone: "cyan" };
    default:
      return { label: "Unverified", tone: "neutral" };
  }
}

/**
 * Crisis evidence picker with instant previews, replace/remove controls,
 * per-image verification status, and clear rejection/review messaging.
 */
export function PhotoPicker({
  items,
  maxImages = MAX_PHOTOS,
  maxBytes = 8 * 1024 * 1024,
  onAddFiles,
  onReplaceFile,
  onRemove,
  onError,
}: {
  items: EvidencePhotoItem[];
  maxImages?: number;
  maxBytes?: number;
  onAddFiles: (prepared: { file: File; originalName: string }[]) => void;
  onReplaceFile: (id: string, prepared: { file: File; originalName: string }) => void;
  onRemove: (id: string) => void;
  onError: (m: string) => void;
}) {
  const { t } = useT();
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;

  async function prepareFile(f: File): Promise<{ file: File; originalName: string }> {
    const extAllowed = !f.name || /\.(jpe?g|png|webp)$/i.test(f.name) || /^image\/(jpeg|png|webp)$/i.test(f.type);
    if (f.type && !/^image\/(jpeg|jpg|png|webp)$/i.test(f.type)) {
      throw new Error(`${f.name}: Only JPG, JPEG, PNG and WEBP images are allowed.`);
    }
    if (!extAllowed) {
      throw new Error(`${f.name}: Only JPG, JPEG, PNG and WEBP images are allowed.`);
    }
    if (f.size > maxBytes * 2) {
      throw new Error(`${f.name}: File is too large to process (max ${maxMb} MB).`);
    }
    const shrunk = await shrinkImage(f);
    if (shrunk.size > maxBytes) {
      throw new Error(`${f.name}: Image exceeds maximum allowed size of ${maxMb} MB.`);
    }
    return { file: shrunk, originalName: f.name };
  }

  async function handleAdd(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    try {
      const room = Math.max(0, maxImages - items.length);
      if (room === 0) {
        onError(`You can attach up to ${maxImages} crisis evidence images.`);
        return;
      }
      if (list.length > room) {
        onError(`You can attach up to ${maxImages} crisis evidence images.`);
      }
      const prepared: { file: File; originalName: string }[] = [];
      for (const f of Array.from(list).slice(0, room)) {
        try {
          prepared.push(await prepareFile(f));
        } catch (err) {
          onError((err as Error).message);
        }
      }
      if (prepared.length) onAddFiles(prepared);
    } finally {
      setBusy(false);
      if (cameraInput.current) cameraInput.current.value = "";
      if (galleryInput.current) galleryInput.current.value = "";
    }
  }

  async function handleReplace(list: FileList | null) {
    const targetId = replaceTargetId;
    setReplaceTargetId(null);
    if (!list?.length || !targetId) return;
    setBusy(true);
    try {
      const prepared = await prepareFile(list[0]);
      onReplaceFile(targetId, prepared);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
      if (replaceInput.current) replaceInput.current.value = "";
    }
  }

  const rejectedCount = items.filter((i) => i.status === "rejected").length;
  const checkingCount = items.filter((i) => i.status === "checking").length;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2.5 rounded-xl border border-[#21C7D9]/40 bg-[#21C7D9]/10 p-3.5 text-xs text-ct-text">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#0b8a99] dark:text-[#21C7D9]" />
        <div className="space-y-1">
          <p className="font-semibold">{EVIDENCE_POLICY_NOTICE}</p>
          <p className="text-ct-muted">
            {t("Accepted formats: JPG, JPEG, PNG, WEBP · Max")} {maxImages} {t("photos · Up to")} {maxMb} {t("MB each · Metadata stripped automatically.")}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <Button
          type="button"
          variant="outline"
          disabled={busy || items.length >= maxImages}
          onClick={() => cameraInput.current?.click()}
        >
          <Camera className="h-4 w-4 text-[#0b8a99] dark:text-[#21C7D9]" />
          {t("Use Phone Camera")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || items.length >= maxImages}
          onClick={() => galleryInput.current?.click()}
        >
          <Upload className="h-4 w-4 text-[#0b8a99] dark:text-[#21C7D9]" />
          {t("Upload Crisis Evidence (")}{items.length}/{maxImages})
        </Button>
        {checkingCount > 0 && (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0b8a99] dark:text-[#21C7D9]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {t("Checking")} {checkingCount} {t("photo(s) — you can continue to the next step while checks finish.")}
          </span>
        )}
      </div>

      {rejectedCount > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-[#DC454D]/45 bg-[#DC454D]/10 px-3.5 py-2.5 text-xs font-medium text-[#b91c25] dark:text-red-200"
        >
          {rejectedCount} {t("selected photo(s) failed crisis evidence verification. Replace or remove rejected photo(s) before submitting.")}
        </div>
      )}

      {items.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {items.map((item, i) => {
            const meta = statusMeta(item.status);
            return (
              <div
                key={item.id}
                data-testid={`evidence-card-${i}`}
                className="flex flex-col overflow-hidden rounded-2xl border border-ct-border bg-ct-surface shadow-card"
              >
                <div className="relative aspect-[16/10] w-full bg-ct-soft">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.previewUrl}
                    alt={`Crisis evidence preview ${i + 1}`}
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute left-2 top-2">
                    <Badge tone={meta.tone}>
                      {item.status === "checking" && <Loader2 className="h-3 w-3 animate-spin" />}
                      {item.status === "verified" && <CheckCircle2 className="h-3 w-3" />}
                      {item.status === "rejected" && <XCircle className="h-3 w-3" />}
                      {(item.status === "requires_admin_review" || item.status === "pending_review") && (
                        <AlertTriangle className="h-3 w-3" />
                      )}
                      {meta.label}
                    </Badge>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove photo ${i + 1}`}
                    onClick={() => onRemove(item.id)}
                    className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-[#0B1424]/80 text-white transition hover:bg-[#DC454D]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {item.status === "checking" && (
                  <div className="h-1.5 w-full bg-ct-soft">
                    <div
                      className="h-full bg-[#21C7D9] transition-all duration-300"
                      style={{ width: `${Math.max(15, item.progress)}%` }}
                    />
                  </div>
                )}

                <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
                  <div className="space-y-1">
                    <p className="truncate text-xs font-semibold text-ct-text" title={item.originalName}>
                      {item.originalName}
                    </p>
                    {item.status === "checking" && (
                      <p className="text-xs text-ct-muted">{t("Validating image format, stripping EXIF, and checking crisis evidence…")}</p>
                    )}
                    {item.status === "verified" && (
                      <p className="text-xs text-emerald-700 dark:text-emerald-300">
                        {item.verification?.reason || t("Crisis evidence matches the selected emergency type.")}
                      </p>
                    )}
                    {item.status === "rejected" && (
                      <p className="text-xs font-medium text-[#b91c25] dark:text-red-300">
                        {item.message || t("This image does not appear to show crisis-related evidence.")}
                      </p>
                    )}
                    {(item.status === "requires_admin_review" || item.status === "pending_review") && (
                      <p className="text-xs text-amber-700 dark:text-amber-300">
                        {item.message || t("Please upload a clear photo of the reported emergency.")}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-ct-border pt-2">
                    <span className="text-[11px] text-ct-muted tabular-nums">
                      {(item.file.size / 1024).toFixed(0)} {t("KB")}
                      {item.verification?.ai_available && item.verification.confidence > 0
                        ? ` · ${Math.round(item.verification.confidence * 100)}% match`
                        : ""}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setReplaceTargetId(item.id);
                          replaceInput.current?.click();
                        }}
                      >
                        <RefreshCw className="h-3 w-3" />
                        {t("Replace")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => onRemove(item.id)}
                      >
                        {t("Remove")}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => galleryInput.current?.click()}
          disabled={busy}
          className="flex min-h-[140px] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-ct-border bg-ct-soft/50 p-6 text-xs text-ct-muted transition hover:border-[#21C7D9] hover:text-ct-text"
        >
          <ImagePlus className="h-7 w-7 text-[#0b8a99] dark:text-[#21C7D9]" />
          <span className="font-semibold text-ct-text">{t("Optional: Add up to")} {maxImages} {t("crisis evidence photos")}</span>
          <span>{t("Photos are verified for emergency relevance and stripped of EXIF location metadata before saving.")}</span>
        </button>
      )}

      <input
        ref={cameraInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        className="hidden"
        onChange={(e) => handleAdd(e.target.files)}
      />
      <input
        ref={galleryInput}
        data-testid="photo-input"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="hidden"
        onChange={(e) => handleAdd(e.target.files)}
      />
      <input
        ref={replaceInput}
        data-testid="photo-replace-input"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => handleReplace(e.target.files)}
      />
    </div>
  );
}

/** Authenticated photo thumbnail (blob fetch) – or the local copy when in demo mode. */
export function EvidencePhoto({
  incident,
  media,
  onOpen,
  showStatusBadge = true,
}: {
  incident: Incident;
  media: IncidentMediaMeta;
  onOpen?: (src: string) => void;
  showStatusBadge?: boolean;
}) {
  const { t } = useT();
  const [src, setSrc] = useState<string | null>(media.local ?? null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    if (media.local) return;
    let url: string | null = null;
    let live = true;
    incidents
      .photo(incident.id, media.id)
      .then((u) => {
        url = u;
        if (live) setSrc(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => live && setErr(true));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [incident.id, media.id, media.local]);

  const badge = mediaVerificationBadge(media.verification_status);

  if (err) {
    return (
      <div className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-ct-border p-2 text-center text-[11px] text-ct-muted">
        <Clock className="h-4 w-4" />
        <span>
          {media.verification_status === "rejected" || media.verification_status === "admin_rejected"
            ? t("Rejected photo")
            : t("Photo unavailable")}
        </span>
      </div>
    );
  }
  if (!src) return <Skeleton className="aspect-square" />;
  return (
    <button
      type="button"
      onClick={() => onOpen?.(src)}
      className="group relative block aspect-square overflow-hidden rounded-lg border border-ct-border"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={t("Evidence photo")} className="h-full w-full object-cover transition group-hover:scale-105" />
      {showStatusBadge && media.verification_status && (
        <span className="absolute bottom-1 left-1 right-1 truncate rounded bg-[#0B1424]/80 px-1.5 py-0.5 text-[10px] font-semibold text-white">
          {badge.label}
        </span>
      )}
    </button>
  );
}
