"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import type { GeoJSONSource, Map as MlMap, Marker as MlMarker, StyleSpecification } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import type { Earthquake } from "@/lib/server/live/earthquakes";
import type { DistrictWeather } from "@/lib/server/live/weather";

export type MapMetric = "temperature" | "rain" | "wind";

export interface MapIncident {
  id: number;
  type: string;
  severity: string;
  latitude: number;
  longitude: number;
}

const ESRI_IMAGERY = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
// AWS Open Data "Terrain Tiles" (Mapzen terrarium encoding), public and CORS-enabled.
const TERRAIN = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
// OpenFreeMap (OpenMapTiles schema from OpenStreetMap): free, no key. Used for 3D buildings and town names.
const OSM_VECTOR = "https://tiles.openfreemap.org/planet";
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";

export interface MapFocus {
  lat: number;
  lon: number;
  zoom: number;
}

/** Colour ramps per metric; stops are in the metric's unit. */
export const RAMPS: Record<MapMetric, { unit: string; label: string; stops: [number, string][] }> = {
  temperature: {
    unit: "°C",
    label: "Temperature now",
    stops: [
      [-5, "#3b82f6"],
      [5, "#22d3ee"],
      [15, "#a3e635"],
      [25, "#facc15"],
      [35, "#f97316"],
      [45, "#dc2626"],
    ],
  },
  rain: {
    unit: "mm",
    label: "Rain next 3 days",
    stops: [
      [0, "#e2e8f0"],
      [2, "#93c5fd"],
      [10, "#3b82f6"],
      [25, "#1d4ed8"],
      [50, "#7c3aed"],
    ],
  },
  wind: {
    unit: "km/h",
    label: "Max wind next 3 days",
    stops: [
      [0, "#d1fae5"],
      [15, "#6ee7b7"],
      [30, "#fbbf24"],
      [50, "#f97316"],
      [70, "#dc2626"],
    ],
  },
};

export function metricValue(w: DistrictWeather | undefined, metric: MapMetric): number | null {
  if (!w) return null;
  if (metric === "temperature") return w.temperature_c;
  if (metric === "rain") {
    const vals = w.daily.map((d) => d.precipitation_mm).filter((v): v is number => v !== null);
    return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) * 10) / 10 : null;
  }
  const winds = w.daily.map((d) => d.wind_max_kmh).filter((v): v is number => v !== null);
  return winds.length ? Math.max(...winds) : null;
}

function rampExpression(metric: MapMetric) {
  const stops = RAMPS[metric].stops.flatMap(([v, c]) => [v, c]);
  // Districts without a value are drawn neutral grey rather than coloured by a guess.
  return ["case", ["==", ["get", "value"], null], "#64748b", ["interpolate", ["linear"], ["get", "value"], ...stops]];
}

