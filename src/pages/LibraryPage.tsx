import { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import InputBase from "@mui/material/InputBase";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Chip from "@mui/material/Chip";
import Accordion from "@mui/material/Accordion";
import AccordionSummary from "@mui/material/AccordionSummary";
import AccordionDetails from "@mui/material/AccordionDetails";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Skeleton from "@mui/material/Skeleton";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import Alert from "@mui/material/Alert";
import Divider from "@mui/material/Divider";
import { apiFetch } from "../lib/apiClient";
import { useNavigate } from "react-router-dom";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import FolderZipIcon from "@mui/icons-material/FolderZip";
import SearchIcon from "@mui/icons-material/Search";
import FilterAltOffIcon from "@mui/icons-material/FilterAltOff";
import FolderOpenIcon from "@mui/icons-material/FolderOpen";
import MapIcon from "@mui/icons-material/Map";
import { styled, alpha } from "@mui/material/styles";
import TopBar from "../components/layout/TopBar";
import BottomNav from "../components/layout/BottomNav";
import { useTranslation } from "../i18n";
import { useIsMobile } from "../hooks/useIsMobile";
import Toolbar from "@mui/material/Toolbar";
import { BOTTOM_NAV_HEIGHT, MOBILE_TOPBAR_HEIGHT, glass, radius } from "../theme";
import AdminPanel from "../components/admin/AdminPanel";
import { useNotifications } from "../contexts/NotificationsContext";
import { useAuth } from "../contexts/AuthContext";

const ALLOWED_ADMIN_EMAIL = "yotamc19@gmail.com";

interface PlanFile {
  planNumber: string | null;
  planName: string;
  city: string;
  citySlug: string;
  instructionsPath: string | null;
  instructionsSize: number;
  sketchesPath: string | null;
  sketchesSize: number;
  updatedAt: string | null;
}

interface LibraryData {
  cities: Record<string, PlanFile[]>;
  totalCount: number;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Normalize city name for dedup: collapse hyphens → spaces, collapse multiple spaces. */
function normalizeCityName(city: string): string {
  return city.replace(/-/g, " ").replace(/\s+/g, " ").trim();
}

/** Merge cities that differ only in hyphens vs spaces, preferring the hyphen-free display name. */
function mergeCitiesByName(cities: Record<string, PlanFile[]>): Record<string, PlanFile[]> {
  const groups = new Map<string, { displayName: string; plans: PlanFile[] }>();

  for (const [city, plans] of Object.entries(cities)) {
    const key = normalizeCityName(city);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, { displayName: city, plans: [...plans] });
    } else {
      // Prefer the hyphen-free variant as the display name
      if (!city.includes("-") && existing.displayName.includes("-")) {
        existing.displayName = city;
      }
      existing.plans.push(...plans);
    }
  }

  const result: Record<string, PlanFile[]> = {};
  for (const { displayName, plans } of groups.values()) {
    result[displayName] = plans;
  }
  return result;
}

const SearchBox = styled("div")(({ theme }) => ({
  borderRadius: radius.xl,
  backgroundColor: glass.light,
  backdropFilter: glass.blur,
  border: glass.border,
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(0.5),
  paddingInline: theme.spacing(1.5),
  "&:focus-within": {
    borderColor: theme.palette.secondary.main,
    boxShadow: `0 0 0 2px ${alpha(theme.palette.secondary.main, 0.2)}`,
  },
}));

import DescriptionIcon from "@mui/icons-material/Description";
import BrushIcon from "@mui/icons-material/Brush";

function SkeletonRows() {
  return (
    <>
      {[1, 2, 3, 4, 5].map((i) => (
        <Box key={i} sx={{ mb: 2 }}>
          <Skeleton variant="rounded" height={56} sx={{ mb: 1, borderRadius: `${radius.md}px` }} />
        </Box>
      ))}
    </>
  );
}

interface CitySectionProps {
  city: string;
  plans: PlanFile[];
  defaultExpanded?: boolean;
}

