import { useState } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Divider from "@mui/material/Divider";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Tooltip from "@mui/material/Tooltip";
import CloseIcon from "@mui/icons-material/Close";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import EmojiEventsIcon from "@mui/icons-material/EmojiEvents";
import CompareIcon from "@mui/icons-material/Compare";
import { useTranslation } from "../../i18n";
import { useTheme } from "@mui/material/styles";
import { radius } from "../../theme";
import TypewriterText from "../insights/TypewriterText";
import type { MiniCell, WinnerResult } from "../../types/Compare";
import type { PlanRef } from "../../types/AggregatedInsights";
import type { PlanInsightsData } from "../../types/PlanInsights";
import { COMPARE_COLORS } from "../../types/Compare";

interface CompareResultViewProps {
  miniCells: MiniCell[];
  contributingPlans: PlanRef[];
  planInsights: Record<string, PlanInsightsData>;
  aiSummary: string | null;
  aiSummaryLoading: boolean;
  onClose?: () => void;
  onNewComparison?: () => void;
  selectedMiniCellId?: string | null;
  onMiniCellSelect?: (miniCellId: string | null) => void;
  onMiniCellHover?: (miniCellId: string | null) => void;
  onZoomToMiniCell?: (miniCellId: string | null) => void;
  onBack?: () => void;
  canGoBack?: boolean;
}

const FIELD_LABELS_HE: Record<string, string> = {
  // Building rights
  above_ground_sqm: 'מ"ר מעל הקרקע',
  below_ground_sqm: 'מ"ר מתחת לקרקע',
  total_sqm: 'סה"כ מ"ר',
  coverage_pct: "אחוזי כיסוי",
  num_units: "יח״ד",
  avg_unit_size_sqm: 'מ"ר ממוצע ליח״ד',
  floors_above: "קומות מעל",
  floors_below: "קומות מתחת",
  balcony_sqm: 'מ"ר מרפסות',
  // Construction rules
  min_floors_main_street: "קומות מינימום ברחוב ראשי",
  colonnade_required: "קולונדה נדרשת",
  colonnade_width_m: "רוחב קולונדה (מ')",
  active_frontage_min_pct: "חזית פעילה מינימלית (%)",
  no_above_ground_parking: "ללא חניה עילית",
  green_area_min_pct: "שטח ירוק מינימלי (%)",
  max_height_m: "גובה מקסימלי (מ')",
  min_height_m: "גובה מינימלי (מ')",
  setback_front_m: "קו בניין קדמי (מ')",
  setback_side_m: "קו בניין צדדי (מ')",
  setback_rear_m: "קו בניין אחורי (מ')",
  // Permitted uses
  ground_floor: "קומת קרקע",
  upper_floors: "קומות עליונות",
  below_ground: "מתחת לקרקע",
  // Hotel
  has_hotel: "כולל מלון",
  hotel_min_sqm: 'שטח מלון מינימלי (מ"ר)',
  has_commercial_front: "חזית מסחרית",
  // Misc
  plot_ratio: "מקדם שטח",
  parking_required: "חניה נדרשת",
  plot_size_sqm: 'שטח מגרש (מ"ר)',
  unit_type: "סוג יח״ד",
  designation: "ייעוד",
  footnote_refs: "הערות שוליים",
  footnote: "הערת שוליים",
  use: "שימוש",
  area_sqm: 'שטח (מ"ר)',
  pct: "אחוז",
};

function formatValue(value: unknown, isHebrew = false): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") {
    if (!value) return "—";
    // Translate common English tokens in string values when Hebrew
    if (isHebrew) {
      return value
        .replace(/\bfootnote\b/gi, "הערת שוליים")
        .replace(/\bYes\b/g, "כן")
        .replace(/\bNo\b/g, "לא")
        .replace(/\btrue\b/gi, "כן")
        .replace(/\bfalse\b/gi, "לא");
    }
    return value;
  }
  if (typeof value === "boolean") return isHebrew ? (value ? "כן" : "לא") : (value ? "Yes" : "No");
  if (typeof value === "number") return value.toLocaleString();
  if (Array.isArray(value)) {
    if (value.length === 0) return "—";
    if (typeof value[0] === "object" && value[0] !== null) {
      return value.map((item) => formatValue(item, isHebrew)).join("\n");
    }
    return value.join(", ");
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== null && v !== undefined && v !== 0 && v !== false && v !== "");
    if (entries.length === 0) return "—";
    return entries.map(([k, v]) => {
      const label = isHebrew ? (FIELD_LABELS_HE[k] ?? k) : k;
      return `${label}: ${formatValue(v, isHebrew)}`;
    }).join("\n");
  }
  return String(value);
}

