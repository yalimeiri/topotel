import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import IconButton from "@mui/material/IconButton";
import Divider from "@mui/material/Divider";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemText from "@mui/material/ListItemText";
import Button from "@mui/material/Button";
import CloseIcon from "@mui/icons-material/Close";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import DownloadIcon from "@mui/icons-material/Download";
import BookmarkIcon from "@mui/icons-material/Bookmark";
import BookmarkBorderIcon from "@mui/icons-material/BookmarkBorder";
import MapIcon from "@mui/icons-material/Map";
import OpenInFullIcon from "@mui/icons-material/OpenInFull";
import TravelExploreIcon from "@mui/icons-material/TravelExplore";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import SegmentedControl from "../ui/SegmentedControl";
import Chip from "@mui/material/Chip";
import Tooltip from "@mui/material/Tooltip";
import { apiFetch } from "../../lib/apiClient";
import CircularProgress from "@mui/material/CircularProgress";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { DRAWER_WIDTH, FLOAT_MARGIN, glass, radius } from "../../theme";
import { ParcelProperties } from "../../types/parcel";
import type { PlanInsightsData, CellProfile } from "../../types/PlanInsights";
import type { PlanVersionInfo } from "../../types/planVersion";
import { useTranslation } from "../../i18n";
import { useTheme } from "@mui/material/styles";
import PlanInsightsPanel from "../insights/PlanInsightsPanel";
import CellInsightsPanel from "../insights/CellInsightsPanel";
import AggregatedInsightsPanel from "../insights/AggregatedInsightsPanel";
import SketchViewerDialog from "./SketchViewerDialog";
import HighlightPdfViewer from "../pdf/HighlightPdfViewer";
import PlanVersionBanner from "./PlanVersionBanner";
import ExplorePanel from "../explore/ExplorePanel";
import { useSourceRefs, type SourceRef } from "../../contexts/SourceRefsContext";
import { useNotifications } from "../../contexts/NotificationsContext";
import type { EnrichState } from "../../hooks/useLocationEnrich";
import LayersIcon from "@mui/icons-material/Layers";
import type { AggregatedInsightsResponse, PlanRef } from "../../types/AggregatedInsights";
import type { CompareState, SelectedCell } from "../../types/Compare";
import CompareWizard from "../compare/CompareWizard";
import CompareResultView from "../compare/CompareResultView";
import CompareIcon from "@mui/icons-material/Compare";
import Checkbox from "@mui/material/Checkbox";
import { slideInRight, slideUp } from "../../motion";

interface PlanningDrawerProps {
  open: boolean;
  onClose: () => void;
  onBack?: () => void;
  canGoBack?: boolean;
  parcel: ParcelProperties | null;
  drawerLoading?: boolean;
  onOpenDatabase?: () => void;
  planInsights?: PlanInsightsData | null;
  versionInfo?: PlanVersionInfo | null;
  isMobile?: boolean;
  mode?: "plan" | "aggregated" | "stack" | "compare";
  aggregatedData?: AggregatedInsightsResponse | null;
  aggregatedLoading?: boolean;
  onAggregatedPlanFocus?: (planNumber: string) => void;
  stackHintCount?: number;
  onStackHintClick?: () => void;
  stackPlans?: PlanRef[];
  onStackPlanSelect?: (planNumber: string) => void;
  onStackAggregateRequest?: () => void;
  enrichState?: EnrichState | null;
  onCompareStart?: () => void;
  onCompareCancel?: () => void;
  compareState?: CompareState;
  onComparePlansSelected?: (plans: PlanRef[]) => void;
  onCompareWizardStepChange?: (step: number) => void;
  onCompareLoadPlanGeoJson?: (planNumber: string) => void;
  onCompareCellToggle?: (planNumber: string, cell: SelectedCell) => void;
  onCompareCellSelectAll?: (planNumber: string, cells: SelectedCell[]) => void;
  onCompareCellClear?: (planNumber: string) => void;
  onCompareCalculate?: () => void;
  onCompareHoverCell?: (cellNumber: number | null) => void;
  onStackHoverPlan?: (planNumber: string | null) => void;
  selectedMiniCellId?: string | null;
  onMiniCellSelect?: (miniCellId: string | null) => void;
  onMiniCellHover?: (miniCellId: string | null) => void;
  onZoomToMiniCell?: (miniCellId: string | null) => void;
  requestedTab?: number | null;
  onRequestedTabConsumed?: () => void;
  savedPlanNumbers?: Set<string>;
  onToggleSavedPlan?: (planNumber: string, planName: string, city: string) => void;
  onHighlightViewerOpenChange?: (open: boolean) => void;
}

function ComparePickPlans({
  plans,
  selectedPlans,
  onPlansSelected,
  onCancel,
  locale,
  onHoverPlan,
  onBack,
  canGoBack = false,
}: {
  plans: PlanRef[];
  selectedPlans: PlanRef[];
  onPlansSelected?: (plans: PlanRef[]) => void;
  onCancel?: () => void;
  locale: string;
  onHoverPlan?: (planNumber: string | null) => void;
  onBack?: () => void;
  canGoBack?: boolean;
}) {
  const { t } = useTranslation();
  const muiTheme = useTheme();
  const isRtl = muiTheme.direction === "rtl";
  const [checked, setChecked] = useState<Set<string>>(() => new Set(selectedPlans.map((p) => p.pl_number)));

  const toggle = (pn: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(pn)) next.delete(pn);
      else next.add(pn);
      return next;
    });
  };

  const handleNext = () => {
    const selected = plans.filter((p) => checked.has(p.pl_number));
    onPlansSelected?.(selected);
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <Box sx={{ p: 2, pb: 1, display: "flex", alignItems: "center", gap: 1 }}>
        {canGoBack && (
          <Tooltip title={t("drawer.back")}>
            <IconButton onClick={onBack} size="small" sx={{ borderRadius: `${radius.sm}px` }}>
              {isRtl ? <ArrowForwardIcon /> : <ArrowBackIcon />}
            </IconButton>
          </Tooltip>
        )}
        <CompareIcon color="primary" fontSize="small" />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
            {t("compare.pickPlans")}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t("compare.pickPlansHint")}
          </Typography>
        </Box>
        <IconButton size="small" onClick={onCancel} aria-label={t("compare.cancel")} sx={{ borderRadius: `${radius.sm}px` }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>
      <Divider sx={{ opacity: 0.3 }} />
      <Box sx={{ flex: 1, overflow: "auto", py: 0.5 }}>
        {plans.map((p) => (
          <Box
            key={p.pl_number}
            onClick={() => toggle(p.pl_number)}
            onMouseEnter={() => onHoverPlan?.(p.pl_number)}
            onMouseLeave={() => onHoverPlan?.(null)}
            sx={{
              px: 2, py: 1, cursor: "pointer",
              borderBottom: 1, borderColor: "divider",
              "&:hover": { bgcolor: "action.hover" },
              display: "flex", alignItems: "center", gap: 1,
              transition: "background-color 0.15s",
            }}
          >
            <Checkbox checked={checked.has(p.pl_number)} size="small" sx={{ p: 0.5 }} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{p.pl_number}</Typography>
                {p.station_desc && (
                  <Chip size="small" label={p.station_desc}
                    sx={{ height: 18, fontSize: "0.65rem",
                      bgcolor: STATUS_COLOR_HEX[p.station_desc] ?? undefined,
                      color: STATUS_COLOR_HEX[p.station_desc] ? "white" : undefined,
                    }}
                  />
                )}
              </Box>
              {p.pl_name && (
                <Typography variant="caption" color="text.secondary"
                  sx={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {p.pl_name}
                </Typography>
              )}
            </Box>
            <Typography variant="caption" color="text.secondary">
              {formatStackDate(p.approval_date, locale)}
            </Typography>
          </Box>
        ))}
      </Box>
      <Box sx={{ p: 2, borderTop: 1, borderColor: "divider", display: "flex", gap: 1 }}>
        <Button variant="outlined" onClick={onCancel} sx={{ flex: 1, borderRadius: `${radius.md}px`, textTransform: "none", justifyContent: "center" }}>
          {t("compare.cancel")}
        </Button>
        <Button
          variant="contained"
          disabled={checked.size < 2}
          onClick={handleNext}
          sx={{ flex: 1, borderRadius: `${radius.md}px`, textTransform: "none", fontWeight: 700, justifyContent: "center" }}
        >
          {t("compare.startWizard")}
        </Button>
      </Box>
    </Box>
  );
}

