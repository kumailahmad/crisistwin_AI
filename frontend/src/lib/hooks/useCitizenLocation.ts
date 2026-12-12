"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth/AuthContext";
import type { District } from "@/lib/types";

export type GeoPermState = "granted" | "prompt" | "denied" | "unsupported";

export interface CitizenLocationState {
  lat: number | null;
  lon: number | null;
  accuracy: number | null;
  permission: GeoPermState;
  locating: boolean;
  error: string | null;
  selectedDistrictId: number | null;
  cachedDistrictName: string | null;
  setSelectedDistrictId: (id: number | null, name?: string | null) => void;
  requestGps: () => Promise<{ lat: number; lon: number; accuracy: number } | null>;
  /** True while the position is being followed live (watchPosition). */
  tracking: boolean;
}

/** Metres between two points (equirectangular; fine for small moves). */
function movedMetres(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const x = (bLon - aLon) * Math.cos(((aLat + bLat) / 2) * (Math.PI / 180));
  const y = bLat - aLat;
  return Math.sqrt(x * x + y * y) * 111_320;
}

const GEO_CACHE_KEY = "ct_citizen_geo";
const DIST_CACHE_KEY = "ct_citizen_district";
const DIST_NAME_CACHE_KEY = "ct_citizen_district_name";

export function useCitizenLocation(
  districtsList: District[] = [],
  opts: { live?: boolean } = {}
): CitizenLocationState {
  const live = Boolean(opts.live);
  const { user } = useAuth();
  const [lat, setLat] = useState<number | null>(null);
  const [lon, setLon] = useState<number | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [permission, setPermission] = useState<GeoPermState>("prompt");
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localDistrictId, setLocalDistrictId] = useState<number | null>(null);
  const [cachedDistrictName, setCachedDistrictName] = useState<string | null>(null);
  const [tracking, setTracking] = useState(false);
  const lastFix = useRef<{ lat: number; lon: number } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("geolocation" in navigator)) {
      setPermission("unsupported");
    } else if ("permissions" in navigator && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "geolocation" })
        .then((status) => {
          setPermission(status.state as GeoPermState);
          status.onchange = () => setPermission(status.state as GeoPermState);
        })
        .catch(() => {});
    }

    try {
      const cachedGeo = sessionStorage.getItem(GEO_CACHE_KEY);
      if (cachedGeo) {
        const g = JSON.parse(cachedGeo) as { lat?: number; lon?: number; accuracy?: number };
        if (typeof g.lat === "number" && typeof g.lon === "number") {
          setLat(g.lat);
          setLon(g.lon);
          setAccuracy(typeof g.accuracy === "number" ? g.accuracy : null);
        }
      }
      const cachedDist = localStorage.getItem(DIST_CACHE_KEY);
      if (cachedDist) {
        const n = Number(cachedDist);
        if (Number.isFinite(n) && n > 0) setLocalDistrictId(n);
      }
      const cachedName = localStorage.getItem(DIST_NAME_CACHE_KEY);
      if (cachedName) setCachedDistrictName(cachedName);
    } catch {
      /* ignore */
    }
  }, []);

  const setSelectedDistrictId = useCallback((id: number | null, name?: string | null) => {
    setLocalDistrictId(id);
    if (name !== undefined) {
      setCachedDistrictName(name);
    } else if (!id) {
      setCachedDistrictName(null);
    }
    try {
      if (id) {
        localStorage.setItem(DIST_CACHE_KEY, String(id));
        if (name) localStorage.setItem(DIST_NAME_CACHE_KEY, name);
        else if (name === null) localStorage.removeItem(DIST_NAME_CACHE_KEY);
      } else {
        localStorage.removeItem(DIST_CACHE_KEY);
        localStorage.removeItem(DIST_NAME_CACHE_KEY);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const requestGps = useCallback(() => {
    return new Promise<{ lat: number; lon: number; accuracy: number } | null>((resolve) => {
      if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
        setPermission("unsupported");
        setError("Location services are unavailable in this browser.");
        resolve(null);
        return;
      }
      setLocating(true);
      setError(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const fix = {
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          };
          setLat(fix.lat);
          setLon(fix.lon);
          setAccuracy(fix.accuracy);
          setPermission("granted");
          setLocating(false);
          try {
            sessionStorage.setItem(GEO_CACHE_KEY, JSON.stringify(fix));
          } catch {
            /* ignore */
          }
          resolve(fix);
        },
        (err) => {
          setLocating(false);
          if (err.code === 1) {
            setPermission("denied");
            setError("Location permission denied. Select your district manually.");
          } else {
            setError(err.message || "Could not determine your GPS position.");
          }
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    });
  }, []);

  // Live tracking: once the user has allowed location, follow their position while this screen is open.
  // Updates are applied only after a move of ~30 m (or a big accuracy gain) to avoid constant re-renders.
  // The position stays on this device; screens that send it to the server round it first.
  useEffect(() => {
    if (!live || permission !== "granted" || typeof navigator === "undefined" || !("geolocation" in navigator)) return;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy: acc } = pos.coords;
        const prev = lastFix.current;
        if (prev && movedMetres(prev.lat, prev.lon, latitude, longitude) < 30) return;
        lastFix.current = { lat: latitude, lon: longitude };
        setLat(latitude);
        setLon(longitude);
        setAccuracy(acc);
        setTracking(true);
        try {
          sessionStorage.setItem(GEO_CACHE_KEY, JSON.stringify({ lat: latitude, lon: longitude, accuracy: acc }));
        } catch {
          /* ignore */
        }
      },
      (err) => {
        setTracking(false);
        if (err.code === 1) setPermission("denied");
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 30_000 }
    );
    return () => {
      navigator.geolocation.clearWatch(id);
      setTracking(false);
    };
  }, [live, permission]);

  const selectedDistrictId = localDistrictId ?? user?.district_id ?? null;

  useEffect(() => {
    if (user?.district_id && !localDistrictId) {
      setLocalDistrictId(user.district_id);
    }
  }, [user?.district_id, localDistrictId]);

  useEffect(() => {
    if (!selectedDistrictId || !districtsList.length) return;
    const match = districtsList.find((d) => d.id === selectedDistrictId);
    if (match && match.name !== cachedDistrictName) {
      setCachedDistrictName(match.name);
      try {
        localStorage.setItem(DIST_NAME_CACHE_KEY, match.name);
      } catch {
        /* ignore */
      }
    }
  }, [selectedDistrictId, districtsList, cachedDistrictName]);

  return {
    lat,
    lon,
    accuracy,
    permission,
    locating,
    error,
    selectedDistrictId,
    cachedDistrictName,
    setSelectedDistrictId,
    requestGps,
    tracking,
  };
}
