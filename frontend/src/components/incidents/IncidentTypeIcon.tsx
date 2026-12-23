"use client";
import { useT } from "@/lib/i18n/LanguageContext";
import {
  Activity,
  Building2,
  CarFront,
  CloudRain,
  Construction,
  Droplets,
  Flame,
  HeartPulse,
  Mountain,
  Sun,
  TriangleAlert,
  Unplug,
  UserSearch,
  Waves,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { INCIDENT_TYPES, type IncidentType } from "@/lib/types";

const ICONS: Record<IncidentType, LucideIcon> = {
  flood: Waves,
  flash_flood: Droplets,
  heavy_rain: CloudRain,
  fire: Flame,
  earthquake: Activity,
  landslide: Mountain,
  building_collapse: Building2,
  road_accident: CarFront,
  road_blocked: Construction,
  infrastructure_damage: Unplug,
  drought: Sun,
  medical: HeartPulse,
  missing_person: UserSearch,
  other: TriangleAlert,
};

export function IncidentTypeIcon({ type, className }: { type: IncidentType | string; className?: string }) {
  const Icon = ICONS[type as IncidentType] ?? TriangleAlert;
  return <Icon className={cn("h-4 w-4 shrink-0", className)} aria-hidden />;
}

export function incidentTypeLabel(type: string): string {
  return INCIDENT_TYPES.find((t) => t.value === type)?.label ?? type.replace(/_/g, " ");
}

/** Icon followed by the human label, for tables and lists. */
export function IncidentTypeLabel({ type, className }: { type: string; className?: string }) {
  const { t } = useT();
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <IncidentTypeIcon type={type} className="text-ct-muted" />
      {t(incidentTypeLabel(type))}
    </span>
  );
}
