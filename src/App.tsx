import { useMemo, useEffect, lazy, Suspense } from "react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import { themeOptions } from "./theme";
import { LanguageProvider, useTranslation, type Lang } from "./i18n";
import { NotificationsProvider } from "./contexts/NotificationsContext";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { apiFetch } from "./lib/apiClient";
import DashboardLayout from "./components/layout/DashboardLayout";
import LandingPage from "./pages/LandingPage";

const LibraryPage = lazy(() => import("./pages/LibraryPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));

function ThemedApp() {
  const { lang, setLang } = useTranslation();
  const { user, loading } = useAuth();

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    apiFetch("/api/user/profile")
      .then((r) => r.ok ? r.json() : null)
      .then((profile) => {
        if (cancelled || !profile) return;
        const storedLang = profile.preferences?.language;
        if (storedLang && (storedLang === "he" || storedLang === "en")) {
          setLang(storedLang as Lang);
        }
        const storedMapStyle = profile.preferences?.mapStyle;
        if (storedMapStyle === "satellite" || storedMapStyle === "streets") {
          localStorage.setItem("topotel_map_style", storedMapStyle);
        }
        const storedPlanSource = profile.preferences?.planSource;
        if (storedPlanSource === "both" || storedPlanSource === "mavat" || storedPlanSource === "rmi") {
          localStorage.setItem("topotel_plan_source", storedPlanSource);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [user, setLang]);

  const theme = useMemo(
    () => createTheme({ ...themeOptions, direction: lang === "he" ? "rtl" : "ltr" }),
    [lang]
  );

  if (loading) {
    return (
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100vh" }}>
          <CircularProgress />
        </Box>
      </ThemeProvider>
    );
  }

  if (!user) {
    return (
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <LandingPage />
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <NotificationsProvider>
        <Routes>
          <Route path="/" element={<DashboardLayout />} />
          <Route
            path="/library"
            element={
              <Suspense fallback={null}>
                <LibraryPage />
              </Suspense>
            }
          />
          <Route
            path="/profile"
            element={
              <Suspense fallback={null}>
                <ProfilePage />
              </Suspense>
            }
          />
        </Routes>
      </NotificationsProvider>
    </ThemeProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <LanguageProvider>
        <BrowserRouter>
          <ThemedApp />
        </BrowserRouter>
      </LanguageProvider>
    </AuthProvider>
  );
}
