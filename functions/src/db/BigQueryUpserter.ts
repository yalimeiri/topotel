/**
 * BigQueryUpserter.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Normalized three-table BigQuery ingestion:
 *
 *   plans_metadata     — one row per plan           (MERGE on pl_number)
 *   plan_designations  — one row per designation    (MERGE on pl_number + designation)
 *   plan_lots          — one row per individual lot (MERGE on pl_number + lot_id)
 *
 * ⚠️ Schema change note: run these in BigQuery Console if tables already exist:
 *
 *   ALTER TABLE `<project>.plans_dataset.plans_metadata`
 *   ADD COLUMN IF NOT EXISTS district  STRING,
 *   ADD COLUMN IF NOT EXISTS plan_type STRING;
 *
 *   ALTER TABLE `<project>.plans_dataset.plan_designations`
 *   ADD COLUMN IF NOT EXISTS general_use    STRING,
 *   ADD COLUMN IF NOT EXISTS general_vector ARRAY<FLOAT64>;
 *
 *   ALTER TABLE `<project>.plans_dataset.plan_lots`
 *   ADD COLUMN IF NOT EXISTS specific_use ARRAY<STRING>,
 *   ADD COLUMN IF NOT EXISTS lot_vector   ARRAY<FLOAT64>;
 */

import { BigQuery } from '@google-cloud/bigquery';
import type {
  PlanMetadataRecord,
  PlanDesignationRecord,
  PlanLotRecord,
} from '../types.js';

// ─── Config ──────────────────────────────────────────────────────────────────

const PROJECT_ID        = process.env.GCP_PROJECT_ID!;
const DATASET_ID        = process.env.BQ_DATASET_ID  ?? 'plans_dataset';
const LOCATION          = process.env.BQ_LOCATION    ?? 'me-west1';
const KEY_FILE          = process.env.GOOGLE_APPLICATION_CREDENTIALS;

const METADATA_TABLE    = 'plans_metadata';
const DESIGNATION_TABLE = 'plan_designations';
const LOTS_TABLE        = 'plan_lots';

// ─── Schemas ─────────────────────────────────────────────────────────────────

const METADATA_SCHEMA = [
  { name: 'pl_number',       type: 'STRING',    mode: 'REQUIRED' },
  { name: 'pl_name',         type: 'STRING',    mode: 'NULLABLE' },
  { name: 'district',        type: 'STRING',    mode: 'NULLABLE' },
  { name: 'plan_type',       type: 'STRING',    mode: 'NULLABLE' },
  { name: 'city',            type: 'STRING',    mode: 'NULLABLE' },
  { name: 'area_dunam',      type: 'FLOAT64',   mode: 'NULLABLE' },
  { name: 'coordinates_x',   type: 'FLOAT64',   mode: 'NULLABLE' },
  { name: 'coordinates_y',   type: 'FLOAT64',   mode: 'NULLABLE' },
  { name: 'vision_summary',  type: 'STRING',    mode: 'NULLABLE' },
  { name: 'main_provisions', type: 'STRING',    mode: 'NULLABLE' },
  { name: 'source_gcs_uri',  type: 'STRING',    mode: 'NULLABLE' },
  { name: 'processed_at',    type: 'TIMESTAMP', mode: 'NULLABLE' },
];

const DESIGNATION_SCHEMA = [
  { name: 'pl_number',      type: 'STRING',    mode: 'REQUIRED' },
  { name: 'designation',    type: 'STRING',    mode: 'REQUIRED' },
  { name: 'permitted_uses', type: 'STRING',    mode: 'NULLABLE' },
  { name: 'instructions',   type: 'STRING',    mode: 'NULLABLE' },
  { name: 'general_use',    type: 'STRING',    mode: 'REPEATED' }, // ARRAY<STRING> — use phrases, no lot-specific items
  { name: 'general_vector', type: 'FLOAT64',   mode: 'REPEATED' }, // ARRAY<FLOAT64> 256-dim
  { name: 'processed_at',   type: 'TIMESTAMP', mode: 'NULLABLE' },
];

const LOTS_SCHEMA = [
  { name: 'pl_number',    type: 'STRING',    mode: 'REQUIRED' },
  { name: 'lot_id',       type: 'STRING',    mode: 'REQUIRED' },
  { name: 'designation',  type: 'STRING',    mode: 'NULLABLE' },
  { name: 'specific_use', type: 'STRING',    mode: 'REPEATED' }, // ARRAY<STRING> — enrichPlanLots()
  { name: 'lot_vector',   type: 'FLOAT64',   mode: 'REPEATED' }, // ARRAY<FLOAT64> 256-dim — vectorizePlan()
  { name: 'processed_at', type: 'TIMESTAMP', mode: 'NULLABLE' },
];

