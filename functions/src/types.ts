/**
 * types.ts — Shared TypeScript interfaces for the processing pipeline.
 *
 * Normalized three-table BigQuery structure:
 *
 *   plans_metadata     — one row per plan        (parent)
 *   plan_designations  — one row per designation  (child, FK = pl_number + designation)
 *                        includes: general_use (Gemini summary), general_vector (256-dim embedding)
 *   plan_lots          — one row per lot          (child, FK = pl_number + lot_id)
 *                        includes: specific_use (enrichPlanLots), lot_vector (256-dim embedding)
 */

// ─── GCS Cloud Event ──────────────────────────────────────────────────────────

export interface GcsEventData {
  bucket: string;
  name:   string;
  size?:  string;
}

// ─── Gemini Rich Output ───────────────────────────────────────────────────────

export interface GeminiDesignation {
  designation:    string;
  permitted_uses: string; // verbatim copy from section 4.X.1
  instructions:   string; // verbatim copy from section 4.X.2
}

export interface GeminiLotGroup {
  /** Raw string from Table 3.1 — may be a range "1101-1180" or single "205" */
  lot_id:      string;
  designation: string;
}

export interface GeminiRichOutput {
  metadata: {
    pl_number:   string;
    pl_name:     string;
    district:    string; // מחוז — from page 1
    plan_type:   string; // סוג תוכנית — from section 1
    area_dunam:  number;
    coordinates: { x: number; y: number };
  };
  plan_analysis: {
    vision_summary:  string;
    main_provisions: string;
  };
  /** One entry per UNIQUE designation — verbatim text from section 4 */
  designations_metadata: GeminiDesignation[];
  /** Compact lot-range groups — ranges expanded by Node.js, not Gemini */
  lot_groups: GeminiLotGroup[];
}

// ─── BigQuery Records ─────────────────────────────────────────────────────────

/** plans_metadata — one row per plan */
export interface PlanMetadataRecord {
  pl_number:       string;
  pl_name:         string;
  district:        string;
  plan_type:       string;
  city?:           string;   // מרחב תכנון מקומי — from page 1
  area_dunam:      number;
  coordinates_x:   number;
  coordinates_y:   number;
  vision_summary:  string;
  main_provisions: string;
  source_gcs_uri:  string;
  processed_at:    string;
}

/** plan_designations — one row per unique designation per plan */
export interface PlanDesignationRecord {
  pl_number:      string;
  designation:    string;
  permitted_uses: string;
  instructions:   string;
  processed_at:   string;
  /** Concise use-phrase array extracted from permitted_uses (no lot-specific items) — set by vectorizePlan() */
  general_use?:    string[];
  /** 256-dim Vertex AI embedding of `designation + '\n' + general_use` — set by vectorizePlan() */
  general_vector?: number[];
}

/** plan_lots — one row per individual lot */
export interface PlanLotRecord {
  pl_number:    string;
  lot_id:       string;        // may be alphanumeric, e.g. "101A"
  designation:  string;
  processed_at: string;
  /** Specific uses from legal text — populated by enrichPlanLots(), empty on initial write */
  specific_use?: string[];
  /** 256-dim Vertex AI embedding — populated by vectorizePlan()
   *  = embed(designation + specific_use) if specific_use exists, else copies general_vector */
  lot_vector?:  number[];
}

// ─── Blob Insights Record (BigQuery: plan_insights table) ─────────────────────

/**
 * One row per plan in the `plan_insights` table.
 * The full PlanExtractionOutput JSON is stored as a string in `analysis_json`.
 */
export interface BlobInsightsRecord {
  pl_number:      string;
  analysis_json:  string;   // JSON.stringify(PlanExtractionOutput)
  source_gcs_uri: string;
  processed_at:   string;   // ISO timestamp
}

// ─── Tourism Export Record (BigQuery: plan_tourism_export table) ──────────────

/**
 * One row per cell/lot in the `plan_tourism_export` table.
 * Flat structure matching the Ministry of Tourism Excel spec (+ גודל מגרש).
 * Pre-computed at extraction time so the Excel exporter just SELECTs.
 */
export interface TourismExportRecord {
  pl_number:          string;   // 1
  pl_name:            string;   // 2
  plan_status:        string;   // 3
  status_date:        string;   // 4
  lots_with_rights:   number;   // 5
  tourism_lots:       number;   // 6
  cell_number:        string;   // 7
  plot_size_sqm:      number;   // גודל מגרש במ"ר
  tourism_use_type:   string;   // 8
  exclusivity:        string;   // 9
  hotel_over_retail:  string;   // 10
  main_area_sqm:      number | null; // 11 — null when טבלה ללא פרוט עיקרי/שרות
  service_area_sqm:   number | null; // 12 — null when טבלה ללא פרוט עיקרי/שרות
  total_min_sqm:      number;   // 13
  total_max_sqm:      number;   // 14
  units_min:          number;   // 15
  units_max:          number;   // 16
  height_m:           number;   // 18
  floors:             number;   // 19
  coord_x:            number;   // 20
  coord_y:            number;   // 21
  designation:        string;   // 22
  land_ownership:     string;   // 23
  processed_at:       string;
}
