import { useState } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Collapse from "@mui/material/Collapse";
import CircularProgress from "@mui/material/CircularProgress";
import SearchIcon from "@mui/icons-material/Search";
import PlaceIcon from "@mui/icons-material/Place";
import StorageIcon from "@mui/icons-material/Storage";
import TravelExploreIcon from "@mui/icons-material/TravelExplore";
import DescriptionIcon from "@mui/icons-material/Description";
import BarChartIcon from "@mui/icons-material/BarChart";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import ErrorIcon from "@mui/icons-material/Error";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { AnimatePresence, motion } from "framer-motion";
import { radius } from "../../theme";

const MotionBox = motion.create(Box);

export interface ToolStep {
  name: string;
  displayName: string;
  status: "running" | "done" | "error";
  args?: Record<string, string>;
  summary?: string;
  durationMs?: number;
}

interface ToolTimelineProps {
  steps: ToolStep[];
  collapsed?: boolean;
  thinkingLabel?: string | null;
}

const TOOL_ICONS: Record<string, typeof SearchIcon> = {
  search_plans: SearchIcon,
  search_designations: StorageIcon,
  search_lots: StorageIcon,
  vector_search: TravelExploreIcon,
  count_and_aggregate: BarChartIcon,
  search_by_area: PlaceIcon,
  rag_search: DescriptionIcon,
};

function TimelineNode({ status }: { status: ToolStep["status"] }) {
  if (status === "done") {
    return (
      <CheckCircleIcon
        sx={{ fontSize: 14, color: "success.main", flexShrink: 0 }}
      />
    );
  }
  if (status === "error") {
    return (
      <ErrorIcon sx={{ fontSize: 14, color: "error.main", flexShrink: 0 }} />
    );
  }
  return (
    <CircularProgress size={12} thickness={5} sx={{ color: "primary.main", flexShrink: 0 }} />
  );
}

function ToolStepRow({ step, isLast }: { step: ToolStep; isLast: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const Icon = TOOL_ICONS[step.name] ?? SearchIcon;
  const hasDetails = step.args && Object.keys(step.args).length > 0;

  return (
    <MotionBox
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }}
      sx={{ position: "relative" }}
    >
      <Box sx={{ display: "flex", gap: 1 }}>
        {/* Timeline rail */}
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            pt: 0.4,
            width: 14,
            flexShrink: 0,
          }}
        >
          <TimelineNode status={step.status} />
          {!isLast && (
            <Box
              sx={{
                flex: 1,
                width: 1.5,
                bgcolor: step.status === "done" ? "success.light" : "divider",
                mt: 0.3,
                mb: 0.3,
                borderRadius: 1,
                minHeight: 12,
                transition: "background-color 0.3s",
              }}
            />
          )}
        </Box>

        {/* Content */}
        <Box sx={{ flex: 1, pb: isLast ? 0 : 0.5, minWidth: 0 }}>
          <Box
            onClick={() => hasDetails && setExpanded((e) => !e)}
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 0.75,
              py: 0.25,
              px: 0.5,
              borderRadius: `${radius.sm}px`,
              cursor: hasDetails ? "pointer" : "default",
              transition: "background 0.15s",
              "&:hover": hasDetails ? { bgcolor: "rgba(0,0,0,0.03)" } : {},
            }}
          >
            <Icon sx={{ fontSize: 13, color: "text.secondary", flexShrink: 0 }} />

            <Typography
              variant="caption"
              sx={{
                flex: 1,
                fontWeight: 500,
                color: step.status === "running" ? "primary.main" : "text.primary",
                fontSize: "0.72rem",
                lineHeight: 1.3,
              }}
            >
              {step.displayName}
              {step.status === "running" && (
                <Box
                  component="span"
                  sx={{
                    display: "inline-block",
                    ml: 0.5,
                    fontSize: "0.65rem",
                    color: "text.disabled",
                    animation: "ellipsis 1.4s steps(4, end) infinite",
                    "@keyframes ellipsis": {
                      "0%": { content: "''" },
                      "25%": { content: "'.'" },
                      "50%": { content: "'..'" },
                      "75%": { content: "'...'" },
                      "100%": { content: "''" },
                    },
                    "&::after": { content: "'...'" },
                  }}
                />
              )}
            </Typography>

            {step.status === "done" && (
              <Typography variant="caption" sx={{ fontSize: "0.63rem", color: "success.main", fontWeight: 500, flexShrink: 0 }}>
                {step.summary}
              </Typography>
            )}

            {hasDetails && (
              <ExpandMoreIcon
                sx={{
                  fontSize: 13,
                  color: "text.disabled",
                  transform: expanded ? "rotate(180deg)" : "none",
                  transition: "transform 0.2s",
                  flexShrink: 0,
                }}
              />
            )}
          </Box>

          {hasDetails && (
            <Collapse in={expanded}>
              <Box sx={{ pl: 2.5, pb: 0.25 }}>
                {Object.entries(step.args!).map(([key, val]) => (
                  <Typography
                    key={key}
                    variant="caption"
                    sx={{ fontSize: "0.62rem", color: "text.disabled", display: "block", lineHeight: 1.5 }}
                  >
                    {key}: <span style={{ color: "rgba(0,0,0,0.6)" }}>{val}</span>
                  </Typography>
                ))}
              </Box>
            </Collapse>
          )}
        </Box>
      </Box>
    </MotionBox>
  );
}

export default function ToolTimeline({ steps, collapsed = false, thinkingLabel = null }: ToolTimelineProps) {
  const totalTools = steps.length;

  if (totalTools === 0 && !thinkingLabel) return null;

  if (collapsed && totalTools > 0) {
    const toolNames = steps.map((s) => s.displayName);
    const uniqueNames = [...new Set(toolNames)];

    return (
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 0.5,
          px: 1,
          py: 0.4,
          borderRadius: `${radius.md}px`,
          bgcolor: "rgba(6, 182, 212, 0.05)",
          border: "1px solid rgba(6, 182, 212, 0.12)",
          width: "fit-content",
          maxWidth: "100%",
        }}
      >
        {uniqueNames.map((name) => {
          const step = steps.find((s) => s.displayName === name)!;
          const Icon = TOOL_ICONS[step.name] ?? SearchIcon;
          return (
            <Box key={name} sx={{ display: "flex", alignItems: "center", gap: 0.3 }}>
              <Icon sx={{ fontSize: 11, color: "text.disabled" }} />
              <Typography variant="caption" sx={{ fontSize: "0.62rem", color: "text.secondary" }}>
                {name}
              </Typography>
            </Box>
          );
        })}
      </Box>
    );
  }

  return (
    <Box
      sx={{
        py: 0.5,
        px: 0.5,
        borderRadius: `${radius.sm}px`,
        bgcolor: "rgba(248, 250, 252, 0.8)",
      }}
    >
      <AnimatePresence mode="popLayout">
        {steps.map((step, i) => (
          <ToolStepRow key={`${step.name}-${i}`} step={step} isLast={!thinkingLabel && i === steps.length - 1} />
        ))}
        {thinkingLabel && (
          <MotionBox
            key="thinking-step"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.3, px: 0.5 }}>
              <CircularProgress size={12} thickness={5} sx={{ color: "primary.main", flexShrink: 0 }} />
              <Typography
                variant="caption"
                sx={{ fontWeight: 500, color: "primary.main", fontSize: "0.72rem" }}
              >
                {thinkingLabel}
              </Typography>
            </Box>
          </MotionBox>
        )}
      </AnimatePresence>
    </Box>
  );
}
