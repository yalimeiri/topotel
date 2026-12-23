import { createTheme, type ThemeOptions } from "@mui/material/styles";

export const DRAWER_WIDTH = 500;
export const BOTTOM_NAV_HEIGHT = 56;
export const MOBILE_TOPBAR_HEIGHT = 48;
export const FLOAT_MARGIN = 12;

export const CATEGORIES = [
  "Tourism",
  "Education",
  "Commerce",
  "Residential",
  "Parks",
  "Other",
] as const;

export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_COLORS: Record<
  Category,
  { color: string; fillColor: string }
> = {
  Tourism: { color: "#BE185D", fillColor: "#EC4899" },
  Education: { color: "#1D4ED8", fillColor: "#3B82F6" },
  Commerce: { color: "#B45309", fillColor: "#F59E0B" },
  Residential: { color: "#C2410C", fillColor: "#F97316" },
  Parks: { color: "#15803D", fillColor: "#22C55E" },
  Other: { color: "#455A64", fillColor: "#90A4AE" },
};

export const AI_MODE_COLORS = {
  glow: "#8B5CF6",
  glowLight: "rgba(139, 92, 246, 0.35)",
  fabActive: "#7C3AED",
  fabInactive: "#78909C",
  dimOpacity: 0.4,
};

export const glass = {
  light: "rgba(255, 255, 255, 0.55)",
  dark: "rgba(15, 23, 42, 0.72)",
  blur: "blur(16px)",
  border: "1px solid rgba(255, 255, 255, 0.18)",
  borderDark: "1px solid rgba(255, 255, 255, 0.10)",
  shadow: "0 8px 32px rgba(0, 0, 0, 0.12)",
  shadowElevated: "0 12px 48px rgba(0, 0, 0, 0.18)",
};

export const radius = {
  sm: 8,
  md: 12,
  lg: 20,
  xl: 28,
};

export const themeOptions: ThemeOptions = {
  palette: {
    primary: {
      main: "#0F172A",
      light: "#334155",
      dark: "#020617",
      contrastText: "#FFFFFF",
    },
    secondary: {
      main: "#3B82F6",
      light: "#60A5FA",
      dark: "#2563EB",
    },
    background: {
      default: "#F8FAFC",
      paper: "#FFFFFF",
    },
  },
  typography: {
    fontFamily: "'Manrope', 'Roboto', 'Helvetica', 'Arial', sans-serif",
    h5: { fontWeight: 600 },
    h6: { fontWeight: 600 },
    subtitle1: { fontWeight: 500, color: "#64748B" },
  },
  shape: {
    borderRadius: radius.md,
  },
  components: {
    MuiAppBar: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: {
          backgroundColor: glass.dark,
          backdropFilter: glass.blur,
          WebkitBackdropFilter: glass.blur,
          borderBottom: glass.borderDark,
          boxShadow: "none",
        },
      },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: {
          backgroundImage: "none",
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          borderRadius: radius.xl,
          fontWeight: 600,
        },
      },
    },
    MuiButton: {
      styleOverrides: {
        root: {
          borderRadius: radius.md,
          textTransform: "none" as const,
          fontWeight: 600,
        },
      },
    },
    MuiDialog: {
      styleOverrides: {
        paper: {
          borderRadius: radius.lg,
          backgroundImage: "none",
        },
      },
    },
    MuiDrawer: {
      styleOverrides: {},
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: {
          borderRadius: radius.sm,
          backdropFilter: glass.blur,
          backgroundColor: glass.dark,
        },
      },
    },
  },
};

const theme = createTheme(themeOptions);

export default theme;