const CitySection = memo(function CitySection({ city, plans, defaultExpanded = false }: CitySectionProps) {
  const { t } = useTranslation();
  const { notify } = useNotifications();
  const navigate = useNavigate();
  const [downloading, setDownloading] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [defaultExpanded]);

  const handleDownloadCity = useCallback(async () => {
    setDownloading(true);
    try {
      const res = await apiFetch(`/api/library/download-city/${encodeURIComponent(city)}`);
      if (!res.ok) throw new Error("Download failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${city}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      notify("error", "Failed to download ZIP");
    } finally {
      setDownloading(false);
    }
  }, [city, notify]);

  const handleDownloadFile = useCallback((gcsPath: string) => {
    const a = document.createElement("a");
    a.href = `/plans/${gcsPath}`;
    a.download = gcsPath.split("/").pop() ?? "plan.pdf";
    a.click();
  }, []);

  return (
    <Accordion
      expanded={expanded}
      onChange={(_, nextExpanded) => setExpanded(nextExpanded)}
      disableGutters
      elevation={0}
      slotProps={{ transition: { unmountOnExit: true } }}
      sx={{
        backgroundColor: glass.light,
        backdropFilter: glass.blur,
        WebkitBackdropFilter: glass.blur,
        border: glass.border,
        borderRadius: `${radius.md}px !important`,
        mb: 1.5,
        "&::before": { display: "none" },
        overflow: "hidden",
        boxShadow: glass.shadow,
      }}
    >
      <AccordionSummary
        expandIcon={<ExpandMoreIcon />}
        sx={{
          px: 2.5,
          py: 0.5,
          "& .MuiAccordionSummary-content": { alignItems: "center", gap: 1.5 },
        }}
      >
        <FolderOpenIcon sx={{ fontSize: 20, color: "primary.main" }} />
        <Typography variant="subtitle1" fontWeight={600} sx={{ direction: "rtl", flexGrow: 1 }}>
          {city}
        </Typography>
        <Chip
          label={`${plans.length} ${t("library.plans")}`}
          size="small"
          variant="filled"
          color="primary"
          sx={{ fontSize: "0.72rem" }}
        />
        <Tooltip title={downloading ? t("library.downloadingZip") : t("library.downloadCity")}>
          <Box
            component="span"
            onClick={(e: React.MouseEvent) => { e.stopPropagation(); if (!downloading) handleDownloadCity(); }}
            sx={{
              ml: 0.5,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: downloading ? "default" : "pointer",
              color: downloading ? "action.disabled" : "primary.main",
              borderRadius: "50%",
              p: 0.5,
              "&:hover": downloading ? {} : { bgcolor: "action.hover" },
            }}
          >
            <FolderZipIcon sx={{ fontSize: 18 }} />
          </Box>
        </Tooltip>
      </AccordionSummary>

      {expanded ? (
        <AccordionDetails sx={{ p: 0 }}>
          <Divider sx={{ opacity: 0.3 }} />
          <Box sx={{ overflowX: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ bgcolor: "rgba(0,0,0,0.02)" }}>
                  <TableCell align="right" sx={{ fontWeight: 600, fontSize: "0.75rem", color: "text.secondary", py: 1 }}>
                    {t("library.planNumber")}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, fontSize: "0.75rem", color: "text.secondary", py: 1 }}>
                    {t("library.planName")}
                  </TableCell>
                  <TableCell align="center" sx={{ fontWeight: 600, fontSize: "0.75rem", color: "text.secondary", py: 1 }}>
                    {t("library.fileType.instructions")}
                  </TableCell>
                  <TableCell align="center" sx={{ fontWeight: 600, fontSize: "0.75rem", color: "text.secondary", py: 1 }}>
                    {t("library.fileType.sketch")}
                  </TableCell>
                  <TableCell align="center" sx={{ fontWeight: 600, fontSize: "0.75rem", color: "text.secondary", py: 1, width: 48 }} />
                </TableRow>
              </TableHead>
              <TableBody>
                {plans.map((plan, idx) => (
                  <TableRow
                    key={`${plan.planNumber ?? plan.planName}-${idx}`}
                    hover
                    sx={{
                      "&:last-child td": { border: 0 },
                      "&:hover": { bgcolor: "rgba(0,0,0,0.02)" },
                    }}
                  >
                    <TableCell align="right" sx={{ fontFamily: "monospace", fontSize: "0.82rem", py: 1 }}>
                      {plan.planNumber ?? "—"}
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{ fontSize: "0.82rem", maxWidth: 320, py: 1 }}
                    >
                      <Tooltip title={plan.planName} placement="top">
                        <Typography
                          variant="inherit"
                          component="span"
                          sx={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "block", direction: "rtl", unicodeBidi: "plaintext" }}
                        >
                          {plan.planName}
                        </Typography>
                      </Tooltip>
                    </TableCell>
                    <TableCell align="center" sx={{ py: 1 }}>
                      {plan.instructionsPath ? (
                        <Tooltip title={`${t("library.fileType.instructions")} (${formatBytes(plan.instructionsSize)})`}>
                          <IconButton
                            size="small"
                            onClick={() => handleDownloadFile(plan.instructionsPath!)}
                            sx={{ color: "primary.main" }}
                          >
                            <DescriptionIcon sx={{ fontSize: 18 }} />
                          </IconButton>
                        </Tooltip>
                      ) : (
                        <Typography variant="caption" color="text.disabled">—</Typography>
                      )}
                    </TableCell>
                    <TableCell align="center" sx={{ py: 1 }}>
                      {plan.sketchesPath ? (
                        <Tooltip title={`${t("library.fileType.sketch")} (${formatBytes(plan.sketchesSize)})`}>
                          <IconButton
                            size="small"
                            onClick={() => handleDownloadFile(plan.sketchesPath!)}
                            sx={{ color: "secondary.main" }}
                          >
                            <BrushIcon sx={{ fontSize: 18 }} />
                          </IconButton>
                        </Tooltip>
                      ) : (
                        <Typography variant="caption" color="text.disabled">—</Typography>
                      )}
                    </TableCell>
                    <TableCell align="center" sx={{ py: 1 }}>
                      {plan.planNumber ? (
                        <Tooltip title={t("library.viewOnMap")}>
                          <IconButton
                            size="small"
                            onClick={() => navigate(`/?plan=${encodeURIComponent(plan.planNumber!)}`)}
                            sx={{ color: "text.secondary", "&:hover": { color: "primary.main" } }}
                          >
                            <MapIcon sx={{ fontSize: 18 }} />
                          </IconButton>
                        </Tooltip>
                      ) : (
                        <Typography variant="caption" color="text.disabled">—</Typography>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </AccordionDetails>
      ) : null}
    </Accordion>
  );
});

export default function LibraryPage() {
  const { user } = useAuth();
  const { t, lang } = useTranslation();
  const isMobile = useIsMobile();
  const isAllowedAdmin = user?.email?.toLowerCase() === ALLOWED_ADMIN_EMAIL;
  const [data, setData] = useState<LibraryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [cityFilter, setCityFilter] = useState<string>("__all__");
  const [fileTypeFilter, setFileTypeFilter] = useState<string>("__all__");
  const deferredSearch = useDeferredValue(search);
  const deferredCityFilter = useDeferredValue(cityFilter);
  const deferredFileTypeFilter = useDeferredValue(fileTypeFilter);

  const fetchPlans = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch("/api/library/plans");
      if (!res.ok) throw new Error(`Server error: ${res.status}`);
      const json: LibraryData = await res.json();
      setData(json);
    } catch (err: any) {
      setError(err.message ?? "Failed to load plans");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchPlans(); }, [fetchPlans]);

  const mergedCities = useMemo(
    () => (data ? mergeCitiesByName(data.cities) : {}),
    [data]
  );

  const cityNames = useMemo(
    () => Object.keys(mergedCities).sort((a, b) => a.localeCompare(b, "he")),
    [mergedCities]
  );

  const filteredCities = useMemo(() => {
    if (!mergedCities || Object.keys(mergedCities).length === 0) return {};
    const q = deferredSearch.trim().toLowerCase();
    const result: Record<string, PlanFile[]> = {};

    for (const [city, plans] of Object.entries(mergedCities)) {
      if (deferredCityFilter !== "__all__" && city !== deferredCityFilter) continue;

      let filtered = q
        ? plans.filter(
            (p) =>
              (p.planNumber ?? "").toLowerCase().includes(q) ||
              p.planName.toLowerCase().includes(q)
          )
        : plans;

      if (deferredFileTypeFilter === "instructions") {
        filtered = filtered.filter((p) => p.instructionsPath != null);
      } else if (deferredFileTypeFilter === "sketch") {
        filtered = filtered.filter((p) => p.sketchesPath != null);
      }

      if (filtered.length > 0) {
        result[city] = filtered;
      }
    }
    return result;
  }, [mergedCities, deferredSearch, deferredCityFilter, deferredFileTypeFilter]);

  const filteredCityEntries = useMemo(
    () => Object.entries(filteredCities).sort(([a], [b]) => a.localeCompare(b, "he")),
    [filteredCities]
  );

  const totalFiltered = useMemo(
    () => Object.values(filteredCities).reduce((sum, arr) => sum + arr.length, 0),
    [filteredCities]
  );

  const firstFilteredCity = filteredCityEntries[0]?.[0] ?? null;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: "100vh", bgcolor: "background.default", direction: lang === "he" ? "rtl" : "ltr", pb: isMobile ? `${BOTTOM_NAV_HEIGHT + 24}px` : 0 }}>
      <TopBar
        onSearch={() => {}}
        onCellSearch={() => {}}
        onClearPlan={() => {}}
        onLocationSearch={() => {}}
        hasPlanLoaded={false}
        isSearching={false}
      />

      <Toolbar sx={{ minHeight: isMobile ? MOBILE_TOPBAR_HEIGHT : undefined }} />

      {/* Page header */}
      <Box
        sx={{
          backgroundColor: glass.light,
          backdropFilter: glass.blur,
          WebkitBackdropFilter: glass.blur,
          borderBottom: glass.border,
          px: { xs: 2, md: 4 },
          py: 2.5,
        }}
      >
        <Box
          sx={{
            maxWidth: 1100,
            mx: "auto",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 2,
            flexWrap: "wrap",
          }}
        >
          <Box>
            <Typography variant="h5" fontWeight={700} sx={{ direction: "rtl" }}>
              {t("library.title")}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
              {t("library.subtitle")}
            </Typography>
          </Box>

          <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", width: isMobile ? "100%" : "auto" }}>
            <SearchBox sx={{ minWidth: isMobile ? "100%" : 260, flex: isMobile ? "1 1 100%" : undefined }}>
              <SearchIcon sx={{ fontSize: 18, color: "text.disabled", flexShrink: 0 }} />
              <InputBase
                placeholder={t("library.search")}
                value={search}
                onChange={(e) => {
                  const nextValue = e.target.value;
                  startTransition(() => setSearch(nextValue));
                }}
                inputProps={{ dir: lang === "he" ? "rtl" : "ltr" }}
                sx={{ flex: 1, fontSize: "0.875rem", "& input": { py: 0.75 } }}
              />
            </SearchBox>

            <Select
              value={cityFilter}
              onChange={(e) => {
                const nextValue = String(e.target.value);
                startTransition(() => setCityFilter(nextValue));
              }}
              size="small"
              displayEmpty
              sx={{
                minWidth: isMobile ? 0 : 140,
                flex: isMobile ? 1 : undefined,
                fontSize: "0.875rem",
                direction: lang === "he" ? "rtl" : "ltr",
                borderRadius: `${radius.xl}px`,
                bgcolor: "background.paper",
                "& .MuiOutlinedInput-notchedOutline": { borderRadius: `${radius.xl}px` },
                "& .MuiSelect-select": { py: "6.5px" },
              }}
            >
              <MenuItem value="__all__">{t("library.filterCity")}</MenuItem>
              {cityNames.map((city) => (
                <MenuItem key={city} value={city} sx={{ direction: "rtl" }}>{city}</MenuItem>
              ))}
            </Select>

            <Select
              value={fileTypeFilter}
              onChange={(e) => {
                const nextValue = String(e.target.value);
                startTransition(() => setFileTypeFilter(nextValue));
              }}
              size="small"
              displayEmpty
              sx={{
                minWidth: isMobile ? 0 : 140,
                flex: isMobile ? 1 : undefined,
                fontSize: "0.875rem",
                direction: lang === "he" ? "rtl" : "ltr",
                borderRadius: `${radius.xl}px`,
                bgcolor: "background.paper",
                "& .MuiOutlinedInput-notchedOutline": { borderRadius: `${radius.xl}px` },
                "& .MuiSelect-select": { py: "6.5px" },
              }}
            >
              <MenuItem value="__all__">{t("library.filterFileType")}</MenuItem>
              <MenuItem value="instructions">{t("library.fileType.instructions")}</MenuItem>
              <MenuItem value="sketch">{t("library.fileType.sketch")}</MenuItem>
            </Select>

            {!loading && data && (
              <Chip
                label={`${totalFiltered} ${t("library.totalPlans")}`}
                size="small"
                variant="outlined"
                color="primary"
              />
            )}

            <Tooltip title={t("library.resetFilters")}>
              <span>
                <IconButton
                  size="small"
                  onClick={() => {
                    startTransition(() => {
                      setSearch("");
                      setCityFilter("__all__");
                      setFileTypeFilter("__all__");
                    });
                  }}
                  disabled={loading || (search === "" && cityFilter === "__all__" && fileTypeFilter === "__all__")}
                  sx={{
                    border: "1px solid",
                    borderColor: "divider",
                    borderRadius: "50%",
                    bgcolor: "background.paper",
                    width: 34,
                    height: 34,
                    "&:hover": { borderColor: "primary.main" },
                    "&.Mui-disabled": { borderColor: "divider" },
                  }}
                >
                  <FilterAltOffIcon sx={{ fontSize: 18 }} />
                </IconButton>
              </span>
            </Tooltip>
          </Box>
        </Box>
      </Box>

      {/* Content */}
      <Box sx={{ flexGrow: 1, px: { xs: 2, md: 4 }, py: 3 }}>
        <Box sx={{ maxWidth: 1100, mx: "auto" }}>
          {isAllowedAdmin ? <AdminPanel /> : null}

          {error && (
            <Alert severity="error" sx={{ mb: 2, borderRadius: `${radius.md}px` }}>
              {error}
            </Alert>
          )}

          {loading && <SkeletonRows />}

          {!loading && !error && Object.keys(filteredCities).length === 0 && (
            <Box
              sx={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                py: 10,
                gap: 1.5,
                color: "text.disabled",
              }}
            >
              <FolderOpenIcon sx={{ fontSize: 56 }} />
              <Typography variant="h6" color="text.disabled">
                {search ? t("library.emptySearch") : t("library.empty")}
              </Typography>
            </Box>
          )}

          {!loading && (
            <Box>
              {filteredCityEntries.map(([city, plans]) => (
                <CitySection
                  key={city}
                  city={city}
                  plans={plans}
                  defaultExpanded={city === firstFilteredCity}
                />
              ))}
            </Box>
          )}
        </Box>
      </Box>

      {isMobile && <BottomNav onChatToggle={() => {}} chatOpen={false} />}
    </Box>
  );
}
