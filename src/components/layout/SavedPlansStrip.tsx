import { useState, useEffect, useCallback } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import Collapse from "@mui/material/Collapse";
import BookmarkIcon from "@mui/icons-material/Bookmark";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import CloseIcon from "@mui/icons-material/Close";
import { useTranslation } from "../../i18n";
import { apiFetch } from "../../lib/apiClient";
import { glass, radius } from "../../theme";

interface SavedPlan {
  planNumber: string;
  planName: string | null;
  city: string | null;
  savedAt: string;
}

interface SavedPlansStripProps {
  onPlanClick: (planNumber: string) => void;
  refreshKey?: number;
}

export default function SavedPlansStrip({ onPlanClick, refreshKey }: SavedPlansStripProps) {
  const { t } = useTranslation();
  const [plans, setPlans] = useState<SavedPlan[]>([]);
  const [expanded, setExpanded] = useState(true);
  const [loaded, setLoaded] = useState(false);

  const loadPlans = useCallback(async () => {
    try {
      const res = await apiFetch("/api/user/saved-plans");
      if (res.ok) setPlans(await res.json());
    } catch {
      // ignore
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    loadPlans();
  }, [loadPlans, refreshKey]);

  const handleRemove = useCallback(async (planNumber: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const res = await apiFetch(`/api/user/saved-plans/${encodeURIComponent(planNumber)}`, { method: "DELETE" });
    if (res.ok) setPlans(await res.json());
  }, []);

  if (!loaded || plans.length === 0) return null;

  return (
    <Box
      sx={{
        width: 280,
        direction: "rtl",
        borderRadius: `${radius.lg}px`,
        backdropFilter: glass.blur,
        backgroundColor: glass.light,
        border: glass.border,
        boxShadow: glass.shadowElevated,
        overflow: "hidden",
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          px: 1.5,
          py: 0.5,
          cursor: "pointer",
          "&:hover": { bgcolor: "action.hover" },
        }}
        onClick={() => setExpanded((v) => !v)}
      >
        <BookmarkIcon sx={{ fontSize: 18, mr: 0.5, color: "primary.main" }} />
        <Typography variant="caption" sx={{ fontWeight: 600, flex: 1, whiteSpace: "nowrap" }}>
          {t("savedStrip.title")} ({plans.length})
        </Typography>
        <IconButton size="small" sx={{ ml: 0.5, p: 0.25 }}>
          {expanded ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
        </IconButton>
      </Box>

      <Collapse in={expanded}>
        <Box
          sx={{
            display: "flex",
            flexWrap: "wrap",
            gap: 0.75,
            px: 1.5,
            pb: 1,
            pt: 0.5,
            maxHeight: 120,
            overflowY: "auto",
            "&::-webkit-scrollbar": { width: 4 },
            "&::-webkit-scrollbar-thumb": { bgcolor: "action.selected", borderRadius: 2 },
          }}
        >
          {plans.map((plan) => (
            <Chip
              key={plan.planNumber}
              label={
                <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                  <Typography variant="caption" sx={{ fontWeight: 600, fontFamily: "monospace", fontSize: "0.7rem" }}>
                    {plan.planNumber}
                  </Typography>
                  {plan.city && (
                    <Typography variant="caption" sx={{ color: "text.secondary", fontSize: "0.65rem" }}>
                      {plan.city}
                    </Typography>
                  )}
                </Box>
              }
              onClick={() => onPlanClick(plan.planNumber)}
              onDelete={(e) => handleRemove(plan.planNumber, e as any)}
              deleteIcon={<CloseIcon sx={{ fontSize: "14px !important" }} />}
              size="small"
              variant="outlined"
              sx={{
                height: 28,
                direction: "ltr",
                borderRadius: `${radius.sm}px`,
                bgcolor: "background.paper",
                flexShrink: 0,
                "&:hover": { bgcolor: "action.hover" },
              }}
            />
          ))}
        </Box>
      </Collapse>
    </Box>
  );
}