function baseStyle(): StyleSpecification {
  return {
    version: 8,
    glyphs: GLYPHS,
    sources: {
      osm: {
        type: "vector",
        url: OSM_VECTOR,
        attribution: "© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors",
      },
      imagery: {
        type: "raster",
        tiles: [ESRI_IMAGERY],
        tileSize: 256,
        maxzoom: 18,
        attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
      },
      terrain: { type: "raster-dem", tiles: [TERRAIN], tileSize: 256, encoding: "terrarium", maxzoom: 12, attribution: "Terrain: AWS Terrain Tiles (Mapzen)" },
      hillshade: { type: "raster-dem", tiles: [TERRAIN], tileSize: 256, encoding: "terrarium", maxzoom: 12 },
      districts: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      province: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      quakes: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      incidents: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    },
    layers: [
      { id: "imagery", type: "raster", source: "imagery", paint: { "raster-saturation": -0.25, "raster-contrast": 0.1, "raster-brightness-max": 0.85 } },
      { id: "hillshade", type: "hillshade", source: "hillshade", paint: { "hillshade-exaggeration": 0.45, "hillshade-shadow-color": "#0b1220" } },
      {
        id: "district-fill",
        type: "fill",
        source: "districts",
        // Fade the weather colouring when zoomed into a town so imagery and buildings show through.
        paint: { "fill-color": "#64748b", "fill-opacity": ["interpolate", ["linear"], ["zoom"], 7, 0.42, 10, 0.06] },
      },
      {
        id: "district-alert",
        type: "line",
        source: "districts",
        filter: ["==", ["get", "alert"], true],
        paint: { "line-color": "#ef4444", "line-width": 3.5, "line-blur": 1.5 },
      },
      { id: "district-line", type: "line", source: "districts", paint: { "line-color": "#f8fafc", "line-width": 0.9, "line-opacity": 0.75 } },
      {
        id: "district-selected",
        type: "line",
        source: "districts",
        filter: ["==", ["get", "name"], ""],
        paint: { "line-color": "#22d3ee", "line-width": 3 },
      },
      { id: "province-glow", type: "line", source: "province", paint: { "line-color": "#22d3ee", "line-width": 8, "line-blur": 6, "line-opacity": 0.55 } },
      { id: "province-line", type: "line", source: "province", paint: { "line-color": "#a5f3fc", "line-width": 1.6 } },
      {
        id: "buildings-3d",
        type: "fill-extrusion",
        source: "osm",
        "source-layer": "building",
        minzoom: 13,
        paint: {
          // Heights come from OpenStreetMap tags where mapped; untagged buildings get the schema's default.
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 4],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-color": [
            "interpolate",
            ["linear"],
            ["coalesce", ["get", "render_height"], 4],
            0,
            "#e7d8c0",
            10,
            "#d6b98c",
            25,
            "#b98d5a",
            60,
            "#8c5e34",
          ],
          "fill-extrusion-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 14, 0.92],
          "fill-extrusion-vertical-gradient": true,
        },
      },
      {
        id: "quake-halo",
        type: "circle",
        source: "quakes",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["coalesce", ["get", "mag"], 2.5], 2.5, 8, 6, 28],
          "circle-color": "#f97316",
          "circle-opacity": 0.18,
          "circle-pitch-alignment": "map",
        },
      },
      {
        id: "quake-dot",
        type: "circle",
        source: "quakes",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["coalesce", ["get", "mag"], 2.5], 2.5, 3, 6, 9],
          "circle-color": "#fb923c",
          "circle-stroke-color": "#fff7ed",
          "circle-stroke-width": 1,
        },
      },
      {
        id: "incident-dot",
        type: "circle",
        source: "incidents",
        paint: {
          "circle-radius": 5,
          "circle-color": ["match", ["get", "severity"], "critical", "#dc2626", "high", "#f97316", "medium", "#facc15", "#22c55e"],
          "circle-stroke-color": "#0f172a",
          "circle-stroke-width": 1.5,
        },
      },
      {
        id: "place-labels",
        type: "symbol",
        source: "osm",
        "source-layer": "place",
        minzoom: 6,
        filter: ["in", ["get", "class"], ["literal", ["city", "town", "village"]]],
        layout: {
          "text-field": ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]],
          "text-font": ["Noto Sans Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 6, 10, 12, 14],
          "text-max-width": 8,
        },
        paint: { "text-color": "#f8fafc", "text-halo-color": "#0b1220", "text-halo-width": 1.4 },
      },
    ],
    terrain: { source: "terrain", exaggeration: 1.5 },
    sky: {
      "sky-color": "#0b1d3a",
      "horizon-color": "#5aa9d6",
      "fog-color": "#a7c7e7",
      "sky-horizon-blend": 0.6,
      "horizon-fog-blend": 0.5,
      "fog-ground-blend": 0.4,
    },
  } as StyleSpecification;
}

const VIEW = { center: [66.1, 28.4] as [number, number], pitch: 52, bearing: -14 };

/** Zoom that shows the whole province in a box of this width (390 px phone ≈ 4.35). */
export function provinceZoom(width: number): number {
  return Math.min(5.8, Math.max(4.1, 4.35 + Math.log2(Math.max(200, width) / 390)));
}

