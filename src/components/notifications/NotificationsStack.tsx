import { useEffect, useRef } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Paper from "@mui/material/Paper";
import Button from "@mui/material/Button";
import Fab from "@mui/material/Fab";
import CircularProgress from "@mui/material/CircularProgress";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import CloseIcon from "@mui/icons-material/Close";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import { motion, AnimatePresence } from "framer-motion";
import { useNotifications, type AppNotification } from "../../contexts/NotificationsContext";
import { useSourceRefs } from "../../contexts/SourceRefsContext";
import { DRAWER_WIDTH, FLOAT_MARGIN } from "../../theme";
import SavedPlansStrip from "../layout/SavedPlansStrip";

const MotionBox = motion.create(Box);

interface NotificationsStackProps {
  drawerOpen: boolean;
  onPlanClick?: (planNumber: string) => void;
  savedPlansRefreshKey?: number;
  isMobile?: boolean;
  hidden?: boolean;
}

const AUTO_DISMISS_MS = 10_000;

export default function NotificationsStack({ drawerOpen, onPlanClick, savedPlansRefreshKey, isMobile, hidden }: NotificationsStackProps) {
  const { notifications, dismissNotification } = useNotifications();
  const { triggerablePlan, triggerSourceRefs } = useSourceRefs();
  const dismissTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    for (const notif of notifications) {
      if (notif.status !== "loading" && !dismissTimers.current.has(notif.id)) {
        const timer = setTimeout(() => {
          dismissNotification(notif.id);
          dismissTimers.current.delete(notif.id);
        }, AUTO_DISMISS_MS);
        dismissTimers.current.set(notif.id, timer);
      }
    }

    return () => {
      dismissTimers.current.forEach((timer) => clearTimeout(timer));
      dismissTimers.current.clear();
    };
  }, [notifications, dismissNotification]);

  const handleTrigger = () => {
    if (triggerablePlan) {
      triggerSourceRefs(triggerablePlan);
    }
  };

  const visibleNotifications = notifications.slice(-4);
  const showSavedPlans = !isMobile && !!onPlanClick;

  return (
    <MotionBox
      animate={{
        right: drawerOpen ? DRAWER_WIDTH + FLOAT_MARGIN * 2 + 4 : FLOAT_MARGIN + 8,
      }}
      transition={{ type: "spring", stiffness: 300, damping: 30 }}
      sx={{
        position: "fixed",
        bottom: 24,
        zIndex: 1400,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-end",
        gap: 1,
        direction: "ltr",
        pointerEvents: "none",
        visibility: hidden ? "hidden" : "visible",
        "& > *": { pointerEvents: "auto" },
      }}
    >
      <AnimatePresence>
        {triggerablePlan && (
          <motion.div
            key="trigger-fab"
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.5 }}
            transition={{ type: "spring", stiffness: 400, damping: 25 }}
            style={{ alignSelf: "flex-end" }}
          >
            <Tooltip title="מצא מקורות AI במסמך" placement="left">
              <Fab
                size="small"
                color="primary"
                onClick={handleTrigger}
                sx={{
                  boxShadow: 4,
                  "&:hover": { boxShadow: 6 },
                }}
              >
                <AutoAwesomeIcon sx={{ fontSize: 20 }} />
              </Fab>
            </Tooltip>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence mode="popLayout">
        {visibleNotifications.map((notif) => (
          <NotificationCard
            key={notif.id}
            notif={notif}
            onDismiss={dismissNotification}
          />
        ))}
      </AnimatePresence>

      {showSavedPlans && (
        <SavedPlansStrip
          onPlanClick={onPlanClick}
          refreshKey={savedPlansRefreshKey}
        />
      )}
    </MotionBox>
  );
}

const statusStyles = {
  loading: {
    bg: "#fef9c3",
    border: "#fde047",
    text: "#92400e",
  },
  success: {
    bg: "#dcfce7",
    border: "#86efac",
    text: "#166534",
  },
  warning: {
    bg: "#fef3c7",
    border: "#fcd34d",
    text: "#92400e",
  },
  error: {
    bg: "#fee2e2",
    border: "#fca5a5",
    text: "#991b1b",
  },
} as const;

function NotificationCard({
  notif,
  onDismiss,
}: {
  notif: AppNotification;
  onDismiss: (id: string) => void;
}) {
  const { status, message, planNumber, action } = notif;
  const style = statusStyles[status];

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 20, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -10, scale: 0.9 }}
      transition={{ type: "spring", stiffness: 400, damping: 25 }}
    >
      <Paper
        elevation={3}
        sx={{
          px: 1.5,
          py: 0.75,
          borderRadius: 2.5,
          display: "flex",
          alignItems: "center",
          gap: 1,
          bgcolor: style.bg,
          border: "1px solid",
          borderColor: style.border,
          width: 280,
          direction: "rtl",
        }}
      >
        {status === "loading" && (
          <CircularProgress size={16} thickness={5} sx={{ color: "#b45309", flexShrink: 0 }} />
        )}
        {status === "success" && (
          <CheckCircleIcon sx={{ fontSize: 18, color: "#16a34a", flexShrink: 0 }} />
        )}
        {status === "warning" && (
          <WarningAmberIcon sx={{ fontSize: 18, color: "#d97706", flexShrink: 0 }} />
        )}
        {status === "error" && (
          <ErrorOutlineIcon sx={{ fontSize: 18, color: "#dc2626", flexShrink: 0 }} />
        )}

        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            variant="caption"
            sx={{
              fontWeight: 600,
              color: style.text,
              fontSize: "0.73rem",
              lineHeight: 1.3,
              display: "block",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {message}
          </Typography>
          {planNumber && (
            <Typography
              variant="caption"
              sx={{
                color: style.text,
                fontSize: "0.65rem",
                opacity: 0.8,
                display: "block",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              תוכנית {planNumber}
            </Typography>
          )}
        </Box>

        {action && (
          <Button
            size="small"
            onClick={() => action.onClick()}
            sx={{
              minWidth: "auto",
              px: 1,
              py: 0.25,
              fontSize: "0.68rem",
              fontWeight: 700,
              color: style.text,
              bgcolor: `${style.border}33`,
              borderRadius: 1.5,
              "&:hover": { bgcolor: `${style.border}55` },
            }}
          >
            {action.label}
          </Button>
        )}

        <IconButton
          size="small"
          onClick={() => onDismiss(notif.id)}
          sx={{
            p: 0.25,
            color: style.text,
            opacity: status === "loading" ? 0 : 0.5,
            pointerEvents: status === "loading" ? "none" : "auto",
            "&:hover": { opacity: 1 },
          }}
        >
          <CloseIcon sx={{ fontSize: 14 }} />
        </IconButton>
      </Paper>
    </motion.div>
  );
}