// ─── Client ──────────────────────────────────────────────────────────────────

function makeBQ(): BigQuery {
  return new BigQuery({
    projectId: PROJECT_ID,
    location:  LOCATION,
    ...(KEY_FILE && { keyFilename: KEY_FILE }),
  });
}

// ─── Table init ───────────────────────────────────────────────────────────────

async function ensureTable(
  bq:      BigQuery,
  tableId: string,
  schema:  object[],
): Promise<void> {
  const table = bq.dataset(DATASET_ID).table(tableId);
  const [exists] = await table.exists();
  if (!exists) {
    console.log(`[BigQuery] Creating table ${DATASET_ID}.${tableId}`);
    await table.create({ schema, location: LOCATION });
  }
}

// ─── Dedup check ─────────────────────────────────────────────────────────────

/** Returns true if plans_metadata already has a row for this pl_number. */
export async function checkMetadataExists(plNumber: string): Promise<boolean> {
  const bq          = makeBQ();
  const fullTable   = `\`${PROJECT_ID}.${DATASET_ID}.${METADATA_TABLE}\``;

  try {
    const [job] = await bq.createQueryJob({
      query:    `SELECT 1 FROM ${fullTable} WHERE pl_number = @plNumber LIMIT 1`,
      params:   { plNumber },
      location: LOCATION,
    });
    const [rows] = await job.getQueryResults();
    return rows.length > 0;
  } catch (err: any) {
    if (err?.code === 404) return false;
    throw err;
  }
}

// ─── Plans Metadata MERGE ─────────────────────────────────────────────────────

/** Upserts a single plan into plans_metadata. MERGE key: pl_number */
export async function upsertPlanMetadata(record: PlanMetadataRecord): Promise<void> {
  const bq = makeBQ();
  await ensureTable(bq, METADATA_TABLE, METADATA_SCHEMA);

  const fullTable = `\`${PROJECT_ID}.${DATASET_ID}.${METADATA_TABLE}\``;

  const query = `
    MERGE ${fullTable} AS T
    USING (SELECT @pl_number AS pl_number) AS S
    ON T.pl_number = S.pl_number

    WHEN MATCHED THEN
      UPDATE SET
        pl_name         = @pl_name,
        district        = @district,
        plan_type       = @plan_type,
        area_dunam      = @area_dunam,
        coordinates_x   = @coordinates_x,
        coordinates_y   = @coordinates_y,
        vision_summary  = @vision_summary,
        main_provisions = @main_provisions,
        source_gcs_uri  = @source_gcs_uri,
        processed_at    = TIMESTAMP(@processed_at)

    WHEN NOT MATCHED THEN
      INSERT (pl_number, pl_name, district, plan_type, area_dunam,
              coordinates_x, coordinates_y, vision_summary, main_provisions,
              source_gcs_uri, processed_at)
      VALUES (@pl_number, @pl_name, @district, @plan_type, @area_dunam,
              @coordinates_x, @coordinates_y, @vision_summary, @main_provisions,
              @source_gcs_uri, TIMESTAMP(@processed_at))
  `;

  const params = {
    pl_number:       record.pl_number,
    pl_name:         record.pl_name         ?? '',
    district:        record.district         ?? '',
    plan_type:       record.plan_type        ?? '',
    area_dunam:      record.area_dunam       ?? 0,
    coordinates_x:   record.coordinates_x    ?? 0,
    coordinates_y:   record.coordinates_y    ?? 0,
    vision_summary:  record.vision_summary   ?? '',
    main_provisions: record.main_provisions  ?? '',
    source_gcs_uri:  record.source_gcs_uri   ?? '',
    processed_at:    record.processed_at,
  };

  const [job] = await bq.createQueryJob({ query, params, location: LOCATION });
  console.log(`[BigQuery] plans_metadata MERGE job: ${job.id}`);
  await job.getQueryResults();
  console.log(`[BigQuery] plans_metadata updated — pl_number=${record.pl_number}`);
}

// ─── Designations — DELETE then INSERT ──────────────────────────────────────

/**
 * Replaces all designations for a plan with fresh data.
 *
 * Strategy: DELETE all existing rows for pl_number, then INSERT the new batch.
 * This guarantees no stale designations from previous (possibly incorrect) runs.
 * Simpler than MERGE since the table is always clean before the INSERT.
 */
