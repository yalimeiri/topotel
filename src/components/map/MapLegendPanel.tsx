import { useEffect, useMemo, useState } from "react";
import Box from "@mui/material/Box";
import ClickAwayListener from "@mui/material/ClickAwayListener";
import Divider from "@mui/material/Divider";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import InputBase from "@mui/material/InputBase";
import Typography from "@mui/material/Typography";
import SearchIcon from "@mui/icons-material/Search";
import CloseIcon from "@mui/icons-material/Close";
import { AnimatePresence, motion } from "framer-motion";
import { useTranslation } from "../../i18n";
import { glass, radius } from "../../theme";
import {
  MAVAT_DESIGNATION_STYLES,
  type MavatDesignationStyle,
} from "../../constants/mavatDesignationStyles";
import {
  PLAN_STATUS_BUCKET_ORDER,
  PLAN_STATUS_BUCKET_VISUALS,
  PLAN_STATUS_OPTIONS,
} from "../../constants/planStatus";
import { getDesignationLegendSwatchSx } from "./legendStyleUtils";

const MotionBox = motion.create(Box);

interface MapLegendPanelProps {
  open: boolean;
  onClose: () => void;
  isMobile?: boolean;
}

function BoundaryLineSample({
  color,
  opacity,
  dashArray,
}: {
  color: string;
  opacity: number;
  dashArray: readonly number[];
}) {
  return (
    <svg width="80" height="14" viewBox="0 0 80 14" aria-hidden="true">
      <line
        x1="4"
        y1="7"
        x2="76"
        y2="7"
        stroke={color}
        strokeOpacity={opacity}
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={dashArray.join(" ")}
      />
    </svg>
  );
}

function DesignationRow({ style }: { style: MavatDesignationStyle }) {
  const { t } = useTranslation();

  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1.25,
        py: 0.75,
        px: 1,
        borderRadius: `${radius.md}px`,
        border: "1px solid rgba(148, 163, 184, 0.18)",
        bgcolor: "rgba(255,255,255,0.52)",
      }}
    >
      <Box sx={getDesignationLegendSwatchSx(style)} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="body2" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
          {style.label}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {`${t("map.legend.codePrefix")} ${style.code}`}
        </Typography>
      </Box>
    </Box>
  );
}

function LegendContent({
  search,
  onSearchChange,
  onClose,
}: {
  search: string;
  onSearchChange: (value: string) => void;
  onClose: () => void;
}) {
  const { t, lang } = useTranslation();
  const isRtl = lang === "he";

  const groupedStatuses = useMemo(
    () =>
      PLAN_STATUS_BUCKET_ORDER.map((bucket) => ({
        bucket,
        visual: PLAN_STATUS_BUCKET_VISUALS[bucket],
        items: PLAN_STATUS_OPTIONS.filter((opt) => opt.bucket === bucket),
      })),
    [],
  );

  const filteredDesignations = useMemo(() => {
    const query = search.trim().toLowerCase();
    const sorted = [...MAVAT_DESIGNATION_STYLES].sort((a, b) =>
      a.label.localeCompare(b.label, "he"),
    );

    if (!query) return sorted;

    return sorted.filter((style) => {
      const label = style.label.toLowerCase();
      return label.includes(query) || String(style.code).includes(query);
    });
  }, [search]);

  return (
    <Box
      dir={isRtl ? "rtl" : "ltr"}
      sx={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "flex-start",
          gap: 1,
          p: 2,
          pb: 1.25,
        }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.15 }}>
            {t("map.legend.title")}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
            {t("map.legend.helper")}
          </Typography>
        </Box>
        <IconButton onClick={onClose} size="small" sx={{ borderRadius: `${radius.sm}px` }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>

      <Box sx={{ px: 2, pb: 1.5 }}>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: 1,
            px: 1.25,
            py: 0.75,
            borderRadius: `${radius.xl}px`,
            border: "1px solid rgba(148, 163, 184, 0.22)",
            bgcolor: "rgba(255,255,255,0.62)",
          }}
        >
          <SearchIcon sx={{ fontSize: 18, color: "text.secondary" }} />
          <InputBase
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder={t("map.legend.searchPlaceholder")}
            fullWidth
            inputProps={{ "aria-label": t("map.legend.searchPlaceholder") }}
          />
        </Box>
      </Box>

      <Divider sx={{ opacity: 0.35 }} />

      <Box sx={{ flex: 1, overflowY: "auto", px: 2, py: 1.5 }}>
        <Typography variant="overline" sx={{ color: "text.secondary", fontWeight: 800 }}>
          {t("map.legend.boundaries")}
        </Typography>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.25, mt: 0.75 }}>
          {groupedStatuses.map(({ bucket, visual, items }) => (
            <Box
              key={bucket}
              sx={{
                p: 1.25,
                borderRadius: `${radius.md}px`,
                border: "1px solid rgba(148, 163, 184, 0.18)",
                bgcolor: "rgba(255,255,255,0.5)",
              }}
            >
              <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary" }}>
                {t(visual.legendGroupKey)}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.35 }}>
                {t(visual.legendDescriptionKey)}
              </Typography>
              <Box sx={{ display: "flex", flexDirection: "column", gap: 0.9, mt: 1 }}>
                {items.map((opt) => (
                  <Box key={opt.value} sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
                    <BoundaryLineSample
                      color={visual.strokeColor}
                      opacity={visual.strokeOpacity}
                      dashArray={visual.dashArray}
                    />
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {t(opt.i18nKey)}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Box>
          ))}
        </Box>

        <Typography variant="overline" sx={{ color: "text.secondary", fontWeight: 800, mt: 2.5, display: "block" }}>
          {t("map.legend.designations")}
        </Typography>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75, mt: 0.75 }}>
          {filteredDesignations.map((style) => (
            <DesignationRow key={style.code} style={style} />
          ))}
          {filteredDesignations.length === 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
              {t("map.legend.noMatches")}
            </Typography>
          )}
        </Box>
      </Box>
    </Box>
  );
}

export default function MapLegendPanel({
  open,
  onClose,
  isMobile = false,
}: MapLegendPanelProps) {
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!open) setSearch("");
  }, [open]);

  if (isMobile) {
    return (
      <Drawer
        anchor="bottom"
        open={open}
        onClose={onClose}
        PaperProps={{
          sx: {
            height: "min(82vh, calc(100vh - 16px))",
            borderTopLeftRadius: `${radius.lg}px`,
            borderTopRightRadius: `${radius.lg}px`,
            overflow: "hidden",
          },
        }}
      >
        <LegendContent search={search} onSearchChange={setSearch} onClose={onClose} />
      </Drawer>
    );
  }

  return (
    <AnimatePresence>
      {open && (
        <ClickAwayListener onClickAway={onClose}>
          <MotionBox
            initial={{ x: -24, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -24, opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            sx={{
              position: "absolute",
              top: 12,
              left: 12,
              width: 392,
              maxWidth: "min(392px, calc(100vw - 24px))",
              height: "calc(100% - 24px)",
              zIndex: 21,
              backgroundColor: glass.light,
              backdropFilter: glass.blur,
              WebkitBackdropFilter: glass.blur,
              border: glass.border,
              borderRadius: `${radius.lg}px`,
              boxShadow: glass.shadowElevated,
              overflow: "hidden",
            }}
          >
            <LegendContent search={search} onSearchChange={setSearch} onClose={onClose} />
          </MotionBox>
        </ClickAwayListener>
      )}
    </AnimatePresence>
  );
}
