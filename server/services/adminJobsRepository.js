/**
 * adminJobsRepository.js
 * ──────────────────────────────────────────────────────────────────────────────
 * CRUD helpers for the `admin_jobs` BigQuery table.
 *
 * One row is inserted per admin-triggered city operation (scrape or extract).
 * The Cloud Run Job that does the actual work updates progress columns; the
 * GET /api/admin/jobs/:jobId endpoint reads them back for live UI polling.
 *
 * NOTE: BigQuery streaming inserts have eventual visibility (a few seconds);
 * the orchestrator/extractor jobs use parameterised UPDATE statements rather
 * than streaming inserts so that the row is read-after-write consistent
 * within the operator's polling cadence.
 */

import { randomUUID } from 'node:crypto';

const DATASET  = process.env.BQ_DATASET_ID ?? 'plans_dataset';
const LOCATION = process.env.BQ_LOCATION   ?? 'me-west1';
const TABLE    = 'admin_jobs';

function fqTable(projectId) {
  return `\`${projectId}.${DATASET}.${TABLE}\``;
}

/**
 * Insert a new admin_jobs row. Uses an INSERT statement (not streaming insert)
 * so subsequent SELECTs for status polling are read-after-write consistent.
 *
 * @returns {Promise<{ jobId: string }>}
 */
async function createJob(bq, projectId, {
  citySlug,
  phase,
  downloadMode = null,
  totalCandidates = null,
  estimatedUsd = null,
  confirmedUsd = null,
  budgetCapUsd = null,
}) {
  const jobId = randomUUID();
  const now   = new Date().toISOString();

  await bq.query({
    query: `
      INSERT INTO ${fqTable(projectId)} (
        job_id, city_slug, phase, download_mode, status,
        total_candidates, total_enqueued, total_done, total_failed,
        estimated_usd, confirmed_usd, budget_cap_usd, cumulative_cost_usd,
        error_message, created_at, updated_at
      ) VALUES (
        @jobId, @citySlug, @phase, @downloadMode, 'queued',
        @totalCandidates, 0, 0, 0,
        @estimatedUsd, @confirmedUsd, @budgetCapUsd, 0.0,
        NULL, @createdAt, @updatedAt
      )
    `,
    params: {
      jobId,
      citySlug,
      phase,
      downloadMode,
      totalCandidates,
      estimatedUsd,
      confirmedUsd,
      budgetCapUsd,
      createdAt: now,
      updatedAt: now,
    },
    types: {
      downloadMode:    'STRING',
      totalCandidates: 'INT64',
      estimatedUsd:    'FLOAT64',
      confirmedUsd:    'FLOAT64',
      budgetCapUsd:    'FLOAT64',
    },
    location: LOCATION,
  });

  return { jobId };
}

async function getJob(bq, projectId, jobId) {
  const [rows] = await bq.query({
    query: `SELECT * FROM ${fqTable(projectId)} WHERE job_id = @jobId LIMIT 1`,
    params: { jobId },
    location: LOCATION,
  });
  return rows?.[0] ?? null;
}

/**
 * Patch a subset of the admin_jobs row. Only non-undefined fields are updated;
 * `updated_at` is always refreshed.
 */
async function updateJob(bq, projectId, jobId, patch) {
  const allowed = [
    'status',
    'total_candidates',
    'total_enqueued',
    'total_done',
    'total_failed',
    'cumulative_cost_usd',
    'error_message',
  ];
  const sets = [];
  const params = { jobId, updatedAt: new Date().toISOString() };
  const types  = {};

  for (const key of allowed) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = @${key}`);
      params[key] = patch[key];
      if (key === 'cumulative_cost_usd') types[key] = 'FLOAT64';
      if (['total_candidates', 'total_enqueued', 'total_done', 'total_failed'].includes(key)) {
        types[key] = 'INT64';
      }
    }
  }
  if (sets.length === 0) return; // nothing to update

  await bq.query({
    query: `
      UPDATE ${fqTable(projectId)}
      SET ${sets.join(', ')}, updated_at = @updatedAt
      WHERE job_id = @jobId
    `,
    params,
    types,
    location: LOCATION,
  });
}

/**
 * Atomic-ish counter increments used by the orchestrator/extractor jobs while
 * they make progress. Two separate UPDATEs because BigQuery doesn't have a
 * native increment expression for an UPDATE — we read-modify-write via SET
 * col = col + @delta, which is safe given a single writer per job.
 */
async function incrementJobCounters(bq, projectId, jobId, deltas) {
  const sets = [];
  const params = { jobId, updatedAt: new Date().toISOString() };
  const types  = {};

  for (const [k, v] of Object.entries(deltas)) {
    if (v == null) continue;
    sets.push(`${k} = COALESCE(${k}, 0) + @${k}_delta`);
    params[`${k}_delta`] = v;
    types[`${k}_delta`] = k === 'cumulative_cost_usd' ? 'FLOAT64' : 'INT64';
  }
  if (sets.length === 0) return;

  await bq.query({
    query: `
      UPDATE ${fqTable(projectId)}
      SET ${sets.join(', ')}, updated_at = @updatedAt
      WHERE job_id = @jobId
    `,
    params,
    types,
    location: LOCATION,
  });
}

export {
  createJob,
  getJob,
  updateJob,
  incrementJobCounters,
};
