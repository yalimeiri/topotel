import { type ReactNode } from "react";
import Box from "@mui/material/Box";
import { motion } from "framer-motion";
import { staggerItem, smooth } from "../../motion";
import type { SxProps, Theme } from "@mui/material/styles";

export const STAGGER_MS = 60;
export const ANIM_DURATION_MS = 400;

const MotionBox = motion.create(Box);

/**
 * Returns sx props that apply a staggered fade+slide animation.
 * Now a thin wrapper kept for backward compatibility -- prefers
 * Framer Motion's staggerContainer/staggerItem for new code.
 */
export function staggerSx(
  index: number,
  _delayMs = STAGGER_MS,
  _durationMs = ANIM_DURATION_MS,
): SxProps<Theme> {
  return {
    opacity: 0,
    animation: `fadeSlideIn ${_durationMs}ms ease-out ${index * _delayMs}ms forwards`,
    "@keyframes fadeSlideIn": {
      from: { opacity: 0, transform: "translateY(12px)" },
      to: { opacity: 1, transform: "translateY(0)" },
    },
  };
}

interface AnimatedSectionProps {
  index: number;
  children: ReactNode;
  delayMs?: number;
  durationMs?: number;
}

export default function AnimatedSection({
  index,
  children,
  delayMs = STAGGER_MS,
}: AnimatedSectionProps) {
  return (
    <MotionBox
      variants={staggerItem}
      initial="hidden"
      animate="visible"
      transition={{
        ...smooth,
        delay: index * (delayMs / 1000),
      }}
    >
      {children}
    </MotionBox>
  );
}
