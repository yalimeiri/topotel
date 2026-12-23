import type { Theme } from "@mui/material/styles";

type IconLeadingRowOptions = {
  alignItems?: "flex-start" | "center" | "flex-end";
  gap?: number;
};

/**
 * Flex row where the first child is a leading icon. In RTL, plain `flex-direction: row`
 * puts that icon on the visual right; this keeps the icon on the visual left with correct
 * spacing from `gap`.
 */
export function iconLeadingRow(theme: Theme, opts: IconLeadingRowOptions = {}) {
  const { alignItems = "flex-start", gap = 1 } = opts;
  return {
    display: "flex" as const,
    alignItems,
    gap,
    flexDirection: (theme.direction === "rtl" ? "row-reverse" : "row") as "row" | "row-reverse",
  };
}
