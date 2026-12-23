import { useEffect, useRef, useCallback, useMemo, useState, forwardRef, useImperativeHandle } from "react";
import MapGL, { Source, Layer, Popup, Marker, MapRef } from "react-map-gl/mapbox";
import mapboxglModule from "mapbox-gl";
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";

mapboxglModule.setRTLTextPlugin(
  "https://api.mapbox.com/mapbox-gl-js/plugins/mapbox-gl-rtl-text/v0.2.3/mapbox-gl-rtl-text.js",
);
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import IconButton from "@mui/material/IconButton";
import GlobalStyles from "@mui/material/GlobalStyles";
import { DotLottieReact } from "@lottiefiles/dotlottie-react";

import loadingAnimation from "../../assets/topotel-loading.lottie?url";
import SatelliteAltIcon from "@mui/icons-material/SatelliteAlt";
import { apiFetch } from "../../lib/apiClient";


import MapIcon from "@mui/icons-material/Map";
import { CATEGORY_COLORS, AI_MODE_COLORS, DRAWER_WIDTH, FLOAT_MARGIN, glass, radius, type Category } from "../../theme";
import { useTranslation } from "../../i18n";
import { BoundsCache } from "../../lib/boundsCache";
import type { AiPlanIndex, AiFilter } from "../../types/aiIndex";
import type { LngLatBoundsLike } from "mapbox-gl";
import {
  GOVMAP_LAYERS,
  vectorLayerEndpoint,
  isVectorLayer,
  isRasterLayer,
  type GovmapVectorLayerSpec,
  type GovmapRasterLayerSpec,
} from "../../constants/govmapLayers";
import { getMavatDesignationStyle } from "../../constants/mavatDesignationStyles";
import {
  DEFAULT_PLAN_STATUS_VISUAL,
  PLAN_STATUS_OPTIONS,
  getPlanStatusVisual,
} from "../../constants/planStatus";
import type { PlanRef } from "../../types/AggregatedInsights";
import { COMPARE_COLORS } from "../../types/Compare";

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN || "";
const STREETS_STYLE = import.meta.env.VITE_MAPBOX_STYLE || "mapbox://styles/yotamc19/cmpgke08p001801se8ozbbj7b";
const SATELLITE_STYLE = "mapbox://styles/mapbox/satellite-streets-v12";

const CENTER = { longitude: 34.85, latitude: 31.5 };
const VIEWPORT_STORAGE_KEY = "topotel_map_viewport";

