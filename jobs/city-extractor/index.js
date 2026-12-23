/**
 * jobs/city-extractor/index.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Cloud Run Job entrypoint. Run-to-completion extractor for a single city.
 *
 * Triggered by POST /api/admin/cities/extract → jobDispatcher.launchExtractor.
 *
 *   1. Read JOB_ID, CITY_SLUG, MAX_BUDGET_USD, EXTRACT_CONCURRENCY from env.
 *   2. List <slug>/instructions/*.pdf in GCS (skipping those whose
 *      object metadata signals skip_extraction was already cleared, etc.).
 *   3. For each, check plans_metadata; skip if already extracted.
 *   4. Call extractOne() with bounded concurrency, recording per-extraction
 *      cost via the same cost model used by costEstimator.
 *   5. Abort cleanly if cumulative_cost_usd exceeds MAX_BUDGET_USD.
 *
 * Cost model: we recompute per-extraction USD here (rather than re-querying
 * extract_telemetry) because the Job needs sync feedback to enforce the cap.
 *
 * Imports `extractOne` and `checkMetadataExists` from the Cloud Function file.
 * That file lives at functions/gcp-inline-index.js and is whitelisted in
 * .dockerignore so this Job can import it from the shared Express image.
 */

import { Storage } from '@google-cloud/storage';
import { BigQuery } from '@google-cloud/bigquery';

import {
  extractOne,
  checkMetadataExists,
} from '../../functions/gcp-inline-index.js';
import {
  updateJob as adminUpdateJob,
  incrementJobCounters,
} from '../../server/services/adminJobsRepository.js';
import {
  extractCostPerPlanFromAvgs,
} from '../../server/services/costEstimator.js';

const JOB_ID         = process.env.JOB_ID;
const CITY_SLUG      = process.env.CITY_SLUG;
const PROJECT_ID     = process.env.GCP_PROJECT_ID;
const BUCKET         = process.env.GCS_BUCKET_NAME;
const KEY_FILE       = process.env.GCP_KEY_FILE;

const MAX_BUDGET_USD = process.env.MAX_BUDGET_USD ? Number(process.env.MAX_BUDGET_USD) : null;
const CONCURRENCY    = Math.max(1, Number(process.env.EXTRACT_CONCURRENCY ?? 4));

function gcpAuth() {
  return KEY_FILE ? { keyFilename: KEY_FILE, projectId: PROJECT_ID } : { projectId: PROJECT_ID };
}

/** Pull plan number from a `<slug>/instructions/<pl>.pdf` GCS path. */
function plNumberFromName(name) {
  const m = name.match(/(\d{3}-\d{7})\.pdf$/);
  return m ? m[1] : null;
}

/**
 * Per-extraction cost from a single (input_tokens, output_tokens) sample.
 * Re-uses the same pricing table as costEstimator so preview and live
 * cumulative cost agree.
 */
function costForExtraction(usage) {
  return extractCostPerPlanFromAvgs({
    input_tokens:  usage?.inputTokens  ?? 0,
    output_tokens: usage?.outputTokens ?? 0,
  });
}

class BudgetCappedAbort extends Error {
  constructor(usd) {
    super(`Budget cap reached: $${usd.toFixed(4)}`);
    this.name = 'BudgetCappedAbort';
  }
}

