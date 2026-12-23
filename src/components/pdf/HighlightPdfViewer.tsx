import { useState, useEffect, useRef } from "react";
import Dialog from "@mui/material/Dialog";
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import Tooltip from "@mui/material/Tooltip";
import Chip from "@mui/material/Chip";
import CloseIcon from "@mui/icons-material/Close";
import DownloadIcon from "@mui/icons-material/Download";
import { keyframes } from "@mui/system";
import { glass, radius, FLOAT_MARGIN } from "../../theme";
import { useTranslation } from "../../i18n";

const pulseGlow = keyframes`
  0% { box-shadow: inset 0 0 0 3px rgba(255, 213, 79, 0.9); }
  100% { box-shadow: inset 0 0 0 3px rgba(255, 213, 79, 0); }
`;

interface HighlightPdfViewerProps {
  open: boolean;
  onClose: () => void;
  pdfUrl: string;
  planNumber: string;
  page?: number;
  highlightText?: string;
  title?: string;
}

export default function HighlightPdfViewer({
  open,
  onClose,
  pdfUrl,
  planNumber,
  page = 1,
  highlightText,
  title,
}: HighlightPdfViewerProps) {
  const { t } = useTranslation();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [showGlow, setShowGlow] = useState(false);

  const displayTitle = title ?? `${t("drawer.planDocument")} — ${planNumber}`;

  useEffect(() => {
    if (!open) { setShowGlow(false); return; }
    setShowGlow(true);
    const timer = setTimeout(() => setShowGlow(false), 1500);
    return () => clearTimeout(timer);
  }, [open]);

  const pdfSrc = `${pdfUrl}#page=${page}`;

  if (!open) return null;

  return (
    <Dialog
      fullScreen={false}
      open={open}
      onClose={onClose}
      maxWidth={false}
      PaperProps={{
        sx: {
          width: `calc(100vw - ${FLOAT_MARGIN * 2}px)`,
          height: `calc(100vh - ${FLOAT_MARGIN * 2}px)`,
          maxWidth: `calc(100vw - ${FLOAT_MARGIN * 2}px)`,
          maxHeight: `calc(100vh - ${FLOAT_MARGIN * 2}px)`,
          borderRadius: `${radius.lg}px`,
          overflow: "hidden",
          m: 0,
        },
      }}
      slotProps={{
        backdrop: {
          sx: {
            backgroundColor: "rgba(15, 23, 42, 0.5)",
            backdropFilter: "blur(4px)",
          },
        },
      }}
    >
      {/* Header */}
      <Box
        sx={{
          backgroundColor: glass.dark,
          backdropFilter: glass.blur,
          color: "#fff",
          display: "flex",
          alignItems: "center",
          px: 2,
          py: 1,
          gap: 1,
        }}
      >
        <Typography variant="subtitle1" sx={{ flex: 1, fontWeight: 600, color: "white" }}>
          {displayTitle}
        </Typography>

        {highlightText && (
          <Chip
            label={highlightText.length > 40 ? highlightText.slice(0, 40) + "…" : highlightText}
            size="small"
            sx={{
              maxWidth: 280,
              bgcolor: "rgba(255,255,255,0.1)",
              color: "rgba(255,255,255,0.8)",
              fontSize: "0.75rem",
            }}
          />
        )}

        <Chip
          label={`עמ׳ ${page}`}
          size="small"
          sx={{
            bgcolor: "rgba(255,213,79,0.2)",
            color: "#ffd54f",
            border: "1px solid rgba(255,213,79,0.4)",
            fontWeight: 600,
          }}
        />

        <Tooltip title={t("drawer.downloadPdf")}>
          <IconButton
            component="a"
            href={pdfUrl}
            download={`${planNumber}.pdf`}
            size="small"
            sx={{ color: "rgba(255,255,255,0.7)", "&:hover": { color: "#fff" } }}
          >
            <DownloadIcon />
          </IconButton>
        </Tooltip>
        <Tooltip title={t("db.close")}>
          <IconButton onClick={onClose} size="small" sx={{ color: "rgba(255,255,255,0.7)", "&:hover": { color: "#fff" } }}>
            <CloseIcon />
          </IconButton>
        </Tooltip>
      </Box>

      {/* PDF via Chrome's built-in viewer */}
      <Box
        sx={{
          flex: 1,
          position: "relative",
          minHeight: 0,
          animation: showGlow ? `${pulseGlow} 1.2s ease-out` : "none",
          borderRadius: "0 0 4px 4px",
        }}
      >
        <iframe
          ref={iframeRef}
          src={pdfSrc}
          style={{
            width: "100%",
            height: "100%",
            border: "none",
            display: "block",
          }}
          title={displayTitle}
        />
      </Box>
    </Dialog>
  );
}
