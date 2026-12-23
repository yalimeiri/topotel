import { useState, useEffect } from "react";
import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import type { TypographyProps } from "@mui/material/Typography";

interface TypewriterTextProps extends Pick<TypographyProps, "variant" | "sx"> {
  text: string;
  msPerWord?: number;
  /** Delay before typing starts — use to sync with parent stagger animation */
  startDelayMs?: number;
}

export default function TypewriterText({
  text,
  msPerWord = 40,
  startDelayMs = 0,
  variant = "body2",
  sx,
}: TypewriterTextProps) {
  const words = text.split(/\s+/);
  const [visibleCount, setVisibleCount] = useState(0);
  const [started, setStarted] = useState(startDelayMs === 0);

  useEffect(() => {
    setVisibleCount(0);
    setStarted(startDelayMs === 0);
  }, [text, startDelayMs]);

  useEffect(() => {
    if (started) return;
    const timer = setTimeout(() => setStarted(true), startDelayMs);
    return () => clearTimeout(timer);
  }, [started, startDelayMs]);

  useEffect(() => {
    if (!started || visibleCount >= words.length) return;
    const timer = setTimeout(() => setVisibleCount((c) => c + 1), msPerWord);
    return () => clearTimeout(timer);
  }, [started, visibleCount, words.length, msPerWord]);

  const done = visibleCount >= words.length;

  return (
    <Typography variant={variant} sx={sx}>
      {words.slice(0, visibleCount).join(" ")}
      {!done && (
        <Box
          component="span"
          sx={{
            display: "inline-block",
            width: "2px",
            height: "1em",
            bgcolor: "primary.main",
            marginInlineStart: 0.5,
            verticalAlign: "text-bottom",
            "@keyframes cursorBlink": {
              "0%, 100%": { opacity: 1 },
              "50%": { opacity: 0 },
            },
            animation: "cursorBlink 0.7s step-end infinite",
          }}
        />
      )}
    </Typography>
  );
}
