/**
 * TourismExportBuilder.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Converts a PlanExtractionOutput (from BlobJsonExtractor) into flat
 * TourismExportRecord[] rows for the plan_tourism_export BigQuery table.
 *
 * Replicates the derivation logic that was previously in the Express-side
 * excelExporter, but runs once at extraction time instead of on every export.
 */

import type { PlanExtractionOutput, CellProfile } from '../extraction-output-schema.js';
import type { TourismExportRecord } from '../types.js';

const TOURISM_DESIGNATIONS = [
  'אירוח כפרי',
  'מלונאות',
  'אטרקציה תיירותית',
  'מגורים ואירוח כפרי',
  'עירוני מעורב',
  'תיירות',
  'מגורים ותיירות',
  'מגורים, מסחר ותיירות',
  'מגורים תעסוקה ותיירות',
  'מגורים, תיירות ומתקנים הנדסיים',
  'מגורים, תיירות מבנים ומוסדות ציבור',
  'מגורים, תיירות ותחבורה',
  'מסחר, תעסוקה ותיירות',
  'מסחר, תחבורה ותיירות',
  'מסחר, תיירות מבנים ומוסדות ציבור',
  'תעסוקה ומבנים ומוסדות ציבור ותיירות',
  'מבנים ומוסדות ציבור ותיירות',
  'קרקע חקלאית ונופש כפרי',
  'מסחר ותיירות',
];

function hasTourismDesignation(cell: CellProfile): boolean {
  const d = (cell.designation ?? '').trim();
  return TOURISM_DESIGNATIONS.some((td) => d === td || d.includes(td));
}

function deriveTourismUseType(cell: CellProfile): string {
  const d = (cell.designation ?? '').toLowerCase();
  const uses = [
    ...(cell.permitted_uses?.ground_floor ?? []),
    ...(cell.permitted_uses?.upper_floors ?? []),
    ...(cell.permitted_uses?.below_ground ?? []),
  ].map((u) => String(u).toLowerCase());
  const all = [d, ...uses].join(' ');

  if (all.includes('מלון') || all.includes('hotel'))   return 'מלון';
  if (all.includes('מלונית'))                           return 'מלונית';
  if (all.includes('אכסניה') || all.includes('hostel')) return 'אכסניה';
  if (all.includes('מלונאות'))                          return 'מלונאות';
  if (all.includes('תיירות'))                           return 'תיירות';
  return cell.designation ?? '';
}

function deriveExclusivity(cell: CellProfile): string {
  const pu = cell.permitted_uses;
  if (!pu) return '';
  const allUses = new Set([
    ...(pu.ground_floor ?? []),
    ...(pu.upper_floors ?? []),
    ...(pu.below_ground ?? []),
  ]);
  return allUses.size > 1 ? 'מעורב' : 'בלעדי';
}

function deriveHotelOverRetail(cell: CellProfile): string {
  const pu = cell.permitted_uses;
  if (!pu) return '';
  const allUses = [
    ...(pu.ground_floor ?? []),
    ...(pu.upper_floors ?? []),
    ...(pu.below_ground ?? []),
  ].map((u) => String(u).toLowerCase());
  const hasHotel  = allUses.some((u) => u.includes('מלון') || u.includes('hotel'));
  const hasRetail = allUses.some((u) => u.includes('מסחר') || u.includes('קמעוני'));
  if (hasHotel && hasRetail) return 'מלון מעל קומת מסחר';
  if (allUses.length > 1)    return 'עירוב שימושים';
  return '';
}

/**
 * Building areas — two authoritative table layouts in TABA:
 *
 * **Split (עיקרי/שרות under מעל + מתחת):** עיקרי = above_main+below_main,
 * שרות = above_service+below_service, סכום = total_sqm when present else sum.
 *
 * **Simple (“שטחי בניה כוללים” without עיקרי/שרות breakdown):**
 * use סה\"כ שטחי בניה only (`total_sqm`; fallback above+below מעל/מתחת).
 * Leave main/service columns zero — do NOT map מעל→עיקרי / מתחת→שרות.
 */
