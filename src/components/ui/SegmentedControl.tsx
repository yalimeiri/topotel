import { useId, type ReactNode } from "react";
import Box from "@mui/material/Box";
import { motion, LayoutGroup } from "framer-motion";
import type { SxProps, Theme } from "@mui/material/styles";
import { radius } from "../../theme";
import { spring } from "../../motion";

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  variant?: "dark" | "light";
  size?: "sm" | "md";
  fullWidth?: boolean;
  sx?: SxProps<Theme>;
}

const sizeTokens = {
  sm: { fontSize: "0.72rem", py: "3px", px: "10px", gap: 3 },
  md: { fontSize: "0.8rem", py: "5px", px: "14px", gap: 4 },
} as const;

const variantTokens = {
  dark: {
    track: "rgba(255, 255, 255, 0.08)",
    trackBorder: "1px solid rgba(255, 255, 255, 0.06)",
    pill: "rgba(255, 255, 255, 0.20)",
    pillShadow: "none",
    text: "rgba(255, 255, 255, 0.6)",
    textActive: "#fff",
    textDisabled: "rgba(255, 255, 255, 0.25)",
  },
  light: {
    track: "rgba(0, 0, 0, 0.05)",
    trackBorder: "1px solid rgba(0, 0, 0, 0.04)",
    pill: "#fff",
    pillShadow: "0 1px 3px rgba(0,0,0,0.10), 0 1px 2px rgba(0,0,0,0.06)",
    text: "rgba(0, 0, 0, 0.5)",
    textActive: "rgba(0, 0, 0, 0.88)",
    textDisabled: "rgba(0, 0, 0, 0.22)",
  },
} as const;

export default function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  variant = "light",
  size = "sm",
  fullWidth = false,
  sx,
}: SegmentedControlProps<T>) {
  const instanceId = useId();
  const v = variantTokens[variant];
  const s = sizeTokens[size];

  return (
    <LayoutGroup id={instanceId}>
      <Box
        sx={{
          display: "inline-flex",
          width: fullWidth ? "100%" : undefined,
          borderRadius: `${radius.xl}px`,
          backgroundColor: v.track,
          border: v.trackBorder,
          padding: "3px",
          gap: "2px",
          ...sx,
        }}
      >
        {options.map((opt) => {
          const isActive = opt.value === value;
          const isDisabled = opt.disabled ?? false;

          return (
            <Box
              key={opt.value}
              component="button"
              type="button"
              disabled={isDisabled}
              onClick={() => {
                if (!isDisabled && opt.value !== value) onChange(opt.value);
              }}
              sx={{
                all: "unset",
                boxSizing: "border-box",
                position: "relative",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: `${s.gap}px`,
                flex: fullWidth ? 1 : undefined,
                py: s.py,
                px: s.px,
                fontSize: s.fontSize,
                fontWeight: 600,
                lineHeight: 1.2,
                borderRadius: `${radius.xl - 2}px`,
                cursor: isDisabled ? "default" : "pointer",
                color: isDisabled
                  ? v.textDisabled
                  : isActive
                    ? v.textActive
                    : v.text,
                transition: "color 0.2s ease",
                zIndex: 1,
                whiteSpace: "nowrap",
                userSelect: "none",
                WebkitTapHighlightColor: "transparent",
                "&:hover:not(:disabled)": {
                  color: isActive ? v.textActive : variant === "dark" ? "rgba(255,255,255,0.85)" : "rgba(0,0,0,0.7)",
                },
                "& svg": { fontSize: size === "sm" ? 16 : 18 },
              }}
            >
              {isActive && (
                <motion.div
                  layoutId="pill"
                  transition={spring}
                  style={{
                    position: "absolute",
                    inset: 0,
                    borderRadius: `${radius.xl - 2}px`,
                    backgroundColor: v.pill,
                    boxShadow: v.pillShadow,
                    zIndex: -1,
                  }}
                />
              )}
              {opt.icon}
              {opt.label}
            </Box>
          );
        })}
      </Box>
    </LayoutGroup>
  );
}
