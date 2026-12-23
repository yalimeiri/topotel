import Dialog from "@mui/material/Dialog";
import DialogTitle from "@mui/material/DialogTitle";
import DialogContent from "@mui/material/DialogContent";
import DialogActions from "@mui/material/DialogActions";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import { ParcelProperties } from "../types/parcel";
import { useTranslation } from "../i18n";
import { useIsMobile } from "../hooks/useIsMobile";
import { glass, radius, FLOAT_MARGIN } from "../theme";

interface DatabaseDialogProps {
  open: boolean;
  onClose: () => void;
  parcel: ParcelProperties | null;
}

export default function DatabaseDialog({ open, onClose, parcel }: DatabaseDialogProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();

  if (!parcel) return null;

  const planNumber = parcel.pl_number || parcel.planId;
  const url = `https://mavat.iplan.gov.il/SV3/1/${planNumber}`;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullScreen={false}
      fullWidth={!isMobile}
      maxWidth={isMobile ? undefined : "xl"}
      PaperProps={{
        sx: {
          height: isMobile ? `calc(100vh - ${FLOAT_MARGIN * 2}px)` : "90vh",
          width: isMobile ? `calc(100vw - ${FLOAT_MARGIN * 2}px)` : undefined,
          maxHeight: isMobile ? `calc(100vh - ${FLOAT_MARGIN * 2}px)` : undefined,
          borderRadius: `${radius.lg}px`,
          backgroundColor: glass.light,
          backdropFilter: glass.blur,
          WebkitBackdropFilter: glass.blur,
          border: glass.border,
          overflow: "hidden",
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
      <DialogTitle sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <Typography variant="h6">{t("db.title")} {planNumber}</Typography>
      </DialogTitle>
      <DialogContent dividers sx={{ p: 0, borderColor: "rgba(0,0,0,0.06)" }}>
         <Box sx={{ width: "100%", height: "100%" }}>
           <iframe
             src={url}
             title={`${t("drawer.plan")} ${planNumber}`}
             style={{ width: "100%", height: "100%", border: "none" }}
           />
         </Box>
      </DialogContent>
      <DialogActions sx={{ p: 1.5 }}>
        <Button
          onClick={onClose}
          color="primary"
          variant="contained"
          sx={{ borderRadius: `${radius.md}px` }}
        >
          {t("db.close")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
