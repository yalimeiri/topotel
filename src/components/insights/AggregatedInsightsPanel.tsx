import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import Tooltip from "@mui/material/Tooltip";
import Button from "@mui/material/Button";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import LayersIcon from "@mui/icons-material/Layers";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import { useTheme } from "@mui/material/styles";
import { useMemo } from "react";
import type { AggregatedInsightsResponse, FieldProvenance, PlanRef } from "../../types/AggregatedInsights";
import PlanInsightsPanel from "./PlanInsightsPanel";
import { useTranslation } from "../../i18n";

interface AggregatedInsightsPanelProps {
  data: AggregatedInsightsResponse;
  /** Drill into a specific contributing plan in the regular drawer. */
  onPlanFocus?: (planNumber: string) => void;
}

const STATUS_COLOR: Record<string, string> = {
  "אישור":              "#16a34a",
  "הפקדה להתנגדויות":   "#f59e0b",
  "החלטה להפקיד":       "#f59e0b",
  "בבדיקה תכנונית":     "#6366f1",
  "החלטה בתכנית":       "#6366f1",
};

function formatDate(iso: string | null, locale: string): string {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return new Date(ts).toLocaleDateString(locale, { year: "numeric", month: "short" });
}

/**
 * Small inline badge: "from {pl_number} ({date})". Used to attribute
 * specific scalar values (e.g. "12 floors") back to the source plan in
 * the merged ruleset.
 */
export function SourceBadge({
  prov,
  onPlanFocus,
}: {
  prov?: FieldProvenance;
  onPlanFocus?: (planNumber: string) => void;
}) {
  const { locale } = useTranslation();
  if (!prov?.sourcePlanNumber) return null;
  const label = `${prov.sourcePlanNumber} · ${formatDate(prov.sourceDate, locale)}`;
  return (
    <Tooltip title={label}>
      <Chip
        size="small"
        label={prov.sourcePlanNumber}
        variant="outlined"
        clickable={Boolean(onPlanFocus)}
        onClick={onPlanFocus ? () => onPlanFocus(prov.sourcePlanNumber!) : undefined}
        sx={{
          height: 18,
          fontSize: "0.6rem",
          ml: 0.5,
          "& .MuiChip-label": { px: 0.75 },
        }}
      />
    </Tooltip>
  );
}

function ContributingPlanRow({
  plan,
  onFocus,
  locale,
}: {
  plan: PlanRef;
  onFocus?: (pn: string) => void;
  locale: string;
}) {
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        px: 1.25,
        py: 0.75,
        borderBottom: 1,
        borderColor: "divider",
        "&:last-child": { borderBottom: 0 },
      }}
    >
      <Box
        sx={{
          width: 9,
          height: 9,
          borderRadius: "50%",
          bgcolor: STATUS_COLOR[plan.station_desc ?? ""] ?? "#94a3b8",
          flexShrink: 0,
        }}
      />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 600, lineHeight: 1.3 }}>
          {plan.pl_number}
        </Typography>
        {plan.pl_name && (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{
              display: "block",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {plan.pl_name}
          </Typography>
        )}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
        {formatDate(plan.approval_date, locale)}
      </Typography>
      {!plan.has_insights && (
        <Chip size="small" variant="outlined" color="warning" label="—" sx={{ height: 18, fontSize: "0.6rem" }} />
      )}
      {onFocus && (
        <Button
          size="small"
          startIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />}
          onClick={() => onFocus(plan.pl_number)}
          sx={{ textTransform: "none", fontSize: "0.7rem", minWidth: 0, px: 0.5 }}
        >
          {/* short — full label only on tooltip */}
        </Button>
      )}
    </Box>
  );
}

export default function AggregatedInsightsPanel({ data, onPlanFocus }: AggregatedInsightsPanelProps) {
  const { t, locale, lang } = useTranslation();
  const theme = useTheme();
  const isRtl = lang === "he";

  const insightsCount = useMemo(
    () => data.contributingPlans.filter((p) => p.has_insights).length,
    [data.contributingPlans],
  );

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2, direction: isRtl ? "rtl" : "ltr" }}>
      {/* Title + aggregated badge */}
      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
        <LayersIcon sx={{ color: theme.palette.primary.main }} fontSize="small" />
        <Typography variant="subtitle1" sx={{ fontWeight: 700, flex: 1 }}>
          {t("agg.title")}
        </Typography>
        <Chip size="small" color="primary" label={t("agg.aggregatedBadge")} />
      </Box>

      <Typography variant="caption" color="text.secondary" sx={{ mt: -1 }}>
        {t("agg.basedOn").replace("{n}", String(insightsCount))}
      </Typography>

      {/* AI summary box — best-effort Hebrew explanation. */}
      {data.ai_summary && (
        <Paper
          variant="outlined"
          sx={{
            p: 2,
            borderRadius: 2,
            borderColor: "primary.main",
            bgcolor: "action.hover",
          }}
        >
          <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, flexDirection: isRtl ? "row-reverse" : "row" }}>
            <AutoAwesomeIcon sx={{ fontSize: 18, color: "primary.main", mt: 0.3, flexShrink: 0 }} />
            <Typography variant="body2" sx={{ lineHeight: 1.8, textAlign: "start", whiteSpace: "pre-line" }}>
              {data.ai_summary}
            </Typography>
          </Box>
        </Paper>
      )}

      {/* Contributing plans: timeline + clickable list */}
      <Box>
        <Typography variant="subtitle2" color="primary" sx={{ mb: 1, display: "flex", alignItems: "center", gap: 0.5 }}>
          <LayersIcon sx={{ fontSize: 16 }} /> {t("agg.contributingPlans")} ({data.contributingPlans.length})
        </Typography>

        {/* Timeline (oldest → newest, LTR) */}
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, mb: 1.5, direction: "ltr", overflow: "hidden" }}>
          {[...data.contributingPlans].reverse().map((p, i, arr) => (
            <Box key={p.pl_number} sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
              <Tooltip title={`${p.pl_number} · ${p.station_desc ?? ""} · ${formatDate(p.approval_date, locale)}`}>
                <Box
                  sx={{
                    width: 11,
                    height: 11,
                    borderRadius: "50%",
                    bgcolor: STATUS_COLOR[p.station_desc ?? ""] ?? "#94a3b8",
                    border: "1px solid rgba(0,0,0,0.12)",
                    cursor: onPlanFocus ? "pointer" : "default",
                  }}
                  onClick={onPlanFocus ? () => onPlanFocus(p.pl_number) : undefined}
                />
              </Tooltip>
              {i < arr.length - 1 && (
                <Box sx={{ flex: 1, minWidth: 12, height: 2, bgcolor: "divider" }} />
              )}
            </Box>
          ))}
        </Box>

        {/* Plan rows */}
        <Paper variant="outlined" sx={{ borderRadius: 2 }}>
          {data.contributingPlans.map((p) => (
            <ContributingPlanRow key={p.pl_number} plan={p} locale={locale} onFocus={onPlanFocus} />
          ))}
        </Paper>
      </Box>

      <Divider />

      {/* Merged plan summary — same panel as single-plan view since merged
          is structurally identical. Per-field SourceBadge could be inlined
          here in a follow-up; today the contributing-plans header already
          gives the user attribution they need. */}
      {data.merged.plan_summary ? (
        <Box>
          <PlanInsightsPanel summary={data.merged.plan_summary} />
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 2 }}>
          {t("ai.noDesignations")}
        </Typography>
      )}
    </Box>
  );
}
