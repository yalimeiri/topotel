// Display-side registry for GovMap-backed layers. Mirrors the backend
// LAYER_CATALOG in `server/govmap.js`. Adding a new layer is a config edit:
//   1. Add an entry to the backend catalog (with upstream layerId + license).
//   2. Add an entry here with display config (paint, label, popup, category).
//   3. Add i18n keys for the label.
//
// The runtime types intentionally stay small — anything we'd want to vary
// per-layer goes here instead of hardcoded JSX in PlanMap.

import type {
  FillLayerSpecification,
  LineLayerSpecification,
  CircleLayerSpecification,
} from "mapbox-gl";

type FillPaint = FillLayerSpecification["paint"];
type LinePaint = LineLayerSpecification["paint"];
type LineLayout = LineLayerSpecification["layout"];
type CirclePaint = CircleLayerSpecification["paint"];

export type GovmapLayerCategory = "planning" | "cadastre" | "context" | "poi" | "basemap";

export type GovmapLayerKind = "polygon" | "point" | "line" | "raster";

/** Where the panel UI groups this layer. */
export interface GovmapCategoryDescriptor {
  id: GovmapLayerCategory;
  /** i18n key for the section header. */
  i18nKey: string;
  /** Sort order within the panel (lower = earlier). */
  order: number;
}

export const GOVMAP_CATEGORIES: GovmapCategoryDescriptor[] = [
  { id: "planning", i18nKey: "govmap.cat.planning", order: 1 },
  { id: "cadastre", i18nKey: "govmap.cat.cadastre", order: 2 },
  { id: "context", i18nKey: "govmap.cat.context", order: 3 },
  { id: "poi", i18nKey: "govmap.cat.poi", order: 4 },
  { id: "basemap", i18nKey: "govmap.cat.basemap", order: 5 },
];

/**
 * How a feature click on this layer should be routed by the parent
 * (DashboardLayout). For most layers this is `null` — clicking just shows the
 * popup. For pre-Mavat plans we open the planning drawer with the polygon's
 * properties (see DashboardLayout.handlePreMavatClick).
 */
export type GovmapClickRole = "preMavat" | null;

export interface GovmapVectorLayerSpec {
  /** Canonical key, must match a key in the backend LAYER_CATALOG. */
  id: string;
  category: GovmapLayerCategory;
  kind: Exclude<GovmapLayerKind, "raster">;
  /** i18n key for the chip / panel label. */
  i18nLabel: string;
  /** Default state when DashboardLayout boots. */
  defaultOn: boolean;
  /** Map only fetches this layer at zoom ≥ minZoom (must match backend). */
  minZoom: number;
  /** Mapbox layout/paint passed straight into <Layer paint=... />. */
  fillPaint?: FillPaint;
  linePaint?: LinePaint;
  lineLayout?: LineLayout;
  circlePaint?: CirclePaint;
  /** Optional symbol layer for labels. */
  label?: {
    field: string;
    minZoom: number;
    /** Static prefix prepended to the label (e.g. "גוש "). */
    prefix?: string;
    color?: string;
    haloColor?: string;
    size?: number;
  };
  /** Hook for click routing in DashboardLayout. */
  clickRole?: GovmapClickRole;
  /** When false the panel renders the chip disabled with a "soon" hint. */
  enabled: boolean;
  /** Mark layers that are still rendering FIXTURE data so the legend is honest. */
  fixtureNote?: string;
}

export interface GovmapRasterLayerSpec {
  id: string;
  category: GovmapLayerCategory;
  kind: "raster";
  i18nLabel: string;
  defaultOn: boolean;
  /** WMTS template URL — `{z}/{x}/{y}` are filled by Mapbox. */
  tileUrl: string;
  /** Overall alpha used when compositing the GovMap imagery over the basemap. */
  rasterOpacity?: number;
  /** Render the raster source above which Mapbox layer (e.g. "boundaries-fill"). */
  beforeId?: string;
  /** Hide exploration-only overlays while a specific plan is focused. */
  hideWhenFocused?: boolean;
  enabled: boolean;
}

export type GovmapLayerSpec = GovmapVectorLayerSpec | GovmapRasterLayerSpec;

// ─── Layer registry ───────────────────────────────────────────────────────────