export default function Balochistan3DMap({
  weather,
  quakes,
  incidents,
  alertDistrictNames,
  metric,
  selected,
  onSelect,
  threeD,
  autoRotate,
  focus = null,
  userPoint = null,
  expanded = false,
  round = false,
}: {
  weather: DistrictWeather[];
  quakes: Earthquake[];
  incidents: MapIncident[];
  alertDistrictNames: string[];
  metric: MapMetric;
  selected: string | null;
  onSelect: (district: string | null) => void;
  threeD: boolean;
  autoRotate: boolean;
  /** Fly to this place (e.g. the user's location). null shows all of Balochistan. */
  focus?: MapFocus | null;
  /** Approximate user position, drawn as a pulsing dot. */
  userPoint?: { lat: number; lon: number } | null;
  /** Full-screen mode: the map takes every gesture. Otherwise one finger scrolls the page. */
  expanded?: boolean;
  /** Drawn inside a circle: no corner controls (they would be clipped). */
  round?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markers = useRef<MlMarker[]>([]);
  const geo = useRef<{ districts: GeoJSON.FeatureCollection | null; province: GeoJSON.Feature | null }>({ districts: null, province: null });
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const roundRef = useRef(round);
  roundRef.current = round;
  const focusRef = useRef(focus);
  focusRef.current = focus;

  // Full screen: give the map every gesture; inline: let the page scroll.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (expanded) map.cooperativeGestures.disable();
    else map.cooperativeGestures.enable();
    const id = window.setTimeout(() => {
      map.resize();
      if (!focusRef.current) map.easeTo({ zoom: provinceZoom(box.current?.clientWidth ?? window.innerWidth), center: VIEW.center, duration: 600 });
    }, 60);
    return () => window.clearTimeout(id);
  }, [expanded, ready]);

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    let map: MlMap | null = null;
    (async () => {
      try {
        const [{ Map, NavigationControl, setWorkerUrl, getVersion }, districts, province] = await Promise.all([
          import("maplibre-gl"),
          fetch("/data/districts.geojson").then((r) => r.json() as Promise<GeoJSON.FeatureCollection>),
          fetch("/data/balochistan.geojson").then((r) => r.json() as Promise<GeoJSON.Feature>),
        ]);
        if (cancelled || !box.current) return;
        // The worker file is copied to /public/vendor by scripts/copy-maplibre-worker.mjs.
        setWorkerUrl(`/vendor/maplibre-gl-worker.mjs?v=${getVersion()}`);
        geo.current = { districts, province };
        const mobile = window.innerWidth < 640;
        const urdu = document.documentElement.lang === "ur";
        map = new Map({
          container: box.current,
          style: baseStyle(),
          center: VIEW.center,
          zoom: provinceZoom(box.current.clientWidth),
          pitch: VIEW.pitch,
          bearing: VIEW.bearing,
          maxPitch: 75,
          minZoom: 4,
          maxZoom: 13,
          // Credits are shown under the map by the page (a round map would clip them).
          attributionControl: false,
          // One finger / plain mouse wheel scrolls the page; two fingers / Ctrl+wheel move the map.
          cooperativeGestures: !expandedRef.current,
          locale: urdu
            ? {
                "CooperativeGesturesHandler.WindowsHelpText": "نقشہ زوم کرنے کے لیے Ctrl دبا کر اسکرول کریں",
                "CooperativeGesturesHandler.MacHelpText": "نقشہ زوم کرنے کے لیے ⌘ دبا کر اسکرول کریں",
                "CooperativeGesturesHandler.MobileHelpText": "نقشہ ہلانے کے لیے دو انگلیاں استعمال کریں",
              }
            : {
                "CooperativeGesturesHandler.MobileHelpText": "Use two fingers to move the map, or tap Full screen",
              },
        });
        // Phones use pinch / two-finger gestures; the button stack would cover the layer toolbar.
        if (!mobile && !roundRef.current) map.addControl(new NavigationControl({ visualizePitch: true }), "top-right");
        map.on("load", () => {
          if (cancelled || !map) return;
          (map.getSource("province") as GeoJSONSource).setData(province);
          setReady(true);
        });
        map.on("click", "district-fill", (e) => {
          const name = e.features?.[0]?.properties?.name as string | undefined;
          onSelectRef.current(name ?? null);
        });
        map.on("mouseenter", "district-fill", () => map && (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", "district-fill", () => map && (map.getCanvas().style.cursor = ""));
        map.on("error", (e) => console.warn("[map]", e.error?.message));
        mapRef.current = map;
      } catch (e) {
        setFailed(e instanceof Error ? e.message : "Map could not start");
      }
    })();
    return () => {
      cancelled = true;
      markers.current.forEach((m) => m.remove());
      markers.current = [];
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  // District colours, alert outlines and value chips.
  useEffect(() => {
    const map = mapRef.current;
    const districts = geo.current.districts;
    if (!ready || !map || !districts) return;
    const byName = new globalThis.Map(weather.map((w) => [w.district, w]));
    const alertSet = new Set(alertDistrictNames);
    const fc: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: districts.features.map((f) => {
        const name = String(f.properties?.name ?? "");
        return { ...f, properties: { ...f.properties, name, value: metricValue(byName.get(name), metric), alert: alertSet.has(name) } };
      }),
    };
    (map.getSource("districts") as GeoJSONSource).setData(fc);
    map.setPaintProperty("district-fill", "fill-color", rampExpression(metric) as never);

    let cancelled = false;
    import("maplibre-gl").then(({ Marker }) => {
      if (cancelled) return;
      markers.current.forEach((m) => m.remove());
      markers.current = weather.map((w) => {
        const v = metricValue(w, metric);
        const el = document.createElement("button");
        el.type = "button";
        el.className = "ct-map-chip";
        el.textContent = v === null ? "–" : `${Math.round(v)}${metric === "temperature" ? "°" : ""}`;
        el.title = `${w.district}: ${v === null ? "no data" : `${v} ${RAMPS[metric].unit}`}`;
        el.setAttribute("aria-label", el.title);
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          onSelectRef.current(w.district);
        });
        return new Marker({ element: el, pitchAlignment: "viewport", rotationAlignment: "viewport" }).setLngLat([w.lon, w.lat]).addTo(map);
      });
    });
    return () => {
      cancelled = true;
    };
  }, [ready, weather, metric, alertDistrictNames]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource("quakes") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: quakes.map((q) => ({ type: "Feature", geometry: { type: "Point", coordinates: [q.lon, q.lat] }, properties: { mag: q.magnitude, place: q.place } })),
    });
    (map.getSource("incidents") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: incidents.map((i) => ({ type: "Feature", geometry: { type: "Point", coordinates: [i.longitude, i.latitude] }, properties: { severity: i.severity, type: i.type } })),
    });
  }, [ready, quakes, incidents]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.setFilter("district-selected", ["==", ["get", "name"], selected ?? ""]);
  }, [ready, selected]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.setTerrain(threeD ? { source: "terrain", exaggeration: 1.5 } : null);
    map.easeTo({ pitch: threeD ? (map.getZoom() > 9 ? 62 : VIEW.pitch) : 0, bearing: threeD ? map.getBearing() || VIEW.bearing : 0, duration: 900 });
  }, [ready, threeD]);

  // Slow orbit while idle; stops as soon as the user touches the map.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !autoRotate || !threeD) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    let last = performance.now();
    let stopped = false;
    const step = (t: number) => {
      if (stopped) return;
      const dt = t - last;
      last = t;
      if (!map.isMoving()) map.setBearing(map.getBearing() + dt * 0.004);
      raf = requestAnimationFrame(step);
    };
    const stop = () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
    map.on("mousedown", stop);
    map.on("touchstart", stop);
    map.on("wheel", stop);
    raf = requestAnimationFrame(step);
    return () => {
      stop();
      map.off("mousedown", stop);
      map.off("touchstart", stop);
      map.off("wheel", stop);
    };
  }, [ready, autoRotate, threeD]);

  // Fly between "my place" and the whole province.
  const focusKey = focus ? `${focus.lat.toFixed(3)},${focus.lon.toFixed(3)},${focus.zoom}` : "all";
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const target = focus
      ? { center: [focus.lon, focus.lat] as [number, number], zoom: focus.zoom, pitch: threeD ? 62 : 0, bearing: threeD ? -24 : 0 }
      : { center: VIEW.center, zoom: provinceZoom(box.current?.clientWidth ?? window.innerWidth), pitch: threeD ? VIEW.pitch : 0, bearing: threeD ? VIEW.bearing : 0 };
    if (reduce) map.jumpTo(target);
    else map.flyTo({ ...target, duration: 2600, essential: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, focusKey]);

  const userMarker = useRef<MlMarker | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    let cancelled = false;
    userMarker.current?.remove();
    userMarker.current = null;
    if (!userPoint) return;
    import("maplibre-gl").then(({ Marker }) => {
      if (cancelled) return;
      const el = document.createElement("div");
      el.className = "ct-user-dot";
      el.setAttribute("aria-label", "Your approximate location");
      userMarker.current = new Marker({ element: el }).setLngLat([userPoint.lon, userPoint.lat]).addTo(map);
    });
    return () => {
      cancelled = true;
    };
  }, [ready, userPoint?.lat, userPoint?.lon]); // eslint-disable-line react-hooks/exhaustive-deps

  if (failed) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-slate-300">
        The 3D map could not start on this device ({failed}). The 2D map is available from the menu.
      </div>
    );
  }
  return <div ref={box} className="h-full w-full" aria-label="3D map of Balochistan" role="region" />;
}
