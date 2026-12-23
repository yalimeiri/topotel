import Alert from "@mui/material/Alert";
import AlertTitle from "@mui/material/AlertTitle";
import Box from "@mui/material/Box";
import { useTranslation } from "../../i18n";
import type { PlanVersionInfo } from "../../types/planVersion";

interface PlanVersionBannerProps {
  version: PlanVersionInfo | null;
}

/**
 * Inline banner shown inside PlanningDrawer when the ArcGIS-reported plan
 * version differs from the version we have stored in GCS/BigQuery.
 *
 * Renders nothing when `version` is null (staleness unknown) or when
 * `is_stale` is false.
 */
export default function PlanVersionBanner({ version }: PlanVersionBannerProps) {
  const { t } = useTranslation();

  if (!version || !version.is_stale) return null;

  return (
    <Box sx={{ px: 2, pt: 1 }}>
      <Alert severity="warning" variant="outlined" sx={{ fontSize: "0.8rem" }}>
        <AlertTitle sx={{ fontSize: "0.85rem", fontWeight: 700, mb: 0.5 }}>
          {t("banner.stalePlan.title")}
        </AlertTitle>
        {t("banner.stalePlan.body")}
      </Alert>
    </Box>
  );
}
