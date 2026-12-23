/**
 * excelExporter.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Builds an Excel workbook by reading pre-computed rows from the
 * `plan_tourism_export` BigQuery table. No JSON parsing needed —
 * the Cloud Function already flattened the data at extraction time.
 *
 * Falls back to the legacy path (plan_insights JSON parsing) when
 * plan_tourism_export has no rows for the requested plans.
 *
 * Column layout matches the Ministry Excel spec + גודל מגרש (23 data columns plus plan-level merge groups).
 */

import { BigQuery } from '@google-cloud/bigquery';
import ExcelJS from 'exceljs';
import { fetchArcGIS } from '../arcgis.js';
import { EXCEL_COLUMNS, DEFAULT_COLUMN_KEYS, COLUMN_BY_KEY } from '../../shared/excelColumns.js';

const TOURISM_EXPORT_TABLE = 'plan_tourism_export';
const METADATA_TABLE       = 'plans_metadata';
const INSIGHTS_TABLE       = 'plan_insights';
const VERSIONS_TABLE       = 'plan_versions';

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

// ─── Config (read at call-time so dotenv is already loaded) ──────────────────

function getConfig() {
  const projectId = process.env.GCP_PROJECT_ID;
  if (!projectId) throw new Error('GCP_PROJECT_ID is required for Excel export');
  return {
    projectId,
    datasetId: process.env.BQ_DATASET_ID ?? 'plans_dataset',
    location:  process.env.BQ_LOCATION   ?? 'me-west1',
    keyFile:   process.env.GCP_KEY_FILE,
  };
}

function makeBQ() {
  const { projectId, location, keyFile } = getConfig();
  return new BigQuery({ projectId, location, ...(keyFile && { keyFilename: keyFile }) });
}

// ─── Primary path: read from plan_tourism_export ─────────────────────────────

async function fetchTourismExportRows(planNumbers) {
  const { projectId, datasetId, location } = getConfig();
  const bq = makeBQ();
  const fullTable = `\`${projectId}.${datasetId}.${TOURISM_EXPORT_TABLE}\``;

  const query = `
    SELECT *
    FROM ${fullTable}
    WHERE pl_number IN UNNEST(@plan_numbers)
    ORDER BY pl_number, cell_number
  `;

  try {
    const [job] = await bq.createQueryJob({ query, params: { plan_numbers: planNumbers }, location });
    const [rows] = await job.getQueryResults();
    return rows;
  } catch (err) {
    if (err?.code === 404) return [];
    console.error('[excelExporter] plan_tourism_export query error:', err);
    return [];
  }
}

// ─── Legacy fallback: parse plan_insights JSON ───────────────────────────────

async function fetchLegacyPlanData(planNumbers) {
  const { projectId, datasetId, location } = getConfig();
  const bq = makeBQ();
  const fullMetadata = `\`${projectId}.${datasetId}.${METADATA_TABLE}\``;
  const fullInsights = `\`${projectId}.${datasetId}.${INSIGHTS_TABLE}\``;
  const fullVersions = `\`${projectId}.${datasetId}.${VERSIONS_TABLE}\``;

  const query = `
    WITH input_plans AS (
      SELECT @plan_numbers[OFFSET(i)] AS pl_number
      FROM UNNEST(GENERATE_ARRAY(0, ARRAY_LENGTH(@plan_numbers) - 1)) AS i
    )
    SELECT 'metadata' AS table_type, m.pl_number, TO_JSON_STRING(m) AS data_json
    FROM ${fullMetadata} m WHERE m.pl_number IN (SELECT pl_number FROM input_plans)
    UNION ALL
    SELECT 'insights' AS table_type, i.pl_number, TO_JSON_STRING(i) AS data_json
    FROM ${fullInsights} i WHERE i.pl_number IN (SELECT pl_number FROM input_plans)
    UNION ALL
    SELECT 'versions' AS table_type, v.pl_number, TO_JSON_STRING(v) AS data_json
    FROM ${fullVersions} v WHERE v.pl_number IN (SELECT pl_number FROM input_plans)
  `;

  try {
    const [job] = await bq.createQueryJob({ query, params: { plan_numbers: planNumbers }, location });
    const [rows] = await job.getQueryResults();

    const result = new Map();
    for (const row of rows) {
      if (!result.has(row.pl_number)) result.set(row.pl_number, {});
      result.get(row.pl_number)[row.table_type] = JSON.parse(row.data_json);
    }
    return result;
  } catch (err) {
    console.error('[excelExporter] Legacy BigQuery fetch error:', err);
    throw err;
  }
}