export const GOVMAP_LAYERS: GovmapLayerSpec[] = [
  // ── Planning ───────────────────────────────────────────────────────────────
  {
    id: "mavat-land-use",
    category: "planning",
    kind: "raster",
    i18nLabel: "govmap.layer.mavatLandUse",
    defaultOn: true,
    tileUrl: "/api/govmap/wms/mavat-land-use/{z}/{x}/{y}",
    rasterOpacity: 0.4,
    hideWhenFocused: true,
    enabled: true,
  },
  {
    id: "pre-mavat-plans",
    category: "planning",
    kind: "polygon",
    i18nLabel: "govmap.layer.preMavat",
    defaultOn: true,
    minZoom: 13,
    fillPaint: {
      "fill-color": "#F97316",
      "fill-opacity": 0.18,
    },
    linePaint: {
      "line-color": "#EA580C",
      "line-width": 2.5,
      "line-opacity": 0.9,
      "line-dasharray": [2, 1.5],
    },
    lineLayout: { "line-cap": "round" },
    label: {
      field: "pl_number",
      minZoom: 14,
      color: "#7C2D12",
      haloColor: "rgba(255,237,213,0.95)",
      size: 11,
    },
    clickRole: "preMavat",
    enabled: true,
    fixtureNote: "Eilat fixtures until ENABLE_GOVMAP_LAYERS=true",
  },
  {
    id: "rmi-lands",
    category: "planning",
    kind: "polygon",
    i18nLabel: "govmap.layer.rmiLands",
    defaultOn: false,
    minZoom: 12,
    fillPaint: {
      "fill-color": "#0EA5E9",
      "fill-opacity": 0.12,
    },
    linePaint: {
      "line-color": "#0369A1",
      "line-width": 1.4,
      "line-opacity": 0.7,
    },
    enabled: true,
  },

  // ── Cadastre ───────────────────────────────────────────────────────────────
  {
    id: "cadastre-gush",
    category: "cadastre",
    kind: "polygon",
    i18nLabel: "govmap.layer.cadastreGush",
    defaultOn: false,
    minZoom: 14,
    linePaint: {
      "line-color": "#0F172A",
      "line-width": 1.6,
      "line-opacity": 0.55,
    },
    label: {
      field: "gush",
      minZoom: 15,
      prefix: "גוש ",
      color: "#0F172A",
      haloColor: "rgba(255,255,255,0.85)",
      size: 10,
    },
    enabled: true,
  },
  {
    id: "cadastre-helka",
    category: "cadastre",
    kind: "polygon",
    i18nLabel: "govmap.layer.cadastreHelka",
    defaultOn: false,
    minZoom: 14,
    linePaint: {
      "line-color": "#475569",
      "line-width": 0.9,
      "line-opacity": 0.7,
      "line-dasharray": [2, 1],
    },
    label: {
      field: "helka",
      minZoom: 16,
      color: "#1F2937",
      haloColor: "rgba(255,255,255,0.85)",
      size: 9,
    },
    enabled: true,
  },

  // ── Context (orientation polygons) ─────────────────────────────────────────
  {
    id: "neighborhood-bounds",
    category: "context",
    kind: "polygon",
    i18nLabel: "govmap.layer.neighborhood",
    defaultOn: false,
    minZoom: 11,
    fillPaint: {
      "fill-color": "#A855F7",
      "fill-opacity": 0.06,
    },
    linePaint: {
      "line-color": "#7E22CE",
      "line-width": 1.2,
      "line-opacity": 0.55,
      "line-dasharray": [4, 2],
    },
    label: {
      field: "neighborhood_name",
      minZoom: 13,
      color: "#581C87",
      haloColor: "rgba(255,255,255,0.85)",
      size: 11,
    },
    enabled: false,
    fixtureNote: "Awaiting upstream layer ID from MAPI",
  },
  {
    id: "urban-nature",
    category: "context",
    kind: "polygon",
    i18nLabel: "govmap.layer.urbanNature",
    defaultOn: false,
    minZoom: 12,
    fillPaint: {
      "fill-color": "#16A34A",
      "fill-opacity": 0.18,
    },
    linePaint: {
      "line-color": "#166534",
      "line-width": 1.2,
      "line-opacity": 0.7,
    },
    enabled: false,
    fixtureNote: "Awaiting upstream layer ID from MAPI",
  },

  // ── POI ────────────────────────────────────────────────────────────────────
  {
    id: "hotels",
    category: "poi",
    kind: "point",
    i18nLabel: "govmap.layer.hotels",
    defaultOn: false,
    minZoom: 11,
    circlePaint: {
      "circle-color": "#DB2777",
      "circle-radius": 5,
      "circle-stroke-width": 1.5,
      "circle-stroke-color": "#fff",
    },
    label: {
      field: "name",
      minZoom: 14,
      color: "#831843",
      haloColor: "rgba(255,255,255,0.9)",
      size: 11,
    },
    enabled: false,
    fixtureNote: "Awaiting upstream layer ID + license from MAPI",
  },

  // ── Basemap (raster) ───────────────────────────────────────────────────────
  {
    id: "orthophoto",
    category: "basemap",
    kind: "raster",
    i18nLabel: "govmap.layer.orthophoto",
    defaultOn: false,
    tileUrl: "/api/govmap/wmts/orthophoto/{z}/{x}/{y}",
    rasterOpacity: 1,
    beforeId: "boundaries-fill",
    hideWhenFocused: false,
    enabled: true,
  },
];

/** Convenience: find a layer spec by id (or undefined if missing). */
export function findGovmapLayer(id: string): GovmapLayerSpec | undefined {
  return GOVMAP_LAYERS.find((l) => l.id === id);
}

/** Initial toggle state derived from registry defaults. */
export function defaultGovmapLayerStates(): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const l of GOVMAP_LAYERS) out[l.id] = l.enabled && l.defaultOn;
  return out;
}

/** Endpoint a vector layer should be fetched from. */
export function vectorLayerEndpoint(id: string): string {
  return `/api/govmap/layer/${encodeURIComponent(id)}`;
}

/** Type guards. */
export function isVectorLayer(spec: GovmapLayerSpec): spec is GovmapVectorLayerSpec {
  return spec.kind !== "raster";
}
export function isRasterLayer(spec: GovmapLayerSpec): spec is GovmapRasterLayerSpec {
  return spec.kind === "raster";
}
