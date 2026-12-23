import type { CellProfile, PlanInsightsData } from "./PlanInsights";
import type { PlanRef } from "./AggregatedInsights";

/** Wizard stage within the compare flow. */
export type CompareStage =
  | "pick-plans"
  | "pick-cells"
  | "computing"
  | "result";

/** Full compare-flow state managed by DashboardLayout. */
export interface CompareState {
  stage: CompareStage;
  /** Plans the user has checked for comparison. */
  selectedPlans: PlanRef[];
  /** Current wizard step index (0-based, indexes into selectedPlans). */
  wizardStep: number;
  /** Cells selected per plan, keyed by pl_number. */
  cellSelections: Record<string, SelectedCell[]>;
  /** GeoJSON loaded per plan for the wizard, keyed by pl_number. */
  planGeoJson: Record<string, GeoJSON.FeatureCollection>;
  /** AI insights loaded per plan, keyed by pl_number. */
  planInsights: Record<string, PlanInsightsData>;
  /** Computed mini-cells (populated after "Calculate"). */
  miniCells: MiniCell[] | null;
  /** AI-generated comparison summary from Gemini. */
  aiSummary: string | null;
  aiSummaryLoading: boolean;
}

/** A cell the user selected from the map during the wizard. */
export interface SelectedCell {
  cellNumber: number;
  featureId: string;
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  /** Properties from the GeoJSON feature. */
  properties: Record<string, unknown>;
}

/** A source cell contributing to a mini-cell. */
export interface MiniCellSource {
  planNumber: string;
  cellNumber: number;
  cellProfile: CellProfile | null;
}

/** A computed intersection polygon with attribution. */
export interface MiniCell {
  id: string;
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  sources: MiniCellSource[];
  winners: WinnerResult[];
  areaSqm: number;
}

export type WinnerReason =
  | "cancels"
  | "replaces"
  | "amends"
  | "newer"
  | "only_source"
  | "undefined";

export interface WinnerResult {
  subject: string;
  subjectLabel: string;
  winnerPlan: string;
  winnerValue: unknown;
  otherEntries: { plan: string; value: unknown }[];
  reason: WinnerReason;
}

export interface CompareResultData {
  miniCells: MiniCell[];
  contributingPlans: PlanRef[];
  aiSummary: string | null;
}

export const COMPARE_COLORS = [
  "#3b82f6", // blue
  "#ef4444", // red
  "#10b981", // green
  "#f59e0b", // amber
  "#8b5cf6", // violet
  "#ec4899", // pink
] as const;

export function emptyCompareState(): CompareState {
  return {
    stage: "pick-plans",
    selectedPlans: [],
    wizardStep: 0,
    cellSelections: {},
    planGeoJson: {},
    planInsights: {},
    miniCells: null,
    aiSummary: null,
    aiSummaryLoading: false,
  };
}