function SubjectCard({ result, planColors, isHebrew }: { result: WinnerResult; planColors: Map<string, string>; isHebrew: boolean }) {
  const { t } = useTranslation();
  const winnerColor = planColors.get(result.winnerPlan) ?? COMPARE_COLORS[0];
  const reasonKey = `compare.reason.${result.reason}` as const;

  return (
    <Box sx={{
      mx: 2, mb: 1.5, borderRadius: `${radius.md}px`,
      border: "1px solid", borderColor: "divider",
      overflow: "hidden",
    }}>
      {/* Subject header */}
      <Box sx={{
        px: 1.5, py: 0.75,
        bgcolor: "action.hover",
        display: "flex", alignItems: "center", gap: 1,
        borderBottom: 1, borderColor: "divider",
      }}>
        <Typography variant="caption" sx={{ fontWeight: 700, flex: 1 }}>
          {t(result.subjectLabel as any)}
        </Typography>
        <Chip
          size="small"
          label={t(reasonKey as any)}
          variant="outlined"
          sx={{ height: 18, fontSize: "0.55rem" }}
        />
      </Box>

      {/* Winner entry */}
      <Box sx={{
        px: 1.5, py: 1,
        bgcolor: `${winnerColor}08`,
        display: "flex", alignItems: "flex-start", gap: 1,
      }}>
        <EmojiEventsIcon sx={{ fontSize: 14, color: winnerColor, mt: 0.25, flexShrink: 0 }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, mb: 0.25 }}>
            <Chip
              size="small"
              label={result.winnerPlan}
              sx={{
                height: 18, fontSize: "0.6rem", fontWeight: 700,
                bgcolor: `${winnerColor}22`, color: winnerColor, border: `1px solid ${winnerColor}44`,
              }}
            />
          </Box>
          <Typography variant="body2" sx={{ fontSize: "0.8rem", lineHeight: 1.6, whiteSpace: "pre-line" }}>
            {formatValue(result.winnerValue, isHebrew)}
          </Typography>
        </Box>
      </Box>

      {/* Other plan entries */}
      {result.otherEntries.map((entry) => {
        const entryColor = planColors.get(entry.plan) ?? "#94a3b8";
        return (
          <Box key={entry.plan} sx={{
            px: 1.5, py: 0.75,
            borderTop: 1, borderColor: "divider",
            display: "flex", alignItems: "flex-start", gap: 1,
            opacity: 0.7,
          }}>
            <Box sx={{ width: 14, display: "flex", justifyContent: "center", mt: 0.25, flexShrink: 0 }}>
              <Box sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: entryColor }} />
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Chip
                size="small"
                label={entry.plan}
                sx={{
                  height: 16, fontSize: "0.55rem", fontWeight: 600, mb: 0.25,
                  bgcolor: `${entryColor}15`, color: entryColor, border: `1px solid ${entryColor}33`,
                }}
              />
              <Typography variant="caption" sx={{ display: "block", fontSize: "0.75rem", lineHeight: 1.5, whiteSpace: "pre-line" }}>
                {formatValue(entry.value, isHebrew)}
              </Typography>
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

function getMiniCellDisplayName(mc: MiniCell): string {
  const designations = new Set<string>();
  for (const s of mc.sources) {
    const d = s.cellProfile?.designation;
    if (d) designations.add(d);
  }
  if (designations.size > 0) return [...designations].join(" / ");
  return mc.sources.map((s) => `${s.cellNumber}`).join(" + ");
}

export default function CompareResultView({
  miniCells,
  contributingPlans,
  planInsights: _planInsights,
  aiSummary,
  aiSummaryLoading,
  onClose,
  onNewComparison,
  selectedMiniCellId: externalSelectedId,
  onMiniCellSelect,
  onMiniCellHover,
  onZoomToMiniCell,
  onBack,
  canGoBack = false,
}: CompareResultViewProps) {
  const { t } = useTranslation();
  const muiTheme = useTheme();
  const isRtl = muiTheme.direction === "rtl";
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);

  const selectedMiniCellId = externalSelectedId ?? internalSelectedId;
  const setSelectedMiniCellId = onMiniCellSelect ?? setInternalSelectedId;

  const planColors = new Map<string, string>();
  contributingPlans.forEach((p, i) => {
    planColors.set(p.pl_number, COMPARE_COLORS[i % COMPARE_COLORS.length]);
  });

  const totalArea = miniCells.reduce((sum, mc) => sum + mc.areaSqm, 0);
  const multiSourceCells = miniCells.filter((mc) => mc.sources.length > 1);
  const selectedMiniCell = selectedMiniCellId
    ? miniCells.find((mc) => mc.id === selectedMiniCellId)
    : null;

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
        <EmojiEventsIcon color="primary" fontSize="small" />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
            {t("compare.resultTitle")}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t("compare.miniCells").replace("{n}", String(miniCells.length))}
            {" · "}
            {t("compare.totalArea")}: {(totalArea / 1000).toFixed(1)} {t("compare.dunam")}
          </Typography>
        </Box>
        <IconButton size="small" onClick={onClose} sx={{ borderRadius: `${radius.sm}px` }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>

      {/* Plan legend */}
      <Box sx={{ px: 2, pb: 1, display: "flex", gap: 0.75, flexWrap: "wrap" }}>
        {contributingPlans.map((p, i) => (
          <Chip
            key={p.pl_number}
            size="small"
            label={p.pl_number}
            sx={{
              height: 20, fontSize: "0.65rem", fontWeight: 700,
              bgcolor: `${COMPARE_COLORS[i % COMPARE_COLORS.length]}22`,
              color: COMPARE_COLORS[i % COMPARE_COLORS.length],
              border: `1px solid ${COMPARE_COLORS[i % COMPARE_COLORS.length]}44`,
            }}
          />
        ))}
      </Box>

      <Divider sx={{ opacity: 0.3 }} />

      <Box sx={{ flex: 1, overflow: "auto", direction: isRtl ? "rtl" : "ltr" }}>
        {/* AI Summary */}
        {(aiSummaryLoading || aiSummary) && (
          <Box sx={{
            mx: 2, mt: 2, p: 1.5,
            borderRadius: `${radius.md}px`,
            bgcolor: "rgba(99,102,241,0.08)",
            border: "1px solid rgba(99,102,241,0.2)",
          }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, mb: aiSummary ? 1 : 0 }}>
              <AutoAwesomeIcon sx={{ fontSize: 16, color: "#6366f1" }} />
              <Typography variant="caption" sx={{ fontWeight: 700, color: "#6366f1" }}>
                {t("compare.aiSummary")}
              </Typography>
              {aiSummaryLoading && <CircularProgress size={12} sx={{ color: "#6366f1" }} />}
            </Box>
            {aiSummary && (
              <TypewriterText
                text={aiSummary}
                msPerWord={30}
                variant="body2"
                sx={{ fontSize: "0.8rem", lineHeight: 1.6, whiteSpace: "pre-line" }}
              />
            )}
            {aiSummaryLoading && !aiSummary && (
              <Typography variant="caption" color="text.secondary">
                {t("compare.aiSummaryLoading")}
              </Typography>
            )}
          </Box>
        )}

        {/* Mini-cell detail or prompt */}
        {!selectedMiniCell ? (
          <Box sx={{ p: 2 }}>
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 2 }}>
              {t("compare.clickMiniCell")}
            </Typography>

            {/* Overview of overlap cells */}
            {multiSourceCells.length > 0 && (
              <Box sx={{ mt: 1 }}>
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, display: "block", mb: 1 }}>
                  {t("compare.overlapAreas").replace("{n}", String(multiSourceCells.length))}
                </Typography>
                {multiSourceCells.map((mc) => {
                  const displayName = getMiniCellDisplayName(mc);
                  return (
                    <Box
                      key={mc.id}
                      onClick={() => { setSelectedMiniCellId(mc.id); onZoomToMiniCell?.(mc.id); }}
                      onMouseEnter={() => onMiniCellHover?.(mc.id)}
                      onMouseLeave={() => onMiniCellHover?.(null)}
                      sx={{
                        px: 1.5, py: 0.75, mb: 0.5, cursor: "pointer",
                        borderRadius: `${radius.sm}px`,
                        border: "1px solid", borderColor: "divider",
                        "&:hover": { bgcolor: "action.hover" },
                      }}
                    >
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                        <Box sx={{ display: "flex", gap: 0.25 }}>
                          {mc.sources.map((s) => (
                            <Box
                              key={`${s.planNumber}-${s.cellNumber}`}
                              sx={{
                                width: 6, height: 6, borderRadius: "50%",
                                bgcolor: planColors.get(s.planNumber) ?? "#94a3b8",
                              }}
                            />
                          ))}
                        </Box>
                        <Typography variant="caption" sx={{ flex: 1, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {displayName}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
                          {(mc.areaSqm / 1000).toFixed(1)} {t("compare.dunam")}
                        </Typography>
                      </Box>
                    </Box>
                  );
                })}
              </Box>
            )}
          </Box>
        ) : (
          <Box sx={{ p: 0 }}>
            {/* Mini-cell header */}
            <Box sx={{ px: 1.5, py: 1.5, display: "flex", alignItems: "center", gap: 1 }}>
              <IconButton
                size="small"
                onClick={() => { setSelectedMiniCellId(null); onZoomToMiniCell?.(null); }}
                sx={{ borderRadius: `${radius.sm}px` }}
              >
                {isRtl ? <ArrowForwardIcon fontSize="small" /> : <ArrowBackIcon fontSize="small" />}
              </IconButton>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {getMiniCellDisplayName(selectedMiniCell)}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
                {(selectedMiniCell.areaSqm / 1000).toFixed(2)} {t("compare.dunam")}
              </Typography>
            </Box>

            {/* Sources */}
            <Box sx={{ px: 2, pb: 1 }}>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, display: "block", mb: 0.5 }}>
                {t("compare.contributingPlans")}
              </Typography>
              {selectedMiniCell.sources.map((s) => {
                const color = planColors.get(s.planNumber) ?? "#94a3b8";
                const designation = s.cellProfile?.designation;
                return (
                  <Box key={`${s.planNumber}-${s.cellNumber}`} sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.25 }}>
                    <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: color, flexShrink: 0 }} />
                    <Typography variant="caption" sx={{ fontWeight: 600 }}>{s.planNumber}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {isRtl ? `תא ${s.cellNumber}` : `Cell ${s.cellNumber}`}
                    </Typography>
                    {designation && (
                      <Typography variant="caption" color="text.secondary" sx={{ opacity: 0.7 }}>
                        ({designation})
                      </Typography>
                    )}
                    {!s.cellProfile && (
                      <Chip size="small" label={t("compare.noAiData")} sx={{ height: 16, fontSize: "0.55rem" }} />
                    )}
                  </Box>
                );
              })}
            </Box>

            <Divider sx={{ opacity: 0.3 }} />

            {/* Winner results per subject */}
            {selectedMiniCell.winners.length > 0 ? (
              <Box sx={{ pt: 1.5 }}>
                {selectedMiniCell.winners.map((w) => (
                  <SubjectCard key={w.subject} result={w} planColors={planColors} isHebrew={isRtl} />
                ))}
              </Box>
            ) : selectedMiniCell.sources.length === 1 ? (
              <Box sx={{ p: 2 }}>
                <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
                  {t("compare.reason.only_source")}
                </Typography>
              </Box>
            ) : (
              <Box sx={{ p: 2 }}>
                <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
                  {t("compare.noAiData")}
                </Typography>
              </Box>
            )}
          </Box>
        )}
      </Box>

      {/* Footer */}
      <Box sx={{ p: 2, borderTop: 1, borderColor: "divider", display: "flex", gap: 1 }}>
        <Button
          variant="outlined"
          size="small"
          startIcon={<CompareIcon />}
          onClick={onNewComparison}
          sx={{
            flex: 1, borderRadius: `${radius.md}px`, textTransform: "none",
            fontWeight: 700, gap: 1, justifyContent: "center",
          }}
        >
          {t("compare.newComparison")}
        </Button>
      </Box>
    </Box>
  );
}
