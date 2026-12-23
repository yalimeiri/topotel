/**
 * planVersionsRepository.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Thin BigQuery accessor for the `plan_versions` table. Used by the
 * /api/get-plan endpoint to diff live ArcGIS versions vs. stored baselines,
 * to lazy-backfill baselines on first read, and to record scraper-refresh
 * attempts for a cooldown guard.
 *
 * Schema reference: functions/src/db/PlanVersionsUpserter.ts
 */

/**
 * @typedef {Object} StoredPlanVersion
 * @property {string}  pl_number
 * @property {number|null} pl_order_print_version
 * @property {number|null} pl_tasrit_prn_version
 * @property {string|null} last_update_date        ISO-8601
 * @property {string|null} mp_id
 * @property {string|null} pl_url
 * @property {string|null} gcs_instructions_uri
 * @property {'upload'|'lazy_backfill'|'refresh'|null} source
 * @property {string|null} recorded_at
 * @property {string|null} last_refresh_attempt_at ISO-8601
 */

/**
 * @typedef {Object} LiveVersions
 * @property {number|null} pl_order_print_version
 * @property {number|null} pl_tasrit_prn_version
 * @property {string|null} last_update_date
 * @property {string|null} mp_id
 * @property {string|null} pl_url
 */

const DATASET  = process.env.BQ_DATASET_ID ?? 'plans_dataset';
const LOCATION = process.env.BQ_LOCATION   ?? 'me-west1';
const TABLE    = 'plan_versions';

/** Schema kept in sync with functions/src/db/PlanVersionsUpserter.ts */
const VERSIONS_SCHEMA = [
  { name: 'pl_number',               type: 'STRING',    mode: 'REQUIRED' },
  { name: 'pl_order_print_version',  type: 'INT64',     mode: 'NULLABLE' },
  { name: 'pl_tasrit_prn_version',   type: 'INT64',     mode: 'NULLABLE' },
  { name: 'last_update_date',        type: 'TIMESTAMP', mode: 'NULLABLE' },
  { name: 'mp_id',                   type: 'STRING',    mode: 'NULLABLE' },
  { name: 'pl_url',                  type: 'STRING',    mode: 'NULLABLE' },
  { name: 'gcs_instructions_uri',    type: 'STRING',    mode: 'NULLABLE' },
  { name: 'source',                  type: 'STRING',    mode: 'NULLABLE' },
  { name: 'recorded_at',             type: 'TIMESTAMP', mode: 'NULLABLE' },
  { name: 'last_refresh_attempt_at', type: 'TIMESTAMP', mode: 'NULLABLE' },
];

/** Build the fully-qualified backticked table name. */
function fqTable(projectId) {
  return `\`${projectId}.${DATASET}.${TABLE}\``;
}

/**
 * Create the plan_versions table if it doesn't exist yet. Idempotent: a
 * second call once the table is present is a cheap metadata round-trip.
 * Also runs forward-compatible column additions (for schemas predating a
 * given release), since BigQuery doesn't alter existing tables on create.
 *
 * @param {import('@google-cloud/bigquery').BigQuery} bigqueryClient
 */
async function ensureTable(bigqueryClient) {
  const table = bigqueryClient.dataset(DATASET).table(TABLE);
  const [exists] = await table.exists();
  if (!exists) {
    console.log(`[BigQuery] Creating table ${DATASET}.${TABLE}`);
    await table.create({ schema: VERSIONS_SCHEMA, location: LOCATION });
    return;
  }
  // Fire-and-forget DDL to add the cooldown column on pre-existing tables.
  // Safe to run repeatedly thanks to `ADD COLUMN IF NOT EXISTS`.
  try {
    await bigqueryClient.query({
      query: `ALTER TABLE \`${bigqueryClient.projectId}.${DATASET}.${TABLE}\`
              ADD COLUMN IF NOT EXISTS last_refresh_attempt_at TIMESTAMP`,
      location: LOCATION,
    });
  } catch (err) {
    // Older BigQuery clients may not populate `bigqueryClient.projectId`
    // before a query runs; that case is handled lazily by getStoredVersion.
    console.warn('[plan_versions] column ensure failed (non-fatal):', err?.message ?? err);
  }
}

/**
 * Fetch the stored plan_versions row for a plan, or null if no row exists
 * (or the table itself doesn't exist yet — treated as "no row").
 *
 * @param {import('@google-cloud/bigquery').BigQuery} bigqueryClient
 * @param {string} projectId
 * @param {string} plNumber
 * @returns {Promise<StoredPlanVersion | null>}
 */
export async function getStoredVersion(bigqueryClient, projectId, plNumber) {
  const query = `
    SELECT
      pl_number,
      pl_order_print_version,
      pl_tasrit_prn_version,
      last_update_date,
      mp_id,
      pl_url,
      gcs_instructions_uri,
      source,
      recorded_at,
      last_refresh_attempt_at
    FROM ${fqTable(projectId)}
    WHERE pl_number = @plNumber
    LIMIT 1
  `;

  try {
    const [rows] = await bigqueryClient.query({
      query,
      params: { plNumber },
      location: LOCATION,
    });
    if (!rows || rows.length === 0) return null;
    const r = rows[0];
    return {
      pl_number:               r.pl_number,
      pl_order_print_version:  coerceInt(r.pl_order_print_version),
      pl_tasrit_prn_version:   coerceInt(r.pl_tasrit_prn_version),
      last_update_date:        coerceBqTimestamp(r.last_update_date),
      mp_id:                   r.mp_id ?? null,
      pl_url:                  r.pl_url ?? null,
      gcs_instructions_uri:    r.gcs_instructions_uri ?? null,
      source:                  r.source ?? null,
      recorded_at:             coerceBqTimestamp(r.recorded_at),
      last_refresh_attempt_at: coerceBqTimestamp(r.last_refresh_attempt_at),
    };
  } catch (err) {
    // 404 = table doesn't exist yet. Treat as "no stored version" — the
    // Cloud Function pipeline creates the table on first upload.
    if (err?.code === 404) return null;
    if (typeof err?.message === 'string' && err.message.includes('Not found: Table')) return null;

    // Column may be missing on older schemas — fall back to the legacy
    // SELECT and return last_refresh_attempt_at=null.
    if (
      typeof err?.message === 'string' &&
      err.message.includes('last_refresh_attempt_at')
    ) {
      return getStoredVersionLegacy(bigqueryClient, projectId, plNumber);
    }
    throw err;
  }
}