const STATUS_COLOR: Record<string, "success" | "warning" | "error" | "info" | "default"> = {
  "בתוקף": "success", "אושר": "success",
  "בהכנה": "info",   "הפקדה": "warning",
  "ביטול": "error",
};

const STATUS_COLOR_HEX: Record<string, string> = {
  "אישור":              "#16a34a",
  "הפקדה להתנגדויות":   "#f59e0b",
  "החלטה להפקיד":       "#f59e0b",
  "בבדיקה תכנונית":     "#6366f1",
  "החלטה בתכנית":       "#6366f1",
};

function formatStackDate(iso: string | null, locale: string): string {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return new Date(ts).toLocaleDateString(locale, { year: "numeric", month: "short" });
}

const MotionBox = motion.create(Box);

export default function PlanningDrawer({
  open,
  onClose,
  onBack,
  canGoBack = false,
  parcel,
  drawerLoading = false,
  planInsights = null,
  versionInfo = null,
  isMobile = false,
  mode = "plan",
  aggregatedData = null,
  aggregatedLoading = false,
  onAggregatedPlanFocus,
  stackHintCount = 0,
  onStackHintClick,
  stackPlans = [],
  onStackPlanSelect,
  onStackAggregateRequest: _onStackAggregateRequest,
  enrichState = null,
  onCompareStart,
  onCompareCancel,
  compareState,
  onComparePlansSelected,
  onCompareWizardStepChange,
  onCompareLoadPlanGeoJson,
  onCompareCellToggle,
  onCompareCellSelectAll,
  onCompareCellClear,
  onCompareCalculate,
  onCompareHoverCell,
  onStackHoverPlan,
  selectedMiniCellId,
  onMiniCellSelect,
  onMiniCellHover,
  onZoomToMiniCell,
  requestedTab,
  onRequestedTabConsumed,
  savedPlanNumbers = new Set(),
  onToggleSavedPlan,
  onHighlightViewerOpenChange,
}: PlanningDrawerProps) {
  const { t, locale } = useTranslation();
  const muiTheme = useTheme();
  const isRtl = muiTheme.direction === "rtl";
  const [activeTab, setActiveTab] = useState(0);
  const [insightsView, setInsightsView] = useState<"plan" | "cell">("plan");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [localPdf, setLocalPdf] = useState<string | null>(null);
  const [sketchPdfPath, setSketchPdfPath] = useState<string | null>(null);
  const [sketchZipPath, setSketchZipPath] = useState<string | null>(null);
  const [sketchOpen, setSketchOpen] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [highlightViewer, setHighlightViewer] = useState<{ open: boolean; page: number; text: string }>({ open: false, page: 1, text: "" });
  const [userTemplates, setUserTemplates] = useState<{ id: string; name: string; isDefault: boolean }[]>([]);

  useEffect(() => {
    if (requestedTab != null) {
      setActiveTab(requestedTab);
      onRequestedTabConsumed?.();
    }
  }, [requestedTab, onRequestedTabConsumed]);

  const { fetchCachedSourceRefs, getSourceRefs, getJobStatus, setTriggerablePlan } = useSourceRefs();
  const { dismissNotification } = useNotifications();

  const sourceRefsStatus = getJobStatus(parcel?.pl_number || "");
  const sourceRefs = getSourceRefs(parcel?.pl_number || "");

  useEffect(() => {
    const pn = parcel?.pl_number;
    if (pn && planInsights) {
      fetchCachedSourceRefs(pn);
    }
  }, [parcel?.pl_number, planInsights, fetchCachedSourceRefs]);

  useEffect(() => {
    if (activeTab === 2 && localPdf && parcel?.pl_number && sourceRefsStatus !== "ready" && sourceRefsStatus !== "loading") {
      setTriggerablePlan(parcel.pl_number);
    } else {
      setTriggerablePlan(null);
    }
  }, [activeTab, localPdf, parcel?.pl_number, sourceRefsStatus, setTriggerablePlan]);

  const handleSourceRefClick = useCallback((ref: SourceRef) => {
    setHighlightViewer({ open: true, page: ref.page, text: ref.quote });
    onHighlightViewerOpenChange?.(true);
    if (parcel?.pl_number) {
      dismissNotification(`source-refs-${parcel.pl_number}`);
    }
  }, [parcel?.pl_number, dismissNotification, onHighlightViewerOpenChange]);

  type TabaDoc = { path: string; info: string | null; codeMismach: number | null };
  type TabaRecord = {
    planNumber: string | null;
    planId: number | null;
    cityText: string | null;
    mahut: string | null;
    status: string | null;
    statusDate: string | null;
    documents: {
      takanon: TabaDoc | null;
      mmg: TabaDoc | null;
      map: TabaDoc | null;
      tasritim: TabaDoc[];
      nispachim: TabaDoc[];
    };
  };
  const [tabaRecord, setTabaRecord] = useState<TabaRecord | null>(null);
  const [tabaLoading, setTabaLoading] = useState(false);
  const [tabaError, setTabaError] = useState<"none" | "notFound" | "upstream">("none");

  const selectedCell: CellProfile | null = useMemo(() => {
    if (!planInsights?.cells || !parcel) return null;
    const cellNum = parcel.num ?? parcel.NUM_MIGRASH ?? parcel.T_SHETACH ?? parcel.NUM_TA ?? parcel.cell_number;
    if (!cellNum) return null;
    return planInsights.cells.find((c) => String(c.cell_number) === String(cellNum)) ?? null;
  }, [planInsights, parcel]);

  const na = t("drawer.na");

  // Load user templates once
  useEffect(() => {
    apiFetch("/api/user/templates")
      .then((r) => r.ok ? r.json() : [])
      .then(setUserTemplates)
      .catch(() => {});
  }, []);

  // Excel export handler
  const [exporting, setExporting] = useState(false);
  const handleExportExcel = useCallback(async (templateId?: string) => {
    if (!parcel || !planInsights) return;

    const planNumber = parcel.pl_number || parcel.PL_NUMBER || parcel.plan_number;
    if (!planNumber) return;

    setExporting(true);
    try {
      const url = `/api/export-plan/${encodeURIComponent(planNumber)}/excel${templateId ? `?templateId=${encodeURIComponent(templateId)}` : ''}`;
      const response = await apiFetch(url);
      if (!response.ok) throw new Error(`Export failed: ${response.statusText}`);

      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `topotel-${planNumber}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      console.error('[PlanningDrawer] Excel export error:', err);
    } finally {
      setExporting(false);
    }
  }, [parcel, planInsights]);

  const prevParcelRef = useRef(parcel);
  useEffect(() => {
    const parcelChanged = parcel !== prevParcelRef.current;
    prevParcelRef.current = parcel;

    if (parcel?.is_plan_boundary === false) {
      setInsightsView(selectedCell ? "cell" : "plan");
      if (planInsights && parcelChanged) setActiveTab(2);
    } else if (selectedCell && planInsights) {
      setInsightsView("cell");
      if (parcelChanged) setActiveTab(2);
    } else {
      setInsightsView("plan");
    }
  }, [selectedCell, planInsights, parcel]);

  const isPreMavat   = !!parcel?.is_pre_mavat;
  const tabaPlanData = parcel?._taba_plan_data as any | null;
  const tabaSearchId = parcel?.taba_search_id as number | null;

  type TabaPlot = { numPlot: string; designation: string; groupDesignation: number; dunamArea: number; mrResidence: number; units: number; mrNotResidence: number };
  const [tabaPlots, setTabaPlots] = useState<TabaPlot[]>([]);
  const [tabaPlotsLoading, setTabaPlotsLoading] = useState(false);

  useEffect(() => {
    if (!isPreMavat || !tabaSearchId) { setTabaPlots([]); return; }
    let cancelled = false;
    setTabaPlotsLoading(true);
    apiFetch(`/api/tabasearch/plan-plots/${tabaSearchId}`)
      .then((r) => r.ok ? r.json() : [])
      .then((data) => { if (!cancelled) setTabaPlots(Array.isArray(data) ? data : []); })
      .catch(() => { if (!cancelled) setTabaPlots([]); })
      .finally(() => { if (!cancelled) setTabaPlotsLoading(false); });
    return () => { cancelled = true; };
  }, [isPreMavat, tabaSearchId]);

  const planNumber   = parcel?.pl_number || parcel?.planId || na;
  const planName     = parcel?.pl_name || `${t("drawer.plan")} ${planNumber}`;
  const status       = parcel?.internet_short_status || parcel?.station_desc || na;
  const rawStatusDate = parcel?.status_date || parcel?.last_update_date || parcel?.depositing_date || parcel?.open_date;
  const statusDate   = rawStatusDate ? new Date(rawStatusDate).toLocaleDateString(locale) : na;
  const landUse      = parcel?.pl_landuse_string || parcel?.designation || na;
  const county       = parcel?.plan_county_name || na;
  const municipality = parcel?.jurstiction_area_name || parcel?.ja_concat || parcel?.plan_area_name || parcel?.municipality_name || na;
  const district     = parcel?.district_name || na;
  const entityType   = parcel?.entity_subtype_desc || na;
  const areaDunam    = parcel?.pl_area_dunam;
  const planType     = parcel?.plan_type || parcel?.entity_subtype_desc;
  const housingUnits = parcel?.quantity_delta_120;
  const objectives   = parcel?.pl_objectives;
  const hasPreMavatPlots = isPreMavat && (tabaPlots.length > 0 || tabaPlotsLoading);
  const hasTabs     = !!localPdf || !!planInsights || !!enrichState || hasPreMavatPlots;

  useEffect(() => {
    if (planNumber === na) {
      setLocalPdf(null);
      setSketchPdfPath(null);
      setSketchZipPath(null);
      return;
    }
    apiFetch(`/api/plan-files/${encodeURIComponent(planNumber)}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        const instructionsGcsPath = data?.files?.instructions ?? null;
        const sketchGcsPath = data?.files?.sketch ?? data?.files?.sketches ?? null;
        const sketchZipGcsPath = data?.files?.sketches_zip ?? data?.files?.sketch_zip ?? null;
        setLocalPdf(instructionsGcsPath ? `/plans/${instructionsGcsPath}` : null);
        setSketchPdfPath(sketchGcsPath ? `/plans/${sketchGcsPath}` : null);
        setSketchZipPath(sketchZipGcsPath ? `/plans/${sketchZipGcsPath}` : null);
      })
      .catch(() => {
        setLocalPdf(null);
        setSketchPdfPath(null);
        setSketchZipPath(null);
      });
  }, [planNumber, na]);

  useEffect(() => {
    if (!hasTabs) setActiveTab(0);
  }, [hasTabs]);

  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0);
  }, [activeTab]);

  useEffect(() => {
    if (!open || planNumber === na || !planNumber) {
      setTabaRecord(null);
      setTabaError("none");
      setTabaLoading(false);
      return;
    }
    let cancelled = false;
    setTabaLoading(true);
    setTabaError("none");
    setTabaRecord(null);
    apiFetch(`/api/tabasearch/plan/${encodeURIComponent(planNumber)}`)
      .then(async (r) => {
        if (cancelled) return;
        if (r.status === 404) {
          setTabaError("notFound");
          return;
        }
        if (!r.ok) {
          setTabaError("upstream");
          return;
        }
        const data = (await r.json()) as TabaRecord;
        if (!cancelled) setTabaRecord(data);
      })
      .catch(() => {
        if (!cancelled) setTabaError("upstream");
      })
      .finally(() => {
        if (!cancelled) setTabaLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, planNumber, na]);

  const tabaFileHref = useCallback((path: string | null | undefined) => {
    if (!path) return null;
    if (/^https?:\/\//i.test(path)) return path;
    return `/api/tabasearch/file?path=${encodeURIComponent(path)}`;
  }, []);

  const hasTabaDocs =
    !!tabaRecord &&
    Boolean(
      tabaRecord.documents?.takanon ||
        tabaRecord.documents?.mmg ||
        tabaRecord.documents?.map ||
        tabaRecord.documents?.tasritim?.length ||
        tabaRecord.documents?.nispachim?.length,
    );

  const enrichLoading = enrichState?.isLoading ?? false;
  const enrichCount = enrichState?.completedCount ?? 0;
  const showEnrichBadge = enrichLoading || enrichCount > 0;

  const exploreBadge = showEnrichBadge ? (
    <motion.div
      animate={{
        width: enrichLoading ? 40 : 18,
        backgroundColor: enrichLoading ? "rgba(59,130,246,0.25)" : "rgba(59,130,246,0.15)",
      }}
      transition={{ duration: 0.4, ease: [0.25, 0.1, 0.25, 1] }}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        height: 18,
        borderRadius: 9,
        marginInlineStart: 4,
        direction: "ltr",
        overflow: "hidden",
      }}
    >
      <AnimatePresence>
        {enrichLoading && (
          <motion.div
            initial={{ opacity: 0, width: 0 }}
            animate={{ opacity: 1, width: 12 }}
            exit={{ opacity: 0, width: 0 }}
            transition={{ duration: 0.3 }}
            style={{ display: "flex", alignItems: "center", flexShrink: 0 }}
          >
            <CircularProgress size={12} thickness={5} sx={{ color: "#3B82F6" }} />
          </motion.div>
        )}
      </AnimatePresence>
      <motion.span
        key={enrichCount}
        initial={{ y: -8, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 500, damping: 25 }}
        style={{ fontSize: "0.65rem", fontWeight: 800, color: "#3B82F6", lineHeight: 1, flexShrink: 0 }}
      >
        {enrichCount}
      </motion.span>
    </motion.div>
  ) : null;

  const exploreLabel = (
    <Box sx={{ display: "inline-flex", alignItems: "center" }}>
      {t("explore.tab")}
      {exploreBadge}
    </Box>
  );

  const drawerTabOptions = useMemo(() => [
    { value: "0", label: t("drawer.details"), icon: <InfoOutlinedIcon sx={{ fontSize: 14 }} /> },
    { value: "1", label: t("drawer.planDocument"), disabled: !localPdf, icon: <DescriptionOutlinedIcon sx={{ fontSize: 14 }} /> },
    { value: "2", label: isPreMavat ? t("drawer.plotDesignations") : t("drawer.aiAnalysis"), disabled: isPreMavat ? !hasPreMavatPlots : !planInsights, icon: <AutoAwesomeIcon sx={{ fontSize: 14 }} /> },
    { value: "3", label: exploreLabel, icon: <TravelExploreIcon sx={{ fontSize: 14 }} /> },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [t, localPdf, planInsights, enrichLoading, enrichCount, isPreMavat, hasPreMavatPlots]);

  const SHEET_MIN_H = Math.round(window.innerHeight * 0.3);
  const SHEET_MAX_H = Math.round(window.innerHeight * 0.85);
  const SHEET_DEFAULT_H = Math.round(window.innerHeight * 0.4);

  const [sheetHeight, setSheetHeight] = useState(SHEET_DEFAULT_H);
  const dragStartRef = useRef<{ y: number; h: number } | null>(null);

  useEffect(() => {
    if (open && isMobile) setSheetHeight(SHEET_DEFAULT_H);
  }, [open, isMobile, SHEET_DEFAULT_H]);

  const onDragStart = useCallback((clientY: number) => {
    dragStartRef.current = { y: clientY, h: sheetHeight };
  }, [sheetHeight]);

  const onDragMove = useCallback((clientY: number) => {
    if (!dragStartRef.current) return;
    const delta = dragStartRef.current.y - clientY;
    const next = Math.max(SHEET_MIN_H, Math.min(SHEET_MAX_H, dragStartRef.current.h + delta));
    setSheetHeight(next);
  }, [SHEET_MIN_H, SHEET_MAX_H]);

  const onDragEnd = useCallback(() => {
    dragStartRef.current = null;
  }, []);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    onDragStart(e.touches[0].clientY);
  }, [onDragStart]);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    onDragMove(e.touches[0].clientY);
  }, [onDragMove]);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    onDragStart(e.clientY);
    const move = (ev: MouseEvent) => onDragMove(ev.clientY);
    const up = () => { onDragEnd(); window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }, [onDragStart, onDragMove, onDragEnd]);

  const dragHandle = (
    <Box
      sx={{ display: "flex", justifyContent: "center", pt: 1.5, pb: 1, cursor: "grab", touchAction: "none" }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={onDragEnd}
      onMouseDown={handleMouseDown}
    >
      <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "rgba(255,255,255,0.3)" }} />
    </Box>
  );

  const aggregatedContent = (
    <>
      {isMobile && dragHandle}
      <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
        <Box sx={{ p: 2, pb: 1, display: "flex", alignItems: "center", gap: 1 }}>
          {canGoBack && (
            <Tooltip title={t("drawer.back")}>
              <IconButton onClick={onBack} size="small" sx={{ borderRadius: `${radius.sm}px` }}>
                {isRtl ? <ArrowForwardIcon /> : <ArrowBackIcon />}
              </IconButton>
            </Tooltip>
          )}
          <LayersIcon color="primary" fontSize="small" />
          <Typography variant="h6" color="primary" sx={{ fontSize: "1.05rem", fontWeight: 700, flex: 1, textAlign: "start" }}>
            {t("agg.title")}
          </Typography>
          <IconButton onClick={onClose} size="small" aria-label={t("db.close")} sx={{ borderRadius: `${radius.sm}px` }}>
            <CloseIcon />
          </IconButton>
        </Box>
        <Divider sx={{ opacity: 0.3 }} />
        <Box sx={{ flex: 1, overflow: "auto", p: 2, direction: isRtl ? "rtl" : "ltr" }}>
          {aggregatedLoading && (
            <Box sx={{ display: "flex", justifyContent: "center", alignItems: "center", py: 6 }}>
              <CircularProgress size={32} />
            </Box>
          )}
          {!aggregatedLoading && aggregatedData && (
            <AggregatedInsightsPanel data={aggregatedData} onPlanFocus={onAggregatedPlanFocus} />
          )}
          {!aggregatedLoading && !aggregatedData && (
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 4 }}>
              {t("stack.empty")}
            </Typography>
          )}
        </Box>
      </Box>
    </>
  );

  const stackContent = (
    <>
      {isMobile && dragHandle}
      <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
        {/* Header */}
        <Box sx={{ p: 2, pb: 1, display: "flex", alignItems: "center", gap: 1 }}>
          {canGoBack && (
            <Tooltip title={t("drawer.back")}>
              <IconButton onClick={onBack} size="small" sx={{ borderRadius: `${radius.sm}px` }}>
                {isRtl ? <ArrowForwardIcon /> : <ArrowBackIcon />}
              </IconButton>
            </Tooltip>
          )}
          <LayersIcon color="primary" fontSize="small" />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
              {t("stack.title")}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {stackPlans.length} {t("stack.plansCount")}
            </Typography>
          </Box>
          <IconButton size="small" onClick={onClose} aria-label={t("db.close")} sx={{ borderRadius: `${radius.sm}px` }}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Box>

        {/* Timeline strip */}
        {stackPlans.length > 0 && (
          <Box sx={{ px: 2, pb: 1 }}>
            <Typography variant="caption" color="text.secondary" sx={{ mb: 0.5, display: "block" }}>
              {t("stack.timeline")}
            </Typography>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, direction: "ltr", overflow: "hidden" }}>
              {[...stackPlans].reverse().map((p, i) => (
                <Tooltip
                  key={p.pl_number}
                  title={`${p.pl_number} · ${p.station_desc ?? ""} · ${formatStackDate(p.approval_date, locale)}`}
                >
                  <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                    <Box
                      sx={{
                        width: 9,
                        height: 9,
                        borderRadius: "50%",
                        bgcolor: STATUS_COLOR_HEX[p.station_desc ?? ""] ?? "#94a3b8",
                        border: "1px solid rgba(0,0,0,0.1)",
                      }}
                    />
                    {i < stackPlans.length - 1 && (
                      <Box sx={{ flex: 1, height: 2, bgcolor: "divider", minWidth: 8 }} />
                    )}
                  </Box>
                </Tooltip>
              ))}
            </Box>
          </Box>
        )}

        <Divider sx={{ opacity: 0.3 }} />

        {/* Scrollable plan list */}
        <Box sx={{ flex: 1, overflow: "auto", py: 0.5, direction: isRtl ? "rtl" : "ltr" }}>
          {stackPlans.length === 0 && (
            <Box sx={{ p: 2, textAlign: "center" }}>
              <Typography variant="body2" color="text.secondary">
                {t("stack.empty")}
              </Typography>
            </Box>
          )}
          {stackPlans.map((p) => (
            <Box
              key={p.pl_number}
              onClick={() => onStackPlanSelect?.(p.pl_number)}
              onMouseEnter={() => onStackHoverPlan?.(p.pl_number)}
              onMouseLeave={() => onStackHoverPlan?.(null)}
              sx={{
                px: 2,
                py: 1.25,
                cursor: "pointer",
                borderBottom: 1,
                borderColor: "divider",
                "&:hover": { bgcolor: "action.hover" },
                "&:last-child": { borderBottom: 0 },
                transition: "background-color 0.15s",
              }}
            >
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.25 }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {p.pl_number}
                </Typography>
                {p.station_desc && (
                  <Chip
                    size="small"
                    label={p.station_desc}
                    sx={{
                      height: 18,
                      fontSize: "0.65rem",
                      bgcolor: STATUS_COLOR_HEX[p.station_desc] ?? undefined,
                      color: STATUS_COLOR_HEX[p.station_desc] ? "white" : undefined,
                    }}
                  />
                )}
                <Box sx={{ flex: 1 }} />
                <Typography variant="caption" color="text.secondary">
                  {formatStackDate(p.approval_date, locale)}
                </Typography>
              </Box>
              {p.pl_name && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                >
                  {p.pl_name}
                </Typography>
              )}
            </Box>
          ))}
        </Box>

        {/* Compare button */}
        {stackPlans.length >= 2 && (
          <Box sx={{ p: 2, borderTop: 1, borderColor: "divider" }}>
            <Button
              variant="contained"
              fullWidth
              startIcon={<CompareIcon />}
              onClick={onCompareStart}
              sx={{ borderRadius: `${radius.md}px`, textTransform: "none", fontWeight: 700, gap: 1, justifyContent: "center" }}
            >
              {t("stack.compareBtn")}
            </Button>
          </Box>
        )}
      </Box>
    </>
  );

  const compareContent = compareState ? (
    <>
      {isMobile && dragHandle}
      <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
        {compareState.stage === "pick-plans" && (
          <ComparePickPlans
            plans={stackPlans}
            selectedPlans={compareState.selectedPlans}
            onPlansSelected={onComparePlansSelected}
            onCancel={onCompareCancel}
            locale={locale}
            onHoverPlan={onStackHoverPlan}
            onBack={onBack}
            canGoBack={canGoBack}
          />
        )}
        {compareState.stage === "pick-cells" && (
          <CompareWizard
            compareState={compareState}
            onStepChange={onCompareWizardStepChange}
            onLoadPlanGeoJson={onCompareLoadPlanGeoJson}
            onCellToggle={onCompareCellToggle}
            onCellSelectAll={onCompareCellSelectAll}
            onCellClear={onCompareCellClear}
            onCalculate={onCompareCalculate}
            onCancel={onCompareCancel}
            onHoverCell={onCompareHoverCell}
            onBack={onBack}
            canGoBack={canGoBack}
          />
        )}
        {compareState.stage === "computing" && (
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", py: 8, gap: 2 }}>
            <CircularProgress size={36} />
            <Typography variant="body2" color="text.secondary">{t("compare.computing")}</Typography>
          </Box>
        )}
        {compareState.stage === "result" && compareState.miniCells && (
          <CompareResultView
            miniCells={compareState.miniCells}
            contributingPlans={compareState.selectedPlans}
            planInsights={compareState.planInsights}
            aiSummary={compareState.aiSummary}
            aiSummaryLoading={compareState.aiSummaryLoading}
            onClose={onClose}
            onNewComparison={onCompareCancel}
            selectedMiniCellId={selectedMiniCellId ?? null}
            onMiniCellSelect={onMiniCellSelect}
            onMiniCellHover={onMiniCellHover}
            onZoomToMiniCell={onZoomToMiniCell}
            onBack={onBack}
            canGoBack={canGoBack}
          />
        )}
      </Box>
    </>
  ) : null;

  const drawerContent = mode === "compare" ? compareContent : mode === "stack" ? stackContent : mode === "aggregated" ? aggregatedContent : (
    <>
      {isMobile && dragHandle}

      {drawerLoading ? (
        <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
          <Box sx={{ p: 2, pb: 1, display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 1 }}>
            {canGoBack && (
              <Tooltip title={t("drawer.back")}>
                <IconButton onClick={onBack} size="small" sx={{ flexShrink: 0, mt: -0.5, borderRadius: `${radius.sm}px` }}>
                  {isRtl ? <ArrowForwardIcon /> : <ArrowBackIcon />}
                </IconButton>
              </Tooltip>
            )}
            <Box sx={{ flex: 1, minWidth: 0 }}>
              {parcel?.pl_number ? (
                <>
                  <Typography variant="h6" color="primary" sx={{ fontSize: "1.1rem", fontWeight: 700, textAlign: "start" }}>
                    {t("drawer.plan")} {parcel.pl_number}
                  </Typography>
                  {parcel.pl_name && (
                    <Typography variant="body2" color="text.secondary">{parcel.pl_name}</Typography>
                  )}
                </>
              ) : (
                <Box sx={{ height: 24, width: 160, borderRadius: 1, bgcolor: "action.hover" }} />
              )}
            </Box>
            <IconButton onClick={onClose} size="small" sx={{ flexShrink: 0, mt: -0.5, borderRadius: `${radius.sm}px` }} aria-label={t("db.close")}>
              <CloseIcon />
            </IconButton>
          </Box>
          <Divider sx={{ opacity: 0.3 }} />
          <Box sx={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2 }}>
            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.3, ease: "easeOut" }}
            >
              <CircularProgress size={40} thickness={4} sx={{ color: "primary.main" }} />
            </motion.div>
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: 0.15 }}
            >
              <Typography variant="body2" color="text.secondary">
                {t("drawer.loadingPlan")}
              </Typography>
            </motion.div>
          </Box>
        </Box>
      ) : !parcel ? (
        <Box sx={{ px: 2, pb: 1, display: "flex", justifyContent: "flex-end" }}>
          <IconButton onClick={onClose} size="small" sx={{ flexShrink: 0, borderRadius: `${radius.sm}px` }} aria-label={t("db.close")}>
            <CloseIcon />
          </IconButton>
        </Box>
      ) : (
        <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>

          <PlanVersionBanner version={versionInfo} />

          {/* Header */}
          <Box sx={{ p: 2, pb: 1 }}>
            <Box
              sx={{
                display: "flex",
                alignItems: "flex-start",
                justifyContent: "space-between",
                gap: 1,
                mb: 0.5,
              }}
            >
              {canGoBack && (
                <Tooltip title={t("drawer.back")}>
                  <IconButton onClick={onBack} size="small" sx={{ flexShrink: 0, mt: -0.5, borderRadius: `${radius.sm}px` }}>
                    {isRtl ? <ArrowForwardIcon /> : <ArrowBackIcon />}
                  </IconButton>
                </Tooltip>
              )}
              <Typography
                variant="h6"
                color="primary"
                sx={{ fontSize: "1.1rem", fontWeight: 700, flex: 1, minWidth: 0, textAlign: "start" }}
              >
                {t("drawer.plan")} {planNumber}
              </Typography>
              {/* Bookmark toggle */}
              {planNumber && onToggleSavedPlan && (
                <Tooltip title={savedPlanNumbers.has(planNumber) ? t("bookmark.unsave") : t("bookmark.save")}>
                  <IconButton
                    onClick={() => onToggleSavedPlan(planNumber, planName, parcel?.LOCALITY_NAME || "")}
                    size="small"
                    sx={{ flexShrink: 0, mt: -0.5, borderRadius: `${radius.sm}px` }}
                  >
                    {savedPlanNumbers.has(planNumber) ? (
                      <BookmarkIcon sx={{ color: "primary.main" }} />
                    ) : (
                      <BookmarkBorderIcon />
                    )}
                  </IconButton>
                </Tooltip>
              )}

              {/* Excel export (uses default template directly) */}
              <Tooltip title={!planInsights ? t("drawer.excelExportDisabled") : t("drawer.excelExport")}>
                <span>
                  <IconButton
                    onClick={() => {
                      const defaultTmpl = userTemplates.find((t) => t.isDefault);
                      handleExportExcel(defaultTmpl?.id);
                    }}
                    disabled={!planInsights || exporting}
                    size="small"
                    sx={{ flexShrink: 0, mt: -0.5, borderRadius: `${radius.sm}px` }}
                    aria-label={t("drawer.excelExport")}
                  >
                    {exporting ? <CircularProgress size={20} /> : <DownloadIcon />}
                  </IconButton>
                </span>
              </Tooltip>

              <IconButton onClick={onClose} size="small" sx={{ flexShrink: 0, mt: -0.5, borderRadius: `${radius.sm}px` }} aria-label={t("db.close")}>
                <CloseIcon />
              </IconButton>
            </Box>
            <Typography variant="body2" color="text.secondary">
              {planName}
            </Typography>
            {(status !== na || stackHintCount >= 2) && (
              <Box sx={{ mt: 1, display: "flex", gap: 1, flexWrap: "wrap" }}>
                {status !== na && (
                  <Chip label={status} color={STATUS_COLOR[status] ?? "default"} size="small" />
                )}
                {planType && <Chip label={planType} variant="outlined" size="small" />}
                {stackHintCount >= 2 && (
                  <Chip
                    label={
                      <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
                        <LayersIcon sx={{ fontSize: 14 }} />
                        {`${stackHintCount} ${t("stack.morePlansChip")}`}
                      </Box>
                    }
                    size="small"
                    color="primary"
                    variant="outlined"
                    onClick={onStackHintClick}
                    clickable={Boolean(onStackHintClick)}
                  />
                )}
              </Box>
            )}
          </Box>

          {hasTabs && (
            <Box sx={{ px: 1, py: 0.75, borderBottom: 1, borderColor: "divider" }}>
              <SegmentedControl
                value={String(activeTab) as "0" | "1" | "2" | "3"}
                onChange={(v) => setActiveTab(Number(v))}
                options={drawerTabOptions}
                variant="light"
                size="md"
                fullWidth
              />
            </Box>
          )}

          <Box ref={scrollRef} sx={{ flexGrow: 1, overflow: "auto", p: (!hasTabs || activeTab === 0 || activeTab === 2 || activeTab === 3) ? 2 : 0, direction: isRtl ? "rtl" : "ltr" }}>

            {(!hasTabs || activeTab === 0) && (
              <>
                <List disablePadding>
                  {(isPreMavat ? ([
                    [t("drawer.status"),         status],
                    [t("drawer.landUse"),         landUse],
                    [t("drawer.entityType"),      planType],
                    [t("drawer.planCommittee"),   tabaPlanData?.generalInfo?.planningCommitte],
                    [t("drawer.planCategory"),    tabaPlanData?.generalInfo?.category],
                    [t("drawer.municipality"),    municipality],
                    [t("drawer.area"),            areaDunam ? `${areaDunam.toLocaleString(locale, { maximumFractionDigits: 1 })} ${t("drawer.dunams")}` : null],
                  ] as [string, string | null | undefined][]) : ([
                    [t("drawer.status"),       status],
                    [t("drawer.statusDate"),   statusDate],
                    [t("drawer.landUse"),      landUse],
                    [t("drawer.entityType"),   entityType],
                    [t("drawer.district"),     district],
                    [t("drawer.county"),       county],
                    [t("drawer.municipality"), municipality],
                    [t("drawer.area"),         areaDunam ? `${areaDunam} ${t("drawer.dunams")}` : na],
                    [t("drawer.housingUnits"), housingUnits != null && housingUnits > 0 ? housingUnits.toLocaleString(locale) : na],
                  ] as [string, string | null | undefined][])
                  ).filter(([, value]) => value != null && value !== na && String(value).trim() !== "")
                  .map(([label, value]) => (
                    <Box key={label}>
                      <ListItem sx={{ px: 0, textAlign: "start" }}>
                        <ListItemText
                          primary={<Typography variant="caption" color="text.secondary">{label}</Typography>}
                          secondary={<Typography variant="body2">{value}</Typography>}
                          sx={{ direction: isRtl ? "rtl" : "ltr" }}
                        />
                      </ListItem>
                      <Divider component="li" sx={{ opacity: 0.4 }} />
                    </Box>
                  ))}
                </List>

                {objectives && (
                  <Box sx={{ mt: 2 }}>
                    <Typography variant="caption" color="text.secondary">{t("drawer.objectives")}</Typography>
                    <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: "pre-line", lineHeight: 1.6 }}>
                      {objectives.replace(/\s*\^\s*/g, "\n").trim()}
                    </Typography>
                  </Box>
                )}

                {/* ── Areas breakdown (pre-Mavat plans) ── */}
                {isPreMavat && tabaPlanData?.areas?.length > 0 && (
                  <Box sx={{ mt: 2 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                      {t("drawer.landUseBreakdown")}
                    </Typography>
                    <Divider sx={{ my: 0.75, opacity: 0.4 }} />
                    <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
                      {tabaPlanData.areas.map((a: any, i: number) => (
                        <Box key={i} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                          <Box sx={{
                            width: 8, height: 8, borderRadius: "50%", flexShrink: 0,
                            bgcolor: ["#3b82f6","#10b981","#f59e0b","#ef4444","#8b5cf6","#ec4899","#06b6d4","#84cc16","#f97316"][i % 9],
                          }} />
                          <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                            {a.designation}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
                            {a.dunamArea?.toLocaleString(locale, { maximumFractionDigits: 1 })} {t("drawer.dunams")}
                          </Typography>
                          {a.percentageOfPlan != null && (
                            <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0, minWidth: 40, textAlign: "end" }}>
                              {a.percentageOfPlan.toFixed(1)}%
                            </Typography>
                          )}
                        </Box>
                      ))}
                    </Box>
                  </Box>
                )}

                {/* ── Status timeline (pre-Mavat plans) ── */}
                {isPreMavat && tabaPlanData?.statuses?.length > 0 && (
                  <Box sx={{ mt: 2 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                      {t("drawer.statusTimeline")}
                    </Typography>
                    <Divider sx={{ my: 0.75, opacity: 0.4 }} />
                    <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
                      {tabaPlanData.statuses.map((s: any, i: number) => (
                        <Box key={i} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                          <Box sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: "primary.main", flexShrink: 0 }} />
                          <Typography variant="body2" sx={{ flex: 1 }}>{s.statusDesc}</Typography>
                          <Typography variant="caption" color="text.secondary">{s.statusDate}</Typography>
                        </Box>
                      ))}
                    </Box>
                  </Box>
                )}

                <Box sx={{ mt: 3, display: "flex", flexDirection: "column", gap: 1.5 }}>
                  {planNumber !== na && !isPreMavat && (
                    <Button variant="contained" startIcon={<OpenInNewIcon />}
                      href={parcel?.pl_url || `https://mavat.iplan.gov.il/SV4/1/${planNumber}`}
                      target="_blank" rel="noopener noreferrer" fullWidth color="secondary"
                      sx={{ gap: 1, borderRadius: `${radius.md}px` }}>
                      {t("drawer.openMavat")}
                    </Button>
                  )}
                  {isPreMavat && tabaPlanData?.location?.pathMap && (
                    <Button variant="contained" startIcon={<OpenInNewIcon />}
                      href={tabaPlanData.location.pathMap}
                      target="_blank" rel="noopener noreferrer" fullWidth color="secondary"
                      sx={{ gap: 1, borderRadius: `${radius.md}px` }}>
                      {t("drawer.openGovmap")}
                    </Button>
                  )}
                </Box>

                {planNumber !== na && (tabaLoading || hasTabaDocs || tabaError !== "none") && (
                  <Box sx={{ mt: 3 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                      {t("drawer.scannedDocs")}
                    </Typography>
                    <Divider sx={{ my: 0.75, opacity: 0.4 }} />
                    {tabaLoading && (
                      <Typography variant="body2" color="text.secondary">
                        {t("drawer.scannedDocs.loading")}
                      </Typography>
                    )}
                    {!tabaLoading && tabaError !== "none" && (
                      <Typography variant="body2" color="text.secondary">
                        {t("drawer.scannedDocs.empty")}
                      </Typography>
                    )}
                    {!tabaLoading && hasTabaDocs && tabaRecord && (
                      <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5, "& .MuiButton-startIcon": { mx: 0.5 } }}>
                        {tabaRecord.documents.takanon && (
                          <Button
                            size="small"
                            startIcon={<OpenInNewIcon />}
                            href={tabaFileHref(tabaRecord.documents.takanon.path)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            sx={{ justifyContent: "flex-start", textTransform: "none" }}
                          >
                            {t("drawer.scannedDocs.takanon")}
                          </Button>
                        )}
                        {tabaRecord.documents.tasritim?.map((d, i) => (
                          <Button
                            key={`tasritim-${i}`}
                            size="small"
                            startIcon={<OpenInNewIcon />}
                            href={tabaFileHref(d.path)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            sx={{ justifyContent: "flex-start", textTransform: "none" }}
                          >
                            {`${t("drawer.scannedDocs.tasritim")}${d.info ? ` — ${d.info}` : ""}`}
                          </Button>
                        ))}
                        {tabaRecord.documents.nispachim?.map((d, i) => (
                          <Button
                            key={`nispach-${i}`}
                            size="small"
                            startIcon={<OpenInNewIcon />}
                            href={tabaFileHref(d.path)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            sx={{ justifyContent: "flex-start", textTransform: "none" }}
                          >
                            {`${t("drawer.scannedDocs.nispachim")}${d.info ? ` — ${d.info}` : ""}`}
                          </Button>
                        ))}
                        {tabaRecord.documents.mmg && (
                          <Button
                            size="small"
                            startIcon={<DownloadIcon />}
                            href={tabaFileHref(tabaRecord.documents.mmg.path)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            sx={{ justifyContent: "flex-start", textTransform: "none" }}
                          >
                            {t("drawer.scannedDocs.mmg")}
                          </Button>
                        )}
                        {tabaRecord.documents.map && (
                          <Button
                            size="small"
                            startIcon={<MapIcon />}
                            href={tabaFileHref(tabaRecord.documents.map.path)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            sx={{ justifyContent: "flex-start", textTransform: "none" }}
                          >
                            {t("drawer.scannedDocs.map")}
                          </Button>
                        )}
                      </Box>
                    )}
                  </Box>
                )}

                <Typography variant="caption" color="text.secondary"
                  sx={{ display: "block", mt: 4, textAlign: "center" }}>
                  {isPreMavat ? t("drawer.preMavatSource") : t("drawer.dataSource")}
                </Typography>
              </>
            )}

            {hasTabs && activeTab === 1 && (
              <Box sx={{ width: "100%", height: "100%", display: "flex", flexDirection: "column" }}>
                <Box sx={{ flex: 1, minHeight: 0 }}>
                  <iframe
                    src={`${localPdf}#toolbar=0&navpanes=0&scrollbar=0`}
                    title={t("drawer.planDocument")}
                    width="100%"
                    height="100%"
                    style={{ border: "none", borderRadius: radius.md }}
                  />
                </Box>
                <Box sx={{ display: "flex", justifyContent: "center", gap: 1, px: 1, py: 1, borderTop: 1, borderColor: "divider", "& .MuiButton-startIcon": { mx: 0.5 } }}>
                  <Button
                    size="small"
                    startIcon={<DownloadIcon />}
                    component="a"
                    href={localPdf!}
                    download={`${planNumber}.pdf`}
                    sx={{ textTransform: "none" }}
                  >
                    {t("drawer.downloadPdf")}
                  </Button>
                  <Button
                    size="small"
                    startIcon={<OpenInFullIcon />}
                    onClick={() => setInstructionsOpen(true)}
                    sx={{ textTransform: "none" }}
                  >
                    {t("drawer.fullscreen")}
                  </Button>
                  {sketchPdfPath ? (
                    <Button
                      size="small"
                      startIcon={<MapIcon />}
                      onClick={() => setSketchOpen(true)}
                      sx={{ textTransform: "none" }}
                    >
                      {t("drawer.viewSketch")}
                    </Button>
                  ) : sketchZipPath ? (
                    <Button
                      size="small"
                      startIcon={<DownloadIcon />}
                      component="a"
                      href={sketchZipPath}
                      download={`${planNumber}-sketch.zip`}
                      sx={{ textTransform: "none" }}
                    >
                      {t("drawer.downloadSketchZip")}
                    </Button>
                  ) : (
                    <Button
                      size="small"
                      startIcon={<MapIcon />}
                      disabled
                      sx={{ textTransform: "none" }}
                    >
                      {t("drawer.viewSketch")}
                    </Button>
                  )}
                </Box>
              </Box>
            )}

            {hasTabs && activeTab === 2 && !isPreMavat && planInsights && (
              <Box sx={{ position: "relative", pb: 6 }}>
                {selectedCell && (
                  <SegmentedControl
                    value={insightsView}
                    onChange={setInsightsView}
                    variant="light"
                    size="md"
                    fullWidth
                    sx={{ mb: 2, direction: "ltr" }}
                    options={isRtl ? [
                      { value: "cell", label: `${t("drawer.cell")} ${selectedCell.cell_number}` },
                      { value: "plan", label: t("drawer.planSummary") },
                    ] : [
                      { value: "plan", label: t("drawer.planSummary") },
                      { value: "cell", label: `${t("drawer.cell")} ${selectedCell.cell_number}` },
                    ]}
                  />
                )}
                {insightsView === "cell" && selectedCell ? (
                  <CellInsightsPanel cell={selectedCell} sourceRefs={sourceRefs} onSourceRefClick={handleSourceRefClick} />
                ) : (
                  <PlanInsightsPanel summary={planInsights.plan_summary} sourceRefs={sourceRefs} onSourceRefClick={handleSourceRefClick} />
                )}
              </Box>
            )}

            {hasTabs && activeTab === 2 && isPreMavat && (
              <Box>
                {tabaPlotsLoading ? (
                  <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
                    <CircularProgress size={28} />
                  </Box>
                ) : tabaPlots.length === 0 ? (
                  <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 4 }}>
                    {t("drawer.scannedDocs.empty")}
                  </Typography>
                ) : (
                  <>
                    <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
                      {t("drawer.plotDesignations")} ({tabaPlots.length})
                    </Typography>
                    <Box sx={{
                      display: "grid",
                      gridTemplateColumns: "auto 1fr auto",
                      gap: 0.5,
                      alignItems: "center",
                      "& > :nth-of-type(3n+1)": { fontWeight: 700 },
                    }}>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{t("drawer.plotNumber")}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{t("drawer.plotDesignation")}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textAlign: "end" }}>{t("drawer.plotArea")}</Typography>
                      {tabaPlots.map((p, i) => (
                        <Box key={i} sx={{ display: "contents" }}>
                          <Typography variant="body2" sx={{ fontWeight: 600, fontSize: "0.8rem" }}>{p.numPlot}</Typography>
                          <Typography variant="body2" sx={{ fontSize: "0.8rem" }}>{p.designation}</Typography>
                          <Typography variant="body2" color="text.secondary" sx={{ textAlign: "end", fontSize: "0.8rem" }}>
                            {p.dunamArea?.toLocaleString(locale, { maximumFractionDigits: 1 })} {t("drawer.dunams")}
                          </Typography>
                        </Box>
                      ))}
                    </Box>
                    <Divider sx={{ my: 1.5, opacity: 0.4 }} />
                    <Box sx={{ display: "flex", justifyContent: "space-between" }}>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                        {t("drawer.totalArea")}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                        {tabaPlots.reduce((sum, p) => sum + (p.dunamArea || 0), 0).toLocaleString(locale, { maximumFractionDigits: 1 })} {t("drawer.dunams")}
                      </Typography>
                    </Box>
                  </>
                )}
              </Box>
            )}

            {hasTabs && activeTab === 3 && enrichState && (
              <ExplorePanel enrichState={enrichState} />
            )}
          </Box>
        </Box>
      )}
      {localPdf && (
        <SketchViewerDialog
          open={instructionsOpen}
          onClose={() => setInstructionsOpen(false)}
          pdfUrl={localPdf}
          planNumber={planNumber}
          title={`${t("drawer.planDocument")} — ${t("drawer.plan")} ${planNumber}`}
          downloadName={`${planNumber}.pdf`}
        />
      )}
      {sketchPdfPath && (
        <SketchViewerDialog
          open={sketchOpen}
          onClose={() => setSketchOpen(false)}
          pdfUrl={sketchPdfPath}
          planNumber={planNumber}
        />
      )}
      {localPdf && (
        <HighlightPdfViewer
          open={highlightViewer.open}
          onClose={() => {
            setHighlightViewer({ open: false, page: 1, text: "" });
            onHighlightViewerOpenChange?.(false);
          }}
          pdfUrl={localPdf}
          planNumber={planNumber}
          page={highlightViewer.page}
          highlightText={highlightViewer.text}
        />
      )}
    </>
  );

  // Mobile: floating rounded bottom sheet
  if (isMobile) {
    return (
      <AnimatePresence>
        {open && (
          <MotionBox
            key="mobile-drawer"
            variants={slideUp}
            initial="hidden"
            animate="visible"
            exit="exit"
            dir={isRtl ? "rtl" : "ltr"}
            sx={{
              position: "fixed",
              bottom: FLOAT_MARGIN,
              left: FLOAT_MARGIN,
              right: FLOAT_MARGIN,
              zIndex: (t) => t.zIndex.drawer + 2,
              borderRadius: `${radius.lg}px`,
              height: sheetHeight,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              backgroundColor: glass.light,
              backdropFilter: glass.blur,
              WebkitBackdropFilter: glass.blur,
              border: glass.border,
              boxShadow: glass.shadowElevated,
              direction: isRtl ? "rtl" : "ltr",
            }}
          >
            {drawerContent}
          </MotionBox>
        )}
      </AnimatePresence>
    );
  }

  // Desktop: floating rounded glass card
  return (
    <AnimatePresence>
      {open && (
        <MotionBox
          key="desktop-drawer"
          variants={slideInRight}
          initial="hidden"
          animate="visible"
          exit="exit"
          dir={isRtl ? "rtl" : "ltr"}
          sx={{
            position: "fixed",
            top: 64 + FLOAT_MARGIN,
            right: FLOAT_MARGIN,
            bottom: FLOAT_MARGIN,
            width: DRAWER_WIDTH,
            zIndex: (t) => t.zIndex.drawer,
            borderRadius: `${radius.lg}px`,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            backgroundColor: glass.light,
            backdropFilter: glass.blur,
            WebkitBackdropFilter: glass.blur,
            border: glass.border,
            boxShadow: glass.shadowElevated,
            direction: isRtl ? "rtl" : "ltr",
          }}
          style={{ direction: isRtl ? "rtl" : "ltr" }}
        >
          {drawerContent}
        </MotionBox>
      )}
    </AnimatePresence>
  );
}