// ─── Legacy helpers ──────────────────────────────────────────────────────────

function hasTourismDesignation(cell) {
  const d = String(cell.designation || '').trim();
  return TOURISM_DESIGNATIONS.some((td) => d === td || d.includes(td));
}

function deriveTourismUseType(cell) {
  const d = String(cell.designation || '').toLowerCase();
  const uses = [
    ...(cell.permitted_uses?.ground_floor || []),
    ...(cell.permitted_uses?.upper_floors || []),
    ...(cell.permitted_uses?.below_ground || []),
  ].map((u) => String(u).toLowerCase());
  const all = [d, ...uses].join(' ');
  if (all.includes('מלון') || all.includes('hotel'))   return 'מלון';
  if (all.includes('מלונית'))                           return 'מלונית';
  if (all.includes('אכסניה') || all.includes('hostel')) return 'אכסניה';
  if (all.includes('מלונאות'))                          return 'מלונאות';
  if (all.includes('תיירות'))                           return 'תיירות';
  return cell.designation || '';
}

function deriveExclusivity(cell) {
  const pu = cell.permitted_uses;
  if (!pu) return '';
  const allUses = new Set([
    ...(pu.ground_floor || []),
    ...(pu.upper_floors || []),
    ...(pu.below_ground || []),
  ]);
  return allUses.size > 1 ? 'מעורב' : 'בלעדי';
}

function deriveHotelOverRetail(cell) {
  const pu = cell.permitted_uses;
  if (!pu) return '';
  const allUses = [
    ...(pu.ground_floor || []),
    ...(pu.upper_floors || []),
    ...(pu.below_ground || []),
  ].map((u) => String(u).toLowerCase());
  const hasHotel  = allUses.some((u) => u.includes('מלון') || u.includes('hotel'));
  const hasRetail = allUses.some((u) => u.includes('מסחר') || u.includes('קמעוני'));
  if (hasHotel && hasRetail) return 'מלון מעל קומת מסחר';
  if (allUses.length > 1)    return 'עירוב שימושים';
  return '';
}

// ─── Building rights classification ─────────────────────────────────────────
// Split table (עיקרי/שרות): main = עיקרי מעל+מתחת, service = שרות מעל+מתחת.
// Simple table (סה"כ שטחי בניה only): totals from total_sqm (fallback above+below); main/service blank.

function classifyBuildingRights(cell) {
  const br = cell.building_rights || {};

  const subSum =
    (br.above_main_sqm || 0) +
    (br.above_service_sqm || 0) +
    (br.below_main_sqm || 0) +
    (br.below_service_sqm || 0);

  const hasMainServiceSplit = subSum > 0;

  if (hasMainServiceSplit) {
    const mainSqm    = (br.above_main_sqm || 0) + (br.below_main_sqm || 0);
    const serviceSqm = (br.above_service_sqm || 0) + (br.below_service_sqm || 0);
    let totalSqm = br.total_sqm || 0;
    if (!totalSqm) totalSqm = mainSqm + serviceSqm;
    return {
      tourismMainSqm: mainSqm || '',
      serviceSqm:     serviceSqm || '',
      totalSqm:       totalSqm || '',
    };
  }

  let totalSqm = br.total_sqm || 0;
  const above = br.above_ground_sqm || 0;
  const below = br.below_ground_sqm || 0;
  if (!totalSqm && (above || below)) totalSqm = above + below;
  return {
    tourismMainSqm: '',
    serviceSqm:     '',
    totalSqm:       totalSqm || '',
  };
}