/** Fallback SELECT for pre-cooldown schemas; returns last_refresh_attempt_at=null. */
async function getStoredVersionLegacy(bigqueryClient, projectId, plNumber) {
  const query = `
    SELECT
      pl_number,
      pl_order_print_version,
      pl_tasrit_prn_version,
      last_update_date,
      mp_id,
      pl_url,
      gcs_instructions_uri,
      source,
      recorded_at
    FROM ${fqTable(projectId)}
    WHERE pl_number = @plNumber
    LIMIT 1
  `;
  const [rows] = await bigqueryClient.query({
    query,
    params: { plNumber },
    location: LOCATION,
  });
  if (!rows || rows.length === 0) return null;
  const r = rows[0];
  return {
    pl_number:               r.pl_number,
    pl_order_print_version:  coerceInt(r.pl_order_print_version),
    pl_tasrit_prn_version:   coerceInt(r.pl_tasrit_prn_version),
    last_update_date:        coerceBqTimestamp(r.last_update_date),
    mp_id:                   r.mp_id ?? null,
    pl_url:                  r.pl_url ?? null,
    gcs_instructions_uri:    r.gcs_instructions_uri ?? null,
    source:                  r.source ?? null,
    recorded_at:             coerceBqTimestamp(r.recorded_at),
    last_refresh_attempt_at: null,
  };
}

/**
 * Insert a baseline row for a plan we've never seen in plan_versions before.
 * Uses MERGE to stay idempotent if two requests race on the same pl_number.
 *
 * @param {import('@google-cloud/bigquery').BigQuery} bigqueryClient
 * @param {string} projectId
 * @param {string} plNumber
 * @param {LiveVersions} liveVersions
 * @param {string|null} gcsInstructionsUri
 */
export async function insertLazyBackfill(
  bigqueryClient,
  projectId,
  plNumber,
  liveVersions,
  gcsInstructionsUri,
) {
  await ensureTable(bigqueryClient);

  const recordedAt = new Date().toISOString();

  const query = `
    MERGE ${fqTable(projectId)} AS T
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

  const params = {
    pl_number:              plNumber,
    pl_order_print_version: liveVersions.pl_order_print_version,
    pl_tasrit_prn_version:  liveVersions.pl_tasrit_prn_version,
    last_update_date:       liveVersions.last_update_date,
    mp_id:                  liveVersions.mp_id,
    pl_url:                 liveVersions.pl_url,
    gcs_instructions_uri:   gcsInstructionsUri,
    source:                 'lazy_backfill',
    recorded_at:            recordedAt,
  };

  // Explicit types so BQ accepts nullable params (untyped nulls are rejected).
  const types = {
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

  await bigqueryClient.query({ query, params, types, location: LOCATION });
  console.log(`[plan_versions] lazy-backfilled ${plNumber}`);
}

/**
 * Stamp `last_refresh_attempt_at = NOW()` for a plan. Used by the Express
 * server to throttle repeat enqueues when a plan is flagged stale on many
 * consecutive /api/get-plan requests.
 *
 * Only updates if a row exists — does not create one (the baseline is
 * expected to already be there via `insertLazyBackfill`).
 *
 * @param {import('@google-cloud/bigquery').BigQuery} bigqueryClient
 * @param {string} projectId
 * @param {string} plNumber
 */
export async function recordRefreshAttempt(bigqueryClient, projectId, plNumber) {
  const query = `
    UPDATE ${fqTable(projectId)}
    SET last_refresh_attempt_at = CURRENT_TIMESTAMP()
    WHERE pl_number = @plNumber
  `;
  try {
    await bigqueryClient.query({
      query,
      params: { plNumber },
      location: LOCATION,
    });
  } catch (err) {
    // Best-effort: cooldown recording failing is not fatal to the user flow.
    // If the column is missing (very old schema), attempt to add it and retry
    // once — ensureTable's ALTER runs in the hot path of insertLazyBackfill,
    // but this UPDATE might run before any backfill.
    const msg = typeof err?.message === 'string' ? err.message : '';
    if (msg.includes('last_refresh_attempt_at') && err?.code !== 404) {
      try {
        await bigqueryClient.query({
          query: `ALTER TABLE ${fqTable(projectId)}
                  ADD COLUMN IF NOT EXISTS last_refresh_attempt_at TIMESTAMP`,
          location: LOCATION,
        });
        await bigqueryClient.query({
          query,
          params: { plNumber },
          location: LOCATION,
        });
        return;
      } catch (retryErr) {
        console.error('[plan_versions] cooldown stamp retry failed:', retryErr?.message ?? retryErr);
        return;
      }
    }
    console.error('[plan_versions] cooldown stamp failed:', msg || err);
  }
}

// ─── helpers ────────────────────────────────────────────────────────────────

function coerceInt(v) {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/** BigQuery timestamps come back as { value: ISO-string } objects or strings. */
function coerceBqTimestamp(v) {
  if (!v) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && typeof v.value === 'string') return v.value;
  return null;
}
