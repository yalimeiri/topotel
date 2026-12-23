/**
 * extraction-output-schema.ts
 * Type definitions for the BlobJsonExtractor output structure.
 * Mirrors the Vertex responseSchema in vertex-response-schemas.ts.
 */

export interface LandUseEntry {
  designation: string;
  mavat_code:  number;
  pct:         number;
  area_sqm:    number;
}

export interface PriorPlan {
  plan_number:   string;
  relation_type: string;
  date:          string;
}

export interface PlanFootnote {
  num:  number;
  text: string;
}

export interface DefinitionOther {
  term:       string;
  definition: string;
}

export interface PlanSummary {
  pl_number:                    string;
  pl_name:                      string;
  plan_type:                    string;
  authorizing_committee:        string;
  permits_allowed:              boolean;
  municipality_name:            string;
  plan_county_name:             string;
  pl_area_dunam:                number;
  initiator:                    string;
  lead_architect:               string;
  plan_purpose:                 string;
  key_provisions:               string[];
  definitions: {
    micro_unit_max_sqm: number;
    small_unit_max_sqm: number;
    other:              DefinitionOther[];
  };
  completion_cells:             Record<string, number> | { key: string; parent_cell_number: number }[];
  land_use_before:              LandUseEntry[];
  land_use_after:               LandUseEntry[];
  prior_plans:                  PriorPlan[];
  total_units:                  number;
  total_building_area_above_sqm: number;
  total_building_area_below_sqm: number;
  global_rules: {
    small_unit_pct:               number;
    micro_unit_pct:               number;
    shared_amenity_sqm_per_unit:  number;
    basement_zero_setback:        boolean;
    colonnade_excluded_from_area: boolean;
    other:                        string[];
  };
  footnotes:                    PlanFootnote[];
  cell_designation_map:         { cell_number: number; designation: string }[];
}

export interface PermittedUses {
  ground_floor: string[];
  upper_floors: string[];
  below_ground: string[];
}

export interface BuildingRightsRow {
  use:           string;
  area_sqm:      number;
  footnote_refs: number[];
}

export interface BuildingRights {
  above_ground_sqm: number;
  below_ground_sqm: number;
  total_sqm:        number;
  above_main_sqm:   number;
  above_service_sqm: number;
  below_main_sqm:   number;
  below_service_sqm: number;
  coverage_pct:     number;
  num_units:        number;
  avg_unit_size_sqm: number;
  floors_above:     number;
  floors_below:     number;
  balcony_sqm:      number;
}

export interface ConstructionRules {
  min_floors_main_street:  number;
  colonnade_required:      boolean;
  colonnade_width_m:       number;
  active_frontage_min_pct: number;
  no_above_ground_parking: boolean;
  green_area_min_pct:      number;
}

export interface CellProfile {
  cell_number:         number;
  designation:         string;
  /** Set when this cell was synthesised from Table 3.1 only — no Section 5 data extracted. */
  is_pdf_stub?:        boolean;
  mavat_code:          number;
  plot_size_sqm:       number;
  completion_for:      number;
  has_completion_cell: number;
  permitted_uses:      PermittedUses;
  building_rights_rows: BuildingRightsRow[];
  building_rights:     BuildingRights;
  construction_rules:  ConstructionRules;
  unit_type:           string;
  overlays:            string[];
  special_conditions:  string[];
  footnote_refs:       number[];
  has_hotel:           boolean;
  has_commercial_front: boolean;
  hotel_min_sqm:       number;
}

export interface PlanExtractionOutput {
  plan_summary: PlanSummary;
  cells:        CellProfile[];
}