function buildLegacyRows(metadata, insights, versions, centroids = new Map()) {
  if (!metadata || !insights) return [];

  let analysis = {};
  if (insights.analysis_json) {
    try {
      analysis = typeof insights.analysis_json === 'string'
        ? JSON.parse(insights.analysis_json)
        : insights.analysis_json;
    } catch { return []; }
  }

  const allCells = analysis.cells || [];
  if (allCells.length === 0) return [];

  const totalCellsWithRights = allCells.filter((c) => c.building_rights).length;
  const tourismCount = allCells.filter(hasTourismDesignation).length;

  const planStatus = metadata.station_desc || metadata.internet_short_status || versions?.station_desc || '';
  const statusDate = versions?.last_update_date || metadata.last_update_date || '';

  return allCells.map((cell, idx) => {
    const isTourism = hasTourismDesignation(cell);

    if (!isTourism) {
      return {
        planNumber:      metadata.pl_number,
        planName:        metadata.pl_name || '',
        planStatus,
        statusDate,
        lotsWithRights:  totalCellsWithRights,
        tourismLots:     tourismCount,
        cellNumber:      cell.cell_number ?? '',
        plotSizeSqm:     cell.plot_size_sqm || '',
        tourismUseType:  '',
        exclusivity:     '',
        hotelOverRetail: '',
        mainAreaSqm:     '',
        serviceAreaSqm:  '',
        totalMinSqm:     '',
        totalMaxSqm:     '',
        unitsMin:        '',
        unitsMax:        '',
        heightM:         '',
        floors:          '',
        coordX:          '',
        coordY:          '',
        designation:     cell.designation || '',
        landOwnership:   '',
        _isFirst:        idx === 0,
        _planNumber:     metadata.pl_number,
      };
    }

    const br = cell.building_rights || {};
    const { tourismMainSqm, serviceSqm, totalSqm } = classifyBuildingRights(cell);
    const centroid = centroids.get(String(cell.cell_number ?? ''));

    return {
      planNumber:      metadata.pl_number,
      planName:        metadata.pl_name || '',
      planStatus,
      statusDate,
      lotsWithRights:  totalCellsWithRights,
      tourismLots:     tourismCount,
      cellNumber:      cell.cell_number ?? '',
      plotSizeSqm:     cell.plot_size_sqm || '',
      tourismUseType:  deriveTourismUseType(cell),
      exclusivity:     deriveExclusivity(cell),
      hotelOverRetail: deriveHotelOverRetail(cell),
      mainAreaSqm:     tourismMainSqm,
      serviceAreaSqm:  serviceSqm,
      totalMinSqm:     totalSqm,
      totalMaxSqm:     totalSqm,
      unitsMin:        br.num_units || '',
      unitsMax:        br.num_units || '',
      heightM:         br.floors_above ? br.floors_above * 3 : '',
      floors:          br.floors_above || '',
      coordX:          centroid?.x ?? '',
      coordY:          centroid?.y ?? '',
      designation:     cell.designation || '',
      landOwnership:   '',
      _isFirst:        idx === 0,
      _planNumber:     metadata.pl_number,
    };
  });
}

// ─── Centroid from ArcGIS Layer 4 (ITM coordinates) ─────────────────────────

/**
 * Fetches Layer 4 features for a plan in ITM (EPSG:2039) and computes the
 * centroid of each lot polygon.
 * Returns Map<string cellNumber, { x: number, y: number }>
 */
async function fetchCellCentroids(planNumber) {
  const data = await fetchArcGIS(4, planNumber);

  const centroids = new Map();

  for (const feature of (data.features || [])) {
    const props = feature.properties || {};
    const cellNum = String(
      props.num ?? props.NUM_MIGRASH ?? props.T_SHETACH ?? props.NUM_TA ?? props.cell_number ?? '',
    );
    if (!cellNum) continue;

    const coords = feature.geometry?.coordinates;
    if (!coords || coords.length === 0) continue;

    // GeoJSON Polygon: coordinates[0] = outer ring = [[lng,lat], ...]
    // GeoJSON MultiPolygon: coordinates[0][0] = first polygon's outer ring
    const ring = feature.geometry.type === 'MultiPolygon'
      ? coords[0]?.[0]
      : coords[0];
    if (!ring || ring.length < 3) continue;

    let sumLng = 0, sumLat = 0, count = 0;
    for (const [lng, lat] of ring) {
      sumLng += lng;
      sumLat += lat;
      count++;
    }

    if (count > 0) {
      const centerLng = sumLng / count;
      const centerLat = sumLat / count;
      const itm = wgs84ToItm(centerLat, centerLng);
      centroids.set(cellNum, { x: itm.x, y: itm.y });
    }
  }

  console.log(`[excelExporter] Centroids for ${planNumber}: ${centroids.size} cells`);
  return centroids;
}

