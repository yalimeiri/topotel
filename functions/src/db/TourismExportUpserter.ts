/**
 * TourismExportUpserter.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Manages the `plan_tourism_export` BigQuery table — a flat, pre-computed
 * table with one row per cell/lot (+ plot size sqm).
 *
 * Populated after the BlobInsights pipeline extracts analysis_json.
 * The Excel exporter and frontend can SELECT directly without JSON parsing.
 */

import { BigQuery } from '@google-cloud/bigquery';
import type { TourismExportRecord } from '../types.js';

const PROJECT_ID = process.env.GCP_PROJECT_ID!;
const DATASET_ID = process.env.BQ_DATASET_ID ?? 'plans_dataset';
const TABLE_ID   = 'plan_tourism_export';
const LOCATION   = process.env.BQ_LOCATION ?? 'me-west1';
const KEY_FILE   = process.env.GOOGLE_APPLICATION_CREDENTIALS;

const TABLE_SCHEMA = [
  { name: 'pl_number',               type: 'STRING',    mode: 'REQUIRED' as const },
  { name: 'pl_name',                 type: 'STRING',    mode: 'NULLABLE' as const },
  { name: 'plan_status',             type: 'STRING',    mode: 'NULLABLE' as const },
  { name: 'status_date',             type: 'STRING',    mode: 'NULLABLE' as const },
  { name: 'lots_with_rights',        type: 'INT64',     mode: 'NULLABLE' as const },
  { name: 'tourism_lots',            type: 'INT64',     mode: 'NULLABLE' as const },
  { name: 'cell_number',             type: 'STRING',    mode: 'NULLABLE' as const },
  { name: 'tourism_use_type',        type: 'STRING',    mode: 'NULLABLE' as const },
  { name: 'exclusivity',             type: 'STRING',    mode: 'NULLABLE' as const },
  { name: 'hotel_over_retail',       type: 'STRING',    mode: 'NULLABLE' as const },
  { name: 'main_area_sqm',           type: 'FLOAT64',   mode: 'NULLABLE' as const },
  { name: 'service_area_sqm',        type: 'FLOAT64',   mode: 'NULLABLE' as const },
  { name: 'total_min_sqm',           type: 'FLOAT64',   mode: 'NULLABLE' as const },
  { name: 'total_max_sqm',           type: 'FLOAT64',   mode: 'NULLABLE' as const },
  { name: 'units_min',               type: 'INT64',     mode: 'NULLABLE' as const },
  { name: 'units_max',               type: 'INT64',     mode: 'NULLABLE' as const },
  { name: 'height_m',                type: 'FLOAT64',   mode: 'NULLABLE' as const },
  { name: 'floors',                  type: 'INT64',     mode: 'NULLABLE' as const },
  { name: 'coord_x',                 type: 'FLOAT64',   mode: 'NULLABLE' as const },
  { name: 'coord_y',                 type: 'FLOAT64',   mode: 'NULLABLE' as const },
  { name: 'designation',             type: 'STRING',    mode: 'NULLABLE' as const },
  { name: 'land_ownership',          type: 'STRING',    mode: 'NULLABLE' as const },
  { name: 'processed_at',            type: 'TIMESTAMP', mode: 'NULLABLE' as const },
];

function makeBQ(): BigQuery {
  return new BigQuery({
    projectId: PROJECT_ID,
    location:  LOCATION,
    ...(KEY_FILE && { keyFilename: KEY_FILE }),
  });
}

async function ensureTable(bq: BigQuery): Promise<void> {
  const table = bq.dataset(DATASET_ID).table(TABLE_ID);
  const [exists] = await table.exists();
  if (!exists) {
    console.log(`[TourismExport] Creating table ${DATASET_ID}.${TABLE_ID}`);
    await table.create({ schema: TABLE_SCHEMA, location: LOCATION });
    return;
  }
  // Migrate older tables missing plot_size_sqm
  const fullTable = `\`${PROJECT_ID}.${DATASET_ID}.${TABLE_ID}\``;
  await bq.query({
    query:    `ALTER TABLE ${fullTable} ADD COLUMN IF NOT EXISTS plot_size_sqm FLOAT64`,
    location: LOCATION,
  }).catch((e) =>
    console.warn('[TourismExport] plot_size_sqm ALTER (migration) skipped:', e?.message ?? e),
  );
}

/**
 * Delete + insert all tourism export rows for a plan.
 * Called after BlobInsights pipeline finishes extraction.
 */
export async function upsertTourismExport(records: TourismExportRecord[]): Promise<void> {
  if (records.length === 0) {
    console.log('[TourismExport] No records to upsert — skipping.');
    return;
  }

  const bq       = makeBQ();
  const plNumber = records[0].pl_number;
  await ensureTable(bq);

  const fullTable = `\`${PROJECT_ID}.${DATASET_ID}.${TABLE_ID}\``;

  const deleteQuery = `DELETE FROM ${fullTable} WHERE pl_number = @pl_number`;
  const [delJob] = await bq.createQueryJob({
    query:    deleteQuery,
    params:   { pl_number: plNumber },
    location: LOCATION,
  });
  await delJob.getQueryResults();
  console.log(`[TourismExport] Deleted existing rows for ${plNumber}`);

  const insertQuery = `
    INSERT INTO ${fullTable}
      (pl_number, pl_name, plan_status, status_date,
       lots_with_rights, tourism_lots, cell_number, plot_size_sqm, tourism_use_type,
       exclusivity, hotel_over_retail, main_area_sqm, service_area_sqm,
       total_min_sqm, total_max_sqm, units_min, units_max,
       height_m, floors, coord_x, coord_y, designation, land_ownership,
       processed_at)
    SELECT
      pl_number, pl_name, plan_status, status_date,
      lots_with_rights, tourism_lots, cell_number, plot_size_sqm, tourism_use_type,
      exclusivity, hotel_over_retail, main_area_sqm, service_area_sqm,
      total_min_sqm, total_max_sqm, units_min, units_max,
      height_m, floors, coord_x, coord_y, designation, land_ownership,
      TIMESTAMP(processed_at)
    FROM UNNEST(@rows)
  `;

  const BATCH_SIZE = 500;
  for (let i = 0; i < records.length; i += BATCH_SIZE) {
    const batch = records.slice(i, i + BATCH_SIZE);
    const [insJob] = await bq.createQueryJob({
      query:    insertQuery,
      params:   { rows: batch },
      location: LOCATION,
    });
    await insJob.getQueryResults();
    console.log(`[TourismExport] Inserted batch ${Math.floor(i / BATCH_SIZE) + 1} — ${batch.length} rows`);
  }

  console.log(`[TourismExport] Complete — ${records.length} rows for ${plNumber}`);
}
