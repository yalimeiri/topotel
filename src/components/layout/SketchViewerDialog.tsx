import Dialog from "@mui/material/Dialog";
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import Tooltip from "@mui/material/Tooltip";
import CloseIcon from "@mui/icons-material/Close";
import DownloadIcon from "@mui/icons-material/Download";
import { useTranslation } from "../../i18n";
import { glass, radius, FLOAT_MARGIN } from "../../theme";

interface SketchViewerDialogProps {
  open: boolean;
  onClose: () => void;
  pdfUrl: string;
  planNumber: string;
  title?: string;
  downloadName?: string;
}

export default function SketchViewerDialog({
  open,
  onClose,
  pdfUrl,
  planNumber,
  title,
  downloadName,
}: SketchViewerDialogProps) {
  const { t } = useTranslation();
  const displayTitle = title ?? `${t("drawer.sketch")} — ${t("drawer.plan")} ${planNumber}`;
  const filename = downloadName ?? `${planNumber}-sketch.pdf`;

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
        <Tooltip title={t("drawer.downloadPdf")}>
          <IconButton
            component="a"
            href={pdfUrl}
            download={filename}
            size="small"
            sx={{ color: "rgba(255,255,255,0.7)", "&:hover": { color: "#fff" } }}
          >
            <DownloadIcon />
          </IconButton>
        </Tooltip>
        <Tooltip title={t("db.close")}>
          <IconButton edge="end" onClick={onClose} size="small" sx={{ color: "rgba(255,255,255,0.7)", "&:hover": { color: "#fff" } }}>
            <CloseIcon />
          </IconButton>
        </Tooltip>
      </Box>
      <Box sx={{ width: "100%", flex: 1, minHeight: 0 }}>
        <iframe
          src={`${pdfUrl}#toolbar=0&navpanes=0&scrollbar=1`}
          title={displayTitle}
          width="100%"
          height="100%"
          style={{ border: "none", display: "block" }}
        />
      </Box>
    </Dialog>
  );
}
