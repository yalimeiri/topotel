import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppBar from "@mui/material/AppBar";
import Toolbar from "@mui/material/Toolbar";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import MapIcon from "@mui/icons-material/Map";
import FolderOpenIcon from "@mui/icons-material/FolderOpen";
import InputBase from "@mui/material/InputBase";
import SearchIcon from "@mui/icons-material/Search";
import GridViewIcon from "@mui/icons-material/GridView";
import CloseIcon from "@mui/icons-material/Close";
import SettingsIcon from "@mui/icons-material/Settings";
import LogoutIcon from "@mui/icons-material/Logout";
import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import PlaceIcon from "@mui/icons-material/Place";
import NumbersIcon from "@mui/icons-material/Numbers";
import GridOnIcon from "@mui/icons-material/GridOn";
import HistoryIcon from "@mui/icons-material/History";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import Popover from "@mui/material/Popover";
import Avatar from "@mui/material/Avatar";
import Divider from "@mui/material/Divider";
import SegmentedControl from "../ui/SegmentedControl";
import Button from "@mui/material/Button";
import Autocomplete from "@mui/material/Autocomplete";
import Popper from "@mui/material/Popper";
import type { PopperProps } from "@mui/material/Popper";
import { styled } from "@mui/material/styles";
import { useNavigate, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { useTranslation } from "../../i18n";
import { useAuth } from "../../contexts/AuthContext";
import { MOBILE_TOPBAR_HEIGHT, glass, radius } from "../../theme";
import { useIsMobile } from "../../hooks/useIsMobile";
import { fadeUp } from "../../motion";
import { useSearchHistory, type SearchHistoryEntry } from "../../hooks/useSearchHistory";
import { apiFetch } from "../../lib/apiClient";

const SearchBox = styled("div")(() => ({
  borderRadius: radius.xl,
  backgroundColor: "rgba(255, 255, 255, 0.10)",
  border: "1px solid rgba(255, 255, 255, 0.12)",
  "&:hover": { backgroundColor: "rgba(255, 255, 255, 0.16)" },
  "&:focus-within": {
    backgroundColor: "rgba(255, 255, 255, 0.16)",
    boxShadow: "0 0 0 2px rgba(6, 182, 212, 0.4)",
  },
  display: "flex",
  alignItems: "center",
  gap: 4,
  paddingInline: 12,
  transition: "all 0.2s ease",
}));

const IconWrap = styled("div")({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
});

const StyledInput = styled(InputBase)(() => ({
  color: "inherit",
  flex: 1,
  "& .MuiInputBase-input": {
    padding: "8px 4px",
    width: "100%",
  },
  "&.Mui-disabled .MuiInputBase-input::placeholder": {
    color: "rgba(255,255,255,0.45)",
    WebkitTextFillColor: "rgba(255,255,255,0.45)",
  },
}));

const PRIMARY_SEARCH_WIDTH = 260;

export type SearchMode = "plan" | "place" | "parcel";

export interface LocationSearchResult {
  mode: "city" | "address" | "parcel";
  viewport: [[number, number], [number, number]] | null;
  location: { lng: number; lat: number };
  label: string;
}

/**
 * Parse a "<gush>/<helka>" search input into numeric components.
 * Accepts variants like "30005/12", "30005-12", "30005 12", "גוש 30005 חלקה 12".
 */
export function parseGushHelka(raw: string): { gush: number; helka: number } | null {
  const cleaned = raw
    .replace(/גוש/g, " ")
    .replace(/חלקה/g, " ")
    .replace(/[/\\\-,]/g, " ")
    .trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  const gush = Number(parts[0]);
  const helka = Number(parts[1]);
  if (!Number.isFinite(gush) || !Number.isFinite(helka) || gush <= 0 || helka <= 0) return null;
  return { gush, helka };
}

interface PlacePrediction {
  place_id: string;
  description: string;
  main_text: string;
  secondary_text: string;
  kind: "city" | "address";
}

interface TabaSearchSuggestion {
  planNumber: string;
  planId: number;
  mahut: string | null;
  cityText: string | null;
  status: string | null;
}

interface TopBarProps {
  onSearch: (planNumber: string, opts?: { tabaSearchId?: number | null }) => void;
  onCellSearch: (cellNumber: string) => void;
  onClearPlan: () => void;
  onLocationSearch: (result: LocationSearchResult) => void;
  hasPlanLoaded: boolean;
  isSearching: boolean;
  focusedPlanNumber?: string | null;
}

const AutocompletePopper = (props: PopperProps) => (
  <Popper
    {...props}
    style={{ ...props.style, zIndex: 2000 }}
    placement="bottom-start"
    modifiers={[{ name: "offset", options: { offset: [0, 6] } }]}
  />
);

const navBtnSx = (active: boolean) => ({
  color: active ? "#fff" : "rgba(255,255,255,0.55)",
  fontWeight: active ? 700 : 400,
  textTransform: "none" as const,
  borderRadius: `${radius.md}px`,
  px: 1.5,
  py: 0.5,
  fontSize: "0.8rem",
  bgcolor: active ? "rgba(255,255,255,0.12)" : "transparent",
  "&:hover": {
    bgcolor: "rgba(255,255,255,0.18)",
    color: "#fff",
    transform: "scale(1.02)",
  },
  transition: "all 0.2s ease",
});

export default function TopBar({
  onSearch,
  onCellSearch,
  onClearPlan,
  onLocationSearch,
  hasPlanLoaded,
  isSearching,
  focusedPlanNumber,
}: TopBarProps) {
  const [mode, setMode] = useState<SearchMode>("plan");
  const [planTerm, setPlanTerm] = useState("");
  const [cellTerm, setCellTerm] = useState("");
  const [parcelTerm, setParcelTerm] = useState("");
  const [parcelLoading, setParcelLoading] = useState(false);
  const [parcelError, setParcelError] = useState<string | null>(null);

  const [planSuggestions, setPlanSuggestions] = useState<TabaSearchSuggestion[]>([]);
  const [planSuggestionsLoading, setPlanSuggestionsLoading] = useState(false);
  const planAcAbortRef = useRef<AbortController | null>(null);
  const planAcTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [locationInput, setLocationInput] = useState("");
  const [locationOptions, setLocationOptions] = useState<PlacePrediction[]>([]);
  const [locationLoading, setLocationLoading] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const autocompleteAbortRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [settingsAnchor, setSettingsAnchor] = useState<HTMLButtonElement | null>(null);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const { t, lang } = useTranslation();
  const { user, photoURL, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isLibrary = location.pathname === "/library";
  const isProfile = location.pathname === "/profile";
  const isMobile = useIsMobile();
  const { addEntry, removeEntry, filterEntries } = useSearchHistory();

  useEffect(() => {
    if (!hasPlanLoaded) {
      setPlanTerm("");
      setCellTerm("");
    }
  }, [hasPlanLoaded]);

  useEffect(() => {
    if (focusedPlanNumber) {
      setPlanTerm(focusedPlanNumber);
      setMode("plan");
    }
  }, [focusedPlanNumber]);

  const isLocationMode = mode === "place";

  useEffect(() => {
    if (!isLocationMode) {
      setLocationOptions([]);
      setLocationLoading(false);
      return;
    }

    const q = locationInput.trim();
    if (q.length < 2) {
      autocompleteAbortRef.current?.abort();
      setLocationOptions([]);
      setLocationLoading(false);
      return;
    }

    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    setLocationLoading(true);

    debounceTimerRef.current = setTimeout(async () => {
      autocompleteAbortRef.current?.abort();
      const controller = new AbortController();
      autocompleteAbortRef.current = controller;
      try {
        const url = `/api/places/autocomplete?mode=place&q=${encodeURIComponent(q)}`;
        const res = await apiFetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error(`Places autocomplete ${res.status}`);
        const json = await res.json();
        if (!controller.signal.aborted) {
          setLocationOptions(Array.isArray(json.predictions) ? json.predictions : []);
          setLocationLoading(false);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          console.error("[TopBar] autocomplete error:", err);
          setLocationOptions([]);
          setLocationLoading(false);
        }
      }
    }, 250);

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [locationInput, mode, isLocationMode]);

  useEffect(() => {
    return () => {
      autocompleteAbortRef.current?.abort();
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      planAcAbortRef.current?.abort();
      if (planAcTimerRef.current) clearTimeout(planAcTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (mode !== "plan") {
      setPlanSuggestions([]);
      setPlanSuggestionsLoading(false);
      return;
    }
    const q = planTerm.trim();
    if (q.length < 3) {
      planAcAbortRef.current?.abort();
      setPlanSuggestions([]);
      setPlanSuggestionsLoading(false);
      return;
    }
    if (planAcTimerRef.current) clearTimeout(planAcTimerRef.current);
    setPlanSuggestionsLoading(true);

    planAcTimerRef.current = setTimeout(async () => {
      planAcAbortRef.current?.abort();
      const controller = new AbortController();
      planAcAbortRef.current = controller;
      try {
        const res = await apiFetch(
          `/api/tabasearch/search?q=${encodeURIComponent(q)}`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error(`TabaSearch autocomplete ${res.status}`);
        const json = await res.json();
        if (!controller.signal.aborted) {
          setPlanSuggestions(Array.isArray(json.results) ? json.results : []);
          setPlanSuggestionsLoading(false);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          console.error("[TopBar] plan autocomplete error:", err);
          setPlanSuggestions([]);
          setPlanSuggestionsLoading(false);
        }
      }
    }, 300);

    return () => {
      if (planAcTimerRef.current) clearTimeout(planAcTimerRef.current);
    };
  }, [planTerm, mode]);

  useEffect(() => {
    if (!isLocationMode) {
      setLocationInput("");
      setLocationOptions([]);
    }
  }, [isLocationMode]);

  const handleModeChange = useCallback(
    (_e: React.MouseEvent<HTMLElement>, next: SearchMode | null) => {
      if (!next) return;
      setMode(next);
    },
    [],
  );

  const submitPlan = useCallback(
    (term: string) => {
      const v = term.trim();
      if (!v) return;
      addEntry("plan", v);
      onSearch(v);
      if (isMobile) setMobileSearchOpen(false);
    },
    [onSearch, isMobile, addEntry],
  );

  const handlePlanKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") submitPlan(planTerm);
  };

  const submitCell = useCallback(
    (term: string) => {
      const v = term.trim();
      if (!v) return;
      addEntry("cell", v);
      onCellSearch(v);
      if (isMobile) setMobileSearchOpen(false);
    },
    [onCellSearch, isMobile, addEntry],
  );

  const handleCellKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") submitCell(cellTerm);
  };

  const handleLocationSelect = useCallback(
    async (prediction: PlacePrediction | null) => {
      if (!prediction || mode !== "place") return;
      setDetailsLoading(true);
      try {
        const res = await apiFetch(
          `/api/places/details?place_id=${encodeURIComponent(prediction.place_id)}`,
        );
        if (!res.ok) throw new Error(`Places details ${res.status}`);
        const json = await res.json();
        if (!json.location) throw new Error("Place has no geometry");
        const label =
          prediction.main_text +
          (prediction.secondary_text ? `, ${prediction.secondary_text}` : "");
        addEntry("place", prediction.description, label);
        onLocationSearch({
          mode: prediction.kind,
          viewport: json.viewport ?? null,
          location: json.location,
          label,
        });
        if (isMobile) setMobileSearchOpen(false);
      } catch (err) {
        console.error("[TopBar] details error:", err);
      } finally {
        setDetailsLoading(false);
      }
    },
    [mode, onLocationSearch, isMobile, addEntry],
  );

  const placeholder = useMemo(() => {
    if (mode === "place") return t("search.placePlaceholder");
    if (mode === "parcel") return t("search.parcelPlaceholder");
    return t("search.planPlaceholder");
  }, [mode, t]);

  const handleParcelSubmit = useCallback(async () => {
    const parsed = parseGushHelka(parcelTerm);
    if (!parsed) {
      setParcelError(t("search.parcelInvalid"));
      return;
    }
    setParcelError(null);
    setParcelLoading(true);
    try {
      const res = await apiFetch(
        `/api/govmap/geocode?gush=${parsed.gush}&helka=${parsed.helka}`,
      );
      if (!res.ok) {
        setParcelError(t("search.parcelNotFound"));
        return;
      }
      const data = (await res.json()) as {
        gush: number;
        helka: number;
        location: { lng: number; lat: number };
        label: string;
      };
      const { lng, lat } = data.location;
      const PAD = 0.0008;
      const label = data.label || `גוש ${parsed.gush} חלקה ${parsed.helka}`;
      addEntry("parcel", parcelTerm.trim(), label);
      onLocationSearch({
        mode: "parcel",
        viewport: [
          [lng - PAD, lat - PAD],
          [lng + PAD, lat + PAD],
        ],
        location: { lng, lat },
        label,
      });
      if (isMobile) setMobileSearchOpen(false);
    } catch (err) {
      console.error("[TopBar] parcel search error:", err);
      setParcelError(t("search.parcelNotFound"));
    } finally {
      setParcelLoading(false);
    }
  }, [parcelTerm, onLocationSearch, isMobile, t, addEntry]);

  const handleParcelKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      handleParcelSubmit();
    }
  };

  const modeToggleGroup = (
    <SegmentedControl
      value={mode}
      onChange={(v) => handleModeChange(null as any, v)}
      variant="dark"
      size="sm"
      sx={{ direction: "ltr" }}
      options={[
        { value: "plan", label: t("search.modePlan"), icon: <NumbersIcon /> },
        { value: "place", label: t("search.modePlace"), icon: <PlaceIcon /> },
        { value: "parcel", label: t("search.modeParcel"), icon: <GridOnIcon /> },
      ]}
    />
  );

  const historyPaperSx = {
    mt: 0.5,
    borderRadius: `${radius.md}px`,
    backdropFilter: glass.blur,
    backgroundColor: glass.light,
    border: glass.border,
  };

  const historyListboxSx = {
    maxHeight: 320,
    "& .MuiAutocomplete-option": {
      py: 0.75,
      borderRadius: `${radius.sm}px`,
    },
  };

  const planHistory = useMemo(() => filterEntries("plan", planTerm), [filterEntries, planTerm]);
  const parcelHistory = useMemo(() => filterEntries("parcel", parcelTerm), [filterEntries, parcelTerm]);
  const cellHistory = useMemo(() => filterEntries("cell", cellTerm), [filterEntries, cellTerm]);

  const placeHistory = useMemo(() => {
    if (locationInput.trim().length >= 2) return [];
    return filterEntries("place", locationInput);
  }, [filterEntries, locationInput]);

  const mergedPlaceOptions = useMemo((): (PlacePrediction | SearchHistoryEntry)[] => {
    if (locationInput.trim().length >= 2) return locationOptions;
    if (placeHistory.length === 0) return locationOptions;
    return [...placeHistory, ...locationOptions];
  }, [locationOptions, placeHistory, locationInput]);

  const mergedPlanOptions = useMemo((): (SearchHistoryEntry | TabaSearchSuggestion)[] => {
    if (planTerm.trim().length >= 3) {
      return [...planHistory, ...planSuggestions];
    }
    return planHistory;
  }, [planHistory, planSuggestions, planTerm]);

  const isSuggestion = (v: unknown): v is TabaSearchSuggestion =>
    typeof v === "object" && v !== null && "planId" in v;

  const isHistoryEntry = (v: unknown): v is SearchHistoryEntry =>
    typeof v === "object" && v !== null && "timestamp" in v;

  const renderHistoryOption = (
    props: React.HTMLAttributes<HTMLLIElement>,
    entry: SearchHistoryEntry,
    historyMode: "plan" | "parcel" | "cell",
  ) => (
    <li {...props} key={entry.term}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, width: "100%" }}>
        <HistoryIcon sx={{ fontSize: 16, color: "text.secondary", flexShrink: 0 }} />
        <Typography variant="body2" sx={{ flex: 1, color: "text.primary" }} noWrap>
          {entry.label || entry.term}
        </Typography>
        <IconButton
          size="small"
          onClick={(e) => {
            e.stopPropagation();
            removeEntry(historyMode, entry.term);
          }}
          sx={{ p: 0.25, color: "text.secondary", "&:hover": { color: "text.primary" } }}
        >
          <CloseIcon sx={{ fontSize: 14 }} />
        </IconButton>
      </Box>
    </li>
  );

  const renderSearchBox = (opts: { mobile?: boolean; autoFocus?: boolean } = {}) => {
    const showSpinner = (mode === "plan" && isSearching) || detailsLoading;

    if (mode === "plan") {
      return (
        <Autocomplete<SearchHistoryEntry | TabaSearchSuggestion, false, false, true>
          freeSolo
          value={null}
          inputValue={planTerm}
          onInputChange={(_e, v, reason) => {
            if (reason !== "reset") setPlanTerm(v);
          }}
          onChange={(_e, v) => {
            if (!v || typeof v === "string") return;
            if (isSuggestion(v)) {
              setPlanTerm(v.planNumber);
              addEntry("plan", v.planNumber);
              onSearch(v.planNumber, { tabaSearchId: v.planId });
              if (isMobile) setMobileSearchOpen(false);
            } else {
              setPlanTerm(v.term);
              submitPlan(v.term);
            }
          }}
          options={mergedPlanOptions}
          filterOptions={(x) => x}
          getOptionLabel={(o) => {
            if (typeof o === "string") return o;
            if (isSuggestion(o)) return o.planNumber;
            return o.label || o.term;
          }}
          isOptionEqualToValue={(a, b) => {
            if (isSuggestion(a) && isSuggestion(b)) return a.planId === b.planId;
            if (isHistoryEntry(a) && isHistoryEntry(b)) return a.term === b.term;
            return false;
          }}
          loading={planSuggestionsLoading}
          loadingText={t("search.loading")}
          noOptionsText={
            planTerm.trim().length < 3
              ? (planHistory.length > 0 ? t("search.recentSearches") : t("search.noRecentSearches"))
              : t("search.noResults")
          }
          openOnFocus
          clearOnEscape
          blurOnSelect
          PopperComponent={AutocompletePopper}
          sx={{ width: opts.mobile ? "100%" : PRIMARY_SEARCH_WIDTH }}
          slotProps={{ paper: { sx: historyPaperSx }, listbox: { sx: historyListboxSx } }}
          renderOption={(props, option) => {
            if (isSuggestion(option)) {
              return (
                <li {...props} key={`taba-${option.planId}`}>
                  <Box sx={{ display: "flex", flexDirection: "column", width: "100%" }}>
                    <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary" }} noWrap>
                      {option.planNumber}
                    </Typography>
                    {(option.mahut || option.cityText) && (
                      <Typography variant="caption" sx={{ color: "text.secondary" }} noWrap>
                        {[option.mahut, option.cityText].filter(Boolean).join(" · ")}
                      </Typography>
                    )}
                  </Box>
                </li>
              );
            }
            return renderHistoryOption(props, option as SearchHistoryEntry, "plan");
          }}
          renderInput={(params) => (
            <SearchBox
              ref={params.InputProps.ref}
              sx={{
                flexDirection: lang === "he" ? "row-reverse" : "row",
                bgcolor: opts.mobile ? "rgba(255,255,255,0.12)" : undefined,
                width: opts.mobile ? undefined : "100%",
              }}
            >
              <IconWrap>
                {showSpinner || planSuggestionsLoading ? (
                  <CircularProgress size={16} sx={{ color: "rgba(255,255,255,0.7)" }} />
                ) : (
                  <SearchIcon sx={{ fontSize: 18, color: opts.mobile ? "rgba(255,255,255,0.7)" : undefined }} />
                )}
              </IconWrap>
              <StyledInput
                inputProps={{
                  ...params.inputProps,
                  "aria-label": "search plan",
                  dir: lang === "he" ? "rtl" : "ltr",
                }}
                placeholder={placeholder}
                onKeyDown={(e) => {
                  (params.inputProps as any).onKeyDown?.(e);
                  handlePlanKey(e as React.KeyboardEvent<HTMLInputElement>);
                }}
                autoFocus={opts.autoFocus}
              />
              {opts.mobile && hasPlanLoaded && (
                <IconButton onClick={onClearPlan} size="small" sx={{ color: "rgba(255,255,255,0.7)", p: 0.25 }}>
                  <CloseIcon sx={{ fontSize: 16 }} />
                </IconButton>
              )}
            </SearchBox>
          )}
        />
      );
    }

    if (mode === "parcel") {
      return (
        <Autocomplete<SearchHistoryEntry, false, false, true>
          freeSolo
          value={null}
          inputValue={parcelTerm}
          onInputChange={(_e, v, reason) => {
            if (reason !== "reset") {
              setParcelTerm(v);
              if (parcelError) setParcelError(null);
            }
          }}
          onChange={(_e, v) => {
            if (v && typeof v !== "string") {
              setParcelTerm(v.term);
              setTimeout(() => handleParcelSubmit(), 0);
            }
          }}
          options={parcelHistory}
          filterOptions={(x) => x}
          getOptionLabel={(o) => (typeof o === "string" ? o : o.label || o.term)}
          isOptionEqualToValue={(a, b) => a.term === b.term}
          noOptionsText={t("search.noRecentSearches")}
          openOnFocus
          clearOnEscape
          blurOnSelect
          PopperComponent={AutocompletePopper}
          sx={{ width: opts.mobile ? "100%" : PRIMARY_SEARCH_WIDTH }}
          slotProps={{ paper: { sx: historyPaperSx }, listbox: { sx: historyListboxSx } }}
          renderOption={(props, option) => renderHistoryOption(props, option, "parcel")}
          renderInput={(params) => (
            <SearchBox
              ref={params.InputProps.ref}
              sx={{
                flexDirection: lang === "he" ? "row-reverse" : "row",
                bgcolor: opts.mobile ? "rgba(255,255,255,0.12)" : undefined,
                width: opts.mobile ? undefined : "100%",
                outline: parcelError ? "1px solid rgba(255, 99, 99, 0.7)" : undefined,
              }}
            >
              <IconWrap>
                {parcelLoading ? (
                  <CircularProgress size={16} sx={{ color: "rgba(255,255,255,0.7)" }} />
                ) : (
                  <GridOnIcon sx={{ fontSize: 18, color: opts.mobile ? "rgba(255,255,255,0.7)" : undefined }} />
                )}
              </IconWrap>
              <StyledInput
                inputProps={{
                  ...params.inputProps,
                  "aria-label": "search parcel",
                  dir: lang === "he" ? "rtl" : "ltr",
                }}
                placeholder={placeholder}
                onKeyDown={(e) => {
                  (params.inputProps as any).onKeyDown?.(e);
                  handleParcelKey(e as React.KeyboardEvent<HTMLInputElement>);
                }}
                autoFocus={opts.autoFocus}
              />
            </SearchBox>
          )}
        />
      );
    }

    return (
      <Autocomplete<PlacePrediction | SearchHistoryEntry, false, false, false>
        value={null}
        inputValue={locationInput}
        onInputChange={(_e, v) => setLocationInput(v)}
        onChange={(_e, v) => {
          if (!v) return;
          if (isHistoryEntry(v)) {
            setLocationInput(v.label || v.term);
          } else {
            handleLocationSelect(v as PlacePrediction);
          }
        }}
        options={mergedPlaceOptions}
        filterOptions={(x) => x}
        getOptionLabel={(o) => {
          if (typeof o === "string") return o;
          if (isHistoryEntry(o)) return o.label || o.term;
          return (o as PlacePrediction).description;
        }}
        isOptionEqualToValue={(a, b) => {
          if (isHistoryEntry(a) && isHistoryEntry(b)) return a.term === b.term;
          if (!isHistoryEntry(a) && !isHistoryEntry(b))
            return (a as PlacePrediction).place_id === (b as PlacePrediction).place_id;
          return false;
        }}
        noOptionsText={
          locationInput.trim().length < 2
            ? (placeHistory.length > 0 ? t("search.recentSearches") : t("search.noRecentSearches"))
            : t("search.noResults")
        }
        loadingText={t("search.loading")}
        loading={locationLoading}
        clearOnEscape
        blurOnSelect
        openOnFocus={placeHistory.length > 0}
        PopperComponent={AutocompletePopper}
        sx={{ width: opts.mobile ? "100%" : PRIMARY_SEARCH_WIDTH }}
        slotProps={{ paper: { sx: historyPaperSx }, listbox: { sx: historyListboxSx } }}
        renderOption={(props, option) => {
          if (isHistoryEntry(option)) {
            return (
              <li {...props} key={`history-${option.term}`}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1, width: "100%" }}>
                  <HistoryIcon sx={{ fontSize: 16, color: "text.secondary", flexShrink: 0 }} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary" }} noWrap>
                      {option.label || option.term}
                    </Typography>
                  </Box>
                  <IconButton
                    size="small"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeEntry("place", option.term);
                    }}
                    sx={{ p: 0.25, color: "text.secondary", "&:hover": { color: "text.primary" } }}
                  >
                    <CloseIcon sx={{ fontSize: 14 }} />
                  </IconButton>
                </Box>
              </li>
            );
          }
          const pred = option as PlacePrediction;
          return (
            <li {...props} key={pred.place_id}>
              <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary" }}>
                {pred.main_text}
              </Typography>
              {pred.secondary_text && (
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  {pred.secondary_text}
                </Typography>
              )}
            </li>
          );
        }}
        renderInput={(params) => (
          <SearchBox
            ref={params.InputProps.ref}
            sx={{
              flexDirection: lang === "he" ? "row-reverse" : "row",
              bgcolor: opts.mobile ? "rgba(255,255,255,0.12)" : undefined,
              width: opts.mobile ? undefined : "100%",
            }}
          >
            <IconWrap>
              {showSpinner || locationLoading ? (
                <CircularProgress size={16} sx={{ color: "rgba(255,255,255,0.7)" }} />
              ) : (
                <PlaceIcon sx={{ fontSize: 18, color: opts.mobile ? "rgba(255,255,255,0.7)" : undefined }} />
              )}
            </IconWrap>
            <StyledInput
              inputProps={{
                ...params.inputProps,
                "aria-label": "search place",
                dir: lang === "he" ? "rtl" : "ltr",
              }}
              placeholder={placeholder}
              autoFocus={opts.autoFocus}
            />
          </SearchBox>
        )}
      />
    );
  };

  return (
    <>
      {/* Fixed glass AppBar */}
      <AppBar
        position="fixed"
        sx={{
          zIndex: (t) => t.zIndex.drawer + 1,
          backgroundColor: glass.dark,
          backdropFilter: glass.blur,
          WebkitBackdropFilter: glass.blur,
          borderBottom: glass.borderDark,
          boxShadow: "none",
        }}
      >
        <Toolbar
          sx={{
            direction: "ltr",
            minHeight: isMobile ? MOBILE_TOPBAR_HEIGHT : undefined,
            px: isMobile ? 1.5 : 2,
            color: "#fff",
          }}
        >
          <Box component="img" src="/logo.png" alt="Topotel" sx={{ height: 28, width: 28, mr: 1.5, objectFit: "contain" }} />

          <Typography
            variant={isMobile ? "subtitle1" : "h6"}
            noWrap
            component="div"
            sx={{ fontWeight: 700, letterSpacing: "-0.02em", fontSize: isMobile ? "0.95rem" : undefined, color: "#fff" }}
          >
            Topotel GIS
          </Typography>

          {!isMobile && (
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, ml: 2 }}>
              <Button
                size="small"
                startIcon={<MapIcon sx={{ fontSize: 16 }} />}
                onClick={() => navigate("/")}
                sx={navBtnSx(!isLibrary)}
              >
                {t("nav.map")}
              </Button>
              <Button
                size="small"
                startIcon={<FolderOpenIcon sx={{ fontSize: 16 }} />}
                onClick={() => navigate("/library")}
                sx={navBtnSx(isLibrary)}
              >
                {t("nav.library")}
              </Button>
            </Box>
          )}

          <Box sx={{ flexGrow: 1 }} />

          {/* Desktop search */}
          {!isMobile && !isLibrary && !isProfile && (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Box sx={{ order: lang === "he" ? 3 : 0 }}>{modeToggleGroup}</Box>

              <Box sx={{ order: lang === "he" ? 2 : 1 }}>{renderSearchBox()}</Box>

              {hasPlanLoaded && mode === "plan" && (
                <Tooltip title={t("search.backToArea")}>
                  <IconButton
                    onClick={onClearPlan}
                    size="small"
                    sx={{ order: lang === "he" ? 1 : 2, color: "rgba(255,255,255,0.7)", "&:hover": { color: "#fff" } }}
                  >
                    <CloseIcon sx={{ fontSize: 18 }} />
                  </IconButton>
                </Tooltip>
              )}

              {mode === "plan" && (
                <Autocomplete<SearchHistoryEntry, false, false, true>
                  freeSolo
                  value={null}
                  inputValue={cellTerm}
                  onInputChange={(_e, v, reason) => {
                    if (reason !== "reset") setCellTerm(v);
                  }}
                  onChange={(_e, v) => {
                    if (v && typeof v !== "string") {
                      setCellTerm(v.term);
                      submitCell(v.term);
                    }
                  }}
                  options={cellHistory}
                  filterOptions={(x) => x}
                  getOptionLabel={(o) => (typeof o === "string" ? o : o.term)}
                  isOptionEqualToValue={(a, b) => a.term === b.term}
                  noOptionsText={t("search.noRecentSearches")}
                  openOnFocus
                  disabled={!hasPlanLoaded}
                  clearOnEscape
                  blurOnSelect
                  PopperComponent={AutocompletePopper}
                  sx={{
                    order: lang === "he" ? 0 : 3,
                    opacity: hasPlanLoaded ? 1 : 0.55,
                    pointerEvents: hasPlanLoaded ? "auto" : "none",
                    width: PRIMARY_SEARCH_WIDTH,
                  }}
                  slotProps={{ paper: { sx: historyPaperSx }, listbox: { sx: historyListboxSx } }}
                  renderOption={(props, option) => renderHistoryOption(props, option, "cell")}
                  renderInput={(params) => (
                    <SearchBox
                      ref={params.InputProps.ref}
                      sx={{ flexDirection: lang === "he" ? "row-reverse" : "row" }}
                    >
                      <IconWrap>
                        <GridViewIcon sx={{ fontSize: 16 }} />
                      </IconWrap>
                      <StyledInput
                        inputProps={{
                          ...params.inputProps,
                          "aria-label": "search cell",
                          dir: lang === "he" ? "rtl" : "ltr",
                        }}
                        placeholder={t("search.cellPlaceholder")}
                        onKeyDown={(e) => {
                          (params.inputProps as any).onKeyDown?.(e);
                          handleCellKey(e as React.KeyboardEvent<HTMLInputElement>);
                        }}
                        disabled={!hasPlanLoaded}
                      />
                    </SearchBox>
                  )}
                />
              )}
            </Box>
          )}

          {/* Mobile search icon */}
          {isMobile && !isLibrary && !isProfile && (
            <IconButton
              onClick={() => setMobileSearchOpen((v) => !v)}
              size="small"
              sx={{ color: "rgba(255,255,255,0.85)", "&:hover": { color: "#fff" } }}
            >
              {mobileSearchOpen ? <CloseIcon sx={{ fontSize: 20 }} /> : <SearchIcon sx={{ fontSize: 20 }} />}
            </IconButton>
          )}

          {/* User avatar / profile menu */}
          <Tooltip title={user?.displayName || t("profile.info")}>
            <IconButton
              onClick={(e) => { if (!isProfile) setSettingsAnchor(e.currentTarget); }}
              size="small"
              sx={{ ml: isMobile ? 0.5 : 2 }}
            >
              {photoURL ? (
                <Avatar src={photoURL} imgProps={{ referrerPolicy: "no-referrer" }} sx={{ width: 28, height: 28 }} />
              ) : (
                <AccountCircleIcon sx={{ fontSize: 28, color: "rgba(255,255,255,0.7)" }} />
              )}
            </IconButton>
          </Tooltip>
          <Popover
            open={Boolean(settingsAnchor)}
            anchorEl={settingsAnchor}
            onClose={() => setSettingsAnchor(null)}
            anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
            transformOrigin={{ vertical: "top", horizontal: "center" }}
            slotProps={{
              paper: {
                sx: {
                  p: 2,
                  mt: 1,
                  minWidth: 220,
                  borderRadius: `${radius.md}px`,
                  backdropFilter: glass.blur,
                  backgroundColor: glass.light,
                  border: glass.border,
                  boxShadow: glass.shadowElevated,
                },
              },
            }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 1.5 }}>
              {photoURL ? (
                <Avatar src={photoURL} imgProps={{ referrerPolicy: "no-referrer" }} sx={{ width: 36, height: 36 }} />
              ) : (
                <AccountCircleIcon sx={{ fontSize: 36, color: "text.secondary" }} />
              )}
              <Box sx={{ minWidth: 0, direction: /[a-zA-Z]/.test(user?.displayName?.[0] ?? "") ? "ltr" : undefined, textAlign: /[a-zA-Z]/.test(user?.displayName?.[0] ?? "") ? "left" : undefined }}>
                <Typography variant="body2" sx={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {user?.displayName || t("profile.info")}
                </Typography>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {user?.email}
                </Typography>
              </Box>
            </Box>

            <Divider sx={{ mb: 1 }} />

            <Button
              startIcon={<SettingsIcon />}
              size="small"
              fullWidth
              onClick={() => {
                setSettingsAnchor(null);
                navigate("/profile");
              }}
              sx={{ justifyContent: "flex-start", textTransform: "none", color: "text.primary", mb: 0.5, gap: 1.5, px: 0 }}
            >
              {t("profile.settingsLink")}
            </Button>
            <Button
              startIcon={<LogoutIcon />}
              size="small"
              fullWidth
              onClick={() => {
                setSettingsAnchor(null);
                signOut();
              }}
              sx={{ justifyContent: "flex-start", textTransform: "none", color: "error.main", gap: 1.5, px: 0 }}
            >
              {t("profile.signOut")}
            </Button>
          </Popover>
        </Toolbar>

        {/* Mobile search overlay — slides down below the app bar */}
        <AnimatePresence>
          {isMobile && !isLibrary && !isProfile && mobileSearchOpen && (
            <motion.div
              key="mobile-search"
              variants={fadeUp}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <Box
                sx={{
                  backgroundColor: glass.dark,
                  backdropFilter: glass.blur,
                  WebkitBackdropFilter: glass.blur,
                  borderTop: glass.borderDark,
                  px: 1.5,
                  py: 1,
                  display: "flex",
                  flexDirection: "column",
                  gap: 1,
                  color: "#fff",
                }}
              >
              <Box sx={{ display: "flex", justifyContent: "center" }}>{modeToggleGroup}</Box>
              {renderSearchBox({ mobile: true, autoFocus: true })}
              {hasPlanLoaded && mode === "plan" && (
                <Autocomplete<SearchHistoryEntry, false, false, true>
                  freeSolo
                  value={null}
                  inputValue={cellTerm}
                  onInputChange={(_e, v, reason) => {
                    if (reason !== "reset") setCellTerm(v);
                  }}
                  onChange={(_e, v) => {
                    if (v && typeof v !== "string") {
                      setCellTerm(v.term);
                      submitCell(v.term);
                    }
                  }}
                  options={cellHistory}
                  filterOptions={(x) => x}
                  getOptionLabel={(o) => (typeof o === "string" ? o : o.term)}
                  isOptionEqualToValue={(a, b) => a.term === b.term}
                  noOptionsText={t("search.noRecentSearches")}
                  openOnFocus
                  clearOnEscape
                  blurOnSelect
                  PopperComponent={AutocompletePopper}
                  sx={{ width: "100%" }}
                  slotProps={{ paper: { sx: historyPaperSx }, listbox: { sx: historyListboxSx } }}
                  renderOption={(props, option) => renderHistoryOption(props, option, "cell")}
                  renderInput={(params) => (
                    <SearchBox
                      ref={params.InputProps.ref}
                      sx={{ flexDirection: lang === "he" ? "row-reverse" : "row", bgcolor: "rgba(255,255,255,0.12)" }}
                    >
                      <IconWrap>
                        <GridViewIcon sx={{ fontSize: 16, color: "rgba(255,255,255,0.7)" }} />
                      </IconWrap>
                      <StyledInput
                        inputProps={{
                          ...params.inputProps,
                          "aria-label": "search cell",
                          dir: lang === "he" ? "rtl" : "ltr",
                        }}
                        placeholder={t("search.cellPlaceholder")}
                        onKeyDown={(e) => {
                          (params.inputProps as any).onKeyDown?.(e);
                          handleCellKey(e as React.KeyboardEvent<HTMLInputElement>);
                        }}
                      />
                    </SearchBox>
                  )}
                />
              )}
              </Box>
            </motion.div>
          )}
        </AnimatePresence>
      </AppBar>
    </>
  );
}
