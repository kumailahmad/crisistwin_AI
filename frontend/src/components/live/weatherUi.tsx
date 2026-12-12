"use client";

import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Moon,
  Sun,
  Thermometer,
  Wind,
} from "lucide-react";
import type { WeatherWatch } from "@/lib/server/live/weather";

export function WeatherIcon({ code, isDay, className }: { code: number | null; isDay?: boolean | null; className?: string }) {
  const c = code ?? -1;
  const Icon =
    c === 0
      ? isDay === false
        ? Moon
        : Sun
      : c <= 2 && c > 0
        ? CloudSun
        : c === 3
          ? Cloud
          : c === 45 || c === 48
            ? CloudFog
            : c >= 51 && c <= 57
              ? CloudDrizzle
              : (c >= 61 && c <= 67) || (c >= 80 && c <= 82)
                ? CloudRain
                : (c >= 71 && c <= 77) || c === 85 || c === 86
                  ? CloudSnow
                  : c >= 95
                    ? CloudLightning
                    : Cloud;
  return <Icon className={className} aria-hidden />;
}

export const WATCH_META: Record<WeatherWatch["kind"], { label: string; Icon: typeof Sun; tone: "blue" | "red" | "amber" | "orange" }> = {
  heavy_rain: { label: "Heavy rain", Icon: CloudRain, tone: "blue" },
  extreme_heat: { label: "Extreme heat", Icon: Thermometer, tone: "red" },
  strong_wind: { label: "Strong wind", Icon: Wind, tone: "amber" },
  thunderstorm: { label: "Thunderstorm", Icon: CloudLightning, tone: "orange" },
};

export function dayLabel(date: string, i: number) {
  if (i === 0) return "Today";
  if (i === 1) return "Tomorrow";
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" });
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Background gradient that follows the sky: night, clear day, cloudy, rain, storm. */
export function skyGradient(code: number | null, isDay: boolean | null): string {
  const c = code ?? -1;
  if (isDay === false) return "from-[#0b1430] via-[#1b2a5a] to-[#3b2f6b]";
  if (c >= 95) return "from-[#1f2937] via-[#3f3d56] to-[#6b4f7a]";
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return "from-[#1e3a5f] via-[#2f5d8a] to-[#5b8db8]";
  if (c === 3 || c === 45 || c === 48) return "from-[#334155] via-[#52657d] to-[#8095ad]";
  return "from-[#0369a1] via-[#0ea5e9] to-[#f59e0b]";
}
