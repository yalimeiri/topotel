import { useState, useMemo, type ReactNode } from "react";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Typography from "@mui/material/Typography";
import LayersIcon from "@mui/icons-material/Layers";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import Tooltip from "@mui/material/Tooltip";
import ClickAwayListener from "@mui/material/ClickAwayListener";
import { AnimatePresence, motion } from "framer-motion";
import { AI_MODE_COLORS, glass, radius } from "../../theme";
import { useTranslation } from "../../i18n";
import type { AiFilter, AiCategory } from "../../types/aiIndex";
import type { FocusedPlanStyleOption } from "../../types/mapFilters";
import { PLAN_STATUS_OPTIONS } from "../../constants/planStatus";
import { fadeScale, scaleOnTap } from "../../motion";
import SegmentedControl from "../ui/SegmentedControl";

export type PlanSource = "mavat" | "rmi" | "both";

const SOURCE_OPTIONS: { value: PlanSource; i18nKey: string }[] = [
  { value: "both", i18nKey: "map.source.both" },
  { value: "mavat", i18nKey: "map.source.mavat" },
  { value: "rmi", i18nKey: "map.source.rmi" },
];

const STATUS_CHIP_COLORS: Record<string, string> = {
  "אישור": "#16a34a",
  "הפקדה להתנגדויות": "#d97706",
  "החלטה להפקיד": "#d97706",
  "בבדיקה תכנונית": "#6b7280",
  "החלטה בתכנית": "#6b7280",
};

const DEFAULT_STATUS_CHIP_COLOR = "#9CA3AF";

interface MapFilterPanelProps {
  isMobile?: boolean;
  planSource: PlanSource;
  onPlanSourceChange: (next: PlanSource) => void;
  aiMode?: boolean;
  aiFilters?: AiFilter[];
  aiLoading?: boolean;
  isFocusedMode?: boolean;
  focusedStyleOptions?: FocusedPlanStyleOption[];
  selectedFocusedStyleCodes?: number[];
  availableCategories?: AiCategory[];
  onAiToggle?: () => void;
  onAiFilterToggle?: (filter: AiFilter) => void;
  onFocusedStyleToggle?: (mavatCode: number) => void;
  statusFilter?: string[];
  onStatusFilterChange?: (next: string[]) => void;
  extraControl?: ReactNode;
}

const MotionBox = motion.create(Box);

