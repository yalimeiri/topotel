import { forwardRef, type ReactNode } from "react";
import Box from "@mui/material/Box";
import { motion, type HTMLMotionProps } from "framer-motion";
import { glass, radius, FLOAT_MARGIN } from "../../theme";
import { fadeScale } from "../../motion";

type GlassVariant = "light" | "dark";
type RadiusSize = "sm" | "md" | "lg" | "xl";

interface GlassPanelProps extends Omit<HTMLMotionProps<"div">, "children"> {
  children: ReactNode;
  variant?: GlassVariant;
  floating?: boolean;
  radiusSize?: RadiusSize;
  padding?: number | string;
  animated?: boolean;
  sx?: Record<string, unknown>;
}

const MotionBox = motion.create(Box);

const GlassPanel = forwardRef<HTMLDivElement, GlassPanelProps>(
  (
    {
      children,
      variant = "light",
      floating = false,
      radiusSize = "lg",
      padding = 0,
      animated = true,
      sx = {},
      ...motionProps
    },
    ref,
  ) => {
    const isDark = variant === "dark";

    const glassSx = {
      backgroundColor: isDark ? glass.dark : glass.light,
      backdropFilter: glass.blur,
      WebkitBackdropFilter: glass.blur,
      border: isDark ? glass.borderDark : glass.border,
      boxShadow: glass.shadow,
      borderRadius: `${radius[radiusSize]}px`,
      padding,
      ...(floating
        ? {
            margin: `${FLOAT_MARGIN}px`,
          }
        : {}),
      ...sx,
    };

    if (!animated) {
      return (
        <Box ref={ref} sx={glassSx} {...(motionProps as any)}>
          {children}
        </Box>
      );
    }

    return (
      <MotionBox
        ref={ref}
        variants={fadeScale}
        initial="hidden"
        animate="visible"
        exit="exit"
        sx={glassSx}
        {...motionProps}
      >
        {children}
      </MotionBox>
    );
  },
);

GlassPanel.displayName = "GlassPanel";

export default GlassPanel;
