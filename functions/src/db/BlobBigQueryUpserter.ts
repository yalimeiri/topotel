/**
 * BlobBigQueryUpserter.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Handles BigQuery table creation (if absent) and MERGE upsert for the
 * plan_insights table — one row per plan with the full JSON blob.
 */

import { BigQuery, type Table } from '@google-cloud/bigquery';
import type { BlobInsightsRecord } from '../types.js';

// ─── Config ──────────────────────────────────────────────────────────────────

const PROJECT_ID = process.env.GCP_PROJECT_ID!;
const DATASET_ID = process.env.BQ_DATASET_ID ?? 'plans_dataset';
const TABLE_ID   = 'plan_insights';
const LOCATION   = process.env.BQ_LOCATION ?? 'me-west1';
const KEY_FILE   = process.env.GOOGLE_APPLICATION_CREDENTIALS;

// ─── Schema ──────────────────────────────────────────────────────────────────

const TABLE_SCHEMA = [
  { name: 'pl_number',      type: 'STRING',    mode: 'REQUIRED' as const },
  { name: 'analysis_json',  type: 'STRING',    mode: 'NULLABLE' as const },
  { name: 'source_gcs_uri', type: 'STRING',    mode: 'NULLABLE' as const },
  { name: 'processed_at',   type: 'TIMESTAMP', mode: 'NULLABLE' as const },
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

async function getOrCreateTable(bq: BigQuery): Promise<Table> {
  const dataset = bq.dataset(DATASET_ID);
  const table   = dataset.table(TABLE_ID);

  const [exists] = await table.exists();
  if (!exists) {
    console.log(`[BlobBQ] Creating table ${DATASET_ID}.${TABLE_ID}`);
    await table.create({ schema: TABLE_SCHEMA, location: LOCATION });
  }

  return table;
}

// ─── Dedup check ──────────────────────────────────────────────────────────────

export async function checkInsightsExist(plNumber: string): Promise<boolean> {
  const bq = makeBQ();
  const fullTableId = `\`${PROJECT_ID}.${DATASET_ID}.${TABLE_ID}\``;

  try {
    const [job] = await bq.createQueryJob({
      query: `SELECT 1 FROM ${fullTableId} WHERE pl_number = @plNumber LIMIT 1`,
      params: { plNumber },
      location: LOCATION,
    });
    const [rows] = await job.getQueryResults();
    return rows.length > 0;
  } catch (err: any) {
    if (err?.code === 404) return false;
    throw err;
  }
}

// ─── MERGE upsert ────────────────────────────────────────────────────────────

export async function upsertBlobInsights(record: BlobInsightsRecord): Promise<void> {
  const bq = makeBQ();
  await getOrCreateTable(bq);

  const fullTableId = `\`${PROJECT_ID}.${DATASET_ID}.${TABLE_ID}\``;

  const mergeQuery = `
    MERGE ${fullTableId} AS T
    USING (SELECT @pl_number AS pl_number) AS S
    ON T.pl_number = S.pl_number

    -- Only overwrite if the new result has at least as many cells as the existing one.
    -- This prevents a concurrent retry with fewer cells from clobbering a better result.
    -- Uses ARRAY_LENGTH + JSON_EXTRACT_ARRAY (compatible with all BigQuery regions).
    WHEN MATCHED AND ARRAY_LENGTH(JSON_EXTRACT_ARRAY(@analysis_json, '$.cells'))
                  >= IFNULL(ARRAY_LENGTH(JSON_EXTRACT_ARRAY(T.analysis_json, '$.cells')), 0) THEN
      UPDATE SET
        analysis_json  = @analysis_json,
        source_gcs_uri = @source_gcs_uri,
        processed_at   = @processed_at

    WHEN NOT MATCHED THEN
      INSERT (pl_number, analysis_json, source_gcs_uri, processed_at)
      VALUES (@pl_number, @analysis_json, @source_gcs_uri, TIMESTAMP(@processed_at))
  `;

  const params = {
    pl_number:      record.pl_number,
    analysis_json:  record.analysis_json,
    source_gcs_uri: record.source_gcs_uri ?? '',
    processed_at:   record.processed_at,
  };

  const [job] = await bq.createQueryJob({
    query:    mergeQuery,
    params,
    location: LOCATION,
  });

  console.log(`[BlobBQ] MERGE job started: ${job.id}`);
  const [rows] = await job.getQueryResults();
  console.log(`[BlobBQ] MERGE complete for pl_number=${record.pl_number}`);
  void rows;
}