export async function upsertPlanDesignations(designations: PlanDesignationRecord[]): Promise<void> {
  if (designations.length === 0) {
    console.log('[BigQuery] No designations to upsert — skipping.');
    return;
  }

  const bq       = makeBQ();
  const plNumber = designations[0].pl_number;
  await ensureTable(bq, DESIGNATION_TABLE, DESIGNATION_SCHEMA);

  const fullTable = `\`${PROJECT_ID}.${DATASET_ID}.${DESIGNATION_TABLE}\``;

  // Step 1: wipe previous data for this plan
  const deleteQuery = `DELETE FROM ${fullTable} WHERE pl_number = @pl_number`;
  const [delJob] = await bq.createQueryJob({
    query:    deleteQuery,
    params:   { pl_number: plNumber },
    location: LOCATION,
  });
  const [[delMeta]] = await delJob.getQueryResults({ autoPaginate: false });
  console.log(
    `[BigQuery] plan_designations — deleted existing rows for ${plNumber}`,
  );

  // Step 2: insert fresh batch
  console.log(
    `[BigQuery] plan_designations — inserting ${designations.length} designations`,
  );

  const insertQuery = `
    INSERT INTO ${fullTable} (pl_number, designation, permitted_uses, processed_at)
    SELECT pl_number, designation, permitted_uses, TIMESTAMP(processed_at)
    FROM UNNEST(@designations_array)
  `;

  const params = {
    designations_array: designations.map((d) => ({
      pl_number:      d.pl_number,
      designation:    d.designation    ?? '',
      permitted_uses: d.permitted_uses ?? '',
      processed_at:   d.processed_at,
    })),
  };

  const [insJob] = await bq.createQueryJob({ query: insertQuery, params, location: LOCATION });
  console.log(`[BigQuery] plan_designations INSERT job: ${insJob.id}`);
  await insJob.getQueryResults();
  console.log(`[BigQuery] plan_designations complete — ${designations.length} designations inserted`);
}

// ─── Lots — DELETE then INSERT ────────────────────────────────────────────────

/**
 * Replaces all lots for a plan with a fresh expanded set.
 *
 * Strategy: DELETE all existing rows for pl_number, then INSERT the new batch.
 * This eliminates stale/duplicate rows from previous runs (e.g. lot 1835
 * appearing twice with different designations from an earlier extraction).
 * Simpler than MERGE since no key-collision logic is needed after the delete.
 */
export async function upsertPlanLots(lots: PlanLotRecord[]): Promise<void> {
  if (lots.length === 0) {
    console.log('[BigQuery] No lots to upsert — skipping.');
    return;
  }

  const bq       = makeBQ();
  const plNumber = lots[0].pl_number;
  await ensureTable(bq, LOTS_TABLE, LOTS_SCHEMA);

  const fullTable = `\`${PROJECT_ID}.${DATASET_ID}.${LOTS_TABLE}\``;

  // Step 1: wipe all previous lots for this plan
  const deleteQuery = `DELETE FROM ${fullTable} WHERE pl_number = @pl_number`;
  const [delJob] = await bq.createQueryJob({
    query:    deleteQuery,
    params:   { pl_number: plNumber },
    location: LOCATION,
  });
  await delJob.getQueryResults();
  console.log(`[BigQuery] plan_lots — deleted existing rows for ${plNumber}`);

  // Step 2: insert in batches to avoid BigQuery 10MB job payload limit
  const BATCH_SIZE = 500;
  console.log(`[BigQuery] plan_lots — inserting ${lots.length} individual lots (batch size ${BATCH_SIZE})`);

  const insertQuery = `
    INSERT INTO ${fullTable} (pl_number, lot_id, designation, processed_at)
    SELECT pl_number, lot_id, designation, TIMESTAMP(processed_at)
    FROM UNNEST(@lots_array)
  `;

  for (let i = 0; i < lots.length; i += BATCH_SIZE) {
    const batch = lots.slice(i, i + BATCH_SIZE);
    const params = {
      lots_array: batch.map((lot) => ({
        pl_number:    lot.pl_number,
        lot_id:       lot.lot_id,
        designation:  lot.designation ?? '',
        processed_at: lot.processed_at,
      })),
    };
    const [insJob] = await bq.createQueryJob({ query: insertQuery, params, location: LOCATION });
    await insJob.getQueryResults();
    console.log(`[BigQuery] plan_lots batch ${Math.floor(i / BATCH_SIZE) + 1} — inserted ${batch.length} rows`);
  }
  console.log(`[BigQuery] plan_lots complete — ${lots.length} lots inserted`);
}
