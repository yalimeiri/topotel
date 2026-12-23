export interface AiPlanEntry {
  designations: string[];
  general_uses: string[];
  has_hotel_lots: boolean;
  has_commercial_lots: boolean;
  plan_type: string;
}

export type AiPlanIndex = Record<string, AiPlanEntry>;

export type AiFilter = string;

export interface AiCategory {
  id: string;
  label_he: string;
  label_en: string;
}

export interface PlanLotDesignations {
  lots: Record<string, string>;
  lotCategories: Record<string, string[]>;
  availableCategories: AiCategory[];
}
