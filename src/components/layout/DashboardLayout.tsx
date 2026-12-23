import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Toolbar from "@mui/material/Toolbar";
import MenuBookOutlinedIcon from "@mui/icons-material/MenuBookOutlined";
import TopBar, { type LocationSearchResult } from "./TopBar";
import BottomNav from "./BottomNav";
import PlanMap, { type PlanMapHandle } from "../map/PlanMap";
import MapFilterPanel, { type PlanSource } from "../map/MapFilterPanel";
import MapLegendPanel from "../map/MapLegendPanel";
import PlanningDrawer from "./PlanningDrawer";
import DatabaseDialog from "../DatabaseDialog";
import ChatBubble, { type ChatMapAction, type ChatContext } from "../chat/ChatBubble";
import { SourceRefsProvider } from "../../contexts/SourceRefsContext";
import { useNotifications } from "../../contexts/NotificationsContext";
import NotificationsStack from "../notifications/NotificationsStack";
import { ParcelProperties } from "../../types/parcel";
import type { PlanInsightsData } from "../../types/PlanInsights";
import type { PlanVersionInfo } from "../../types/planVersion";
import type { AiPlanIndex, AiFilter, PlanLotDesignations } from "../../types/aiIndex";
import type { FocusedPlanStyleOption } from "../../types/mapFilters";
import type {
  PlanRef,
  AggregatedInsightsResponse,
} from "../../types/AggregatedInsights";
import type { CompareState, SelectedCell } from "../../types/Compare";
import { emptyCompareState, COMPARE_COLORS } from "../../types/Compare";
import { CATEGORIES, DRAWER_WIDTH, MOBILE_TOPBAR_HEIGHT, glass, radius } from "../../theme";
import { useTranslation } from "../../i18n";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useLocationEnrich } from "../../hooks/useLocationEnrich";
import type { LngLatBoundsLike } from "mapbox-gl";
import { DEFAULT_PLAN_STATUSES } from "../../constants/planStatus";
import { defaultGovmapLayerStates } from "../../constants/govmapLayers";
import { getMavatDesignationStyle } from "../../constants/mavatDesignationStyles";
import { apiFetch } from "../../lib/apiClient";

const AI_FILTERS_MODE = import.meta.env.VITE_AI_FILTERS_MODE === "true";

const CITY_BOUNDS: Record<string, [[number, number], [number, number]]> = {
  // Major metro
  "תל אביב":           [[34.74, 32.03], [34.83, 32.15]],
  "ירושלים":           [[35.16, 31.71], [35.30, 31.85]],
  "חיפה":              [[34.94, 32.77], [35.07, 32.84]],
  // Gush Dan / Central
  "ראשון לציון":       [[34.74, 31.94], [34.85, 32.04]],
  "פתח תקווה":         [[34.83, 32.06], [34.93, 32.13]],
  "נתניה":             [[34.82, 32.28], [34.90, 32.37]],
  "חולון":             [[34.76, 32.00], [34.82, 32.04]],
  "בת ים":             [[34.73, 32.01], [34.77, 32.04]],
  "בני ברק":           [[34.82, 32.07], [34.86, 32.10]],
  "רמת גן":            [[34.79, 32.06], [34.84, 32.10]],
  "גבעתיים":           [[34.80, 32.06], [34.82, 32.08]],
  "הרצליה":            [[34.76, 32.14], [34.84, 32.19]],
  "רעננה":             [[34.84, 32.17], [34.89, 32.21]],
  "כפר סבא":           [[34.87, 32.16], [34.93, 32.21]],
  "הוד השרון":         [[34.86, 32.13], [34.91, 32.18]],
  "ראש העין":          [[34.93, 32.08], [34.99, 32.12]],
  "מודיעין":           [[34.99, 31.87], [35.08, 31.93]],
  "לוד":               [[34.87, 31.93], [34.92, 31.97]],
  "רמלה":              [[34.85, 31.91], [34.89, 31.94]],
  "רחובות":            [[34.78, 31.87], [34.84, 31.92]],
  "נס ציונה":          [[34.78, 31.91], [34.82, 31.95]],
  "יבנה":              [[34.72, 31.85], [34.78, 31.89]],
  "בית שמש":           [[34.94, 31.69], [35.05, 31.78]],
  // Sharon / North-Central
  "חדרה":              [[34.85, 32.42], [34.94, 32.48]],
  "רמת השרון":         [[34.81, 32.13], [34.86, 32.16]],
  // Haifa metro / North
  "עכו":               [[35.06, 32.90], [35.11, 32.94]],
  "נהריה":             [[35.07, 32.98], [35.12, 33.02]],
  "כרמיאל":            [[35.28, 32.89], [35.33, 32.93]],
  "נצרת":              [[35.28, 32.68], [35.33, 32.72]],
  "נוף הגליל":         [[35.30, 32.71], [35.34, 32.74]],
  "עפולה":             [[35.26, 32.59], [35.31, 32.63]],
  "טבריה":             [[35.51, 32.77], [35.56, 32.81]],
  "צפת":               [[35.48, 32.95], [35.53, 32.99]],
  "קרית שמונה":        [[35.55, 33.18], [35.62, 33.24]],
  // South
  "אשדוד":             [[34.61, 31.77], [34.70, 31.84]],
  "אשקלון":            [[34.53, 31.64], [34.60, 31.70]],
  "באר שבע":           [[34.74, 31.22], [34.84, 31.30]],
  "אילת":              [[34.92, 29.53], [34.98, 29.58]],
  "ערד":               [[35.19, 31.24], [35.24, 31.28]],
  "דימונה":            [[35.00, 31.05], [35.06, 31.09]],
  "קרית גת":           [[34.74, 31.59], [34.79, 31.63]],
  "שדרות":             [[34.57, 31.50], [34.61, 31.53]],
  "אופקים":            [[34.59, 31.30], [34.64, 31.34]],
  "נתיבות":            [[34.56, 31.40], [34.61, 31.43]],
  // Judea & Samaria / Golan
  "אריאל":             [[35.15, 32.09], [35.20, 32.12]],
  "מעלה אדומים":       [[35.28, 31.74], [35.33, 31.78]],
  "קצרין":             [[35.67, 32.98], [35.71, 33.01]],
};