async function main() {
  if (!JOB_ID || !CITY_SLUG || !PROJECT_ID || !BUCKET) {
    throw new Error(
      `[extractor] missing env: JOB_ID=${!!JOB_ID} CITY_SLUG=${!!CITY_SLUG} ` +
      `GCP_PROJECT_ID=${!!PROJECT_ID} GCS_BUCKET_NAME=${!!BUCKET}`,
    );
  }
  console.log(
    `[extractor] job=${JOB_ID} city=${CITY_SLUG} ` +
    `concurrency=${CONCURRENCY} budget=${MAX_BUDGET_USD ?? 'none'}`,
  );

  const storageClient  = new Storage(gcpAuth());
  const bigqueryClient = new BigQuery(gcpAuth());

  await adminUpdateJob(bigqueryClient, PROJECT_ID, JOB_ID, { status: 'running' });

  const bucket = storageClient.bucket(BUCKET);
  const [files] = await bucket.getFiles({
    matchGlob: `${CITY_SLUG}/instructions/*.pdf`,
  });
  console.log(`[extractor] ${files.length} PDFs in ${CITY_SLUG}/instructions/`);

  // Filter to NOT-yet-extracted plans before spending Gemini calls. Cheaper
  // than checkMetadataExists() inside extractOne() because we batch this.
  const todo = [];
  for (const f of files) {
    const pl = plNumberFromName(f.name);
    if (!pl) continue;
    // We could do a bulk IN-clause query here, but reusing checkMetadataExists
    // (single-row read) keeps the codepath identical to the Cloud Function.
    // For very large cities this could be optimized — left for later.
    const exists = await checkMetadataExists(pl);
    if (!exists) todo.push({ name: f.name, pl_number: pl });
  }
  console.log(`[extractor] todo=${todo.length} (after dedup against plans_metadata)`);

  await adminUpdateJob(bigqueryClient, PROJECT_ID, JOB_ID, {
    total_candidates: todo.length,
  });

  // Cumulative cost with budget cap. Counters tracked locally and pushed to
  // admin_jobs in batch every N completions to avoid hammering BigQuery.
  let cumulativeUsd = 0;
  let done = 0;
  let failed = 0;
  let aborted = false;

  // ── Promise pool ────────────────────────────────────────────────────────────
  // Custom mini-pool keeps CONCURRENCY in flight; lets us short-circuit on the
  // budget cap by setting `aborted = true` between scheduling decisions.
  let cursor = 0;
  async function worker() {
    while (true) {
      if (aborted) return;
      const idx = cursor++;
      if (idx >= todo.length) return;
      const item = todo[idx];

      try {
        const result = await extractOne({
          bucket: BUCKET,
          name:   item.name,
          citySlug: CITY_SLUG,
          triggerSource: 'city-extractor-job',
        });
        const cost = costForExtraction(result.usage);
        cumulativeUsd += cost;
        done += 1;
        await incrementJobCounters(bigqueryClient, PROJECT_ID, JOB_ID, {
          total_done:          1,
          cumulative_cost_usd: cost,
        });
        if (MAX_BUDGET_USD != null && cumulativeUsd >= MAX_BUDGET_USD) {
          console.warn(
            `[extractor] BUDGET CAP — cumulative=$${cumulativeUsd.toFixed(4)} ` +
            `>= cap=$${MAX_BUDGET_USD}; aborting after ${done} done`,
          );
          aborted = true;
          return;
        }
      } catch (err) {
        failed += 1;
        console.error(`[extractor] ${item.pl_number} failed:`, err?.message ?? err);
        await incrementJobCounters(bigqueryClient, PROJECT_ID, JOB_ID, {
          total_failed: 1,
        });
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const finalStatus =
    aborted ? 'budget_capped'
    : failed === 0 ? 'done'
    : (done === 0 ? 'failed' : 'done');

  console.log(
    `[extractor] complete: status=${finalStatus} done=${done} failed=${failed} ` +
    `cumulative_cost_usd=$${cumulativeUsd.toFixed(4)}`,
  );
  await adminUpdateJob(bigqueryClient, PROJECT_ID, JOB_ID, {
    status:        finalStatus,
    error_message: aborted
      ? `Aborted at $${cumulativeUsd.toFixed(4)} (cap $${MAX_BUDGET_USD})`
      : (failed > 0 ? `${failed} extraction(s) failed` : null),
  });
}

main().then(
  () => process.exit(0),
  (err) => {
    if (err instanceof BudgetCappedAbort) {
      console.warn('[extractor] budget cap exit');
      process.exit(0);
    }
    console.error('[extractor] FATAL', err);
    process.exit(1);
  },
);