function classifyBuildingRights(cell: CellProfile): {
  tourismMainSqm: number | null;
  serviceSqm: number | null;
  totalSqm: number;
} {
  const br = cell.building_rights ?? {} as CellProfile['building_rights'];

  const subSum =
    (br.above_main_sqm ?? 0) +
    (br.above_service_sqm ?? 0) +
    (br.below_main_sqm ?? 0) +
    (br.below_service_sqm ?? 0);

  const hasMainServiceSplit = subSum > 0;

  if (hasMainServiceSplit) {
    const mainSqm    = (br.above_main_sqm ?? 0) + (br.below_main_sqm ?? 0);
    const serviceSqm = (br.above_service_sqm ?? 0) + (br.below_service_sqm ?? 0);
    let totalSqm = br.total_sqm ?? 0;
    if (!totalSqm) totalSqm = mainSqm + serviceSqm;
    return { tourismMainSqm: mainSqm, serviceSqm, totalSqm };
  }

  let totalSqm = br.total_sqm ?? 0;
  const above = br.above_ground_sqm ?? 0;
  const below = br.below_ground_sqm ?? 0;
  if (!totalSqm && (above || below))
    totalSqm = above + below;

  return { tourismMainSqm: null, serviceSqm: null, totalSqm };
}

/**
 * Builds flat tourism export rows from the deep extraction output.
 * All cells are included, but non-tourism cells only get their designation —
 * all tourism-specific fields (8-16, 18-21) are left empty/zero.
 */
export function buildTourismExportRecords(
  output:      PlanExtractionOutput,
  coordX:      number,
  coordY:      number,
  planStatus:  string,
  statusDate:  string,
  processedAt: string,
): TourismExportRecord[] {
  const allCells = output.cells ?? [];
  if (allCells.length === 0) return [];

  const totalWithRights = allCells.filter((c) => c.building_rights).length;
  const tourismCount    = allCells.filter(hasTourismDesignation).length;

  const plNumber = output.plan_summary.pl_number;
  const plName   = output.plan_summary.pl_name ?? '';

  return allCells.map((cell) => {
    const isTourism = hasTourismDesignation(cell);

    if (!isTourism) {
      return {
        pl_number:         plNumber,
        pl_name:           plName,
        plan_status:       planStatus,
        status_date:       statusDate,
        lots_with_rights:  totalWithRights,
        tourism_lots:      tourismCount,
        cell_number:       String(cell.cell_number ?? ''),
        plot_size_sqm:     cell.plot_size_sqm ?? 0,
        tourism_use_type:  '',
        exclusivity:       '',
        hotel_over_retail: '',
        main_area_sqm:     null,
        service_area_sqm:  null,
        total_min_sqm:     0,
        total_max_sqm:     0,
        units_min:         0,
        units_max:         0,
        height_m:          0,
        floors:            0,
        coord_x:           0,
        coord_y:           0,
        designation:       cell.designation ?? '',
        land_ownership:    '',
        processed_at:      processedAt,
      };
    }

    const br = cell.building_rights ?? {} as CellProfile['building_rights'];
    const { tourismMainSqm, serviceSqm, totalSqm } = classifyBuildingRights(cell);

    return {
      pl_number:         plNumber,
      pl_name:           plName,
      plan_status:       planStatus,
      status_date:       statusDate,
      lots_with_rights:  totalWithRights,
      tourism_lots:      tourismCount,
      cell_number:       String(cell.cell_number ?? ''),
      plot_size_sqm:     cell.plot_size_sqm ?? 0,
      tourism_use_type:  deriveTourismUseType(cell),
      exclusivity:       deriveExclusivity(cell),
      hotel_over_retail: deriveHotelOverRetail(cell),
      main_area_sqm:     tourismMainSqm,
      service_area_sqm:  serviceSqm,
      total_min_sqm:     totalSqm,
      total_max_sqm:     totalSqm,
      units_min:         br.num_units ?? 0,
      units_max:         br.num_units ?? 0,
      height_m:          br.floors_above ? br.floors_above * 3 : 0,
      floors:            br.floors_above ?? 0,
      coord_x:           0,
      coord_y:           0,
      designation:       cell.designation ?? '',
      land_ownership:    '',
      processed_at:      processedAt,
    };
  });
}