function computeBBox(features: GeoJSON.Feature[]): LngLatBoundsLike | null {
  let minLng = Infinity,
    minLat = Infinity,
    maxLng = -Infinity,
    maxLat = -Infinity;
  let found = false;

  function collect(c: any) {
    if (typeof c[0] === "number") {
      const [lng, lat] = c;
      if (lng < minLng) minLng = lng;
      if (lat < minLat) minLat = lat;
      if (lng > maxLng) maxLng = lng;
      if (lat > maxLat) maxLat = lat;
      found = true;
    } else {
      c.forEach(collect);
    }
  }

  for (const f of features) {
    if (f.geometry && "coordinates" in f.geometry) {
      collect(f.geometry.coordinates);
    }
  }

  if (!found) return null;
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

export default function DashboardLayout() {
  const { t } = useTranslation();
  const { notify } = useNotifications();
  const mapRef = useRef<PlanMapHandle>(null);
  const isMobile = useIsMobile();

  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [highlightViewerOpen, setHighlightViewerOpen] = useState(false);
  const [savedPlansRefreshKey, setSavedPlansRefreshKey] = useState(0);
  const [selectedParcel, setSelectedParcel] = useState<ParcelProperties | null>(null);
  const [requestedTab, setRequestedTab] = useState<number | null>(null);

  // Background data accumulated from bbox loading (always updated)
  const [backgroundData, setBackgroundData] = useState<GeoJSON.FeatureCollection | null>(null);
  // Focused plan data from a specific plan search (shown instead of background when set)
  const [focusedPlanData, setFocusedPlanData] = useState<GeoJSON.FeatureCollection | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [activeLayers] = useState<string[]>([...CATEGORIES]);
  // Plan-status whitelist sent to /api/get-plans-in-bounds. Initialized from
  // ?statuses=... so links are shareable; default = all recognised statuses
  // (matches legacy where=1=1 behaviour).
  const [statusFilter, setStatusFilter] = useState<string[]>(() => {
    if (typeof window === "undefined") return [...DEFAULT_PLAN_STATUSES];
    const param = new URLSearchParams(window.location.search).get("statuses");
    if (!param) return [...DEFAULT_PLAN_STATUSES];
    const parsed = param.split(",").map((s) => s.trim()).filter(Boolean);
    return parsed.length > 0 ? parsed : [...DEFAULT_PLAN_STATUSES];
  });
  const [planSource, setPlanSource] = useState<PlanSource>(
    () => (localStorage.getItem("topotel_plan_source") as PlanSource | null) ?? "both"
  );
  const [legendOpen, setLegendOpen] = useState(false);

  const handlePlanSourceChange = useCallback((next: PlanSource) => {
    setPlanSource(next);
    localStorage.setItem("topotel_plan_source", next);
    apiFetch("/api/user/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planSource: next }),
    }).catch(() => {});
  }, []);

  // GovMap layer toggle state, keyed by registry id (see
  // `src/constants/govmapLayers.ts`). Initial values come from the registry's
  // `enabled && defaultOn` flags so adding a new layer is a one-line edit.
  const [govmapLayerStates] = useState<Record<string, boolean>>(
    () => defaultGovmapLayerStates(),
  );
  const [databaseOpen, setDatabaseOpen] = useState(false);
  const [highlightedCellId, setHighlightedCellId] = useState<string | null>(null);
  const [focusedPlanNumber, setFocusedPlanNumber] = useState<string | null>(null);

  const planCacheRef = useRef(
    new Map<string, { planFeatures: any[]; lotFeatures: any[]; version: PlanVersionInfo | null }>()
  );

  const hasFocusedPlan = focusedPlanData !== null;

  const [planInsights, setPlanInsights] = useState<PlanInsightsData | null>(null);
  const [versionInfo, setVersionInfo] = useState<PlanVersionInfo | null>(null);

  // Saved plans
  const [savedPlanNumbers, setSavedPlanNumbers] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (hasFocusedPlan) {
      setLegendOpen(false);
    }
  }, [hasFocusedPlan]);

  useEffect(() => {
    apiFetch("/api/user/saved-plans")
      .then((r) => r.ok ? r.json() : [])
      .then((plans: { planNumber: string }[]) => {
        setSavedPlanNumbers(new Set(plans.map((p) => p.planNumber)));
      })
      .catch(() => {});
  }, []);

  const handleToggleSavedPlan = useCallback(async (planNumber: string, planName: string, city: string) => {
    if (savedPlanNumbers.has(planNumber)) {
      const res = await apiFetch(`/api/user/saved-plans/${encodeURIComponent(planNumber)}`, { method: "DELETE" });
      if (res.ok) {
        const plans: { planNumber: string }[] = await res.json();
        setSavedPlanNumbers(new Set(plans.map((p) => p.planNumber)));
        setSavedPlansRefreshKey((k) => k + 1);
      }
    } else {
      const res = await apiFetch("/api/user/saved-plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planNumber, planName, city }),
      });
      if (res.ok) {
        const plans: { planNumber: string }[] = await res.json();
        setSavedPlanNumbers(new Set(plans.map((p) => p.planNumber)));
        setSavedPlansRefreshKey((k) => k + 1);
      }
    }
  }, [savedPlanNumbers]);

  // AI Mode
  const [aiMode, setAiMode] = useState(false);
  const [aiIndex, setAiIndex] = useState<AiPlanIndex | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiFilters, setAiFilters] = useState<AiFilter[]>([]);
  const [focusedStyleCodes, setFocusedStyleCodes] = useState<number[]>([]);
  const aiIndexRef = useRef<AiPlanIndex | null>(null);

  // Per-plan lot designations from BigQuery plan_lots table
  const [lotDesignations, setLotDesignations] = useState<PlanLotDesignations | null>(null);

  // Chat highlighting
  const [chatHighlightedPlans, setChatHighlightedPlans] = useState<string[]>([]);
  const [chatExclusiveMode, setChatExclusiveMode] = useState(false);

  // ─── Point-stack + aggregated insights state ────────────────────────────
  // Decision tree (single source of truth — handleStackRequest below):
  //   0 plans → no-op
  //   1 plan  → drill straight into that plan's drawer
  //  ≥2 plans → open drawer in "stack" mode listing all plans
  // Cell clicks still update the header hint for single-plan drill-in, but
  // should also open the stack chooser when multiple plans overlap there.
  const [stackPlans, setStackPlans] = useState<PlanRef[]>([]);
  const [stackPoint, setStackPoint] = useState<{ lng: number; lat: number }>({ lng: 0, lat: 0 });
  const [stackHintCount, setStackHintCount] = useState(0);
  const [drawerMode, setDrawerMode] = useState<"plan" | "aggregated" | "stack" | "compare">("plan");
  const [aggregatedData, setAggregatedData] = useState<AggregatedInsightsResponse | null>(null);
  const [aggregatedLoading, setAggregatedLoading] = useState(false);
  const aggregateRequestKey = useRef<string | null>(null);

  // ─── Compare / "Calculate Winner" state ─────────────────────────────
  const [compareState, setCompareState] = useState<CompareState>(emptyCompareState());
  const [compareHoveredCell, setCompareHoveredCell] = useState<number | null>(null);
  const [stackHoveredPlan, setStackHoveredPlan] = useState<string | null>(null);
  const [selectedMiniCellId, setSelectedMiniCellId] = useState<string | null>(null);
  const [hoveredMiniCellId, setHoveredMiniCellId] = useState<string | null>(null);

  // ─── Navigation history for drawer back arrow ──────────────────────────
  type NavHistoryEntry = {
    mode: "plan" | "stack" | "aggregated" | "compare";
    compareState?: CompareState;
    mapBounds: LngLatBoundsLike;
    focusedPlanNumber?: string | null;
    selectedParcel?: ParcelProperties | null;
    focusedPlanData?: GeoJSON.FeatureCollection | null;
    aggregatedData?: AggregatedInsightsResponse | null;
  };
  const [navHistory, setNavHistory] = useState<NavHistoryEntry[]>([]);
  const lastPushRef = useRef(0);

  const pushNavHistory = useCallback(() => {
    const now = Date.now();
    if (now - lastPushRef.current < 300) return;
    lastPushRef.current = now;

    const bounds = mapRef.current?.getBounds();
    if (!bounds) return;
    setNavHistory((prev) => {
      const entry: NavHistoryEntry = {
        mode: drawerMode,
        compareState: drawerMode === "compare" ? compareState : undefined,
        mapBounds: bounds,
        focusedPlanNumber,
        selectedParcel,
        focusedPlanData,
        aggregatedData,
      };
      const next = [...prev, entry];
      if (next.length > 20) return next.slice(-20);
      return next;
    });
  }, [drawerMode, compareState, focusedPlanNumber, selectedParcel, focusedPlanData, aggregatedData]);

  const clearNavHistory = useCallback(() => {
    setNavHistory([]);
  }, []);

  const handleBack = useCallback(() => {
    setNavHistory((prev) => {
      if (prev.length === 0) return prev;
      const entry = prev[prev.length - 1];
      const next = prev.slice(0, -1);

      setDrawerMode(entry.mode);

      if (entry.mode === "compare" && entry.compareState) {
        setCompareState(entry.compareState);
      } else if (entry.mode === "compare") {
        setCompareState(emptyCompareState());
      }

      if (entry.mode === "plan") {
        setSelectedParcel(entry.selectedParcel ?? null);
        setFocusedPlanNumber(entry.focusedPlanNumber ?? null);
        setFocusedPlanData(entry.focusedPlanData ?? null);
      } else if (entry.mode === "aggregated") {
        setAggregatedData(entry.aggregatedData ?? null);
        setSelectedParcel(null);
        setFocusedPlanData(null);
        setFocusedPlanNumber(null);
      } else if (entry.mode === "stack") {
        setSelectedParcel(null);
        setFocusedPlanData(null);
        setFocusedPlanNumber(null);
        setAggregatedData(null);
      }

      setTimeout(() => {
        mapRef.current?.flyToBounds(entry.mapBounds, { rightPadding: isMobile ? 0 : DRAWER_WIDTH });
      }, 50);

      return next;
    });
  }, [isMobile]);

  const handleZoomToMiniCell = useCallback((miniCellId: string | null) => {
    if (!miniCellId) {
      // Zoom back out to all mini-cells
      if (compareState.miniCells && compareState.miniCells.length > 0) {
        const allFeatures: GeoJSON.Feature[] = compareState.miniCells.map((mc) => ({
          type: "Feature" as const, geometry: mc.geometry, properties: {},
        }));
        const bbox = computeBBox(allFeatures);
        if (bbox) {
          setTimeout(() => mapRef.current?.flyToBounds(bbox, { rightPadding: isMobile ? 0 : DRAWER_WIDTH }), 50);
        }
      }
      return;
    }
    const mc = compareState.miniCells?.find((m) => m.id === miniCellId);
    if (mc) {
      const feature: GeoJSON.Feature = { type: "Feature", geometry: mc.geometry, properties: {} };
      const bbox = computeBBox([feature]);
      if (bbox) {
        setTimeout(() => mapRef.current?.flyToBounds(bbox, { rightPadding: isMobile ? 0 : DRAWER_WIDTH }), 50);
      }
    }
  }, [compareState.miniCells, isMobile]);

  const handleAiToggle = useCallback(async () => {
    if (aiMode) {
      setAiMode(false);
      setAiFilters([]);
      return;
    }
    if (aiIndexRef.current) {
      setAiMode(true);
      return;
    }
    setAiLoading(true);
    try {
      const res = await apiFetch("/api/ai-index");
      if (!res.ok) throw new Error("Failed to fetch AI index");
      const data: AiPlanIndex = await res.json();
      aiIndexRef.current = data;
      setAiIndex(data);
      setAiMode(true);
    } catch (err) {
      console.error(err);
      notify("error", "Failed to load AI data");
    } finally {
      setAiLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiMode]);

  const handleAiFilterToggle = useCallback((filter: AiFilter) => {
    setAiFilters((prev) =>
      prev.includes(filter) ? prev.filter((f) => f !== filter) : [...prev, filter]
    );
  }, []);

  // Reset AI mode and filters when the user leaves focused plan mode
  useEffect(() => {
    if (!hasFocusedPlan && aiMode) {
      setAiMode(false);
      setAiFilters([]);
    }
  }, [hasFocusedPlan, aiMode]);

  // Fetch lot designations from BigQuery when plan changes
  useEffect(() => {
    setAiFilters([]);
    if (!focusedPlanNumber) {
      setLotDesignations(null);
      return;
    }
    let cancelled = false;
    apiFetch(`/api/plan-lot-designations/${encodeURIComponent(focusedPlanNumber)}`)
      .then((r) => r.json())
      .then((json: PlanLotDesignations) => {
        if (!cancelled) setLotDesignations(json);
      })
      .catch(() => {
        if (!cancelled) setLotDesignations(null);
      });
    return () => { cancelled = true; };
  }, [focusedPlanNumber]);

  useEffect(() => {
    if (!focusedPlanNumber) {
      setPlanInsights(null);
      return;
    }

    let cancelled = false;

    apiFetch(`/api/get-plan-insights/${encodeURIComponent(focusedPlanNumber)}`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json.found && json.data) {
          setPlanInsights(json.data as PlanInsightsData);
        } else {
          setPlanInsights(null);
        }
      })
      .catch(() => {
        if (!cancelled) setPlanInsights(null);
      });

    return () => { cancelled = true; };
  }, [focusedPlanNumber]);

  const handleFeatureClick = useCallback((properties: ParcelProperties) => {
    setSelectedParcel(properties);
    setDrawerOpen(true);
    const planNum = properties.pl_number || properties.planId || null;
    if (planNum) setFocusedPlanNumber(planNum);
  }, []);


  const handleDrawerClose = useCallback(() => {
    setDrawerOpen(false);
    setSelectedParcel(null);
    setHighlightedCellId(null);
    setFocusedPlanNumber(null);
    setVersionInfo(null);
    setDrawerMode("plan");
    setAggregatedData(null);
    setAggregatedLoading(false);
    setStackHintCount(0);
    setDrawerLoading(false);
    setCompareState(emptyCompareState());
    clearNavHistory();
    if (focusedPlanData) {
      setFocusedPlanData(null);
    }
  }, [focusedPlanData, clearNavHistory]);

  // BBox data always goes to background, regardless of focused plan state
  const handleBoundsLoad = useCallback((newFeaturesCollection: any) => {
    setBackgroundData((prev: any) => {
      if (!prev?.features) return newFeaturesCollection;

      const existingIds = new Set(
        prev.features.map((f: any) => f.properties.pl_number || f.properties.OBJECTID)
      );
      const newFeatures = newFeaturesCollection.features.filter(
        (f: any) => !existingIds.has(f.properties.pl_number || f.properties.OBJECTID)
      );

      return {
        type: "FeatureCollection",
        features: [...prev.features, ...newFeatures],
      };
    });
  }, []);

  const handleSearch = useCallback(
    async (planNumber: string, opts?: { tabaSearchId?: number | null }) => {
      if (!planNumber.trim()) return;

      setIsSearching(true);
      setHighlightedCellId(null);
      setDrawerMode("plan");
      setAggregatedData(null);

      // Immediately open drawer in loading state + animate to known boundary
      setDrawerLoading(true);
      setDrawerOpen(true);
      setFocusedPlanNumber(planNumber);

      // Try to get preliminary parcel info + bbox from already-loaded background data
      const existingBoundary = backgroundData?.features?.find(
        (f) => f.properties?.is_plan_boundary && f.properties?.pl_number === planNumber,
      );
      if (existingBoundary) {
        setSelectedParcel(existingBoundary.properties as ParcelProperties);
        setFocusedPlanData({
          type: "FeatureCollection",
          features: [existingBoundary],
        });
        const bbox = computeBBox([existingBoundary]);
        if (bbox) {
          setTimeout(() => mapRef.current?.flyToBounds(bbox, { rightPadding: isMobile ? 0 : DRAWER_WIDTH }), 50);
        }
      } else {
        setSelectedParcel(null);
      }

      try {
        let planFeatures: any[];
        let lotFeatures: any[];
        let version: PlanVersionInfo | null = null;

        const cached = planCacheRef.current.get(planNumber);
        if (cached) {
          planFeatures = cached.planFeatures;
          lotFeatures = cached.lotFeatures;
          version = cached.version;
        } else {
          const response = await apiFetch(`/api/get-plan/${encodeURIComponent(planNumber)}`);
          if (!response.ok) throw new Error("Failed to fetch plan data");

          const data = await response.json();

          planFeatures = (data.plan?.features || []).map((f: any) => ({
            ...f,
            properties: { ...f.properties, is_plan_boundary: true },
          }));
          lotFeatures = (data.lots?.features || []).map((f: any) => ({
            ...f,
            properties: { ...f.properties, is_plan_boundary: false },
          }));
          version = (data.version ?? null) as PlanVersionInfo | null;

          planCacheRef.current.set(planNumber, { planFeatures, lotFeatures, version });
        }

        setVersionInfo(version);

        const combinedFeatures = [...planFeatures, ...lotFeatures];

        // ── Pre-Mavat fallback: ArcGIS empty → resolve via TabaSearch ──
        if (combinedFeatures.length === 0) {
          let tabaSearchId = opts?.tabaSearchId ?? null;

          if (!tabaSearchId) {
            try {
              const lookupRes = await apiFetch(`/api/tabasearch/plan/${encodeURIComponent(planNumber)}`);
              if (lookupRes.ok) {
                const lookupData = await lookupRes.json();
                tabaSearchId = lookupData.planId ?? null;
              }
            } catch (e) {
              console.error("[pre-mavat fallback] TabaSearch lookup failed:", e);
            }
          }

          if (tabaSearchId) {
            try {
              const tabaRes = await apiFetch(`/api/tabasearch/plan-data/${tabaSearchId}`);
              if (tabaRes.ok) {
                const taba = await tabaRes.json();
                const parcelProps: ParcelProperties = {
                  pl_number: taba.planNumber ?? planNumber,
                  pl_name: taba.mahut ?? planNumber,
                  station_desc: taba.statuses?.[taba.statuses.length - 1]?.statusDesc ?? null,
                  internet_short_status: taba.statusText ?? null,
                  pl_landuse_string: taba.generalInfo?.category ?? null,
                  plan_type: taba.generalInfo?.planType ?? null,
                  plan_county_name: taba.generalInfo?.planningCommitte ?? null,
                  pl_objectives: taba.aboutThePlan ?? null,
                  municipality_name: taba.location?.city ?? null,
                  pl_area_dunam: taba.location?.area ? taba.location.area / 1000 : undefined,
                  is_pre_mavat: true,
                  taba_search_id: tabaSearchId,
                  _taba_plan_data: taba,
                };
                setSelectedParcel(parcelProps);
                notify("success", `${t("toast.loaded")} ${taba.planNumber ?? planNumber}`);
                return;
              }
            } catch (e) {
              console.error("[pre-mavat fallback] TabaSearch failed:", e);
            }
          }

          notify("warning", `${t("toast.noFeatures")} ${planNumber}`);
        } else {
          const newCollection: GeoJSON.FeatureCollection = {
            type: "FeatureCollection",
            features: combinedFeatures,
          };
          setFocusedPlanData(newCollection);

          const bbox = computeBBox(combinedFeatures);
          if (bbox && !existingBoundary) {
            setTimeout(() => mapRef.current?.flyToBounds(bbox, { rightPadding: isMobile ? 0 : DRAWER_WIDTH }), 50);
          }

          const boundary = combinedFeatures.find(
            (f: any) => f.properties?.is_plan_boundary === true
          );
          if (boundary) {
            setSelectedParcel(boundary.properties as ParcelProperties);
          }

          notify("success", `${t("toast.loaded")} ${planNumber} (${combinedFeatures.length} ${t("toast.features")})`);
        }
      } catch (err) {
        console.error(err);
        notify("error", t("toast.fetchError"));
      } finally {
        setIsLoading(false);
        setIsSearching(false);
        setDrawerLoading(false);
      }
    },
    [t, isMobile, notify, backgroundData]
  );

  // Pick up ?plan=XXX from the URL (e.g. navigated from profile page) and
  // auto-search on mount. Runs once after handleSearch is stable.
  const didAutoSearchRef = useRef(false);
  useEffect(() => {
    if (didAutoSearchRef.current) return;
    const planParam = new URLSearchParams(window.location.search).get("plan");
    if (planParam) {
      didAutoSearchRef.current = true;
      const params = new URLSearchParams(window.location.search);
      params.delete("plan");
      const next = params.toString();
      window.history.replaceState({}, "", `${window.location.pathname}${next ? `?${next}` : ""}`);
      handleSearch(planParam);
    }
  }, [handleSearch]);

  const handleShowInsights = useCallback((planNumber: string) => {
    if (focusedPlanNumber === planNumber && drawerOpen) {
      setRequestedTab(2);
    } else {
      handleSearch(planNumber).then(() => setRequestedTab(2));
    }
  }, [focusedPlanNumber, drawerOpen, handleSearch]);

  const handleRequestedTabConsumed = useCallback(() => {
    setRequestedTab(null);
  }, []);

  // ── Point-stack pipeline (must come AFTER handleSearch is in scope) ────
  // Plans are resolved client-side via queryRenderedFeatures (instant).
  const handleStackRequest = useCallback(
    (
      lng: number,
      lat: number,
      _screenPos: { x: number; y: number },
      kind: "background" | "boundary" | "cell",
      plans: PlanRef[],
    ) => {
      if (kind === "cell") {
        if (plans.length >= 2) {
          clearNavHistory();
          setStackPlans(plans);
          setStackPoint({ lng, lat });
          setStackHintCount(plans.length);
          setDrawerMode("stack");
          setAggregatedData(null);
          setSelectedParcel(null);
          setDrawerOpen(true);
          setFocusedPlanData(null);
          setFocusedPlanNumber(null);

          if (backgroundData?.features) {
            const planNumbers = new Set(plans.map((p) => p.pl_number));
            const boundaries = backgroundData.features.filter(
              (f) => f.properties?.is_plan_boundary && planNumbers.has(f.properties.pl_number),
            );
            if (boundaries.length > 0) {
              const bbox = computeBBox(boundaries);
              if (bbox) {
                setTimeout(() => mapRef.current?.flyToBounds(bbox, { rightPadding: isMobile ? 0 : DRAWER_WIDTH }), 100);
              }
            }
          }
          return;
        }

        setStackHintCount(plans.length);
        setStackPlans(plans);
        setStackPoint({ lng, lat });
        return;
      }

      if (plans.length === 0) {
        setStackHintCount(0);
        return;
      }
      if (plans.length === 1) {
        clearNavHistory();
        setStackHintCount(1);
        setDrawerMode("plan");
        setAggregatedData(null);
        handleSearch(plans[0].pl_number, {
          tabaSearchId: plans[0].taba_search_id ?? null,
        });
        return;
      }
      // ≥2 plans: open the drawer in "stack" mode.
      clearNavHistory();
      setStackPlans(plans);
      setStackPoint({ lng, lat });
      setStackHintCount(plans.length);
      setDrawerMode("stack");
      setSelectedParcel(null);
      setDrawerOpen(true);
      setFocusedPlanData(null);
      setFocusedPlanNumber(null);

      // Zoom to fit all associated plan boundaries
      if (backgroundData?.features) {
        const planNumbers = new Set(plans.map((p) => p.pl_number));
        const boundaries = backgroundData.features.filter(
          (f) => f.properties?.is_plan_boundary && planNumbers.has(f.properties.pl_number),
        );
        if (boundaries.length > 0) {
          const bbox = computeBBox(boundaries);
          if (bbox) {
            setTimeout(() => mapRef.current?.flyToBounds(bbox, { rightPadding: isMobile ? 0 : DRAWER_WIDTH }), 100);
          }
        }
      }
    },
    [handleSearch, backgroundData, isMobile, clearNavHistory],
  );

  const openAggregated = useCallback(
    async (
      target: { kind: "point"; lng: number; lat: number } | { kind: "polygon"; geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon },
    ) => {
      const key = target.kind === "point"
        ? `pt:${target.lng.toFixed(6)},${target.lat.toFixed(6)}`
        : `poly:${JSON.stringify(target.geometry).slice(0, 60)}`;
      aggregateRequestKey.current = key;

      setDrawerMode("aggregated");
      setAggregatedLoading(true);
      setAggregatedData(null);
      setDrawerOpen(true);
      // Aggregated mode owns the drawer — drop any single-plan focus.
      setSelectedParcel(null);

      try {
        const res = target.kind === "point"
          ? await apiFetch(`/api/get-plans-at-point/insights?lng=${encodeURIComponent(String(target.lng))}&lat=${encodeURIComponent(String(target.lat))}`)
          : await apiFetch(`/api/get-plans-in-area`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ geometry: target.geometry }),
            });
        if (!res.ok) throw new Error(`aggregated insights failed: ${res.status}`);
        const json = (await res.json()) as AggregatedInsightsResponse;
        if (aggregateRequestKey.current !== key) return; // superseded
        setAggregatedData(json);
      } catch (err) {
        console.error("[openAggregated] failed:", err);
        notify("error", t("toast.fetchError"));
      } finally {
        if (aggregateRequestKey.current === key) setAggregatedLoading(false);
      }
    },
    [t, notify],
  );

  const handleAggregateFromStack = useCallback(() => {
    pushNavHistory();
    openAggregated({ kind: "point", lng: stackPoint.lng, lat: stackPoint.lat });
  }, [openAggregated, stackPoint.lng, stackPoint.lat, pushNavHistory]);

  const handleStackPlanSelect = useCallback(
    (planNumber: string) => {
      pushNavHistory();
      setDrawerMode("plan");
      setAggregatedData(null);
      const ref = stackPlans.find((p) => p.pl_number === planNumber);
      handleSearch(planNumber, { tabaSearchId: ref?.taba_search_id ?? null });
    },
    [handleSearch, stackPlans, pushNavHistory],
  );

  const handleAggregatedPlanFocus = useCallback(
    (planNumber: string) => {
      pushNavHistory();
      setDrawerMode("plan");
      setAggregatedData(null);
      handleSearch(planNumber);
    },
    [handleSearch, pushNavHistory],
  );

  const handleStackHintClick = useCallback(() => {
    if (stackPlans.length >= 2) {
      pushNavHistory();
      setDrawerMode("stack");
      setSelectedParcel(null);
      setDrawerOpen(true);
    }
  }, [stackPlans.length, pushNavHistory]);

  // ─── Compare flow handlers ──────────────────────────────────────────
  const handleCompareStart = useCallback(() => {
    pushNavHistory();
    setDrawerMode("compare");
    setCompareState(emptyCompareState());
    setFocusedPlanData(null);
    setFocusedPlanNumber(null);
    setSelectedParcel(null);
  }, [pushNavHistory]);

  const handleCompareCancel = useCallback(() => {
    setDrawerMode("stack");
    setCompareState(emptyCompareState());
    setNavHistory((prev) => {
      let idx = -1;
      for (let i = prev.length - 1; i >= 0; i--) {
        if (prev[i].mode !== "compare") { idx = i; break; }
      }
      return idx >= 0 ? prev.slice(0, idx + 1) : [];
    });
  }, []);

  const compareBoundaries = useMemo(() => {
    if (drawerMode !== "compare" && drawerMode !== "stack") return null;
    if (!backgroundData?.features || stackPlans.length === 0) return null;
    const planNumbers = new Set(stackPlans.map((p) => p.pl_number));
    const boundaries = backgroundData.features.filter(
      (f) => f.properties?.is_plan_boundary && planNumbers.has(f.properties.pl_number),
    );
    if (boundaries.length === 0) return null;
    return boundaries.map((f, i) => ({
      planNumber: f.properties!.pl_number as string,
      feature: f,
      color: COMPARE_COLORS[i % COMPARE_COLORS.length],
    }));
  }, [drawerMode, backgroundData, stackPlans]);

  const handleComparePlansSelected = useCallback((plans: PlanRef[]) => {
    pushNavHistory();
    setCompareState((prev) => ({
      ...prev,
      selectedPlans: plans,
      stage: "pick-cells",
      wizardStep: 0,
      cellSelections: Object.fromEntries(plans.map((p) => [p.pl_number, []])),
    }));

    // Zoom to the first plan's boundary
    const firstPlan = plans[0];
    if (firstPlan) {
      const boundary = compareBoundaries?.find((b) => b.planNumber === firstPlan.pl_number);
      if (boundary) {
        const bbox = computeBBox([boundary.feature]);
        if (bbox) {
          setTimeout(() => mapRef.current?.flyToBounds(bbox, { rightPadding: isMobile ? 0 : DRAWER_WIDTH }), 100);
        }
      }
    }
  }, [compareBoundaries, isMobile, pushNavHistory]);

  const handleCompareWizardStepChange = useCallback(async (step: number) => {
    pushNavHistory();
    setCompareState((prev) => {
      const plan = prev.selectedPlans[step];
      if (!plan) return prev;

      // Zoom to this plan's boundary
      const boundary = compareBoundaries?.find((b) => b.planNumber === plan.pl_number);
      if (boundary) {
        const bbox = computeBBox([boundary.feature]);
        if (bbox) {
          setTimeout(() => mapRef.current?.flyToBounds(bbox, { rightPadding: isMobile ? 0 : DRAWER_WIDTH }), 100);
        }
      }

      return { ...prev, wizardStep: step };
    });
  }, [compareBoundaries, isMobile, pushNavHistory]);

  const handleCompareLoadPlanGeoJson = useCallback(async (planNumber: string) => {
    const cached = planCacheRef.current.get(planNumber);
    let features: GeoJSON.Feature[];
    if (cached) {
      features = [...cached.planFeatures, ...cached.lotFeatures];
    } else {
      try {
        const res = await apiFetch(`/api/get-plan/${encodeURIComponent(planNumber)}`);
        if (!res.ok) return;
        const data = await res.json();
        const planFeatures = (data.plan?.features || []).map((f: any) => ({
          ...f,
          properties: { ...f.properties, is_plan_boundary: true },
        }));
        const lotFeatures = (data.lots?.features || []).map((f: any) => ({
          ...f,
          properties: { ...f.properties, is_plan_boundary: false },
        }));
        const version = (data.version ?? null) as PlanVersionInfo | null;
        planCacheRef.current.set(planNumber, { planFeatures, lotFeatures, version });
        features = [...planFeatures, ...lotFeatures];
      } catch {
        return;
      }
    }
    const fc: GeoJSON.FeatureCollection = { type: "FeatureCollection", features };
    setCompareState((prev) => ({
      ...prev,
      planGeoJson: { ...prev.planGeoJson, [planNumber]: fc },
    }));
  }, []);

  const handleCompareCellToggle = useCallback((planNumber: string, cell: SelectedCell) => {
    setCompareState((prev) => {
      const current = prev.cellSelections[planNumber] ?? [];
      const exists = current.find((c) => c.cellNumber === cell.cellNumber);
      if (exists) {
        return { ...prev, cellSelections: { ...prev.cellSelections, [planNumber]: current.filter((c) => c.cellNumber !== cell.cellNumber) } };
      }

      // Use geometry from the loaded GeoJSON (full precision) rather than
      // the tile-simplified geometry from the map click event.
      const geoJson = prev.planGeoJson[planNumber];
      if (geoJson) {
        const match = geoJson.features.find((f) => {
          if (f.properties?.is_plan_boundary) return false;
          const cn = Number(
            f.properties?.num ?? f.properties?.NUM_MIGRASH ?? f.properties?.T_SHETACH ??
            f.properties?.NUM_TA ?? f.properties?.cell_number ?? 0,
          );
          return cn === cell.cellNumber;
        });
        if (match?.geometry) {
          cell = { ...cell, geometry: match.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon };
        }
      }

      return { ...prev, cellSelections: { ...prev.cellSelections, [planNumber]: [...current, cell] } };
    });
  }, []);

  const handleCompareCellSelectAll = useCallback((planNumber: string, cells: SelectedCell[]) => {
    setCompareState((prev) => ({
      ...prev,
      cellSelections: { ...prev.cellSelections, [planNumber]: cells },
    }));
  }, []);

  const handleCompareCellClear = useCallback((planNumber: string) => {
    setCompareState((prev) => ({
      ...prev,
      cellSelections: { ...prev.cellSelections, [planNumber]: [] },
    }));
  }, []);

  const handleCompareCalculate = useCallback(async () => {
    pushNavHistory();
    setCompareState((prev) => ({ ...prev, stage: "computing" }));

    const planNumbers = compareState.selectedPlans.map((p) => p.pl_number);
    const insightsMap: Record<string, import("../../types/PlanInsights").PlanInsightsData> = {};

    await Promise.all(
      planNumbers.map(async (pn) => {
        try {
          const res = await apiFetch(`/api/get-plan-insights/${encodeURIComponent(pn)}`);
          const json = await res.json();
          if (json.found && json.data) insightsMap[pn] = json.data;
        } catch { /* non-fatal */ }
      }),
    );

    const { computeMiniCells } = await import("../../services/miniCellComputation");
    const { determineWinnersWithPriorPlans } = await import("../../services/winnerLogic");

    const miniCells = computeMiniCells(
      compareState.selectedPlans,
      compareState.cellSelections,
      insightsMap,
    );

    const planPriorPlans: Record<string, { plan_number: string; relation_type: string }[]> = {};
    for (const pn of planNumbers) {
      const data = insightsMap[pn];
      if (data?.plan_summary?.prior_plans) {
        planPriorPlans[pn] = data.plan_summary.prior_plans;
      }
    }

    const withWinners = miniCells.map((mc) => ({
      ...mc,
      winners: mc.sources.length > 1
        ? determineWinnersWithPriorPlans(mc.sources, compareState.selectedPlans, planPriorPlans)
        : [],
    }));

    setCompareState((prev) => ({
      ...prev,
      stage: "result",
      miniCells: withWinners,
      planInsights: insightsMap,
      aiSummaryLoading: true,
    }));

    try {
      const res = await apiFetch("/api/compare-plans/summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          miniCells: withWinners.map((mc) => ({
            id: mc.id,
            sources: mc.sources,
            winners: mc.winners,
            areaSqm: mc.areaSqm,
          })),
          contributingPlans: compareState.selectedPlans,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setCompareState((prev) => ({ ...prev, aiSummary: data.summary ?? null, aiSummaryLoading: false }));
      } else {
        setCompareState((prev) => ({ ...prev, aiSummaryLoading: false }));
      }
    } catch {
      setCompareState((prev) => ({ ...prev, aiSummaryLoading: false }));
    }
  }, [compareState.selectedPlans, compareState.cellSelections, pushNavHistory]);


  // Transient pin for address search results (auto-clears).
  const [addressPin, setAddressPin] = useState<{ lng: number; lat: number; label: string } | null>(null);
  const addressPinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (addressPinTimerRef.current) clearTimeout(addressPinTimerRef.current);
    };
  }, []);

  const handleClearPlan = useCallback(() => {
    setFocusedPlanData(null);
    setFocusedPlanNumber(null);
    setHighlightedCellId(null);
    setChatHighlightedPlans([]);
    setChatExclusiveMode(false);
    setDrawerOpen(false);
    setSelectedParcel(null);
    setVersionInfo(null);
    setDrawerMode("plan");
    setAggregatedData(null);
    setStackHintCount(0);
    setStackPlans([]);
    setDrawerLoading(false);
    setCompareState(emptyCompareState());
    clearNavHistory();
  }, [clearNavHistory]);

  const clearFocusedState = useCallback(() => {
    setFocusedPlanData(null);
    setFocusedPlanNumber(null);
    setHighlightedCellId(null);
    setDrawerOpen(false);
    setSelectedParcel(null);
    setVersionInfo(null);
  }, []);

  const handleLocationSearch = useCallback(
    (result: LocationSearchResult) => {
      if (focusedPlanData) clearFocusedState();

      // City results always carry a viewport; address results may too
      // (usually a tight bbox from Google). Fall back to a ~300 m box
      // around the point for pinpoint addresses with no viewport.
      let bounds: LngLatBoundsLike;
      if (result.viewport) {
        bounds = result.viewport;
      } else {
        const { lng, lat } = result.location;
        const latOffset = 300 / 111_320;
        const lngOffset = 300 / (111_320 * Math.cos((lat * Math.PI) / 180) || 1);
        bounds = [
          [lng - lngOffset, lat - latOffset],
          [lng + lngOffset, lat + latOffset],
        ];
      }

      setTimeout(() => {
        mapRef.current?.flyToBounds(bounds, {
          rightPadding: 0,
          onComplete: () => mapRef.current?.triggerBoundsFetch(),
        });
      }, 100);

      if (result.mode === "address") {
        if (addressPinTimerRef.current) clearTimeout(addressPinTimerRef.current);
        setAddressPin({ lng: result.location.lng, lat: result.location.lat, label: result.label });
        addressPinTimerRef.current = setTimeout(() => setAddressPin(null), 12_000);
      } else {
        if (addressPinTimerRef.current) clearTimeout(addressPinTimerRef.current);
        setAddressPin(null);
      }

      notify("success", result.label);
    },
    [focusedPlanData, clearFocusedState, notify],
  );

  const handleChatMapAction = useCallback(
    async (action: ChatMapAction) => {
      const planNums = action.planNumbers ?? [];
      setChatHighlightedPlans(planNums);

      if (action.type === "fly_to_plans" && planNums.length > 0) {
        if (planNums.length === 1) {
          setChatExclusiveMode(false);
          const targetPlan = planNums[0];
          if (focusedPlanNumber === targetPlan && focusedPlanData) {
            if (!drawerOpen) setDrawerOpen(true);
            return;
          }
          await handleSearch(targetPlan);
        } else {
          setChatExclusiveMode(true);
          if (focusedPlanData) clearFocusedState();

          try {
            const results = await Promise.all(
              planNums.map(async (pn) => {
                const cached = planCacheRef.current.get(pn);
                if (cached) return cached.planFeatures;

                const res = await apiFetch(`/api/get-plan/${encodeURIComponent(pn)}`);
                if (!res.ok) return [];
                const data = await res.json();
                const planFeatures = (data.plan?.features || []).map((f: any) => ({
                  ...f,
                  properties: { ...f.properties, is_plan_boundary: true },
                }));
                const lotFeatures = (data.lots?.features || []).map((f: any) => ({
                  ...f,
                  properties: { ...f.properties, is_plan_boundary: false },
                }));
                const version = (data.version ?? null) as PlanVersionInfo | null;
                planCacheRef.current.set(pn, { planFeatures, lotFeatures, version });
                return planFeatures;
              })
            );

            const allBoundaries = results.flat();
            if (allBoundaries.length === 0) return;

            setBackgroundData((prev: any) => {
              const existing = prev?.features ?? [];
              const existingIds = new Set(
                existing.map((f: any) => f.properties.pl_number || f.properties.OBJECTID)
              );
              const newFeatures = allBoundaries.filter(
                (f: any) => !existingIds.has(f.properties.pl_number || f.properties.OBJECTID)
              );
              if (newFeatures.length === 0) return prev;
              return {
                type: "FeatureCollection",
                features: [...existing, ...newFeatures],
              };
            });

            const bbox = computeBBox(allBoundaries);
            if (bbox) {
              setTimeout(() => {
                mapRef.current?.flyToBounds(bbox, {
                  rightPadding: 0,
                  onComplete: () => mapRef.current?.triggerBoundsFetch(),
                });
              }, 100);
            }
          } catch (err) {
            console.error("Failed to fetch plans for zoom-to-fit:", err);
          }
        }
      } else if (action.type === "fly_to_city" && action.cityName) {
        const hadDrawer = drawerOpen;
        if (focusedPlanData) clearFocusedState();
        const cityBounds = Object.entries(CITY_BOUNDS).find(
          ([name]) => action.cityName!.includes(name) || name.includes(action.cityName!)
        );
        if (cityBounds) {
          const doFly = () => {
            mapRef.current?.flyToBounds(cityBounds[1], {
              rightPadding: 0,
              onComplete: () => mapRef.current?.triggerBoundsFetch(),
            });
          };
          if (hadDrawer) {
            setTimeout(doFly, 300);
          } else {
            doFly();
          }
        }
      } else if (action.type === "highlight_only") {
        setChatExclusiveMode(planNums.length > 0);
        if (focusedPlanData) clearFocusedState();

        if (planNums.length > 0 && backgroundData?.features) {
          const planSet = new Set(planNums);
          const matchingFeatures = backgroundData.features.filter(
            (f: any) => f.properties?.is_plan_boundary && planSet.has(f.properties.pl_number)
          );
          if (matchingFeatures.length > 0) {
            const bbox = computeBBox(matchingFeatures);
            if (bbox) {
              setTimeout(() => mapRef.current?.flyToBounds(bbox, { rightPadding: 0 }), 100);
            }
          }
        }
      } else if (action.type === "open_plan" && action.planNumber) {
        setChatExclusiveMode(false);
        await handleSearch(action.planNumber);
      } else if (action.type === "open_insights" && action.planNumber) {
        setChatExclusiveMode(false);
        if (focusedPlanNumber === action.planNumber && focusedPlanData) {
          setRequestedTab(2);
          if (!drawerOpen) setDrawerOpen(true);
        } else {
          setRequestedTab(2);
          await handleSearch(action.planNumber);
        }
      } else if (action.type === "open_pdf" && action.planNumber) {
        setChatExclusiveMode(false);
        if (focusedPlanNumber === action.planNumber && focusedPlanData) {
          setRequestedTab(1);
          if (!drawerOpen) setDrawerOpen(true);
        } else {
          setRequestedTab(1);
          await handleSearch(action.planNumber);
        }
      }
    },
    [handleSearch, focusedPlanNumber, focusedPlanData, drawerOpen, clearFocusedState, backgroundData]
  );

  const handleDirectSearch = useCallback(
    (planNumber: string, opts?: { tabaSearchId?: number | null }) => {
      clearNavHistory();
      return handleSearch(planNumber, opts);
    },
    [handleSearch, clearNavHistory],
  );

  const handleChatPlanClick = useCallback(
    (planNumber: string) => {
      clearNavHistory();
      setChatExclusiveMode(false);
      handleSearch(planNumber);
    },
    [handleSearch, clearNavHistory]
  );

  const handleChatExclusiveClear = useCallback(() => {
    setChatExclusiveMode(false);
  }, []);

  const handleCellSearch = useCallback(
    (cellNumber: string) => {
      if (!focusedPlanData?.features) {
        notify("warning", t("toast.loadPlanFirst"));
        return;
      }

      const match = focusedPlanData.features.find((f) => {
        const p = f.properties ?? {};
        const cellNum = String(
          p.num ?? p.NUM_MIGRASH ?? p.T_SHETACH ?? p.NUM_TA ?? p.cell_number ?? ""
        );
        return cellNum === cellNumber;
      });

      if (!match) {
        notify("warning", `${cellNumber} ${t("toast.cellNotFound")}`);
        return;
      }

      const featureId = String(
        match.properties?.OBJECTID ?? match.properties?._featureId ?? ""
      );
      setHighlightedCellId(featureId);
      mapRef.current?.flyToFeature(match, { rightPadding: isMobile ? 0 : DRAWER_WIDTH });
      setSelectedParcel(match.properties as ParcelProperties);
      setDrawerOpen(true);
      notify("success", `${t("toast.cellFound")} ${cellNumber}`);
    },
    [focusedPlanData, t, isMobile, notify]
  );

  const availableFocusedStyles = useMemo<FocusedPlanStyleOption[]>(() => {
    if (!focusedPlanData?.features?.length) return [];

    const styles = new Map<number, FocusedPlanStyleOption>();
    for (const feature of focusedPlanData.features) {
      const props = feature.properties ?? {};
      if (props.is_plan_boundary) continue;

      const numericCode = Number(props.mavat_code);
      if (!Number.isFinite(numericCode) || styles.has(numericCode)) continue;

      const style = getMavatDesignationStyle(numericCode);
      const label = style?.label ?? String(props.mavat_name ?? numericCode);
      const fillColor = style
        ? `rgba(${style.fillColor[0]}, ${style.fillColor[1]}, ${style.fillColor[2]}, ${Math.max(0, Math.min(1, style.fillColor[3] / 255))})`
        : "#90A4AE";
      const outlineColor = style
        ? `rgba(${style.outlineColor[0]}, ${style.outlineColor[1]}, ${style.outlineColor[2]}, ${Math.max(0, Math.min(1, style.outlineColor[3] / 255))})`
        : "#455A64";

      styles.set(numericCode, {
        mavatCode: numericCode,
        label,
        fillColor,
        outlineColor,
      });
    }

    return [...styles.values()].sort((a, b) => a.mavatCode - b.mavatCode);
  }, [focusedPlanData]);

  useEffect(() => {
    if (!hasFocusedPlan) {
      setFocusedStyleCodes([]);
      return;
    }
    setFocusedStyleCodes(availableFocusedStyles.map((style) => style.mavatCode));
  }, [hasFocusedPlan, focusedPlanNumber, availableFocusedStyles]);

  const handleFocusedStyleToggle = useCallback((mavatCode: number) => {
    setFocusedStyleCodes((prev) =>
      prev.includes(mavatCode)
        ? prev.filter((code) => code !== mavatCode)
        : [...prev, mavatCode]
    );
  }, []);

  // Persist statusFilter to ?statuses= so deep links share the same selection.
  // Empty selection is encoded as "none" so the URL stays distinguishable from
  // "all selected" (which strips the param).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const isDefault =
      statusFilter.length === DEFAULT_PLAN_STATUSES.length &&
      DEFAULT_PLAN_STATUSES.every((s) => statusFilter.includes(s));
    if (isDefault) {
      params.delete("statuses");
    } else {
      params.set("statuses", statusFilter.join(","));
    }
    const next = params.toString();
    const url = `${window.location.pathname}${next ? `?${next}` : ""}${window.location.hash}`;
    window.history.replaceState({}, "", url);
  }, [statusFilter]);

  const handleStatusFilterChange = useCallback((next: string[]) => {
    setStatusFilter(next);
  }, []);

  // Show focused plan when active, otherwise show background data.
  // When source is "rmi" only, hide Mavat/iplan polygons entirely.
  // In stack/compare mode, hide all base polygons — the compare overlay layers handle display.
  const displayData =
    planSource === "rmi" ? null
    : (drawerMode === "stack" || drawerMode === "compare") ? null
    : (focusedPlanData ?? backgroundData);

  // Suppress exploration-only GovMap layers while a plan is focused, and
  // suppress source-incompatible GovMap layers or chat-exclusive overlays.
  const RMI_LAYER_IDS = ["pre-mavat-plans", "rmi-lands"];
  const EXPLORATION_ONLY_LAYER_IDS = ["mavat-land-use"];
  const STACK_COMPARE_HIDDEN_LAYER_IDS = ["mavat-land-use"];
  const effectiveGovmapStates = useMemo(() => {
    const copy = { ...govmapLayerStates };
    if (hasFocusedPlan) {
      for (const id of EXPLORATION_ONLY_LAYER_IDS) copy[id] = false;
    }
    if (drawerMode === "stack" || drawerMode === "compare") {
      for (const id of STACK_COMPARE_HIDDEN_LAYER_IDS) copy[id] = false;
    }
    if (planSource === "rmi") {
      for (const id of EXPLORATION_ONLY_LAYER_IDS) copy[id] = false;
    }
    if (planSource === "mavat" || chatExclusiveMode) {
      for (const id of RMI_LAYER_IDS) copy[id] = false;
    }
    return copy;
  }, [govmapLayerStates, hasFocusedPlan, drawerMode, planSource, chatExclusiveMode]);

  // Backfill any cells present in ArcGIS (focusedPlanData) but missing from the AI extraction.
  // Uses mavat_name/mavat_code/legal_area already returned by Layer 4 — zero extra cost.
  const mergedPlanInsights = useMemo<PlanInsightsData | null>(() => {
    if (!planInsights || !focusedPlanData) return planInsights;

    const extractedNums = new Set(planInsights.cells.map((c) => c.cell_number));
    const stubs: import("../../types/PlanInsights").CellProfile[] = [];

    for (const f of focusedPlanData.features) {
      const p = f.properties ?? {};
      if (p.is_plan_boundary) continue;
      const raw = p.num ?? p.NUM_MIGRASH ?? p.T_SHETACH ?? p.NUM_TA ?? p.cell_number;
      const cellNum = Number(raw);
      if (!cellNum || extractedNums.has(cellNum)) continue;

      stubs.push({
        cell_number:        cellNum,
        designation:        p.mavat_name ?? "",
        mavat_code:         p.mavat_code  ?? 0,
        plot_size_sqm:      p.legal_area  ?? 0,
        is_arcgis_stub:     true,
        completion_for:     0,
        has_completion_cell: 0,
        permitted_uses:     { ground_floor: [], upper_floors: [], below_ground: [] },
        building_rights_rows: [],
        building_rights:    { above_ground_sqm: 0, below_ground_sqm: 0, total_sqm: 0, coverage_pct: 0, num_units: 0, avg_unit_size_sqm: 0, floors_above: 0, floors_below: 0, balcony_sqm: 0 },
        construction_rules: { min_floors_main_street: 0, colonnade_required: false, colonnade_width_m: 0, active_frontage_min_pct: 0, no_above_ground_parking: false, green_area_min_pct: 0 },
        unit_type:          "",
        overlays:           [],
        special_conditions: [],
        footnote_refs:      [],
        has_hotel:          false,
        has_commercial_front: false,
        hotel_min_sqm:      0,
      });
    }

    if (stubs.length === 0) return planInsights;

    return {
      ...planInsights,
      cells: [...planInsights.cells, ...stubs].sort((a, b) => a.cell_number - b.cell_number),
    };
  }, [planInsights, focusedPlanData]);

  // ─── Location enrichment (Explore tab) ─────────────────────────────────
  const enrichCentroid = useMemo<{ lat: number; lng: number } | null>(() => {
    if (!focusedPlanData?.features?.length) return null;
    const boundaries = focusedPlanData.features.filter(
      (f) => f.properties?.is_plan_boundary,
    );
    const target = boundaries.length > 0 ? boundaries : focusedPlanData.features;
    const bbox = computeBBox(target);
    if (!bbox) return null;
    const [[swLng, swLat], [neLng, neLat]] = bbox as [[number, number], [number, number]];
    return { lat: (swLat + neLat) / 2, lng: (swLng + neLng) / 2 };
  }, [focusedPlanData]);

  const enrichGeometry = useMemo<GeoJSON.Geometry | null>(() => {
    if (!focusedPlanData?.features?.length) return null;
    const boundary = focusedPlanData.features.find(
      (f) => f.properties?.is_plan_boundary && f.geometry,
    );
    return boundary?.geometry ?? null;
  }, [focusedPlanData]);

  const enrichLocationName = useMemo(() => {
    if (!focusedPlanData?.features?.length) return null;
    const boundary = focusedPlanData.features.find(
      (f) => f.properties?.is_plan_boundary,
    );
    const p = boundary?.properties;
    if (!p) return null;
    return (
      p.jurstiction_area_name ??
      p.ja_concat ??
      p.plan_area_name ??
      p.municipality_name ??
      null
    );
  }, [focusedPlanData]);

  const enrichState = useLocationEnrich(
    focusedPlanNumber,
    enrichLocationName,
    enrichCentroid?.lat ?? null,
    enrichCentroid?.lng ?? null,
    enrichGeometry,
  );

  const getChatContext = useCallback((): ChatContext => {
    const center = mapRef.current?.getCenter();
    const zoom = mapRef.current?.getZoom();
    const { cities, planCount } = mapRef.current?.getVisiblePlanSummary() ?? { cities: [], planCount: 0 };

    return {
      ...(focusedPlanNumber && selectedParcel ? {
        currentPlan: {
          planNumber: focusedPlanNumber,
          planName: selectedParcel.pl_name ?? null,
          city: selectedParcel.municipality_name ?? selectedParcel.jurstiction_area_name ?? null,
          hasInsights: planInsights !== null,
          drawerOpen,
        },
      } : {}),
      map: {
        centerLng: center?.lng ?? 34.85,
        centerLat: center?.lat ?? 31.5,
        zoom: zoom ?? 7,
        visibleCities: cities.length > 0 ? cities.slice(0, 10) : undefined,
        visiblePlanCount: planCount || undefined,
      },
      drawerMode: drawerOpen ? drawerMode : null,
      hasFocusedPlan,
    };
  }, [focusedPlanNumber, selectedParcel, planInsights, drawerOpen, drawerMode, hasFocusedPlan]);

  const topBarHeight = isMobile ? MOBILE_TOPBAR_HEIGHT : 64;
  const mapHeight = `calc(100vh - ${topBarHeight}px)`;

  return (
    <SourceRefsProvider onShowInsights={handleShowInsights}>
    <Box sx={{ display: "flex", height: "100vh", direction: "ltr" }}>
      <TopBar
        onSearch={handleDirectSearch}
        onCellSearch={handleCellSearch}
        onClearPlan={handleClearPlan}
        onLocationSearch={handleLocationSearch}
        hasPlanLoaded={hasFocusedPlan}
        isSearching={isSearching}
        focusedPlanNumber={focusedPlanNumber}
      />

      <Box component="main" sx={{ flexGrow: 1, height: "100vh", direction: "ltr" }}>
        <Toolbar sx={{ minHeight: isMobile ? MOBILE_TOPBAR_HEIGHT : undefined }} />
        <Box sx={{ height: mapHeight, position: "relative", direction: "ltr" }}>
          <MapFilterPanel
            isMobile={isMobile}
            planSource={planSource}
            onPlanSourceChange={handlePlanSourceChange}
            isFocusedMode={hasFocusedPlan}
            focusedStyleOptions={availableFocusedStyles}
            selectedFocusedStyleCodes={focusedStyleCodes}
            onFocusedStyleToggle={handleFocusedStyleToggle}
            statusFilter={hasFocusedPlan ? undefined : statusFilter}
            onStatusFilterChange={hasFocusedPlan ? undefined : handleStatusFilterChange}
            extraControl={!hasFocusedPlan ? (
              <Button
                variant="contained"
                size="small"
                onClick={() => setLegendOpen(true)}
                startIcon={<MenuBookOutlinedIcon sx={{ fontSize: 16 }} />}
                sx={{
                  alignSelf: "flex-start",
                  direction: "ltr",
                  backgroundColor: glass.light,
                  backdropFilter: glass.blur,
                  WebkitBackdropFilter: glass.blur,
                  border: glass.border,
                  color: "text.primary",
                  boxShadow: glass.shadow,
                  fontWeight: 600,
                  fontSize: "0.78rem",
                  textTransform: "none",
                  borderRadius: `${radius.md}px`,
                  display: "flex",
                  alignItems: "center",
                  gap: 0.75,
                  width: "100%",
                  "&:hover": {
                    backgroundColor: "rgba(255,255,255,0.7)",
                  },
                  "& .MuiButton-startIcon": { m: 0 },
                  "& .MuiButton-endIcon": { m: 0 },
                }}
              >
                {t("map.legend.button")}
              </Button>
            ) : undefined}
            {...(AI_FILTERS_MODE ? {
              aiMode,
              aiFilters,
              aiLoading,
              availableCategories: lotDesignations?.availableCategories ?? [],
              onAiToggle: handleAiToggle,
              onAiFilterToggle: handleAiFilterToggle,
            } : {})}
          />
          <MapLegendPanel
            open={!hasFocusedPlan && legendOpen}
            onClose={() => setLegendOpen(false)}
            isMobile={isMobile}
          />
          <PlanMap
            ref={mapRef}
            geoJsonData={displayData}
            onFeatureClick={handleFeatureClick}
            onPlanBoundaryClick={handleSearch}
            onPointStackRequest={handleStackRequest}
            isLoading={isLoading}
            setIsLoading={setIsLoading}
            suppressLoadingBanner={drawerOpen && (drawerMode === "stack" || drawerMode === "compare")}
            drawerOpen={drawerOpen}
            activeLayers={activeLayers}
            statusFilter={statusFilter}
            govmapLayerStates={effectiveGovmapStates}
            onBoundsDataReceived={handleBoundsLoad}
            highlightedCellId={highlightedCellId}
            isFocusedMode={hasFocusedPlan}
            isMobile={isMobile}
            chatHighlightedPlans={chatHighlightedPlans}
            chatExclusiveMode={chatExclusiveMode}
            onChatExclusiveClear={handleChatExclusiveClear}
            addressPin={addressPin}
            compareBoundaries={compareBoundaries}
            compareState={compareState}
            compareHoveredCell={compareHoveredCell}
            stackHoveredPlan={stackHoveredPlan}
            selectedMiniCellId={selectedMiniCellId}
            hoveredMiniCellId={hoveredMiniCellId}
            onMiniCellClick={(id: string) => { setSelectedMiniCellId(id); handleZoomToMiniCell(id); }}
            onMiniCellHover={setHoveredMiniCellId}
            onCompareCellToggle={handleCompareCellToggle}
            focusedStyleCodes={focusedStyleCodes}
            {...(AI_FILTERS_MODE ? {
              aiMode,
              aiIndex,
              aiFilters,
              lotDesignations: lotDesignations?.lots ?? null,
              lotCategories: lotDesignations?.lotCategories ?? null,
            } : {})}
          />
          <ChatBubble
            onMapAction={handleChatMapAction}
            onPlanClick={handleChatPlanClick}
            getChatContext={getChatContext}
            isMobile={isMobile}
            mobileOpen={mobileChatOpen}
            onMobileClose={() => setMobileChatOpen(false)}
          />

        </Box>
      </Box>

      <PlanningDrawer
        open={drawerOpen}
        onClose={handleDrawerClose}
        onBack={handleBack}
        canGoBack={navHistory.length > 0}
        parcel={selectedParcel}
        drawerLoading={drawerLoading}
        onOpenDatabase={() => setDatabaseOpen(true)}
        planInsights={mergedPlanInsights}
        versionInfo={versionInfo}
        isMobile={isMobile}
        mode={drawerMode}
        aggregatedData={aggregatedData}
        aggregatedLoading={aggregatedLoading}
        onAggregatedPlanFocus={handleAggregatedPlanFocus}
        stackHintCount={drawerMode === "plan" ? stackHintCount : 0}
        onStackHintClick={handleStackHintClick}
        stackPlans={stackPlans}
        onStackPlanSelect={handleStackPlanSelect}
        onStackAggregateRequest={handleAggregateFromStack}
        enrichState={enrichState}
        onCompareStart={handleCompareStart}
        onCompareCancel={handleCompareCancel}
        compareState={compareState}
        onComparePlansSelected={handleComparePlansSelected}
        onCompareWizardStepChange={handleCompareWizardStepChange}
        onCompareLoadPlanGeoJson={handleCompareLoadPlanGeoJson}
        onCompareCellToggle={handleCompareCellToggle}
        onCompareCellSelectAll={handleCompareCellSelectAll}
        onCompareCellClear={handleCompareCellClear}
        onCompareCalculate={handleCompareCalculate}
        onCompareHoverCell={setCompareHoveredCell}
        onStackHoverPlan={setStackHoveredPlan}
        selectedMiniCellId={selectedMiniCellId}
        onMiniCellSelect={setSelectedMiniCellId}
        onMiniCellHover={setHoveredMiniCellId}
        onZoomToMiniCell={handleZoomToMiniCell}
        requestedTab={requestedTab}
        onRequestedTabConsumed={handleRequestedTabConsumed}
        savedPlanNumbers={savedPlanNumbers}
        onToggleSavedPlan={handleToggleSavedPlan}
        onHighlightViewerOpenChange={setHighlightViewerOpen}
      />

      <DatabaseDialog
        open={databaseOpen}
        onClose={() => setDatabaseOpen(false)}
        parcel={selectedParcel}
      />

      {isMobile && !drawerOpen && (
        <BottomNav
          onChatToggle={() => setMobileChatOpen((v) => !v)}
          chatOpen={mobileChatOpen}
        />
      )}
    </Box>
    <NotificationsStack
      drawerOpen={drawerOpen}
      onPlanClick={handleDirectSearch}
      savedPlansRefreshKey={savedPlansRefreshKey}
      isMobile={isMobile}
      hidden={highlightViewerOpen}
    />
    </SourceRefsProvider>
  );
}