/**
 * Converts WGS84 (lat, lng) to Israel Transverse Mercator (ITM, EPSG:2039).
 * Uses the official ITM projection parameters.
 */
function wgs84ToItm(lat, lng) {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const e2 = 2 * f - f * f;
  const e = Math.sqrt(e2);
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  const ep2 = e2 / (1 - e2);

  const lng0 = 35.2045169 * Math.PI / 180;
  const lat0 = 31.7340969 * Math.PI / 180;
  const k0 = 1.0000067;
  const falseE = 219529.584;
  const falseN = 626907.39;

  const latRad = lat * Math.PI / 180;
  const lngRad = lng * Math.PI / 180;

  const N = a / Math.sqrt(1 - e2 * Math.sin(latRad) * Math.sin(latRad));
  const T = Math.tan(latRad) * Math.tan(latRad);
  const C = ep2 * Math.cos(latRad) * Math.cos(latRad);
  const A = Math.cos(latRad) * (lngRad - lng0);

  const M = a * (
    (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * latRad
    - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * latRad)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * latRad)
    - (35 * e6 / 3072) * Math.sin(6 * latRad)
  );
  const M0 = a * (
    (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * lat0
    - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * lat0)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * lat0)
    - (35 * e6 / 3072) * Math.sin(6 * lat0)
  );

  const x = falseE + k0 * N * (
    A + (1 - T + C) * A * A * A / 6
    + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A * A * A * A * A / 120
  );
  const y = falseN + k0 * (
    M - M0 + N * Math.tan(latRad) * (
      A * A / 2
      + (5 - T + 9 * C + 4 * C * C) * A * A * A * A / 24
      + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A * A * A * A * A * A / 720
    )
  );

  return { x: Math.round(x), y: Math.round(y) };
}

// ─── Workbook builder ────────────────────────────────────────────────────────

function resolveColumns(columnKeys) {
  const keys = columnKeys || DEFAULT_COLUMN_KEYS;
  return keys
    .map((k) => COLUMN_BY_KEY.get(k))
    .filter(Boolean);
}

function addStyledHeader(ws, columns) {
  const cols = columns || EXCEL_COLUMNS;
  const headerRow = ws.addRow(cols.map((c) => c.header));
  headerRow.font      = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
  headerRow.fill      = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };
  headerRow.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };
  headerRow.height    = 50;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.columns = cols.map((c) => ({ width: c.defaultWidth }));
}

