import type { MavatDesignationStyle, RgbaColor } from "../../constants/mavatDesignationStyles";

export function rgbaToCss([r, g, b, a]: RgbaColor): string {
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, a / 255))})`;
}

function getFillPattern(fillStyle: string): string | undefined {
  switch (fillStyle) {
    case "esriSFSBackwardDiagonal":
      return "repeating-linear-gradient(135deg, rgba(15,23,42,0.28) 0 2px, transparent 2px 8px)";
    case "esriSFSForwardDiagonal":
      return "repeating-linear-gradient(45deg, rgba(15,23,42,0.28) 0 2px, transparent 2px 8px)";
    case "esriSFSHorizontal":
      return "repeating-linear-gradient(0deg, rgba(15,23,42,0.28) 0 2px, transparent 2px 8px)";
    case "esriSFSVertical":
      return "repeating-linear-gradient(90deg, rgba(15,23,42,0.28) 0 2px, transparent 2px 8px)";
    case "esriSFSCross":
      return [
        "repeating-linear-gradient(0deg, rgba(15,23,42,0.22) 0 1px, transparent 1px 7px)",
        "repeating-linear-gradient(90deg, rgba(15,23,42,0.22) 0 1px, transparent 1px 7px)",
      ].join(", ");
    default:
      return undefined;
  }
}

function getOutlineBorderStyle(outlineStyle: string): "solid" | "dashed" {
  return outlineStyle === "esriSLSDash" ? "dashed" : "solid";
}

export function getDesignationLegendSwatchSx(style: MavatDesignationStyle) {
  const fillColor = style.fillStyle === "esriSFSNull" ? "transparent" : rgbaToCss(style.fillColor);
  const pattern = getFillPattern(style.fillStyle);

  return {
    width: 44,
    minWidth: 44,
    height: 28,
    borderRadius: "8px",
    border: `${Math.max(1, Math.min(3, style.outlineWidth || 1))}px ${getOutlineBorderStyle(style.outlineStyle)} ${rgbaToCss(style.outlineColor)}`,
    backgroundColor: fillColor,
    backgroundImage: pattern,
    backgroundSize: "auto",
    boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.18)",
  } as const;
}
