import { useState, useRef, useEffect } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Button from "@mui/material/Button";
import TextField from "@mui/material/TextField";
import Paper from "@mui/material/Paper";
import IconButton from "@mui/material/IconButton";
import Container from "@mui/material/Container";
import Grid from "@mui/material/Grid2";
import Fade from "@mui/material/Fade";
import Divider from "@mui/material/Divider";
import Link from "@mui/material/Link";
import CircularProgress from "@mui/material/CircularProgress";
import MapIcon from "@mui/icons-material/Map";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import ChatIcon from "@mui/icons-material/Chat";
import CompareArrowsIcon from "@mui/icons-material/CompareArrows";
import TableChartIcon from "@mui/icons-material/TableChart";
import GoogleIcon from "@mui/icons-material/Google";
import TranslateIcon from "@mui/icons-material/Translate";
import ApartmentIcon from "@mui/icons-material/Apartment";
import GavelIcon from "@mui/icons-material/Gavel";
import TravelExploreIcon from "@mui/icons-material/TravelExplore";
import { useTranslation } from "../i18n";
import { useAuth } from "../contexts/AuthContext";
import { glass, radius } from "../theme";

export default function LandingPage() {
  const { t, lang, setLang } = useTranslation();
  const { signInWithGoogle, signInWithEmail, signUpWithEmail } = useAuth();

  const [showEmailForm, setShowEmailForm] = useState(false);
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const mapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mapRef.current) return;
    const el = mapRef.current;
    let frame: number;
    let x = 0;
    const animate = () => {
      x -= 0.3;
      el.style.backgroundPosition = `${x}px 0`;
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, []);

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      if (isSignUp) {
        await signUpWithEmail(email, password);
      } else {
        await signInWithEmail(email, password);
      }
    } catch {
      setError(t("landing.authError"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError("");
    try {
      await signInWithGoogle();
    } catch {
      setError(t("landing.authError"));
    }
  };

  const capabilities = [
    { icon: <MapIcon fontSize="large" />, title: t("landing.cap.map"), desc: t("landing.cap.mapDesc") },
    { icon: <AutoAwesomeIcon fontSize="large" />, title: t("landing.cap.ai"), desc: t("landing.cap.aiDesc") },
    { icon: <ChatIcon fontSize="large" />, title: t("landing.cap.chat"), desc: t("landing.cap.chatDesc") },
    { icon: <CompareArrowsIcon fontSize="large" />, title: t("landing.cap.compare"), desc: t("landing.cap.compareDesc") },
    { icon: <TableChartIcon fontSize="large" />, title: t("landing.cap.export"), desc: t("landing.cap.exportDesc") },
  ];

  const useCases = [
    { icon: <TravelExploreIcon fontSize="large" />, title: t("landing.useCase1"), desc: t("landing.useCase1Desc") },
    { icon: <CompareArrowsIcon fontSize="large" />, title: t("landing.useCase2"), desc: t("landing.useCase2Desc") },
    { icon: <GavelIcon fontSize="large" />, title: t("landing.useCase3"), desc: t("landing.useCase3Desc") },
  ];

  return (
    <Box sx={{ minHeight: "100vh", overflow: "hidden" }}>
      {/* Language toggle */}
      <Box sx={{ position: "fixed", top: 16, [lang === "he" ? "left" : "right"]: 16, zIndex: 100 }}>
        <IconButton
          onClick={() => setLang(lang === "he" ? "en" : "he")}
          sx={{
            background: glass.light,
            backdropFilter: glass.blur,
            border: glass.border,
            "&:hover": { background: "rgba(255,255,255,0.75)" },
          }}
        >
          <TranslateIcon />
        </IconButton>
      </Box>

      {/* HERO */}
      <Box
        ref={mapRef}
        sx={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
          background: "linear-gradient(135deg, #0F172A 0%, #1E293B 50%, #0F172A 100%)",
          backgroundSize: "200% 200%",
          animation: "gradientShift 15s ease infinite",
          "@keyframes gradientShift": {
            "0%": { backgroundPosition: "0% 50%" },
            "50%": { backgroundPosition: "100% 50%" },
            "100%": { backgroundPosition: "0% 50%" },
          },
          "&::before": {
            content: '""',
            position: "absolute",
            inset: 0,
            background: `
              radial-gradient(circle at 20% 50%, rgba(59, 130, 246, 0.15) 0%, transparent 50%),
              radial-gradient(circle at 80% 20%, rgba(59, 130, 246, 0.1) 0%, transparent 40%),
              radial-gradient(circle at 60% 80%, rgba(139, 92, 246, 0.08) 0%, transparent 40%)
            `,
            pointerEvents: "none",
          },
        }}
      >
        {/* Animated grid overlay */}
        <Box
          sx={{
            position: "absolute",
            inset: 0,
            opacity: 0.06,
            backgroundImage: `
              linear-gradient(rgba(255,255,255,0.3) 1px, transparent 1px),
              linear-gradient(90deg, rgba(255,255,255,0.3) 1px, transparent 1px)
            `,
            backgroundSize: "60px 60px",
            pointerEvents: "none",
          }}
        />

        <Fade in timeout={800}>
          <Box sx={{ textAlign: "center", px: 3, position: "relative", zIndex: 1, maxWidth: 600 }}>
            {/* Logo */}
            <Box
              component="img"
              src="/favicon.svg"
              alt="Topotel"
              sx={{ width: 72, height: 72, mb: 2, borderRadius: `${radius.md}px` }}
            />
            <Typography
              variant="h2"
              sx={{
                color: "#fff",
                fontWeight: 700,
                mb: 2,
                fontSize: { xs: "2rem", md: "3rem" },
                letterSpacing: "-0.02em",
              }}
            >
              Topotel
            </Typography>
            <Typography
              variant="h5"
              sx={{
                color: "rgba(255,255,255,0.85)",
                fontWeight: 400,
                mb: 5,
                fontSize: { xs: "1.1rem", md: "1.4rem" },
                lineHeight: 1.5,
              }}
            >
              {t("landing.tagline")}
            </Typography>

            {/* Auth buttons */}
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2, alignItems: "center" }}>
              <Button
                variant="contained"
                size="large"
                startIcon={<GoogleIcon />}
                onClick={handleGoogleSignIn}
                sx={{
                  px: 4,
                  py: 1.5,
                  fontSize: "1rem",
                  background: "#fff",
                  color: "#0F172A",
                  fontWeight: 600,
                  borderRadius: `${radius.lg}px`,
                  "&:hover": { background: "#F1F5F9" },
                  width: { xs: "100%", sm: 320 },
                }}
              >
                {t("landing.signInGoogle")}
              </Button>

              {!showEmailForm && (
                <Button
                  variant="text"
                  onClick={() => setShowEmailForm(true)}
                  sx={{ color: "rgba(255,255,255,0.7)", textTransform: "none" }}
                >
                  {t("landing.or")} {t("landing.signInEmail")}
                </Button>
              )}

              {showEmailForm && (
                <Paper
                  component="form"
                  onSubmit={handleEmailSubmit}
                  sx={{
                    p: 3,
                    width: { xs: "100%", sm: 320 },
                    background: glass.dark,
                    backdropFilter: glass.blur,
                    border: glass.borderDark,
                    borderRadius: `${radius.lg}px`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 2,
                  }}
                >
                  <TextField
                    label={t("landing.email")}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    size="small"
                    sx={{ "& .MuiInputBase-root": { color: "#fff" }, "& .MuiInputLabel-root": { color: "rgba(255,255,255,0.6)" } }}
                  />
                  <TextField
                    label={t("landing.password")}
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    size="small"
                    sx={{ "& .MuiInputBase-root": { color: "#fff" }, "& .MuiInputLabel-root": { color: "rgba(255,255,255,0.6)" } }}
                  />
                  {error && (
                    <Typography variant="caption" color="error">
                      {error}
                    </Typography>
                  )}
                  <Button
                    type="submit"
                    variant="contained"
                    disabled={submitting}
                    sx={{
                      background: "#3B82F6",
                      "&:hover": { background: "#2563EB" },
                      borderRadius: `${radius.md}px`,
                    }}
                  >
                    {submitting ? <CircularProgress size={20} /> : isSignUp ? t("landing.signUpEmail") : t("landing.signInEmail")}
                  </Button>
                  <Link
                    component="button"
                    type="button"
                    variant="caption"
                    onClick={() => setIsSignUp(!isSignUp)}
                    sx={{ color: "rgba(255,255,255,0.6)", textAlign: "center" }}
                  >
                    {isSignUp ? t("landing.hasAccount") : t("landing.noAccount")}
                  </Link>
                </Paper>
              )}
            </Box>
          </Box>
        </Fade>

        {/* Scroll indicator */}
        <Box
          sx={{
            position: "absolute",
            bottom: 32,
            left: "50%",
            transform: "translateX(-50%)",
            animation: "bounce 2s infinite",
            "@keyframes bounce": {
              "0%, 100%": { transform: "translateX(-50%) translateY(0)" },
              "50%": { transform: "translateX(-50%) translateY(8px)" },
            },
          }}
        >
          <Typography sx={{ color: "rgba(255,255,255,0.4)", fontSize: 28 }}>&#8595;</Typography>
        </Box>
      </Box>

      {/* CAPABILITIES */}
      <Box sx={{ py: { xs: 8, md: 12 }, background: "#F8FAFC" }}>
        <Container maxWidth="lg">
          <Typography
            variant="h4"
            sx={{ textAlign: "center", fontWeight: 700, mb: 6, color: "#0F172A" }}
          >
            {t("landing.howItWorks")}
          </Typography>
          <Grid container spacing={3} justifyContent="center">
            {capabilities.map((cap, i) => (
              <Grid size={{ xs: 12, sm: 6, md: 4 }} key={i}>
                <Paper
                  sx={{
                    p: 4,
                    height: "100%",
                    textAlign: "center",
                    borderRadius: `${radius.lg}px`,
                    border: "1px solid #E2E8F0",
                    transition: "transform 0.2s, box-shadow 0.2s",
                    "&:hover": {
                      transform: "translateY(-4px)",
                      boxShadow: glass.shadow,
                    },
                  }}
                >
                  <Box sx={{ color: "#3B82F6", mb: 2 }}>{cap.icon}</Box>
                  <Typography variant="h6" sx={{ mb: 1, fontWeight: 600, color: "#0F172A" }}>
                    {cap.title}
                  </Typography>
                  <Typography variant="body2" sx={{ color: "#64748B" }}>
                    {cap.desc}
                  </Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>
        </Container>
      </Box>

      {/* USE CASES */}
      <Box sx={{ py: { xs: 8, md: 12 }, background: "#fff" }}>
        <Container maxWidth="md">
          <Typography
            variant="h4"
            sx={{ textAlign: "center", fontWeight: 700, mb: 6, color: "#0F172A" }}
          >
            {t("landing.useCases")}
          </Typography>
          <Grid container spacing={4}>
            {useCases.map((uc, i) => (
              <Grid size={{ xs: 12, md: 4 }} key={i}>
                <Box sx={{ textAlign: "center" }}>
                  <Box
                    sx={{
                      width: 64,
                      height: 64,
                      borderRadius: "50%",
                      background: "rgba(59,130,246,0.1)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      mx: "auto",
                      mb: 2,
                      color: "#3B82F6",
                    }}
                  >
                    {uc.icon}
                  </Box>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600, color: "#0F172A", mb: 1 }}>
                    {uc.title}
                  </Typography>
                  <Typography variant="body2" sx={{ color: "#64748B" }}>
                    {uc.desc}
                  </Typography>
                </Box>
              </Grid>
            ))}
          </Grid>
        </Container>
      </Box>

      {/* FOOTER CTA */}
      <Box
        sx={{
          py: { xs: 6, md: 10 },
          background: "linear-gradient(135deg, #0F172A, #1E293B)",
          textAlign: "center",
        }}
      >
        <Container maxWidth="sm">
          <ApartmentIcon sx={{ fontSize: 48, color: "rgba(255,255,255,0.3)", mb: 2 }} />
          <Typography variant="h5" sx={{ color: "#fff", fontWeight: 600, mb: 3 }}>
            {t("landing.getStarted")}
          </Typography>
          <Button
            variant="contained"
            size="large"
            startIcon={<GoogleIcon />}
            onClick={handleGoogleSignIn}
            sx={{
              px: 4,
              py: 1.5,
              background: "#fff",
              color: "#0F172A",
              fontWeight: 600,
              borderRadius: `${radius.lg}px`,
              "&:hover": { background: "#F1F5F9" },
            }}
          >
            {t("landing.signInGoogle")}
          </Button>
        </Container>
      </Box>

      {/* FOOTER */}
      <Box sx={{ py: 3, background: "#0F172A", borderTop: "1px solid rgba(255,255,255,0.1)" }}>
        <Container maxWidth="md">
          <Divider sx={{ borderColor: "rgba(255,255,255,0.1)", mb: 2 }} />
          <Box
            sx={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 1,
            }}
          >
            <Typography variant="caption" sx={{ color: "rgba(255,255,255,0.4)" }}>
              &copy; {new Date().getFullYear()} {t("landing.copyright")}
            </Typography>
            <Box sx={{ display: "flex", gap: 2 }}>
              <Link href="#" variant="caption" sx={{ color: "rgba(255,255,255,0.4)" }}>
                {t("landing.terms")}
              </Link>
              <Link href="#" variant="caption" sx={{ color: "rgba(255,255,255,0.4)" }}>
                {t("landing.contact")}
              </Link>
            </Box>
          </Box>
        </Container>
      </Box>
    </Box>
  );
}
