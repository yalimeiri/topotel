/**
 * scraperDispatcher.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Enqueues Cloud Tasks that invoke the `plans-downloader` Cloud Run Service to
 * scrape a single stale plan from mavat.iplan.gov.il. Fire-and-forget: the
 * /api/get-plan handler calls this and returns immediately.
 *
 * The task body matches what src/server.py on the scraper expects:
 *   { pl_number, pl_url, city_slug, download_mode }
 *
 * Dedup strategy:
 *   - Primary: `last_refresh_attempt_at` cooldown in BigQuery (15 min in
 *     server.js). This prevents the Express server from hot-looping the
 *     queue when the same stale plan is opened repeatedly.
 *   - Task name is intentionally unique per attempt (`<pl>-<epoch-ms>`)
 *     because Cloud Tasks tombstones completed task names for ~1 hour,
 *     which would otherwise poison a retry after a transient scraper
 *     failure and block refresh until the tombstone expires.
 */

import { CloudTasksClient } from '@google-cloud/tasks';

const GCP_PROJECT_ID       = process.env.GCP_PROJECT_ID;
const CLOUD_TASKS_LOCATION = process.env.CLOUD_TASKS_LOCATION ?? 'me-west1';
const CLOUD_TASKS_QUEUE    = process.env.CLOUD_TASKS_QUEUE    ?? 'plans-refresh';
const SCRAPER_SERVICE_URL  = process.env.SCRAPER_SERVICE_URL;
const SCRAPER_INVOKER_SA   = process.env.SCRAPER_INVOKER_SA;
const GCP_KEY_FILE         = process.env.GCP_KEY_FILE;

let cachedClient = null;

function getClient() {
  if (cachedClient) return cachedClient;
  cachedClient = new CloudTasksClient(
    GCP_KEY_FILE ? { keyFilename: GCP_KEY_FILE, projectId: GCP_PROJECT_ID } : {},
  );
  return cachedClient;
}

function isConfigured() {
  return Boolean(
    GCP_PROJECT_ID &&
    SCRAPER_SERVICE_URL &&
    SCRAPER_INVOKER_SA &&
    CLOUD_TASKS_QUEUE &&
    CLOUD_TASKS_LOCATION,
  );
}

/** Cloud Tasks task IDs must be [A-Za-z0-9_-]+, so slugify. */
function slugifyTaskId(plNumber) {
  return String(plNumber).replace(/[^A-Za-z0-9_-]/g, '-');
}

/**
 * Enqueue a scrape task. Safe to call fire-and-forget: never throws to caller,
 * logs failures internally (staleness detection must not break /api/get-plan).
 *
 * @param {Object} opts
 * @param {string} opts.plNumber
 * @param {string} opts.plUrl    - The mavat URL from ArcGIS (feature.properties.pl_url)
 * @param {string} [opts.citySlug='refresh']
 * @param {'plans'|'sketches'|'both'} [opts.downloadMode='plans']
 * @param {boolean} [opts.skipExtraction=false]
 *   When true, the scraper stamps `skip_extraction=true` on the GCS upload
 *   metadata. The Cloud Function (functions/gcp-inline-index.js) early-returns
 *   on that flag, so the PDF lands in the bucket without auto-firing the
 *   extractor. Used by the city-orchestrator Cloud Run Job for bulk city
 *   scrapes; ALL other callers (e.g. the per-plan stale-refresh path in
 *   /api/get-plan/:planNumber) MUST leave this at the default `false` so
 *   today's auto-extract-on-refresh behaviour is preserved byte-for-byte.
 * @returns {Promise<{ enqueued: boolean, reason?: string, taskName?: string }>}
 */
export async function enqueueScrape({
  plNumber,
  plUrl,
  citySlug = 'refresh',
  downloadMode = 'plans',
  skipExtraction = false,
}) {
  if (!plNumber || !plUrl) {
    return { enqueued: false, reason: 'missing pl_number or pl_url' };
  }
  if (!isConfigured()) {
    // Explicitly silent — local dev / partial deploy shouldn't spam logs
    // every /api/get-plan call with missing-config warnings after the first.
    return { enqueued: false, reason: 'scraper dispatch not configured' };
  }

  const client = getClient();
  const parent = client.queuePath(GCP_PROJECT_ID, CLOUD_TASKS_LOCATION, CLOUD_TASKS_QUEUE);
  // Unique per attempt. Cloud Tasks tombstones names for ~1h after completion,
  // so reusing a name across attempts would block legitimate retries after a
  // transient failure. Dedup is handled upstream by last_refresh_attempt_at.
  const taskId = `${slugifyTaskId(plNumber)}-${Date.now()}`;
  const taskName = `${parent}/tasks/${taskId}`;

  const body = {
    pl_number: plNumber,
    pl_url: plUrl,
    city_slug: citySlug,
    download_mode: downloadMode,
  };
  // Only include the field when explicitly true. Absence == today's behaviour;
  // see docs/scraper-skip-extraction.md for the matching scraper-side change.
  if (skipExtraction) {
    body.skip_extraction = true;
  }

  const task = {
    name: taskName,
    httpRequest: {
      httpMethod: 'POST',
      url: SCRAPER_SERVICE_URL,
      headers: { 'Content-Type': 'application/json' },
      body: Buffer.from(JSON.stringify(body)).toString('base64'),
      oidcToken: {
        serviceAccountEmail: SCRAPER_INVOKER_SA,
        audience: new URL(SCRAPER_SERVICE_URL).origin,
      },
    },
  };

  try {
    const [response] = await client.createTask({ parent, task });
    console.log(`[scraper] enqueued ${response.name}`);
    return { enqueued: true, taskName: response.name };
  } catch (err) {
    // ALREADY_EXISTS (code 6) should be unreachable now that task names are
    // unique per attempt — if we ever see it again, a caller is double-enqueueing
    // on the same millisecond, which is worth a warning rather than a silent swallow.
    if (err?.code === 6) {
      console.warn(`[scraper] unexpected ALREADY_EXISTS for ${taskName} — check for duplicate enqueue`);
      return { enqueued: false, reason: 'already exists', taskName };
    }
    console.error('[scraper] enqueue failed:', err?.message ?? err);
    return { enqueued: false, reason: err?.message ?? 'enqueue failed' };
  }
}
