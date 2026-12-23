/**
 * jobs/city-orchestrator/index.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Cloud Run Job entrypoint. Run-to-completion fan-out for the bulk-scrape flow.
 *
 *   1. Read JOB_ID, CITY_SLUG, DOWNLOAD_MODE from env (set by jobDispatcher).
 *   2. Mark the admin_jobs row as 'running'.
 *   3. Enumerate plans for the city via ArcGIS Layer 1.
 *   4. List <slug>/{instructions,sketches}/*.pdf in GCS to skip already-downloaded.
 *   5. For each remaining plan, drop a task on the existing `plans-refresh`
 *      Cloud Tasks queue with skip_extraction=true. Reuses the per-plan
 *      enqueueScrape helper — no new task body shape, no new queue.
 *   6. Mark admin_jobs as 'enqueued' with total_enqueued.
 *
 * The job does NOT wait for individual scrapes to complete — Cloud Tasks +
 * the existing plans-downloader Cloud Run Service do that. The operator polls
 * GET /api/admin/jobs/:jobId for live progress (counts derived from GCS +
 * scrape_telemetry).
 *
 * IMPORTANT: this script imports server-side modules (../../server/...) that
 * already ship in the Express Docker image. The cloudbuild.yaml step deploys
 * this Job from the same image with `--command=node`,
 * `--args=jobs/city-orchestrator/index.js`.
 */

import { Storage } from '@google-cloud/storage';
import { BigQuery } from '@google-cloud/bigquery';

import { enumerateCity, listDownloadedPlNumbers } from '../../server/services/cityCatalog.js';
import { enqueueScrape } from '../../server/services/scraperDispatcher.js';
import {
  updateJob as adminUpdateJob,
  incrementJobCounters,
} from '../../server/services/adminJobsRepository.js';

const JOB_ID        = process.env.JOB_ID;
const CITY_SLUG     = process.env.CITY_SLUG;
const DOWNLOAD_MODE = process.env.DOWNLOAD_MODE ?? 'plans';
const PROJECT_ID    = process.env.GCP_PROJECT_ID;
const BUCKET        = process.env.GCS_BUCKET_NAME;
const KEY_FILE      = process.env.GCP_KEY_FILE;

const ENQUEUE_BATCH_SIZE   = Number(process.env.ENQUEUE_BATCH_SIZE   ?? 25);
const ENQUEUE_BATCH_PAUSE  = Number(process.env.ENQUEUE_BATCH_PAUSE_MS ?? 100);

function gcpAuth() {
  return KEY_FILE ? { keyFilename: KEY_FILE, projectId: PROJECT_ID } : { projectId: PROJECT_ID };
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  if (!JOB_ID || !CITY_SLUG || !PROJECT_ID || !BUCKET) {
    throw new Error(
      `[orchestrator] missing required env: JOB_ID=${!!JOB_ID} CITY_SLUG=${!!CITY_SLUG} ` +
      `GCP_PROJECT_ID=${!!PROJECT_ID} GCS_BUCKET_NAME=${!!BUCKET}`,
    );
  }

  console.log(`[orchestrator] job=${JOB_ID} city=${CITY_SLUG} mode=${DOWNLOAD_MODE}`);

  const storageClient  = new Storage(gcpAuth());
  const bigqueryClient = new BigQuery(gcpAuth());

  await adminUpdateJob(bigqueryClient, PROJECT_ID, JOB_ID, { status: 'running' });

  let candidates;
  try {
    candidates = await enumerateCity(CITY_SLUG);
    console.log(`[orchestrator] ArcGIS enumerated ${candidates.length} plans for ${CITY_SLUG}`);
  } catch (err) {
    console.error('[orchestrator] enumerate failed:', err);
    await adminUpdateJob(bigqueryClient, PROJECT_ID, JOB_ID, {
      status: 'failed',
      error_message: `enumerate: ${err?.message ?? String(err)}`,
    });
    throw err;
  }

  const downloaded = await listDownloadedPlNumbers({
    storageClient,
    bucketName: BUCKET,
    slug:       CITY_SLUG,
  });
  const todo = candidates.filter((p) => !downloaded.has(p.pl_number) && p.pl_url);
  const skippedNoUrl = candidates.filter((p) => !downloaded.has(p.pl_number) && !p.pl_url).length;

  console.log(
    `[orchestrator] todo=${todo.length} ` +
    `(already_downloaded=${downloaded.size}, skipped_no_pl_url=${skippedNoUrl})`,
  );

  await adminUpdateJob(bigqueryClient, PROJECT_ID, JOB_ID, {
    total_candidates: todo.length,
  });

  let enqueued = 0;
  let failed   = 0;

  for (let i = 0; i < todo.length; i += ENQUEUE_BATCH_SIZE) {
    const batch = todo.slice(i, i + ENQUEUE_BATCH_SIZE);
    const results = await Promise.all(batch.map((p) =>
      enqueueScrape({
        plNumber:       p.pl_number,
        plUrl:          p.pl_url,
        citySlug:       CITY_SLUG,
        downloadMode:   DOWNLOAD_MODE,
        skipExtraction: true,
      }).catch((err) => {
        console.error(`[orchestrator] enqueue ${p.pl_number} threw:`, err?.message ?? err);
        return { enqueued: false, reason: 'exception' };
      }),
    ));

    const okCount  = results.filter((r) => r.enqueued).length;
    const errCount = results.length - okCount;
    enqueued += okCount;
    failed   += errCount;

    if (okCount || errCount) {
      await incrementJobCounters(bigqueryClient, PROJECT_ID, JOB_ID, {
        total_enqueued: okCount,
        total_failed:   errCount,
      });
    }

    if (i + ENQUEUE_BATCH_SIZE < todo.length) await sleep(ENQUEUE_BATCH_PAUSE);
  }

  console.log(`[orchestrator] done: enqueued=${enqueued} failed=${failed}`);
  await adminUpdateJob(bigqueryClient, PROJECT_ID, JOB_ID, {
    status:         failed === 0 ? 'enqueued' : (enqueued === 0 ? 'failed' : 'enqueued'),
    error_message:  failed > 0 ? `${failed} task(s) failed to enqueue` : null,
  });
}

main().then(
  () => {
    console.log('[orchestrator] exit 0');
    process.exit(0);
  },
  (err) => {
    console.error('[orchestrator] FATAL', err);
    process.exit(1);
  },
);
