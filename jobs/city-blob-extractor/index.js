/**
 * jobs/city-blob-extractor/index.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Cloud Run Job entrypoint. Run-to-completion blob extractor + RAG importer
 * for a single city.
 *
 * Triggered by POST /api/admin/cities/blob-extract → jobDispatcher.launchBlobExtractor.
 *
 *   1. Read JOB_ID, CITY_SLUG, MAX_BUDGET_USD, EXTRACT_CONCURRENCY from env.
 *   2. List <slug>/instructions/*.pdf in GCS.
 *   3. For each, check plan_insights; skip if already extracted.
 *   4. Call extractBlobJson() + upsertBlobInsights() with bounded concurrency.
 *   5. After each successful blob extraction, import into RAG corpus.
 *   6. Abort cleanly if cumulative_cost_usd exceeds MAX_BUDGET_USD.
 *
 * Imports from the compiled TS Cloud Function bundle (dist/) for
 * extractBlobJson, upsertBlobInsights, checkInsightsExist, and
 * importFileToRagCorpus.
 */

import { Storage } from '@google-cloud/storage';
import { BigQuery } from '@google-cloud/bigquery';

import { extractBlobJson }                    from '../../functions/dist/processors/BlobJsonExtractor.js';
import { upsertBlobInsights, checkInsightsExist } from '../../functions/dist/db/BlobBigQueryUpserter.js';
import { importFileToRagCorpus }              from '../../functions/dist/processors/RagImporter.js';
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
const CONCURRENCY    = Math.max(1, Number(process.env.EXTRACT_CONCURRENCY ?? 2));

function gcpAuth() {
  return KEY_FILE ? { keyFilename: KEY_FILE, projectId: PROJECT_ID } : { projectId: PROJECT_ID };
}

function plNumberFromName(name) {
  const m = name.match(/(\d{3}-\d{7})\.pdf$/);
  return m ? m[1] : null;
}

/**
 * Blob extraction is typically ~3x more expensive than compact extraction
 * due to multi-pass Gemini calls. We approximate cost from the same pricing
 * table, scaling by a conservative multiplier.
 */
const BLOB_COST_MULTIPLIER = 3;

function costForExtraction(usage) {
  return extractCostPerPlanFromAvgs({
    input_tokens:  usage?.inputTokens  ?? 0,
    output_tokens: usage?.outputTokens ?? 0,
  }) * BLOB_COST_MULTIPLIER;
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
      `[blob-extractor] missing env: JOB_ID=${!!JOB_ID} CITY_SLUG=${!!CITY_SLUG} ` +
      `GCP_PROJECT_ID=${!!PROJECT_ID} GCS_BUCKET_NAME=${!!BUCKET}`,
    );
  }
  console.log(
    `[blob-extractor] job=${JOB_ID} city=${CITY_SLUG} ` +
    `concurrency=${CONCURRENCY} budget=${MAX_BUDGET_USD ?? 'none'}`,
  );

  const storageClient  = new Storage(gcpAuth());
  const bigqueryClient = new BigQuery(gcpAuth());

  await adminUpdateJob(bigqueryClient, PROJECT_ID, JOB_ID, { status: 'running' });

  const bucket = storageClient.bucket(BUCKET);
  const [files] = await bucket.getFiles({
    matchGlob: `${CITY_SLUG}/instructions/*.pdf`,
  });
  console.log(`[blob-extractor] ${files.length} PDFs in ${CITY_SLUG}/instructions/`);

  const todo = [];
  for (const f of files) {
    const pl = plNumberFromName(f.name);
    if (!pl) continue;
    const exists = await checkInsightsExist(pl);
    if (!exists) todo.push({ name: f.name, pl_number: pl });
  }
  console.log(`[blob-extractor] todo=${todo.length} (after dedup against plan_insights)`);

  await adminUpdateJob(bigqueryClient, PROJECT_ID, JOB_ID, {
    total_candidates: todo.length,
  });

  let cumulativeUsd = 0;
  let done = 0;
  let failed = 0;
  let aborted = false;

  let cursor = 0;
  async function worker() {
    while (true) {
      if (aborted) return;
      const idx = cursor++;
      if (idx >= todo.length) return;
      const item = todo[idx];
      const gcsUri = `gs://${BUCKET}/${item.name}`;

      try {
        const blobOutput = await extractBlobJson(gcsUri);

        let plNumber = blobOutput.plan_summary.pl_number;
        if (!plNumber || !/^\d{3}-\d{7}$/.test(plNumber)) {
          const fallback = plNumberFromName(item.name);
          if (fallback) {
            plNumber = fallback;
            blobOutput.plan_summary.pl_number = plNumber;
          } else {
            throw new Error(`UNKNOWN plan number for ${item.name}`);
          }
        }

        await upsertBlobInsights({
          pl_number:      plNumber,
          analysis_json:  JSON.stringify(blobOutput),
          source_gcs_uri: gcsUri,
          processed_at:   new Date().toISOString(),
        });

        console.log(
          `[blob-extractor] ✅ ${plNumber} | ` +
          `${blobOutput.cells.length} cells | ${blobOutput.plan_summary.total_units} units`,
        );

        // RAG import (non-fatal)
        try {
          await importFileToRagCorpus(gcsUri, plNumber);
        } catch (ragErr) {
          console.error(`[blob-extractor] ⚠️ RAG import failed for ${plNumber} (non-fatal):`, ragErr?.message ?? ragErr);
        }

        const cost = costForExtraction(blobOutput.usage ?? {});
        cumulativeUsd += cost;
        done += 1;
        await incrementJobCounters(bigqueryClient, PROJECT_ID, JOB_ID, {
          total_done:          1,
          cumulative_cost_usd: cost,
        });
        if (MAX_BUDGET_USD != null && cumulativeUsd >= MAX_BUDGET_USD) {
          console.warn(
            `[blob-extractor] BUDGET CAP — cumulative=$${cumulativeUsd.toFixed(4)} ` +
            `>= cap=$${MAX_BUDGET_USD}; aborting after ${done} done`,
          );
          aborted = true;
          return;
        }
      } catch (err) {
        failed += 1;
        console.error(`[blob-extractor] ${item.pl_number} failed:`, err?.message ?? err);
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
    `[blob-extractor] complete: status=${finalStatus} done=${done} failed=${failed} ` +
    `cumulative_cost_usd=$${cumulativeUsd.toFixed(4)}`,
  );
  await adminUpdateJob(bigqueryClient, PROJECT_ID, JOB_ID, {
    status:        finalStatus,
    error_message: aborted
      ? `Aborted at $${cumulativeUsd.toFixed(4)} (cap $${MAX_BUDGET_USD})`
      : (failed > 0 ? `${failed} blob extraction(s) failed` : null),
  });
}

main().then(
  () => process.exit(0),
  (err) => {
    if (err instanceof BudgetCappedAbort) {
      console.warn('[blob-extractor] budget cap exit');
      process.exit(0);
    }
    console.error('[blob-extractor] FATAL', err);
    process.exit(1);
  },
);
