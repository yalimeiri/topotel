/**
 * PlanVersionsUpserter.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * plan_versions — one row per plan tracking the ArcGIS-reported version
 * integers and last_update_date that correspond to the PDF currently stored
 * in GCS. Used as the staleness signal: on every user /api/get-plan call we
 * diff the live ArcGIS values against the stored row here.
 *
 * MERGE key: pl_number.
 *
 * `source` tracks how the row was created:
 *   - 'upload'         — written by the Cloud Function right after a
 *                        successful processing pipeline run
 *   - 'lazy_backfill'  — inserted by the server on first /api/get-plan for
 *                        a plan that had no row yet
 *   - 'refresh'        — reserved for the future download/reprocess flow
 */

import { BigQuery } from '@google-cloud/bigquery';

// ─── Config ──────────────────────────────────────────────────────────────────

const PROJECT_ID = process.env.GCP_PROJECT_ID!;
const DATASET_ID = process.env.BQ_DATASET_ID ?? 'plans_dataset';
const LOCATION   = process.env.BQ_LOCATION   ?? 'me-west1';
const KEY_FILE   = process.env.GOOGLE_APPLICATION_CREDENTIALS;

const VERSIONS_TABLE = 'plan_versions';

// ─── Types ───────────────────────────────────────────────────────────────────

export type PlanVersionSource = 'upload' | 'lazy_backfill' | 'refresh';

export interface PlanVersionRecord {
  pl_number:              string;
  pl_order_print_version: number | null;
  pl_tasrit_prn_version:  number | null;
  /** ISO-8601 timestamp string, or null */
  last_update_date:       string | null;
  mp_id:                  string | null;
  pl_url:                 string | null;
  gcs_instructions_uri:   string | null;
  source:                 PlanVersionSource;
  /** ISO-8601 timestamp string */
  recorded_at:            string;
}

// ─── Schema ──────────────────────────────────────────────────────────────────

const VERSIONS_SCHEMA = [
  { name: 'pl_number',              type: 'STRING',    mode: 'REQUIRED' },
  { name: 'pl_order_print_version', type: 'INT64',     mode: 'NULLABLE' },
  { name: 'pl_tasrit_prn_version',  type: 'INT64',     mode: 'NULLABLE' },
  { name: 'last_update_date',       type: 'TIMESTAMP', mode: 'NULLABLE' },
  { name: 'mp_id',                  type: 'STRING',    mode: 'NULLABLE' },
  { name: 'pl_url',                 type: 'STRING',    mode: 'NULLABLE' },
  { name: 'gcs_instructions_uri',   type: 'STRING',    mode: 'NULLABLE' },
  { name: 'source',                 type: 'STRING',    mode: 'NULLABLE' },
  { name: 'recorded_at',            type: 'TIMESTAMP', mode: 'NULLABLE' },
  // Set by the Express server when it enqueues a scraper refresh task; used
  // to cool-down repeated enqueues for the same plan. Not touched by upload-
  // or backfill-driven writes so we don't accidentally reset the cooldown.
  { name: 'last_refresh_attempt_at', type: 'TIMESTAMP', mode: 'NULLABLE' },
];

// ─── Client ──────────────────────────────────────────────────────────────────

function makeBQ(): BigQuery {
  return new BigQuery({
    projectId: PROJECT_ID,
    location:  LOCATION,
    ...(KEY_FILE && { keyFilename: KEY_FILE }),
  });
}

// ─── Table init ──────────────────────────────────────────────────────────────

async function ensureTable(bq: BigQuery): Promise<void> {
  const table = bq.dataset(DATASET_ID).table(VERSIONS_TABLE);
  const [exists] = await table.exists();
  if (!exists) {
    console.log(`[BigQuery] Creating table ${DATASET_ID}.${VERSIONS_TABLE}`);
    await table.create({ schema: VERSIONS_SCHEMA, location: LOCATION });
  }
}

// ─── MERGE upsert ────────────────────────────────────────────────────────────

/** Upserts a single plan_versions row. MERGE key: pl_number. */
export async function upsertPlanVersion(record: PlanVersionRecord): Promise<void> {
  const bq = makeBQ();
  await ensureTable(bq);

  const fullTable = `\`${PROJECT_ID}.${DATASET_ID}.${VERSIONS_TABLE}\``;

  const query = `
    MERGE ${fullTable} AS T
    USING (SELECT @pl_number AS pl_number) AS S
    ON T.pl_number = S.pl_number

    WHEN MATCHED THEN
      UPDATE SET
        pl_order_print_version = @pl_order_print_version,
        pl_tasrit_prn_version  = @pl_tasrit_prn_version,
        last_update_date       = CASE WHEN @last_update_date IS NULL THEN NULL ELSE TIMESTAMP(@last_update_date) END,
        mp_id                  = @mp_id,
        pl_url                 = @pl_url,
        gcs_instructions_uri   = @gcs_instructions_uri,
        source                 = @source,
        recorded_at            = TIMESTAMP(@recorded_at)

    WHEN NOT MATCHED THEN
      INSERT (pl_number, pl_order_print_version, pl_tasrit_prn_version,
              last_update_date, mp_id, pl_url, gcs_instructions_uri,
              source, recorded_at)
      VALUES (@pl_number, @pl_order_print_version, @pl_tasrit_prn_version,
              CASE WHEN @last_update_date IS NULL THEN NULL ELSE TIMESTAMP(@last_update_date) END,
              @mp_id, @pl_url, @gcs_instructions_uri,
              @source, TIMESTAMP(@recorded_at))
  `;

  // BigQuery's parameterised queries don't accept untyped nulls — we must
  // declare the intended type per-param when the value is null.
  const params: Record<string, unknown> = {
    pl_number:              record.pl_number,
    pl_order_print_version: record.pl_order_print_version,
    pl_tasrit_prn_version:  record.pl_tasrit_prn_version,
    last_update_date:       record.last_update_date,
    mp_id:                  record.mp_id,
    pl_url:                 record.pl_url,
    gcs_instructions_uri:   record.gcs_instructions_uri,
    source:                 record.source,
    recorded_at:            record.recorded_at,
  };
  const types: Record<string, string> = {
    pl_number:              'STRING',
    pl_order_print_version: 'INT64',
    pl_tasrit_prn_version:  'INT64',
    last_update_date:       'STRING',
    mp_id:                  'STRING',
    pl_url:                 'STRING',
    gcs_instructions_uri:   'STRING',
    source:                 'STRING',
    recorded_at:            'STRING',
  };

  const [job] = await bq.createQueryJob({ query, params, types, location: LOCATION });
  console.log(`[BigQuery] plan_versions MERGE job: ${job.id}`);
  await job.getQueryResults();
  console.log(
    `[BigQuery] plan_versions updated — pl_number=${record.pl_number} ` +
    `order=${record.pl_order_print_version} tasrit=${record.pl_tasrit_prn_version} source=${record.source}`,
  );
}