export async function buildExcelWorkbook(planNumbers, { columnKeys } = {}) {
  const columns = resolveColumns(columnKeys);
  const activeKeys = columns.map((c) => c.key);

  const workbook = new ExcelJS.Workbook();
  workbook.properties = { date1904: false };
  const ws = workbook.addWorksheet('תוכניות', { rightToLeft: true });
  addStyledHeader(ws, columns);

  // Fetch centroids for all plans in parallel (ITM coordinates from ArcGIS Layer 4)
  const centroidsByPlan = new Map();
  await Promise.all(planNumbers.map(async (pn) => {
    try {
      centroidsByPlan.set(pn, await fetchCellCentroids(pn));
    } catch (err) {
      console.warn(`[excelExporter] Centroid fetch failed for ${pn} (non-fatal):`, err.message);
      centroidsByPlan.set(pn, new Map());
    }
  }));

  // Try the new pre-computed table first
  const tourismRows = await fetchTourismExportRows(planNumbers);

  let allRows;

  if (tourismRows.length > 0) {
    console.log(`[excelExporter] Using plan_tourism_export — ${tourismRows.length} rows`);
    allRows = normalizeExportRows(tourismRows, centroidsByPlan);
  } else {
    console.log('[excelExporter] Falling back to legacy plan_insights parsing');
    const planDataMap = await fetchLegacyPlanData(planNumbers);
    allRows = [];
    for (const [, data] of planDataMap.entries()) {
      const pn = data.metadata?.pl_number;
      const centroids = pn ? (centroidsByPlan.get(pn) || new Map()) : new Map();
      allRows.push(...buildLegacyRows(data.metadata, data.insights, data.versions, centroids));
    }
  }

  const PLAN_LEVEL_KEYS = new Set(['planNumber', 'planName', 'planStatus', 'statusDate', 'lotsWithRights', 'tourismLots']);

  let excelRowNum = 2;
  const mergeRanges = [];

  for (let i = 0; i < allRows.length; i++) {
    const r = allRows[i];
    const rowValues = activeKeys.map((key) => {
      if (PLAN_LEVEL_KEYS.has(key) && !r._isFirst) return '';
      return r[key] ?? '';
    });
    ws.addRow(rowValues);

    if (r._isFirst) {
      let mergeEnd = excelRowNum;
      for (let j = i + 1; j < allRows.length; j++) {
        if (allRows[j]._planNumber === r._planNumber) mergeEnd = excelRowNum + (j - i);
        else break;
      }
      if (mergeEnd > excelRowNum) {
        const planLevelIndices = activeKeys
          .map((k, idx) => PLAN_LEVEL_KEYS.has(k) ? idx + 1 : -1)
          .filter((v) => v > 0);
        for (const col of planLevelIndices) {
          mergeRanges.push({ startRow: excelRowNum, endRow: mergeEnd, col });
        }
      }
    }
    excelRowNum++;
  }

  for (const { startRow, endRow, col } of mergeRanges) {
    if (startRow < endRow) ws.mergeCells(startRow, col, endRow, col);
  }

  return workbook;
}

/**
 * Converts BigQuery rows from plan_tourism_export into the internal format
 * used by the workbook builder (same shape as legacy rows).
 */
function normalizeExportRows(bqRows, centroidsByPlan = new Map()) {
  const byPlan = new Map();
  for (const row of bqRows) {
    if (!byPlan.has(row.pl_number)) byPlan.set(row.pl_number, []);
    byPlan.get(row.pl_number).push(row);
  }

  const result = [];
  for (const [plNumber, rows] of byPlan.entries()) {
    const centroids = centroidsByPlan.get(plNumber) || new Map();
    rows.forEach((r, idx) => {
      const isTourism = hasTourismDesignation({ designation: r.designation });
      const centroid = isTourism ? centroids.get(String(r.cell_number ?? '')) : undefined;
      result.push({
        planNumber:      r.pl_number,
        planName:        r.pl_name        ?? '',
        planStatus:      r.plan_status    ?? '',
        statusDate:      r.status_date    ?? '',
        lotsWithRights:  r.lots_with_rights ?? 0,
        tourismLots:     r.tourism_lots   ?? 0,
        cellNumber:      r.cell_number    ?? '',
        plotSizeSqm:     r.plot_size_sqm  ?? '',
        tourismUseType:  r.tourism_use_type  ?? '',
        exclusivity:     r.exclusivity       ?? '',
        hotelOverRetail: r.hotel_over_retail ?? '',
        mainAreaSqm:     r.main_area_sqm     ?? '',
        serviceAreaSqm:  r.service_area_sqm  ?? '',
        totalMinSqm:     r.total_min_sqm     ?? '',
        totalMaxSqm:     r.total_max_sqm     ?? '',
        unitsMin:        r.units_min          ?? '',
        unitsMax:        r.units_max          ?? '',
        heightM:         r.height_m           ?? '',
        floors:          r.floors             ?? '',
        coordX:          centroid?.x ?? '',
        coordY:          centroid?.y ?? '',
        designation:     r.designation        ?? '',
        landOwnership:   r.land_ownership     ?? '',
        _isFirst:        idx === 0,
        _planNumber:     plNumber,
      });
    });
  }
  return result;
}