export default function MapFilterPanel({
  isMobile = false,
  planSource,
  onPlanSourceChange,
  aiMode = false,
  aiFilters = [],
  aiLoading = false,
  isFocusedMode = false,
  focusedStyleOptions = [],
  selectedFocusedStyleCodes = [],
  availableCategories = [],
  onAiToggle,
  onAiFilterToggle,
  onFocusedStyleToggle,
  statusFilter,
  onStatusFilterChange,
  extraControl,
}: MapFilterPanelProps) {
  const [open, setOpen] = useState(false);
  const { t, lang } = useTranslation();
  const showStatusFilter = Array.isArray(statusFilter) && typeof onStatusFilterChange === "function";

  const hasAi = Boolean(onAiToggle);
  const aiAvailable = hasAi && isFocusedMode;
  const activeTab: "standard" | "ai" = aiAvailable && aiMode ? "ai" : "standard";

  interface ActiveChip {
    key: string;
    label: string;
    bgColor: string;
    onRemove: () => void;
  }

  const activeChips = useMemo<ActiveChip[]>(() => {
    const chips: ActiveChip[] = [];

    // Source chip — only in browse mode and when not the default "both"
    if (!isFocusedMode && planSource !== "both") {
      const sourceOpt = SOURCE_OPTIONS.find((o) => o.value === planSource);
      chips.push({
        key: `source-${planSource}`,
        label: sourceOpt ? t(sourceOpt.i18nKey) : planSource,
        bgColor: "#0F172A",
        onRemove: () => onPlanSourceChange("both"),
      });
    }

    // Status chips — show all active statuses in browse mode
    if (showStatusFilter && statusFilter!.length > 0) {
      for (const opt of PLAN_STATUS_OPTIONS) {
        if (statusFilter!.includes(opt.value)) {
          chips.push({
            key: `status-${opt.value}`,
            label: t(opt.i18nKey),
            bgColor: STATUS_CHIP_COLORS[opt.value] ?? DEFAULT_STATUS_CHIP_COLOR,
            onRemove: () =>
              onStatusFilterChange!(statusFilter!.filter((s) => s !== opt.value)),
          });
        }
      }
    }

    // Designation chips — show all active designations in focused mode
    if (isFocusedMode && focusedStyleOptions.length > 0) {
      for (const style of focusedStyleOptions) {
        if (selectedFocusedStyleCodes.includes(style.mavatCode)) {
          chips.push({
            key: `desig-${style.mavatCode}`,
            label: style.label,
            bgColor: style.fillColor,
            onRemove: () => onFocusedStyleToggle?.(style.mavatCode),
          });
        }
      }
    }

    return chips;
  }, [
    planSource,
    statusFilter,
    showStatusFilter,
    isFocusedMode,
    focusedStyleOptions,
    selectedFocusedStyleCodes,
    t,
    onPlanSourceChange,
    onStatusFilterChange,
    onFocusedStyleToggle,
  ]);

  function handleStatusToggle(value: string) {
    if (!statusFilter || !onStatusFilterChange) return;
    const next = statusFilter.includes(value)
      ? statusFilter.filter((s) => s !== value)
      : [...statusFilter, value];
    onStatusFilterChange(next);
  }

  const topOffset = isMobile ? 8 : 12;
  const isRtl = lang === "he";
  const edgeOffset = isMobile ? 8 : 12;

  return (
    <ClickAwayListener onClickAway={() => setOpen(false)}>
      <Box
        sx={{
          position: "absolute",
          top: topOffset,
          left: edgeOffset,
          zIndex: 20,
        }}
      >
        <Box sx={{ display: "flex", flexDirection: "row", alignItems: "flex-start", gap: 0.75 }}>
          {/* Column: panel / button toggle + extraControl */}
          <Box dir={isRtl ? "rtl" : "ltr"} sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
        <AnimatePresence mode="wait">
          {open ? (
            <MotionBox
              key="filter-panel"
              variants={fadeScale}
              initial="hidden"
              animate="visible"
              exit="exit"
              sx={{
                display: "flex",
                flexDirection: "column",
                gap: 0.75,
                backgroundColor: glass.light,
                backdropFilter: glass.blur,
                WebkitBackdropFilter: glass.blur,
                border: glass.border,
                borderRadius: `${radius.md}px`,
                p: 1,
                boxShadow: glass.shadow,
                width: isMobile ? "calc(100vw - 24px)" : 240,
                maxWidth: isMobile ? "none" : 240,
                maxHeight: `calc(100vh - ${topOffset + 20}px)`,
                overflowY: "auto",
              }}
            >
              {hasAi && (
                <Tooltip
                  title={!isFocusedMode ? t("ai.loadPlanFirst") : ""}
                  placement="bottom"
                  arrow
                >
                  <Box>
                    <SegmentedControl
                      value={activeTab}
                      onChange={(v) => { if (v !== activeTab) onAiToggle?.(); }}
                      variant="light"
                      size="sm"
                      fullWidth
                      options={[
                        {
                          value: "standard" as const,
                          label: t("map.layers"),
                          icon: <LayersIcon />,
                        },
                        {
                          value: "ai" as const,
                          label: aiLoading ? t("ai.modeLabel") : t("ai.modeLabel"),
                          icon: aiLoading
                            ? <CircularProgress size={12} sx={{ color: "inherit" }} />
                            : <AutoAwesomeIcon />,
                          disabled: aiLoading || !isFocusedMode,
                        },
                      ]}
                    />
                  </Box>
                </Tooltip>
              )}

              {activeTab === "standard" && !isFocusedMode && (
                <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
                  <Typography
                    variant="caption"
                    sx={{ color: "text.secondary", fontWeight: 700, px: 0.25, textAlign: isRtl ? "right" : "left" }}
                  >
                    {t("map.sourceFilter")}
                  </Typography>
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                    {SOURCE_OPTIONS.map((opt) => {
                      const active = planSource === opt.value;
                      return (
                        <Chip
                          key={opt.value}
                          label={t(opt.i18nKey)}
                          size="small"
                          onClick={() => onPlanSourceChange(opt.value)}
                          variant={active ? "filled" : "outlined"}
                          sx={{
                            fontSize: "0.68rem",
                            fontWeight: 600,
                            bgcolor: active ? "primary.main" : "transparent",
                            color: active ? "#fff" : "text.primary",
                            borderColor: active ? "primary.main" : "divider",
                            "&:hover": {
                              bgcolor: active ? "primary.dark" : "action.hover",
                            },
                          }}
                        />
                      );
                    })}
                  </Box>
                </Box>
              )}

              {activeTab === "standard" && isFocusedMode && (
                <Box sx={{ pt: 0.5, borderTop: "1px solid", borderTopColor: "divider", display: "flex", flexDirection: "column", gap: 0.5 }}>
                  <Typography
                    variant="caption"
                    sx={{ color: "text.secondary", fontWeight: 700, px: 0.25, textAlign: isRtl ? "right" : "left" }}
                  >
                    {t("map.designationFilter")}
                  </Typography>
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                    {focusedStyleOptions.map((style) => {
                      const active = selectedFocusedStyleCodes.includes(style.mavatCode);
                      return (
                        <Chip
                          key={style.mavatCode}
                          data-testid="designation-chip"
                          label={style.label}
                          size="small"
                          onClick={() => onFocusedStyleToggle?.(style.mavatCode)}
                          variant={active ? "filled" : "outlined"}
                          sx={{
                            fontWeight: 600,
                            fontSize: "0.72rem",
                            bgcolor: active ? style.fillColor : "transparent",
                            color: active ? "#fff" : style.outlineColor,
                            borderColor: style.outlineColor,
                            "&:hover": {
                              bgcolor: active ? style.fillColor : `${style.fillColor}22`,
                            },
                          }}
                        />
                      );
                    })}
                  </Box>
                </Box>
              )}

              {activeTab === "ai" && (
                <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
                  {availableCategories.length === 0 && (
                    <Typography variant="caption" sx={{ color: "text.secondary", px: 0.5, mt: 0.25, textAlign: isRtl ? "right" : "left" }}>
                      {t("ai.noDesignations")}
                    </Typography>
                  )}
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                    {availableCategories.map((cat) => {
                      const active = aiFilters.includes(cat.id);
                      const label = lang === "he" ? cat.label_he : cat.label_en;
                      return (
                        <Chip
                          key={cat.id}
                          label={label}
                          size="small"
                          onClick={() => onAiFilterToggle?.(cat.id)}
                          variant={active ? "filled" : "outlined"}
                          sx={{
                            fontWeight: 600,
                            fontSize: "0.72rem",
                            bgcolor: active ? AI_MODE_COLORS.fabActive : "transparent",
                            color: active ? "#fff" : AI_MODE_COLORS.fabActive,
                            borderColor: AI_MODE_COLORS.glow,
                            "&:hover": {
                              bgcolor: active ? AI_MODE_COLORS.glow : AI_MODE_COLORS.glowLight,
                            },
                          }}
                        />
                      );
                    })}
                    {aiFilters.length > 0 && (
                      <Chip
                        label={t("ai.clearFilters")}
                        size="small"
                        variant="outlined"
                        onClick={() => aiFilters.forEach((f) => onAiFilterToggle?.(f))}
                        sx={{ fontSize: "0.68rem", color: "text.secondary", borderColor: "divider" }}
                      />
                    )}
                  </Box>
                </Box>
              )}

              {activeTab === "standard" && showStatusFilter && (
                <Box
                  sx={{
                    mt: 0.5,
                    pt: 0.5,
                    borderTop: "1px solid",
                    borderTopColor: "divider",
                    display: "flex",
                    flexDirection: "column",
                    gap: 0.5,
                  }}
                >
                  <Typography
                    variant="caption"
                    sx={{ color: "text.secondary", fontWeight: 700, px: 0.25, textAlign: isRtl ? "right" : "left" }}
                  >
                    {t("map.statusFilter")}
                  </Typography>
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                    {PLAN_STATUS_OPTIONS.map((opt) => {
                      const active = statusFilter!.includes(opt.value);
                      const statusColor = STATUS_CHIP_COLORS[opt.value] ?? DEFAULT_STATUS_CHIP_COLOR;
                      return (
                        <Chip
                          key={opt.value}
                          label={t(opt.i18nKey)}
                          size="small"
                          onClick={() => handleStatusToggle(opt.value)}
                          variant={active ? "filled" : "outlined"}
                          sx={{
                            fontSize: "0.68rem",
                            fontWeight: 600,
                            bgcolor: active ? statusColor : "transparent",
                            color: active ? "#fff" : statusColor,
                            borderColor: statusColor,
                            "&:hover": {
                              bgcolor: active ? statusColor : `${statusColor}22`,
                            },
                          }}
                        />
                      );
                    })}
                  </Box>
                </Box>
              )}

            </MotionBox>
          ) : (
            <MotionBox
              key="filter-btn"
              variants={fadeScale}
              initial="hidden"
              animate="visible"
              exit="exit"
              {...scaleOnTap}
            >
              <Button
                variant="contained"
                size="small"
                onClick={() => setOpen(true)}
                sx={{
                  backgroundColor: glass.light,
                  backdropFilter: glass.blur,
                  WebkitBackdropFilter: glass.blur,
                  border: glass.border,
                  color: "text.primary",
                  boxShadow: aiMode
                    ? `0 0 10px ${AI_MODE_COLORS.glowLight}, ${glass.shadow}`
                    : glass.shadow,
                  fontWeight: 600,
                  fontSize: "0.78rem",
                  textTransform: "none",
                  borderRadius: `${radius.md}px`,
                  display: "flex",
                  alignItems: "center",
                  gap: 0.75,
                  "&:hover": {
                    backgroundColor: "rgba(255,255,255,0.7)",
                  },
                  "& .MuiButton-startIcon": { m: 0 },
                  "& .MuiButton-endIcon": { m: 0 },
                }}
                {...(isRtl
                  ? { endIcon: aiMode
                      ? <AutoAwesomeIcon sx={{ fontSize: 16, color: AI_MODE_COLORS.fabActive }} />
                      : <LayersIcon sx={{ fontSize: 16 }} /> }
                  : { startIcon: aiMode
                      ? <AutoAwesomeIcon sx={{ fontSize: 16, color: AI_MODE_COLORS.fabActive }} />
                      : <LayersIcon sx={{ fontSize: 16 }} /> }
                )}
              >
                {aiMode ? t("ai.modeLabel") : t("map.layers")}
              </Button>
            </MotionBox>
          )}
        </AnimatePresence>
            {extraControl}
          </Box>

          {/* Pills row — visible only when panel is closed */}
          <AnimatePresence>
            {!open && activeChips.length > 0 && (
              <MotionBox
                key="filter-pills"
                variants={fadeScale}
                initial="hidden"
                animate="visible"
                exit="exit"
                sx={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 0.5,
                  alignItems: "center",
                  pt: "2px",
                  maxWidth: "calc(100vw - 160px)",
                }}
              >
                {activeChips.map((chip) => (
                  <Chip
                    key={chip.key}
                    label={chip.label}
                    size="small"
                    onDelete={chip.onRemove}
                    sx={{
                      fontSize: "0.68rem",
                      fontWeight: 600,
                      bgcolor: chip.bgColor,
                      color: "#fff",
                      borderColor: chip.bgColor,
                      "& .MuiChip-deleteIcon": {
                        color: "rgba(255,255,255,0.75)",
                        "&:hover": { color: "#fff" },
                      },
                      boxShadow: glass.shadow,
                    }}
                  />
                ))}
              </MotionBox>
            )}
          </AnimatePresence>
        </Box>
      </Box>
    </ClickAwayListener>
  );
}