function getSavedViewport() {
  try {
    const raw = sessionStorage.getItem(VIEWPORT_STORAGE_KEY);
    if (raw) {
      const v = JSON.parse(raw);
      if (typeof v.longitude === "number" && typeof v.latitude === "number" && typeof v.zoom === "number") {
        return v as { longitude: number; latitude: number; zoom: number };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

const MIN_ZOOM_FOR_BBOX = 13;
const LABEL_MIN_ZOOM = 16;
const MAX_CELL_AREA_SQM = 1_000_000; // 1 km² — anything larger is likely a city-wide polygon
const MAX_BOUNDARY_AREA_SQM = 4_000_000; // 4 km² — filter out regional / city-wide master plans

export interface PlanMapHandle {
  flyToBounds: (bounds: LngLatBoundsLike, opts?: { rightPadding?: number; onComplete?: () => void }) => void;
  flyToFeature: (feature: GeoJSON.Feature, opts?: { rightPadding?: number }) => void;
  triggerBoundsFetch: () => void;
  getCenter: () => { lng: number; lat: number } | null;
  getZoom: () => number | null;
  getBounds: () => LngLatBoundsLike | null;
  getVisiblePlanSummary: () => { cities: string[]; planCount: number };
}

interface PlanMapProps {
  geoJsonData: GeoJSON.FeatureCollection | null;
  onFeatureClick: (properties: any) => void;
  onPlanBoundaryClick?: (planNumber: string) => void;
  /**
   * Fires for every map click with the click coordinates, a screen-space
   * anchor, the click kind, and the **already-resolved** list of plan
   * boundaries at the click point (from queryRenderedFeatures — instant,
   * no server call). The caller applies the 0 / 1 / ≥2 decision tree.
   */
  onPointStackRequest?: (
    lng: number,
    lat: number,
    screenPos: { x: number; y: number },
    kind: "background" | "boundary" | "cell",
    plans: PlanRef[],
  ) => void;
  isLoading: boolean;
  setIsLoading: (val: boolean) => void;
  suppressLoadingBanner?: boolean;
  activeLayers: string[];
  /** `station_desc` whitelist applied client-side to filter plan boundaries. */
  statusFilter?: string[];
  /**
   * Toggle state for every GovMap-backed layer, keyed by registry id (see
   * `src/constants/govmapLayers.ts`). Vector layers are fetched on-demand
   * when their flag is true; the raster basemap is rendered in-place.
   */
  govmapLayerStates?: Record<string, boolean>;
  onBoundsDataReceived: (loadedData: any) => void;
  highlightedCellId: string | null;
  isFocusedMode: boolean;
  isMobile?: boolean;
  chatHighlightedPlans?: string[];
  chatExclusiveMode?: boolean;
  onChatExclusiveClear?: () => void;
  aiMode?: boolean;
  aiIndex?: AiPlanIndex | null;
  aiFilters?: AiFilter[];
  focusedStyleCodes?: number[];
  lotDesignations?: Record<string, string> | null;
  lotCategories?: Record<string, string[]> | null;
  addressPin?: { lng: number; lat: number; label: string } | null;
  compareBoundaries?: { planNumber: string; feature: GeoJSON.Feature; color: string }[] | null;
  compareState?: import("../../types/Compare").CompareState;
  compareHoveredCell?: number | null;
  stackHoveredPlan?: string | null;
  selectedMiniCellId?: string | null;
  hoveredMiniCellId?: string | null;
  onMiniCellClick?: (miniCellId: string) => void;
  onMiniCellHover?: (miniCellId: string | null) => void;
  onCompareCellToggle?: (planNumber: string, cell: import("../../types/Compare").SelectedCell) => void;
  drawerOpen?: boolean;
}

function computeFeatureAreaSqm(feature: GeoJSON.Feature): number {
  const geom = feature.geometry;
  if (!geom || (geom.type !== "Polygon" && geom.type !== "MultiPolygon")) return 0;

  const outerRings: number[][][] =
    geom.type === "Polygon"
      ? [geom.coordinates[0]]
      : geom.coordinates.map((p) => p[0]);

  const DEG_TO_RAD = Math.PI / 180;
  const R = 6_371_000;
  let total = 0;

  for (const ring of outerRings) {
    let sum = 0;
    for (let i = 0, n = ring.length; i < n; i++) {
      const [lng1, lat1] = ring[i];
      const [lng2, lat2] = ring[(i + 1) % n];
      sum += (lng2 - lng1) * DEG_TO_RAD * (2 + Math.sin(lat1 * DEG_TO_RAD) + Math.sin(lat2 * DEG_TO_RAD));
    }
    total += Math.abs(sum);
  }

  return (total * R * R) / 2;
}

function getCategory(feature: GeoJSON.Feature): string[] {
  const props = feature.properties ?? {};
  const useString = [
    props.pl_landuse_string,
    props.mavat_name,
    props.MEK_YEUD,
    props.YEUD,
    props.pl_name,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const categories: string[] = [];

  if (useString.includes("מלונאות") || useString.includes("מלון") || useString.includes("הארחה"))
    categories.push("Tourism");
  if (useString.includes("חינוך") || useString.includes("מוסדות") || useString.includes("ציבור"))
    categories.push("Education");
  if (useString.includes("מסחר") || useString.includes("תעשייה") || useString.includes("תעסוקה"))
    categories.push("Commerce");
  if (useString.includes("מגורים") || useString.includes("דיור"))
    categories.push("Residential");
  if (
    useString.includes("פתוח") ||
    useString.includes("ירוק") ||
    useString.includes("טבע") ||
    useString.includes("פארק") ||
    useString.includes("ציבורי פתוח") ||
    useString.includes('שצ"פ') ||
    useString.includes("שצפ")
  )
    categories.push("Parks");

  if (categories.length === 0) categories.push("Other");
  return categories;
}

const PLAN_STATUS_OPACITY_EXPRESSION: any[] = ["match", ["get", "station_desc"]];
const PLAN_STATUS_DASH_EXPRESSION: any[] = ["match", ["get", "station_desc"]];

for (const option of PLAN_STATUS_OPTIONS) {
  const visual = getPlanStatusVisual(option.value);
  PLAN_STATUS_OPACITY_EXPRESSION.push(option.value, visual.strokeOpacity);
  PLAN_STATUS_DASH_EXPRESSION.push(option.value, ["literal", visual.dashArray]);
}

PLAN_STATUS_OPACITY_EXPRESSION.push(DEFAULT_PLAN_STATUS_VISUAL.strokeOpacity);
PLAN_STATUS_DASH_EXPRESSION.push(["literal", DEFAULT_PLAN_STATUS_VISUAL.dashArray]);

const HOTEL_KEYWORDS_FE  = ["מלון", "מלונאות", "הארחה", "בית מלון", "אירוח", "תיירות"];
const COMMERCE_KEYWORDS_FE = ["מסחר", "מסחרי", "תעסוקה", "תעשייה", "משרדים", "קמעונאי"];

function textMatchesAny(text: string, keywords: string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.some((k) => lower.includes(k));
}

function getAiCategories(designations: string[], generalUses: string[]): string[] {
  const combined = [...designations, ...generalUses].join(" ").toLowerCase();
  const cats: string[] = [];
  if (textMatchesAny(combined, HOTEL_KEYWORDS_FE)) cats.push("Tourism");
  if (combined.includes("חינוך") || combined.includes("מוסדות") || combined.includes("ציבור")) cats.push("Education");
  if (textMatchesAny(combined, COMMERCE_KEYWORDS_FE)) cats.push("Commerce");
  if (combined.includes("מגורים") || combined.includes("דיור")) cats.push("Residential");
  if (combined.includes("פתוח") || combined.includes("ירוק") || combined.includes("טבע") || combined.includes("פארק") || combined.includes('שצ"פ')) cats.push("Parks");
  if (cats.length === 0) cats.push("Other");
  return cats;
}

function detectHiddenCategories(iplanCategories: string[], aiCategories: string[]): string[] {
  return aiCategories.filter((c) => !iplanCategories.includes(c) && c !== "Other");
}

function getCellNumber(props: Record<string, any>): string | null {
  return (
    props.num ?? props.NUM_MIGRASH ?? props.T_SHETACH ?? props.NUM_TA ?? props.cell_number ?? null
  );
}

function rgbaToCss([r, g, b, a]: readonly [number, number, number, number]): string {
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, a / 255))})`;
}

function getDesignationPalette(
  mavatCode: unknown,
  fallback: { fillColor: string; color: string },
): { fillColor: string; color: string; strokeWidth: number } {
  const numericCode = Number(mavatCode);
  const style = Number.isFinite(numericCode) ? getMavatDesignationStyle(numericCode) : null;
  if (!style) {
    return {
      fillColor: fallback.fillColor,
      color: fallback.color,
      strokeWidth: 1.5,
    };
  }

  return {
    fillColor: rgbaToCss(style.fillColor),
    color: rgbaToCss(style.outlineColor),
    strokeWidth: Math.max(1, Math.min(3, style.outlineWidth || 1.5)),
  };
}

function pickApprovalDate(props: Record<string, any>): string | null {
  const candidates = [
    props.status_date,
    props.last_update_date,
    props.depositing_date,
    props.open_date,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const ts = typeof raw === "number" ? raw : Date.parse(String(raw));
    if (Number.isFinite(ts)) return new Date(ts).toISOString().slice(0, 10);
  }
  return null;
}

function featureToPlanRef(props: Record<string, any>): PlanRef {
  return {
    pl_number: String(props.pl_number ?? "").trim(),
    pl_name: props.pl_name ?? "",
    station_desc: props.station_desc ?? null,
    approval_date: pickApprovalDate(props),
    pl_area_dunam: typeof props.pl_area_dunam === "number" ? props.pl_area_dunam : Number(props.pl_area_dunam) || 0,
    plan_type: props.plan_type ?? props.entity_subtype_desc ?? null,
    municipality_name: props.jurstiction_area_name ?? props.ja_concat ?? props.plan_area_name ?? props.municipality_name ?? null,
    plan_county_name: props.plan_county_name ?? null,
    district_name: props.district_name ?? null,
    taba_search_id: props.taba_search_id ?? null,
    is_pre_mavat: !!props.is_pre_mavat,
    pl_url: props.pl_url ?? null,
    has_insights: false,
  };
}

function computeCentroid(feature: GeoJSON.Feature): { lng: number; lat: number } | null {
  const geom = feature.geometry;
  if (!geom || !("coordinates" in geom)) return null;

  const coords: number[][] = [];
  function collect(c: any) {
    if (typeof c[0] === "number") coords.push(c);
    else c.forEach(collect);
  }
  collect(geom.coordinates);
  if (coords.length === 0) return null;

  let lngSum = 0, latSum = 0;
  for (const [lng, lat] of coords) { lngSum += lng; latSum += lat; }
  return { lng: lngSum / coords.length, lat: latSum / coords.length };
}

function resolveRasterBeforeId(
  map: MapboxMap,
  preferredBeforeId?: string,
): string | undefined {
  if (preferredBeforeId && map.getLayer(preferredBeforeId)) return preferredBeforeId;
  const layers = map.getStyle()?.layers ?? [];
  return layers.find((layer: { type?: string; id: string }) => layer.type === "symbol")?.id;
}

const PlanMap = forwardRef<PlanMapHandle, PlanMapProps>(function PlanMap(
  { geoJsonData, onFeatureClick, onPlanBoundaryClick, onPointStackRequest, isLoading, setIsLoading, suppressLoadingBanner = false, activeLayers, statusFilter, govmapLayerStates = {}, onBoundsDataReceived, highlightedCellId, isFocusedMode,
    isMobile = false, chatHighlightedPlans = [], chatExclusiveMode = false, onChatExclusiveClear,
    aiMode = false, aiIndex, aiFilters = [], focusedStyleCodes = [], lotDesignations, lotCategories, addressPin = null,
    compareBoundaries = null, compareState, compareHoveredCell = null, stackHoveredPlan = null,
    selectedMiniCellId = null, hoveredMiniCellId = null, onMiniCellClick, onMiniCellHover, onCompareCellToggle,
    drawerOpen = false },
  ref
) {
  const mapRef = useRef<MapRef>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const cacheRef = useRef(new BoundsCache());

  const { t, lang } = useTranslation();

  const focusedRef = useRef(isFocusedMode);
  focusedRef.current = isFocusedMode;

  const [satellite, setSatellite] = useState(
    () => localStorage.getItem("topotel_map_style") === "satellite"
  );
  const [mapStyleReady, setMapStyleReady] = useState(false);

  const toggleSatellite = useCallback(() => {
    setSatellite((prev) => {
      const next = !prev;
      setMapStyleReady(false);
      localStorage.setItem("topotel_map_style", next ? "satellite" : "streets");
      apiFetch("/api/user/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mapStyle: next ? "satellite" : "streets" }),
      }).catch(() => {});
      return next;
    });
  }, []);

  const langRef = useRef(lang);
  langRef.current = lang;

  const applyMapLanguage = useCallback((map: MapboxMap) => {
    try {
      (map as any).setLanguage(langRef.current === "he" ? "he" : "en");
    } catch { /* older mapbox versions may not support setLanguage */ }
  }, []);

  const handleMapLoad = useCallback(() => {
    const map = mapRef.current?.getMap();
    if (!map) return;
    const syncStyleReady = () => {
      applyMapLanguage(map);
      if (map.isStyleLoaded() || map.loaded()) {
        setMapStyleReady(true);
      }
    };

    syncStyleReady();
    map.on("style.load", syncStyleReady);
    map.on("styledata", syncStyleReady);
    map.on("idle", syncStyleReady);
  }, [applyMapLanguage]);

  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (map && map.isStyleLoaded()) applyMapLanguage(map);
  }, [lang, applyMapLanguage]);
  /** Last map feature id we set `hover: true` on — avoids React re-renders on every mousemove */
  const hoverFeatureIdRef = useRef<string | number | null>(null);
  const compareStageRef = useRef(compareState?.stage);
  compareStageRef.current = compareState?.stage;
  const onMiniCellHoverRef = useRef(onMiniCellHover);
  onMiniCellHoverRef.current = onMiniCellHover;
  const hoveredMiniCellRef = useRef<string | null>(null);
  const [popup, setPopup] = useState<{ lng: number; lat: number; text: string } | null>(null);
  const [cellPopup, setCellPopup] = useState<{ lng: number; lat: number; props: Record<string, any> } | null>(null);

  // ─── GovMap registry-driven state ─────────────────────────────────────────
  // GeoJSON for every active vector layer, keyed by registry id. Inactive or
  // out-of-zoom layers stay null so the source disappears from the map.
  const [govmapLayerData, setGovmapLayerData] = useState<
    Record<string, GeoJSON.FeatureCollection | null>
  >({});
  // Per-layer abort controllers so toggling a layer mid-fetch cancels cleanly.
  const govmapAbortRefs = useRef<Record<string, AbortController | null>>({});
  // Single shared debounce timer for all GovMap fetches (one upstream burst
  // per pan/zoom rather than N parallel uncoordinated bursts).
  const govmapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Stable derived list of vector layers actually enabled by the registry —
  // raster layers go through a different render path.
  const govmapVectorLayers = useMemo<GovmapVectorLayerSpec[]>(
    () => GOVMAP_LAYERS.filter((l) => l.enabled).filter(isVectorLayer),
    [],
  );
  const govmapRasterLayers = useMemo<GovmapRasterLayerSpec[]>(
    () => GOVMAP_LAYERS.filter((l) => l.enabled).filter(isRasterLayer),
    [],
  );
  const showBaseCells = isFocusedMode || !govmapLayerStates["mavat-land-use"];

  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map || !mapStyleReady) return;

    for (const spec of govmapRasterLayers) {
      const sourceId = `gm-${spec.id}`;
      const layerId = `gm-${spec.id}-raster`;
      const shouldShow = Boolean(govmapLayerStates[spec.id]) && !(isFocusedMode && spec.hideWhenFocused);

      if (shouldShow) {
        if (!map.getSource(sourceId)) {
          map.addSource(sourceId, {
            type: "raster",
            tiles: [spec.tileUrl],
            tileSize: 256,
          });
        }
        if (!map.getLayer(layerId)) {
          const beforeId = resolveRasterBeforeId(map, spec.beforeId);
          map.addLayer({
            id: layerId,
            type: "raster",
            source: sourceId,
            paint: { "raster-opacity": spec.rasterOpacity ?? 1 },
          }, beforeId);
        }
        continue;
      }

      if (map.getLayer(layerId)) map.removeLayer(layerId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
    }
  }, [govmapLayerStates, govmapRasterLayers, isFocusedMode, mapStyleReady]);

  // Stable cache-bust key so we re-fetch when the user toggles layers without
  // panning. Only the ids of currently-on layers participate.
  const activeGovmapLayerKey = useMemo(() => {
    return govmapVectorLayers
      .filter((l) => govmapLayerStates[l.id])
      .map((l) => l.id)
      .sort()
      .join(",");
  }, [govmapVectorLayers, govmapLayerStates]);

  useImperativeHandle(ref, () => ({
    flyToBounds(bounds: LngLatBoundsLike, opts?: { rightPadding?: number; onComplete?: () => void }) {
      if (isMobile) {
        mapRef.current?.fitBounds(bounds, {
          padding: { top: 60, bottom: 120, left: 40, right: 40 },
          duration: 1500,
          maxZoom: 16,
        });
      } else {
        const right = (opts?.rightPadding ?? 0) + 80;
        mapRef.current?.fitBounds(bounds, {
          padding: { top: 80, bottom: 80, left: 80, right },
          duration: 1500,
          maxZoom: 16,
        });
      }
      if (opts?.onComplete) {
        const map = mapRef.current?.getMap();
        if (map) map.once("moveend", opts.onComplete);
      }
    },
    flyToFeature(feature: GeoJSON.Feature, opts?: { rightPadding?: number }) {
      if (!feature.geometry) return;
      const bbox = getBBox(feature);
      if (bbox) {
        if (isMobile) {
          mapRef.current?.fitBounds(bbox, {
            padding: { top: 60, bottom: 120, left: 40, right: 40 },
            duration: 1200,
            maxZoom: 18,
          });
        } else {
          const right = (opts?.rightPadding ?? 0) + 100;
          mapRef.current?.fitBounds(bbox, {
            padding: { top: 100, bottom: 100, left: 100, right },
            duration: 1200,
            maxZoom: 18,
          });
        }
      }
    },
    triggerBoundsFetch() {
      fetchBounds();
    },
    getCenter() {
      const map = mapRef.current?.getMap();
      if (!map) return null;
      const c = map.getCenter();
      return { lng: c.lng, lat: c.lat };
    },
    getZoom() {
      const map = mapRef.current?.getMap();
      return map ? map.getZoom() : null;
    },
    getBounds() {
      const map = mapRef.current?.getMap();
      if (!map) return null;
      const b = map.getBounds();
      if (!b) return null;
      return [[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]] as LngLatBoundsLike;
    },
    getVisiblePlanSummary() {
      const map = mapRef.current?.getMap();
      if (!map) return { cities: [], planCount: 0 };
      const targetLayers = ["boundaries-fill"].filter((id) => {
        try { return !!map.getLayer(id); } catch { return false; }
      });
      if (targetLayers.length === 0) return { cities: [], planCount: 0 };
      const canvas = map.getCanvas();
      const features = map.queryRenderedFeatures(
        [[0, 0], [canvas.width, canvas.height]],
        { layers: targetLayers },
      );
      const planSet = new Set<string>();
      const citySet = new Set<string>();
      for (const f of features) {
        const p = f.properties;
        if (!p) continue;
        if (p.pl_number) planSet.add(p.pl_number);
        const city = p.municipality_name ?? p.jurstiction_area_name ?? p.plan_area_name;
        if (city) citySet.add(city);
      }
      return { cities: [...citySet], planCount: planSet.size };
    },
  }));

  const chatHighlightSet = useMemo(
    () => new Set(chatHighlightedPlans),
    [chatHighlightedPlans]
  );

  const statusFilterSet = useMemo(
    () => (statusFilter ? new Set(statusFilter) : null),
    [statusFilter],
  );

  const focusedStyleCodeSet = useMemo(
    () => (isFocusedMode ? new Set(focusedStyleCodes) : null),
    [isFocusedMode, focusedStyleCodes],
  );

  const filteredData = useMemo(() => {
    if (!geoJsonData?.features) return null;

    const features = geoJsonData.features
      .filter((f) => {
        const props = f.properties ?? {};

        if (props.is_plan_boundary === true) {
          if (chatExclusiveMode && chatHighlightSet.size > 0) {
            return chatHighlightSet.has(props.pl_number);
          }

          if (statusFilterSet && statusFilterSet.size === 0) return false;
          if (statusFilterSet && props.station_desc && !statusFilterSet.has(props.station_desc)) return false;

          const areaDunam = props.pl_area_dunam ?? props.shape_area_dunam;
          if (areaDunam && areaDunam > 4000) return false;
          if (props.shape_area && props.shape_area > MAX_BOUNDARY_AREA_SQM) return false;
          if (computeFeatureAreaSqm(f) > MAX_BOUNDARY_AREA_SQM) return false;

          const iplanCats = getCategory(f);
          const plNumber = props.pl_number;
          const aiEntry = aiMode && aiIndex && plNumber ? aiIndex[plNumber] : null;
          const effectiveCats = aiEntry
            ? [...new Set([...iplanCats, ...getAiCategories(aiEntry.designations, aiEntry.general_uses)])]
            : iplanCats;
          return effectiveCats.some((cat) => activeLayers.includes(cat));
        }

        if (!isFocusedMode) return false;
        const areaDunam = props.pl_area_dunam ?? props.shape_area_dunam;
        if (areaDunam && areaDunam > 1000) return false;
        if (props.shape_area && props.shape_area > MAX_CELL_AREA_SQM) return false;
        if (computeFeatureAreaSqm(f) > MAX_CELL_AREA_SQM) return false;

        if (focusedStyleCodeSet && focusedStyleCodeSet.size === 0) return false;

        const mavatCode = Number(props.mavat_code);
        if (
          focusedStyleCodeSet &&
          (!Number.isFinite(mavatCode) || !focusedStyleCodeSet.has(mavatCode))
        ) {
          return false;
        }

        // AI filters remain based on curated categories from BQ extraction.
        if (aiMode && aiFilters.length > 0) {
          const cellNum = getCellNumber(props);
          const cats = cellNum && lotCategories ? lotCategories[cellNum] : null;
          if (!cats || !cats.some((c) => aiFilters.includes(c))) return false;
        }

        return true;
      })
      .map((f, idx) => {
        const props = f.properties ?? {};
        const iplanCats = getCategory(f);
        const plNumber = props.pl_number;
        const aiEntry = aiMode && aiIndex && plNumber ? aiIndex[plNumber] : null;
        const aiCats = aiEntry ? getAiCategories(aiEntry.designations, aiEntry.general_uses) : [];
        const effectiveCats = aiEntry ? [...new Set([...iplanCats, ...aiCats])] : iplanCats;
        const hiddenCats = aiEntry ? detectHiddenCategories(iplanCats, aiCats) : [];

        const activeCat = (effectiveCats.find((c) => activeLayers.includes(c)) || effectiveCats[0]) as Category;
        const palette = CATEGORY_COLORS[activeCat] || CATEGORY_COLORS.Other;
        const designationPalette = getDesignationPalette(props.mavat_code, palette);
        const cellNum = getCellNumber(props);
        const featureId = props.OBJECTID ?? idx;

        const isEnriched = Boolean(aiEntry);
        const hasHidden = hiddenCats.length > 0;
        const dimmed = aiMode && !isEnriched;
        const isChatHighlighted = Boolean(plNumber && chatHighlightSet.has(plNumber));
        const isAiFiltered = !props.is_plan_boundary && aiMode && aiFilters.length > 0;
        const statusVisual = getPlanStatusVisual(props.station_desc);

        return {
          ...f,
          id: featureId,
          properties: {
            ...props,
            _fillColor: isChatHighlighted && props.is_plan_boundary
              ? "#F59E0B"
              : props.is_plan_boundary
                ? "transparent"
                : designationPalette.fillColor,
            _strokeColor: isChatHighlighted && props.is_plan_boundary
              ? "#D97706"
              : props.is_plan_boundary
                ? (hasHidden && aiMode ? AI_MODE_COLORS.glow : statusVisual.strokeColor)
                : designationPalette.color,
            _fillOpacity: isChatHighlighted && props.is_plan_boundary
              ? 0.45
              : props.is_plan_boundary
                ? 0
                : dimmed ? AI_MODE_COLORS.dimOpacity * 0.6 : 0.4,
            _strokeWidth: isChatHighlighted && props.is_plan_boundary
              ? 5
              : props.is_plan_boundary
                ? (hasHidden && aiMode ? 4 : 3)
                : designationPalette.strokeWidth,
            _interactive: !props.is_plan_boundary,
            _cellNum: cellNum ?? "",
            _featureId: String(featureId),
            _aiEnriched: isEnriched,
            _aiHasHidden: hasHidden,
            _aiDimmed: dimmed,
            _aiFiltered: isAiFiltered,
            _chatHighlighted: isChatHighlighted,
          },
        };
      })
      .sort((a, b) => {
        const ap = a.properties as Record<string, unknown> | undefined;
        const bp = b.properties as Record<string, unknown> | undefined;
        if (ap?.is_plan_boundary && !bp?.is_plan_boundary) return -1;
        if (!ap?.is_plan_boundary && bp?.is_plan_boundary) return 1;
        const areaA = (ap?.pl_area_dunam ?? ap?.shape_area ?? 0) as number;
        const areaB = (bp?.pl_area_dunam ?? bp?.shape_area ?? 0) as number;
        return areaB - areaA;
      });

    return { type: "FeatureCollection" as const, features };
  }, [geoJsonData, activeLayers, isFocusedMode, aiMode, aiIndex, aiFilters, focusedStyleCodeSet, lotDesignations, lotCategories, chatHighlightSet, chatExclusiveMode, statusFilterSet]);

  const fetchBounds = useCallback(async () => {
    const map = mapRef.current?.getMap();
    if (!map || map.getZoom() < MIN_ZOOM_FOR_BBOX) return;

    const bounds = map.getBounds();
    if (!bounds) return;

    const fetchArea = cacheRef.current.getFetchBounds(
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth()
    );

    if (!fetchArea) {
      if (!focusedRef.current) setIsLoading(false);
      return;
    }

    if (abortRef.current) abortRef.current.abort();
    abortRef.current = new AbortController();

    try {
      if (!focusedRef.current) setIsLoading(true);
      const qp = new URLSearchParams({
        minLng: fetchArea.minLng.toString(),
        minLat: fetchArea.minLat.toString(),
        maxLng: fetchArea.maxLng.toString(),
        maxLat: fetchArea.maxLat.toString(),
        hotelsOnly: "false",
      });
      const res = await apiFetch(`/api/get-plans-in-bounds?${qp}`, {
        signal: abortRef.current.signal,
      });
      if (!res.ok) throw new Error("Failed to fetch bounds");
      const data = await res.json();
      onBoundsDataReceived(data);
    } catch (err: any) {
      if (err.name !== "AbortError") console.warn("Bounds loading error", err);
    } finally {
      if (!focusedRef.current) setIsLoading(false);
    }
  }, [setIsLoading, onBoundsDataReceived]);

  const debouncedFetch = useCallback(() => {
    if (!focusedRef.current) setIsLoading(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => fetchBounds(), 500);
  }, [fetchBounds, setIsLoading]);

  // ─── GovMap fetch loop (registry-driven) ──────────────────────────────────
  // For each enabled vector layer whose toggle is on AND whose minZoom is
  // satisfied, fetch a fresh FeatureCollection on the current viewport.
  // Layers that are off, below their zoom gate, or unknown get cleared so
  // their <Source> falls back to empty and disappears from the map.
  const fetchGovmapLayers = useCallback(async () => {
    const map = mapRef.current?.getMap();
    if (!map) return;
    const zoom = map.getZoom();
    const bounds = map.getBounds();
    if (!bounds) return;

    const qp = new URLSearchParams({
      minLng: bounds.getWest().toString(),
      minLat: bounds.getSouth().toString(),
      maxLng: bounds.getEast().toString(),
      maxLat: bounds.getNorth().toString(),
    });

    for (const spec of govmapVectorLayers) {
      const isOn = Boolean(govmapLayerStates[spec.id]);
      const meetsZoom = zoom >= spec.minZoom;

      // Cancel any in-flight request for this layer regardless of new state.
      const prevAbort = govmapAbortRefs.current[spec.id];
      if (prevAbort) {
        prevAbort.abort();
        govmapAbortRefs.current[spec.id] = null;
      }

      if (!isOn || !meetsZoom) {
        // Drop cached features so previously-loaded data doesn't linger.
        setGovmapLayerData((prev) => (prev[spec.id] ? { ...prev, [spec.id]: null } : prev));
        continue;
      }

      const controller = new AbortController();
      govmapAbortRefs.current[spec.id] = controller;

      // Fire-and-forget; each layer is independent. Errors logged at warn.
      (async () => {
        try {
          const res = await apiFetch(`${vectorLayerEndpoint(spec.id)}?${qp}`, {
            signal: controller.signal,
          });
          if (!res.ok) return;
          const data = (await res.json()) as GeoJSON.FeatureCollection;
          setGovmapLayerData((prev) => ({ ...prev, [spec.id]: data }));
        } catch (err: any) {
          if (err?.name !== "AbortError") {
            console.warn(`[govmap] ${spec.id} load error`, err);
          }
        }
      })();
    }
  }, [govmapVectorLayers, govmapLayerStates]);

  const handleMoveEnd = useCallback(() => {
    const map = mapRef.current?.getMap();
    if (map && map.getZoom() >= MIN_ZOOM_FOR_BBOX) debouncedFetch();

    // Persist viewport so returning from library/profile restores position.
    if (map) {
      const { lng, lat } = map.getCenter();
      try {
        sessionStorage.setItem(
          VIEWPORT_STORAGE_KEY,
          JSON.stringify({ longitude: lng, latitude: lat, zoom: map.getZoom() })
        );
      } catch {
        // ignore quota / private-browsing errors
      }
    }

    // Single shared debounce for all GovMap layers — one fan-out per pan,
    // not N parallel ones. Per-layer abort still keeps cancellation precise.
    if (govmapTimerRef.current) clearTimeout(govmapTimerRef.current);
    govmapTimerRef.current = setTimeout(() => fetchGovmapLayers(), 500);
  }, [debouncedFetch, fetchGovmapLayers]);

  // Initial fetch + react to layer toggles.
  useEffect(() => {
    fetchGovmapLayers();
    return () => {
      Object.values(govmapAbortRefs.current).forEach((c) => c?.abort());
      if (govmapTimerRef.current) clearTimeout(govmapTimerRef.current);
    };
    // fetchGovmapLayers depends on govmapLayerStates / govmapVectorLayers, both
    // already covered by its own deps; we only want to rerun on toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeGovmapLayerKey]);

  useEffect(() => {
    if (!highlightedCellId) {
      setCellPopup(null);
      return;
    }
    const match = filteredData?.features.find(
      (f) => String(f.properties?._featureId) === highlightedCellId
    );
    if (!match) return;
    const center = computeCentroid(match);
    if (center) setCellPopup({ lng: center.lng, lat: center.lat, props: match.properties ?? {} });
  }, [highlightedCellId, filteredData]);

  /** GeoJSON reload clears feature-state; reset ref so we do not reference stale ids */
  useEffect(() => {
    hoverFeatureIdRef.current = null;
  }, [filteredData]);

  // Animate AI-filtered cell glow: smooth sine-wave pulse on the glow layers
  const aiFilterActive = aiMode && aiFilters.length > 0;
  useEffect(() => {
    if (!aiFilterActive) return;
    const map = mapRef.current?.getMap();
    if (!map) return;
    const liveMap = map;

    let raf: number;
    const start = performance.now();

    function pulse(now: number) {
      const elapsed = (now - start) / 1000;
      // Sine wave: period ~2.5s, range 0.15 → 0.55 for fill, 0.3 → 0.8 for glow
      const t = (Math.sin(elapsed * 2.5) + 1) / 2; // 0 → 1
      const fillOp = 0.12 + t * 0.40;
      const glowOp = 0.25 + t * 0.55;
      const glowWidth = 6 + t * 6;

      try {
        if (liveMap.getLayer("ai-cell-glow")) {
          liveMap.setPaintProperty("ai-cell-glow", "line-opacity", glowOp);
          liveMap.setPaintProperty("ai-cell-glow", "line-width", glowWidth);
        }
        if (liveMap.getLayer("ai-cell-fill")) {
          liveMap.setPaintProperty("ai-cell-fill", "fill-opacity", fillOp);
        }
      } catch { /* layers may not exist yet */ }

      raf = requestAnimationFrame(pulse);
    }

    raf = requestAnimationFrame(pulse);
    return () => cancelAnimationFrame(raf);
  }, [aiFilterActive]);

  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map || !chatExclusiveMode || !onChatExclusiveClear) return;

    const handleUserMove = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) onChatExclusiveClear();
    };

    map.on("movestart", handleUserMove);
    return () => { map.off("movestart", handleUserMove); };
  }, [chatExclusiveMode, onChatExclusiveClear]);

  // ── Compare GeoJSON layers ──────────────────────────────────────────
  const compareBoundaryGeoJson = useMemo<GeoJSON.FeatureCollection | null>(() => {
    if (!compareBoundaries || compareBoundaries.length === 0) return null;
    if (compareState?.stage === "result") return null;
    if (compareState?.stage === "pick-cells") {
      const currentPlan = compareState.selectedPlans[compareState.wizardStep];
      if (!currentPlan) return null;
      const otherBoundaries = compareBoundaries.filter((b) => b.planNumber !== currentPlan.pl_number);
      if (otherBoundaries.length === 0) return null;
      return {
        type: "FeatureCollection",
        features: otherBoundaries.map((b) => ({
          ...b.feature,
          properties: {
            ...(b.feature.properties ?? {}),
            _color: b.color,
            _planNumber: b.planNumber,
            _hovered: b.planNumber === stackHoveredPlan,
          },
        })),
      };
    }
    return {
      type: "FeatureCollection",
      features: compareBoundaries.map((b) => ({
        ...b.feature,
        properties: {
          ...(b.feature.properties ?? {}),
          _color: b.color,
          _planNumber: b.planNumber,
          _hovered: b.planNumber === stackHoveredPlan,
        },
      })),
    };
  }, [compareBoundaries, compareState?.stage, compareState?.wizardStep, compareState?.selectedPlans, stackHoveredPlan]);

  const compareWizardGeoJson = useMemo<GeoJSON.FeatureCollection | null>(() => {
    if (!compareState || compareState.stage !== "pick-cells") return null;
    const plan = compareState.selectedPlans[compareState.wizardStep];
    if (!plan) return null;
    const geoJson = compareState.planGeoJson[plan.pl_number];
    if (!geoJson) return null;
    const selectedNums = new Set(
      (compareState.cellSelections[plan.pl_number] ?? []).map((c) => c.cellNumber),
    );
    const color = (COMPARE_COLORS)[compareState.wizardStep % (COMPARE_COLORS).length];

    const currentFeatures: GeoJSON.Feature[] = geoJson.features
      .filter((f) => !f.properties?.is_plan_boundary)
      .map((f) => {
        const cellNum = Number(
          f.properties?.num ?? f.properties?.NUM_MIGRASH ?? f.properties?.T_SHETACH ??
          f.properties?.NUM_TA ?? f.properties?.cell_number ?? 0,
        );
        return {
          ...f,
          properties: {
            ...(f.properties ?? {}),
            _color: color,
            _selected: selectedNums.has(cellNum),
            _hovered: cellNum === compareHoveredCell,
            _cellNumber: cellNum,
            _planNumber: plan.pl_number,
            _prior: false,
          },
        };
      });

    // Include selected cells from prior wizard steps as dimmed features
    const priorFeatures: GeoJSON.Feature[] = [];
    for (let i = 0; i < compareState.wizardStep; i++) {
      const priorPlan = compareState.selectedPlans[i];
      if (!priorPlan) continue;
      const priorCells = compareState.cellSelections[priorPlan.pl_number] ?? [];
      if (priorCells.length === 0) continue;
      const priorColor = (COMPARE_COLORS)[i % (COMPARE_COLORS).length];
      for (const cell of priorCells) {
        priorFeatures.push({
          type: "Feature",
          geometry: cell.geometry,
          properties: {
            _color: priorColor,
            _selected: true,
            _hovered: false,
            _cellNumber: cell.cellNumber,
            _planNumber: priorPlan.pl_number,
            _prior: true,
          },
        });
      }
    }

    return {
      type: "FeatureCollection",
      features: [...priorFeatures, ...currentFeatures],
    };
  }, [compareState, compareHoveredCell]);

  const compareMiniCellGeoJson = useMemo<GeoJSON.FeatureCollection | null>(() => {
    if (!compareState || compareState.stage !== "result" || !compareState.miniCells) return null;
    const planColorMap = new Map<string, string>();
    compareState.selectedPlans.forEach((p, i) => {
      planColorMap.set(p.pl_number, (COMPARE_COLORS)[i % (COMPARE_COLORS).length]);
    });
    return {
      type: "FeatureCollection",
      features: compareState.miniCells.map((mc) => {
        const dominantPlan = mc.winners.length > 0
          ? mc.winners[0].winnerPlan
          : mc.sources[0]?.planNumber;
        return {
          type: "Feature" as const,
          geometry: mc.geometry,
          properties: {
            _miniCellId: mc.id,
            _color: planColorMap.get(dominantPlan ?? "") ?? "#94a3b8",
            _sourceCount: mc.sources.length,
            _areaSqm: mc.areaSqm,
            _selected: mc.id === selectedMiniCellId,
            _hovered: mc.id === hoveredMiniCellId,
          },
        };
      }),
    };
  }, [compareState, selectedMiniCellId, hoveredMiniCellId]);

  /** Query all plan boundary features at a screen point (Mavat + pre-Mavat). */
  const queryPlansAtPoint = useCallback((point: { x: number; y: number }): PlanRef[] => {
    const map = mapRef.current?.getMap();
    if (!map) return [];

    const layers: string[] = [];
    try { if (map.getLayer("boundaries-fill")) layers.push("boundaries-fill"); } catch { /* */ }
    try { if (map.getLayer("boundaries-line")) layers.push("boundaries-line"); } catch { /* */ }
    try { if (map.getLayer("gm-pre-mavat-plans-fill")) layers.push("gm-pre-mavat-plans-fill"); } catch { /* */ }
    if (layers.length === 0) return [];

    // Use a small bbox around the click for better hit detection.
    const pad = 4;
    const bbox: [[number, number], [number, number]] = [
      [point.x - pad, point.y - pad],
      [point.x + pad, point.y + pad],
    ];
    const hits = map.queryRenderedFeatures(bbox, { layers });
    const seen = new Map<string, PlanRef>();
    for (const f of hits) {
      const props = f.properties ?? {};
      const ref = featureToPlanRef(props);
      if (ref.pl_number && !seen.has(ref.pl_number)) seen.set(ref.pl_number, ref);
    }
    return [...seen.values()].sort((a, b) => {
      const ta = a.approval_date ? Date.parse(a.approval_date) : 0;
      const tb = b.approval_date ? Date.parse(b.approval_date) : 0;
      return tb - ta;
    });
  }, []);

  const handleClick = useCallback(
    (e: MapMouseEvent) => {
      if (chatExclusiveMode && onChatExclusiveClear) onChatExclusiveClear();

      const screenPos = { x: e.point?.x ?? 0, y: e.point?.y ?? 0 };
      const lng = e.lngLat.lng;
      const lat = e.lngLat.lat;

      // Intercept clicks during compare wizard to toggle cell selection
      if (compareState?.stage === "pick-cells" && onCompareCellToggle) {
        const map = mapRef.current?.getMap();
        if (map) {
          const wizardHits = map.queryRenderedFeatures(e.point, {
            layers: ["compare-wizard-fill"].filter((id) => {
              try { return !!map.getLayer(id); } catch { return false; }
            }),
          });
          if (wizardHits.length > 0) {
            const hit = wizardHits[0];
            const cellNum = Number(hit.properties?._cellNumber ?? 0);
            const planNum = hit.properties?._planNumber as string;
            if (cellNum > 0 && planNum) {
              onCompareCellToggle(planNum, {
                cellNumber: cellNum,
                featureId: String(hit.properties?.OBJECTID ?? hit.properties?._featureId ?? ""),
                geometry: hit.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon,
                properties: hit.properties ?? {},
              });
              return;
            }
          }
        }
        return;
      }

      // Intercept clicks during compare result to select a mini-cell
      if (compareState?.stage === "result" && onMiniCellClick) {
        const map = mapRef.current?.getMap();
        if (map) {
          const resultHits = map.queryRenderedFeatures(e.point, {
            layers: ["compare-result-fill"].filter((id) => {
              try { return !!map.getLayer(id); } catch { return false; }
            }),
          });
          if (resultHits.length > 0) {
            const mcId = resultHits[0].properties?._miniCellId as string;
            if (mcId) {
              onMiniCellClick(mcId);
              return;
            }
          }
        }
        return;
      }

      const plansAtPoint = onPointStackRequest ? queryPlansAtPoint(screenPos) : [];
      const feature = e.features?.[0];
      if (!feature) {
        setCellPopup(null);
        if (onPointStackRequest) {
          onPointStackRequest(lng, lat, screenPos, "background", plansAtPoint);
        }
        return;
      }
      // GovMap vector layers — pre-Mavat clicks now fall through to the
      // unified stack logic instead of short-circuiting.
      const govmapLayerId = (feature.layer as any)?.id as string | undefined;
      const govmapSpec = govmapLayerId
        ? govmapVectorLayers.find((l) =>
            govmapLayerId === `gm-${l.id}-fill` ||
            govmapLayerId === `gm-${l.id}-line` ||
            govmapLayerId === `gm-${l.id}-circle`,
          )
        : undefined;

      const isMavatBoundary = Boolean(feature.properties?.is_plan_boundary) && govmapSpec?.clickRole !== "preMavat";
      if (feature.properties?.is_plan_boundary || govmapSpec?.clickRole === "preMavat") {
        setCellPopup(null);
        if (onPointStackRequest && plansAtPoint.length > 1) {
          onPointStackRequest(lng, lat, screenPos, "boundary", plansAtPoint);
          return;
        }
        if (isMavatBoundary) {
          const plNum = feature.properties?.pl_number;
          if (plNum && onPlanBoundaryClick) {
            onPlanBoundaryClick(plNum);
            return;
          }
        }
        if (onPointStackRequest) {
          onPointStackRequest(lng, lat, screenPos, "boundary", plansAtPoint);
        } else {
          const plNum = feature.properties?.pl_number;
          if (plNum && onPlanBoundaryClick) onPlanBoundaryClick(plNum);
        }
        return;
      }
      const fId = feature.properties?._featureId;
      const full = fId
        ? filteredData?.features.find((f) => String(f.properties?._featureId) === fId)
        : null;

      if (full) {
        const bbox = getBBox(full);
        if (bbox) {
          const padding = isMobile
            ? { top: 60, bottom: 120, left: 40, right: 40 }
            : { top: 100, bottom: 100, left: 100, right: DRAWER_WIDTH + 100 };
          mapRef.current?.fitBounds(bbox, {
            padding,
            duration: 1200,
            maxZoom: 18,
          });
        }
      }

      if (focusedRef.current) {
        const center = full ? computeCentroid(full) : null;
        const lng = center?.lng ?? e.lngLat.lng;
        const lat = center?.lat ?? e.lngLat.lat;
        setCellPopup({ lng, lat, props: feature.properties ?? {} });
      }

      onFeatureClick(feature.properties);
      if (onPointStackRequest) {
        onPointStackRequest(lng, lat, screenPos, "cell", plansAtPoint);
      }
    },
    [onFeatureClick, onPlanBoundaryClick, onPointStackRequest, queryPlansAtPoint, govmapVectorLayers, filteredData, chatExclusiveMode, onChatExclusiveClear, isMobile, compareState?.stage, onCompareCellToggle, onMiniCellClick]
  );

  // Layer ids that should be hit-tested for click/hover. Always includes the
  // base plan layers; GovMap polygon/point layers add their fill/circle ids.
  const interactiveLayerIds = useMemo(() => {
    if (compareState?.stage === "pick-cells") return ["compare-wizard-fill"];
    if (compareState?.stage === "result") return ["compare-result-fill"];
    const base = showBaseCells
      ? ["cells-fill", "boundaries-fill", "boundaries-line"]
      : ["boundaries-fill", "boundaries-line"];
    if (isFocusedMode) return base;
    const gm: string[] = [];
    for (const spec of govmapVectorLayers) {
      if (!govmapLayerStates[spec.id]) continue;
      if (spec.kind === "polygon" && spec.fillPaint) gm.push(`gm-${spec.id}-fill`);
      if (spec.kind === "point") gm.push(`gm-${spec.id}-circle`);
    }
    return [...base, ...gm];
  }, [govmapVectorLayers, govmapLayerStates, isFocusedMode, compareState?.stage, showBaseCells]);

  /**
   * react-map-gl only emits synthetic mouseenter when crossing from no feature → some feature,
   * not when moving between adjacent cells. Drive hover from mousemove + feature-state (no React setState per frame).
   */
  const handleMouseMove = useCallback((e: MapMouseEvent) => {
    const map = e.target;

    // In compare result stage, handle mini-cell hover
    if (compareStageRef.current === "result") {
      let mcId: string | null = null;
      try {
        if (map.getLayer("compare-result-fill")) {
          const hits = map.queryRenderedFeatures(e.point, { layers: ["compare-result-fill"] });
          mcId = (hits[0]?.properties?._miniCellId as string) ?? null;
        }
      } catch { /* */ }
      if (mcId !== hoveredMiniCellRef.current) {
        hoveredMiniCellRef.current = mcId;
        onMiniCellHoverRef.current?.(mcId);
      }
      map.getCanvas().style.cursor = mcId ? "pointer" : "";
      return;
    }

    // In compare wizard stage, show pointer over interactive cells
    if (compareStageRef.current === "pick-cells") {
      let overCell = false;
      try {
        if (map.getLayer("compare-wizard-fill")) {
          const hits = map.queryRenderedFeatures(e.point, { layers: ["compare-wizard-fill"] });
          overCell = hits.length > 0 && !hits[0].properties?._prior;
        }
      } catch { /* */ }
      map.getCanvas().style.cursor = overCell ? "pointer" : "";
      return;
    }

    const hasCellsLayer = !!map.getLayer("cells-fill");
    const cellFeatures = hasCellsLayer
      ? map.queryRenderedFeatures(e.point, { layers: ["cells-fill"] })
      : [];
    const topCell = cellFeatures[0];
    const newId = topCell?.id ?? null;

    if (newId !== hoverFeatureIdRef.current) {
      if (hoverFeatureIdRef.current != null) {
        try {
          map.setFeatureState({ source: "plan-data", id: hoverFeatureIdRef.current }, { hover: false });
        } catch {
          /* source swap or id mismatch */
        }
      }
      hoverFeatureIdRef.current = newId;
      if (newId != null) {
        try {
          map.setFeatureState({ source: "plan-data", id: newId }, { hover: true });
        } catch {
          hoverFeatureIdRef.current = null;
        }
      }
    }

    const boundaryLayers: string[] = [];
    if (map.getLayer("boundaries-fill")) boundaryLayers.push("boundaries-fill");
    if (map.getLayer("boundaries-line")) boundaryLayers.push("boundaries-line");
    const boundaryFeats = !topCell && boundaryLayers.length > 0
      ? map.queryRenderedFeatures(e.point, { layers: boundaryLayers })
      : [];
    const boundaryTop = boundaryFeats[0];
    const onBoundary = Boolean(boundaryTop?.properties?.is_plan_boundary);
    map.getCanvas().style.cursor = topCell || onBoundary ? "pointer" : "";

    if (topCell) {
      setPopup(null);
    } else if (onBoundary) {
      const pl = boundaryTop?.properties?.pl_number;
      if (pl) {
        setPopup((prev) =>
          prev?.text === pl ? prev : { lng: e.lngLat.lng, lat: e.lngLat.lat, text: pl }
        );
      } else {
        setPopup(null);
      }
    } else {
      setPopup(null);
    }
  }, []);

  const handleMouseLeave = useCallback(() => {
    const map = mapRef.current?.getMap();
    if (map) {
      map.getCanvas().style.cursor = "";
      if (hoverFeatureIdRef.current != null) {
        try {
          map.setFeatureState({ source: "plan-data", id: hoverFeatureIdRef.current }, { hover: false });
        } catch {
          /* ignore */
        }
        hoverFeatureIdRef.current = null;
      }
    }
    setPopup(null);
  }, []);

  return (
    <Box sx={{ width: "100%", height: "100%", position: "relative" }}>
      <GlobalStyles
        styles={{
          ".glass-popup .mapboxgl-popup-content": {
            background: glass.light,
            backdropFilter: glass.blur,
            WebkitBackdropFilter: glass.blur,
            border: glass.border,
            boxShadow: glass.shadow,
            borderRadius: `${radius.md}px`,
            padding: 0,
          },
          ".glass-popup .mapboxgl-popup-tip": {
            borderTopColor: "rgba(255, 255, 255, 0.55)",
          },
          ".glass-popup .mapboxgl-popup-close-button": {
            fontSize: "18px",
            color: "#475569",
            padding: "4px 8px",
            right: 0,
            top: 0,
          },
          ".glass-popup .mapboxgl-popup-close-button:hover": {
            color: "#0F172A",
            backgroundColor: "transparent",
          },
          ".mapboxgl-popup.glass-label .mapboxgl-popup-content": {
            background: `${glass.light} !important`,
            backdropFilter: `${glass.blur} !important`,
            WebkitBackdropFilter: `${glass.blur} !important`,
            border: `${glass.border} !important`,
            boxShadow: `${glass.shadow} !important`,
            borderRadius: `${radius.sm}px !important`,
            padding: "4px 10px !important",
          },
          ".mapboxgl-popup.glass-label .mapboxgl-popup-tip": {
            borderTopColor: "rgba(255, 255, 255, 0.55) !important",
            borderBottomColor: "rgba(255, 255, 255, 0.55) !important",
          },
        }}
      />
      <Box
        dir="ltr"
        sx={{
          position: "absolute",
          top: 12,
          left: "50%",
          transform: "translateX(-50%)",
          py: 1,
          px: 2.5,
          borderRadius: 2,
          bgcolor: "rgba(255,255,255,0.95)",
          zIndex: 10,
          boxShadow: "0 4px 12px rgba(0,0,0,0.1)",
          display: "flex",
          alignItems: "center",
          gap: 1,
          opacity: isLoading && !suppressLoadingBanner ? 1 : 0,
          pointerEvents: isLoading && !suppressLoadingBanner ? "auto" : "none",
          transition: "opacity 0.2s ease",
        }}
      >
        <Typography variant="body2" fontWeight={600} sx={{ direction: lang === "he" ? "rtl" : "ltr" }}>
          {t("map.fetching")}
        </Typography>
        <DotLottieReact
          src={loadingAnimation}
          loop
          autoplay
          style={{ width: 28, height: 28 }}
        />
      </Box>

      {/* Satellite / Streets toggle */}
      <Box sx={{
        position: "absolute",
        top: 12,
        right: !isMobile && drawerOpen ? DRAWER_WIDTH + FLOAT_MARGIN * 2 + 4 : 12,
        zIndex: 10,
        transition: "right 0.3s cubic-bezier(0.4,0,0.2,1)",
      }}>
        <IconButton
          onClick={toggleSatellite}
          sx={{
            bgcolor: "rgba(255,255,255,0.92)",
            "&:hover": { bgcolor: "white" },
            boxShadow: "0 2px 6px rgba(0,0,0,0.2)",
          }}
          size="small"
        >
          {satellite ? <MapIcon fontSize="small" /> : <SatelliteAltIcon fontSize="small" />}
        </IconButton>
      </Box>

      {/* Zoom hint */}
      <Box
        sx={{
          position: "absolute",
          bottom: 12,
          left: "50%",
          transform: "translateX(-50%)",
          py: 0.5,
          px: 1,
          borderRadius: 1,
          bgcolor: "rgba(255,255,255,0.85)",
          zIndex: 10,
          display: "flex",
          alignItems: "center",
        }}
      >
        <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1 }}>
          {t("map.zoomHint")}
        </Typography>
      </Box>

      <MapGL
        ref={mapRef}
        initialViewState={{ ...(getSavedViewport() ?? { ...CENTER, zoom: 7 }) }}
        mapStyle={satellite ? SATELLITE_STYLE : STREETS_STYLE}
        mapboxAccessToken={MAPBOX_TOKEN}
        style={{ width: "100%", height: "100%" }}
        onLoad={handleMapLoad}
        onMoveEnd={handleMoveEnd}
        onClick={handleClick}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        interactiveLayerIds={interactiveLayerIds}
        attributionControl={false}
        maxTileCacheSize={50}
      >
        {filteredData && (
          <Source id="plan-data" type="geojson" data={filteredData}>
            {/* Boundary fills (visible when browsing, transparent when a plan is focused) */}
            <Layer
              id="boundaries-fill"
              type="fill"
              filter={["==", ["get", "is_plan_boundary"], true]}
              paint={{
                "fill-color": ["get", "_fillColor"],
                "fill-opacity": ["get", "_fillOpacity"],
              }}
            />

            {/* Boundary outlines — stroke color is status-derived (green=approved,
                amber=deposited, gray=review). Dash pattern differentiates further. */}
            <Layer
              id="boundaries-line"
              type="line"
              filter={["==", ["get", "is_plan_boundary"], true]}
              layout={{ "line-cap": "round" }}
              paint={{
                "line-color": ["get", "_strokeColor"],
                "line-width": 3,
                "line-opacity": PLAN_STATUS_OPACITY_EXPRESSION as any,
                "line-dasharray": PLAN_STATUS_DASH_EXPRESSION as any,
              }}
            />

            {/* AI glow layer for boundaries with hidden uses */}
            {aiMode && (
              <Layer
                id="ai-glow"
                type="line"
                filter={[
                  "all",
                  ["==", ["get", "is_plan_boundary"], true],
                  ["==", ["get", "_aiHasHidden"], true],
                ]}
                paint={{
                  "line-color": AI_MODE_COLORS.glow,
                  "line-width": 8,
                  "line-opacity": 0.45,
                  "line-blur": 4,
                }}
              />
            )}

            {/* Chat highlight glow for boundaries */}
            {chatHighlightSet.size > 0 && (
              <Layer
                id="chat-glow"
                type="line"
                filter={[
                  "all",
                  ["==", ["get", "is_plan_boundary"], true],
                  ["==", ["get", "_chatHighlighted"], true],
                ]}
                paint={{
                  "line-color": "#F59E0B",
                  "line-width": 10,
                  "line-opacity": 0.4,
                  "line-blur": 5,
                }}
              />
            )}

            {showBaseCells && (
              <Layer
                id="cells-fill"
                type="fill"
                filter={["!=", ["get", "is_plan_boundary"], true]}
                paint={{
                  "fill-color": ["get", "_fillColor"],
                  "fill-opacity": [
                    "case",
                    ["==", ["get", "_featureId"], highlightedCellId ?? ""],
                    0.75,
                    ["==", ["feature-state", "hover"], true],
                    0.7,
                    0.4,
                  ],
                }}
              />
            )}
            {showBaseCells && (
              <Layer
                id="cells-outline"
                type="line"
                filter={["!=", ["get", "is_plan_boundary"], true]}
                paint={{
                  "line-color": [
                    "case",
                    ["==", ["get", "_featureId"], highlightedCellId ?? ""],
                    "#FFFFFF",
                    ["get", "_strokeColor"],
                  ],
                    "line-width": [
                      "case",
                      ["==", ["get", "_featureId"], highlightedCellId ?? ""],
                      4,
                      ["==", ["feature-state", "hover"], true],
                      3,
                      ["coalesce", ["get", "_strokeWidth"], 1.5],
                    ],
                  }}
                />
            )}
            {showBaseCells && aiFilterActive && (
              <Layer
                id="ai-cell-fill"
                type="fill"
                filter={[
                  "all",
                  ["!=", ["get", "is_plan_boundary"], true],
                  ["==", ["get", "_aiFiltered"], true],
                ]}
                paint={{
                  "fill-color": AI_MODE_COLORS.glow,
                  "fill-opacity": 0.25,
                }}
              />
            )}
            {showBaseCells && aiFilterActive && (
              <Layer
                id="ai-cell-glow"
                type="line"
                filter={[
                  "all",
                  ["!=", ["get", "is_plan_boundary"], true],
                  ["==", ["get", "_aiFiltered"], true],
                ]}
                paint={{
                  "line-color": AI_MODE_COLORS.glow,
                  "line-width": 8,
                  "line-opacity": 0.5,
                  "line-blur": 4,
                }}
              />
            )}
            {showBaseCells && (
              <Layer
                id="cell-labels"
                type="symbol"
                filter={[
                  "all",
                  ["!=", ["get", "is_plan_boundary"], true],
                  ["has", "_cellNum"],
                  ["!=", ["get", "_cellNum"], ""],
                ]}
                minzoom={LABEL_MIN_ZOOM}
                layout={{
                  "text-field": ["get", "_cellNum"],
                  "text-size": 11,
                  "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"],
                  "text-allow-overlap": false,
                }}
                paint={{
                  "text-color": "#263238",
                  "text-halo-color": "rgba(255,255,255,0.85)",
                  "text-halo-width": 1.5,
                }}
              />
            )}
          </Source>
        )}

        {/* GovMap vector layers driven by the registry. Each enabled +
            toggled-on layer becomes a Source with up to three derived layers
            (fill / line / circle / symbol label) based on its spec. */}
        {govmapVectorLayers
          .filter(
            (spec) =>
              !isFocusedMode &&
              govmapLayerStates[spec.id] &&
              govmapLayerData[spec.id] &&
              (govmapLayerData[spec.id]?.features.length ?? 0) > 0,
          )
          .map((spec) => {
            const data = govmapLayerData[spec.id]!;
            const sourceId = `gm-${spec.id}`;
            const isPolygon = spec.kind === "polygon";
            const isPoint = spec.kind === "point";
            return (
              <Source key={sourceId} id={sourceId} type="geojson" data={data}>
                {isPolygon && spec.fillPaint && (
                  <Layer
                    id={`gm-${spec.id}-fill`}
                    type="fill"
                    minzoom={spec.minZoom}
                    paint={spec.fillPaint}
                  />
                )}
                {isPolygon && spec.linePaint && (
                  <Layer
                    id={`gm-${spec.id}-line`}
                    type="line"
                    minzoom={spec.minZoom}
                    layout={spec.lineLayout ?? { "line-cap": "round" }}
                    paint={spec.linePaint}
                  />
                )}
                {isPoint && spec.circlePaint && (
                  <Layer
                    id={`gm-${spec.id}-circle`}
                    type="circle"
                    minzoom={spec.minZoom}
                    paint={spec.circlePaint}
                  />
                )}
                {spec.label && (
                  <Layer
                    id={`gm-${spec.id}-label`}
                    type="symbol"
                    minzoom={spec.label.minZoom}
                    layout={{
                      "text-field": spec.label.prefix
                        ? ["concat", spec.label.prefix, ["to-string", ["get", spec.label.field]]]
                        : ["coalesce", ["get", spec.label.field], ""],
                      "text-size": spec.label.size ?? 11,
                      "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"],
                      "text-allow-overlap": false,
                    }}
                    paint={{
                      "text-color": spec.label.color ?? "#1F2937",
                      "text-halo-color": spec.label.haloColor ?? "rgba(255,255,255,0.85)",
                      "text-halo-width": 1.2,
                    }}
                  />
                )}
              </Source>
            );
          })}

        {popup && (
          <Popup
            longitude={popup.lng}
            latitude={popup.lat}
            closeButton={false}
            closeOnClick={false}
            anchor="bottom"
            offset={8}
            className="glass-label"
          >
            <Typography variant="caption" fontWeight={700}>
              {popup.text}
            </Typography>
          </Popup>
        )}

        {cellPopup && (
          <Popup
            longitude={cellPopup.lng}
            latitude={cellPopup.lat}
            closeButton
            closeOnClick={false}
            onClose={() => setCellPopup(null)}
            anchor="bottom"
            offset={12}
            className="glass-popup"
            style={{ direction: "rtl" }}
          >
            <Box sx={{ minWidth: 200, p: 1 }}>
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.75, borderBottom: "1px solid rgba(255,255,255,0.2)", pb: 0.75, textAlign: "center" }}>
                {t("cellPopup.cell")} {getCellNumber(cellPopup.props) ?? "—"}
              </Typography>
              <Box
                component="table"
                sx={{
                  width: "100%",
                  borderCollapse: "collapse",
                  "& td": { py: 0.4, textAlign: "right", verticalAlign: "top" },
                  "& td:first-of-type": { color: "text.secondary", whiteSpace: "nowrap", pl: 2 },
                }}
              >
                <tbody>
                  {cellPopup.props.mavat_name && (
                    <tr>
                      <td><Typography variant="caption" color="text.secondary">{t("cellPopup.designation")}</Typography></td>
                      <td><Typography variant="caption" fontWeight={600}>{cellPopup.props.mavat_name}</Typography></td>
                    </tr>
                  )}
                  {(cellPopup.props.shape_area || cellPopup.props.legal_area) && (
                    <tr>
                      <td><Typography variant="caption" color="text.secondary">{t("cellPopup.area")}</Typography></td>
                      <td>
                        <Typography variant="caption" fontWeight={600}>
                          {cellPopup.props.legal_area
                            ? `${Number(cellPopup.props.legal_area).toFixed(2)} ${t("cellPopup.dunams")}`
                            : `${Math.round(cellPopup.props.shape_area)} ${t("cellPopup.sqm")}`}
                        </Typography>
                      </td>
                    </tr>
                  )}
                  {cellPopup.props.station_desc && (
                    <tr>
                      <td><Typography variant="caption" color="text.secondary">{t("cellPopup.status")}</Typography></td>
                      <td><Typography variant="caption" fontWeight={600}>{cellPopup.props.station_desc}</Typography></td>
                    </tr>
                  )}
                </tbody>
              </Box>
            </Box>
          </Popup>
        )}

        {/* ── Compare layers ── */}
        {compareBoundaryGeoJson && (
          <Source id="compare-boundaries" type="geojson" data={compareBoundaryGeoJson}>
            <Layer
              id="compare-boundaries-fill"
              type="fill"
              paint={{
                "fill-color": ["get", "_color"],
                "fill-opacity": compareState?.stage === "pick-cells"
                  ? 0.05
                  : ["case", ["==", ["get", "_hovered"], true], 0.25, 0.12],
              }}
            />
            <Layer
              id="compare-boundaries-line"
              type="line"
              paint={{
                "line-color": compareState?.stage === "pick-cells"
                  ? ["get", "_color"]
                  : ["case", ["==", ["get", "_hovered"], true], "#ffffff", ["get", "_color"]],
                "line-width": compareState?.stage === "pick-cells"
                  ? 1.5
                  : ["case", ["==", ["get", "_hovered"], true], 4, 2.5],
                "line-opacity": compareState?.stage === "pick-cells"
                  ? 0.3
                  : ["case", ["==", ["get", "_hovered"], true], 1, 0.8],
                "line-dasharray": compareState?.stage === "pick-cells" ? [4, 3] : [1],
              }}
            />
          </Source>
        )}

        {compareWizardGeoJson && (
          <Source id="compare-wizard-cells" type="geojson" data={compareWizardGeoJson}>
            <Layer
              id="compare-wizard-fill"
              type="fill"
              paint={{
                "fill-color": ["get", "_color"],
                "fill-opacity": [
                  "case",
                  ["==", ["get", "_prior"], true], 0.15,
                  ["==", ["get", "_hovered"], true], 0.45,
                  ["==", ["get", "_selected"], true], 0.35,
                  0.1,
                ],
              }}
            />
            <Layer
              id="compare-wizard-line"
              type="line"
              paint={{
                "line-color": [
                  "case",
                  ["==", ["get", "_prior"], true], ["get", "_color"],
                  ["==", ["get", "_hovered"], true], "#ffffff",
                  ["get", "_color"],
                ],
                "line-width": [
                  "case",
                  ["==", ["get", "_prior"], true], 1,
                  ["==", ["get", "_hovered"], true], 4,
                  ["==", ["get", "_selected"], true], 3,
                  1.5,
                ],
                "line-opacity": [
                  "case",
                  ["==", ["get", "_prior"], true], 0.3,
                  ["==", ["get", "_hovered"], true], 1,
                  0.8,
                ],
              }}
            />
          </Source>
        )}

        {compareMiniCellGeoJson && (
          <Source id="compare-result" type="geojson" data={compareMiniCellGeoJson}>
            <Layer
              id="compare-result-fill"
              type="fill"
              paint={{
                "fill-color": ["get", "_color"],
                "fill-opacity": [
                  "case",
                  ["==", ["get", "_selected"], true], 0.5,
                  ["==", ["get", "_hovered"], true], 0.4,
                  0.25,
                ],
              }}
            />
            <Layer
              id="compare-result-line"
              type="line"
              paint={{
                "line-color": [
                  "case",
                  ["==", ["get", "_selected"], true], "#ffffff",
                  ["==", ["get", "_hovered"], true], "#ffffff",
                  ["get", "_color"],
                ],
                "line-width": [
                  "case",
                  ["==", ["get", "_selected"], true], 3.5,
                  ["==", ["get", "_hovered"], true], 3,
                  1.5,
                ],
                "line-opacity": [
                  "case",
                  ["==", ["get", "_selected"], true], 1,
                  ["==", ["get", "_hovered"], true], 0.9,
                  0.6,
                ],
              }}
            />
          </Source>
        )}

        {addressPin && (
          <>
            <Marker longitude={addressPin.lng} latitude={addressPin.lat} anchor="bottom">
              <Box
                sx={{
                  width: 22,
                  height: 22,
                  borderRadius: "50% 50% 50% 0",
                  bgcolor: "#e53935",
                  border: "2px solid #fff",
                  boxShadow: "0 2px 6px rgba(0,0,0,0.4)",
                  transform: "rotate(-45deg)",
                  transformOrigin: "center",
                  position: "relative",
                  "&::after": {
                    content: '""',
                    position: "absolute",
                    top: "50%",
                    left: "50%",
                    width: 8,
                    height: 8,
                    borderRadius: "50%",
                    bgcolor: "#fff",
                    transform: "translate(-50%, -50%)",
                  },
                }}
              />
            </Marker>
            <Popup
              longitude={addressPin.lng}
              latitude={addressPin.lat}
              closeButton={false}
              closeOnClick={false}
              anchor="top"
              offset={14}
              className="glass-label"
            >
              <Typography variant="caption" fontWeight={700} sx={{ whiteSpace: "nowrap" }}>
                {addressPin.label}
              </Typography>
            </Popup>
          </>
        )}
      </MapGL>
    </Box>
  );
});

function getBBox(feature: GeoJSON.Feature): LngLatBoundsLike | null {
  const coords: number[][] = [];
  function collect(c: any) {
    if (typeof c[0] === "number") {
      coords.push(c);
    } else {
      c.forEach(collect);
    }
  }
  if (feature.geometry && "coordinates" in feature.geometry) {
    collect(feature.geometry.coordinates);
  }
  if (coords.length === 0) return null;
  let minLng = Infinity,
    minLat = Infinity,
    maxLng = -Infinity,
    maxLat = -Infinity;
  for (const [lng, lat] of coords) {
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

export default PlanMap;
