import { useEffect } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Divider from "@mui/material/Divider";
import Chip from "@mui/material/Chip";
import LinearProgress from "@mui/material/LinearProgress";
import Tooltip from "@mui/material/Tooltip";
import CloseIcon from "@mui/icons-material/Close";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import SelectAllIcon from "@mui/icons-material/SelectAll";
import CalculateIcon from "@mui/icons-material/Calculate";
import { useTranslation } from "../../i18n";
import { useTheme } from "@mui/material/styles";
import { radius } from "../../theme";
import type { CompareState, SelectedCell } from "../../types/Compare";
import { COMPARE_COLORS } from "../../types/Compare";

interface CompareWizardProps {
  compareState: CompareState;
  onStepChange?: (step: number) => void;
  onLoadPlanGeoJson?: (planNumber: string) => void;
  onCellToggle?: (planNumber: string, cell: SelectedCell) => void;
  onCellSelectAll?: (planNumber: string, cells: SelectedCell[]) => void;
  onCellClear?: (planNumber: string) => void;
  onCalculate?: () => void;
  onCancel?: () => void;
  onHoverCell?: (cellNumber: number | null) => void;
  onBack?: () => void;
  canGoBack?: boolean;
}

export default function CompareWizard({
  compareState,
  onStepChange,
  onLoadPlanGeoJson,
  onCellToggle,
  onCellSelectAll,
  onCellClear,
  onCalculate,
  onCancel,
  onHoverCell,
  onBack,
  canGoBack = false,
}: CompareWizardProps) {
  const { t } = useTranslation();
  const muiTheme = useTheme();
  const isRtl = muiTheme.direction === "rtl";

  const { selectedPlans, wizardStep, cellSelections, planGeoJson } = compareState;
  const currentPlan = selectedPlans[wizardStep];
  const currentPlanNumber = currentPlan?.pl_number ?? "";
  const currentCells = cellSelections[currentPlanNumber] ?? [];
  const currentGeoJson = planGeoJson[currentPlanNumber];
  const isLastStep = wizardStep === selectedPlans.length - 1;
  const progress = ((wizardStep + 1) / selectedPlans.length) * 100;

  useEffect(() => {
    if (currentPlanNumber && !currentGeoJson) {
      onLoadPlanGeoJson?.(currentPlanNumber);
    }
  }, [currentPlanNumber, currentGeoJson, onLoadPlanGeoJson]);

  const availableCells: SelectedCell[] = currentGeoJson
    ? currentGeoJson.features
        .filter((f) => !f.properties?.is_plan_boundary && f.geometry)
        .map((f) => ({
          cellNumber: Number(
            f.properties?.num ?? f.properties?.NUM_MIGRASH ?? f.properties?.T_SHETACH ??
            f.properties?.NUM_TA ?? f.properties?.cell_number ?? 0,
          ),
          featureId: String(f.properties?.OBJECTID ?? f.properties?._featureId ?? ""),
          geometry: f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon,
          properties: f.properties ?? {},
        }))
        .filter((c) => c.cellNumber > 0)
    : [];

  const handleSelectAll = () => {
    onCellSelectAll?.(currentPlanNumber, availableCells);
  };

  const handleClear = () => {
    onCellClear?.(currentPlanNumber);
  };

  const handlePrev = () => {
    if (wizardStep > 0) onStepChange?.(wizardStep - 1);
  };

  const handleNext = () => {
    if (!isLastStep) onStepChange?.(wizardStep + 1);
  };

  const color = COMPARE_COLORS[wizardStep % COMPARE_COLORS.length];

  const totalSelectedAllPlans = Object.values(cellSelections).reduce(
    (sum, cells) => sum + cells.length, 0,
  );

  return (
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
        <Box sx={{ width: 12, height: 12, borderRadius: "50%", bgcolor: color, flexShrink: 0 }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
            {t("compare.wizardStep")
              .replace("{n}", String(wizardStep + 1))
              .replace("{total}", String(selectedPlans.length))}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t("compare.wizardStepPlan").replace("{plan}", currentPlanNumber)}
            {currentPlan?.pl_name ? ` — ${currentPlan.pl_name}` : ""}
          </Typography>
        </Box>
        <IconButton size="small" onClick={onCancel} sx={{ borderRadius: `${radius.sm}px` }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>

      <LinearProgress variant="determinate" value={progress} sx={{ mx: 2, borderRadius: 1 }} />

      {/* Step dots */}
      <Box sx={{ px: 2, py: 1, display: "flex", gap: 0.75, alignItems: "center", direction: "ltr" }}>
        {selectedPlans.map((p, i) => {
          const stepColor = COMPARE_COLORS[i % COMPARE_COLORS.length];
          const stepCells = cellSelections[p.pl_number] ?? [];
          return (
            <Box
              key={p.pl_number}
              onClick={() => onStepChange?.(i)}
              sx={{
                cursor: "pointer",
                display: "flex", alignItems: "center", gap: 0.5,
                px: 1, py: 0.25,
                borderRadius: `${radius.sm}px`,
                bgcolor: i === wizardStep ? `${stepColor}22` : "transparent",
                border: `1.5px solid ${i === wizardStep ? stepColor : "transparent"}`,
                transition: "all 0.15s",
              }}
            >
              <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: stepColor }} />
              <Typography variant="caption" sx={{ fontWeight: i === wizardStep ? 700 : 400, fontSize: "0.65rem" }}>
                {stepCells.length}
              </Typography>
              {stepCells.length > 0 && (
                <CheckCircleOutlineIcon sx={{ fontSize: 12, color: stepColor }} />
              )}
            </Box>
          );
        })}
      </Box>

      <Divider sx={{ opacity: 0.3 }} />

      {/* Cell list */}
      <Box sx={{ flex: 1, overflow: "auto", direction: isRtl ? "rtl" : "ltr" }}>
        {!currentGeoJson ? (
          <Box sx={{ p: 2, textAlign: "center" }}>
            <Typography variant="body2" color="text.secondary">
              {t("compare.computing")}
            </Typography>
          </Box>
        ) : availableCells.length === 0 ? (
          <Box sx={{ p: 2, textAlign: "center" }}>
            <Typography variant="body2" color="text.secondary">
              {t("compare.noAiData")}
            </Typography>
          </Box>
        ) : (
          <>
            <Box sx={{ px: 2, py: 1, display: "flex", gap: 1, alignItems: "center" }}>
              <Chip
                size="small"
                label={t("compare.selectedCells").replace("{n}", String(currentCells.length))}
                color="primary"
                variant="outlined"
                sx={{ fontSize: "0.7rem" }}
              />
              <Box sx={{ flex: 1 }} />
              <Button size="small" startIcon={<SelectAllIcon />} onClick={handleSelectAll}
                sx={{ textTransform: "none", fontSize: "0.7rem", minWidth: 0 }}>
                {t("compare.selectAll")}
              </Button>
              <Button size="small" onClick={handleClear}
                sx={{ textTransform: "none", fontSize: "0.7rem", minWidth: 0 }}>
                {t("compare.clearSelection")}
              </Button>
            </Box>
            {availableCells.map((cell) => {
              const isSelected = currentCells.some((c) => c.cellNumber === cell.cellNumber);
              return (
                <Box
                  key={cell.cellNumber}
                  onClick={() => onCellToggle?.(currentPlanNumber, cell)}
                  onMouseEnter={() => onHoverCell?.(cell.cellNumber)}
                  onMouseLeave={() => onHoverCell?.(null)}
                  sx={{
                    px: 2, py: 0.75, cursor: "pointer",
                    borderBottom: 1, borderColor: "divider",
                    bgcolor: isSelected ? `${color}15` : "transparent",
                    borderInlineStart: isSelected ? `3px solid ${color}` : "3px solid transparent",
                    "&:hover": { bgcolor: isSelected ? `${color}22` : "action.hover" },
                    transition: "all 0.15s",
                  }}
                >
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                    <Typography variant="body2" sx={{ fontWeight: isSelected ? 700 : 400 }}>
                      {cell.cellNumber}
                    </Typography>
                    {cell.properties.mavat_name ? (
                      <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
                        {String(cell.properties.mavat_name)}
                      </Typography>
                    ) : null}
                    {isSelected && <CheckCircleOutlineIcon sx={{ fontSize: 16, color }} />}
                  </Box>
                </Box>
              );
            })}
          </>
        )}
      </Box>

      {/* Navigation */}
      <Box sx={{ p: 2, borderTop: 1, borderColor: "divider", display: "flex", gap: 1 }}>
        <Button
          variant="outlined"
          size="small"
          startIcon={isRtl ? <ArrowForwardIcon /> : <ArrowBackIcon />}
          onClick={handlePrev}
          disabled={wizardStep === 0}
          sx={{ borderRadius: `${radius.md}px`, textTransform: "none", gap: 0.5 }}
        >
          {t("compare.back")}
        </Button>
        <Box sx={{ flex: 1 }} />
        {isLastStep ? (
          <Button
            variant="contained"
            size="small"
            startIcon={<CalculateIcon />}
            onClick={onCalculate}
            disabled={totalSelectedAllPlans === 0}
            sx={{ borderRadius: `${radius.md}px`, textTransform: "none", fontWeight: 700, gap: 0.5, justifyContent: "center" }}
          >
            {t("compare.calculate")}
          </Button>
        ) : (
          <Button
            variant="contained"
            size="small"
            endIcon={isRtl ? <ArrowBackIcon /> : <ArrowForwardIcon />}
            onClick={handleNext}
            sx={{ borderRadius: `${radius.md}px`, textTransform: "none", gap: 0.5 }}
          >
            {t("compare.next")}
          </Button>
        )}
      </Box>
    </Box>
  );
}
