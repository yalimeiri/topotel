/**
 * jobDispatcher.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Launches executions of the city-orchestrator and city-extractor Cloud Run
 * Jobs via the Cloud Run Admin v2 REST API.
 *
 * We use a direct REST call (via google-auth-library, already a dep) instead
 * of `@google-cloud/run` to avoid adding a heavy SDK for two endpoints.
 *
 * Endpoint:
 *   POST https://run.googleapis.com/v2/{name=projects/*\/locations/*\/jobs/*}:run
 * Body: { overrides: { containerOverrides: [{ env: [{name, value}, ...] }] } }
 *
 * Reference:
 *   https://cloud.google.com/run/docs/reference/rest/v2/projects.locations.jobs/run
 */

import { GoogleAuth } from 'google-auth-library';

// Read env vars lazily (as getters) because ESM hoists imports before
// dotenv.config() runs in server.js. Module-scope `process.env.X` would
// capture `undefined`; these getters defer the read to first use.
function env(key, fallback) {
  return () => process.env[key] ?? fallback;
}
const getProjectId      = env('GCP_PROJECT_ID');
const getRunLocation    = () => process.env.CLOUD_RUN_JOBS_LOCATION ?? process.env.CLOUD_TASKS_LOCATION ?? 'me-west1';
const getOrchestratorJob = env('CITY_ORCHESTRATOR_JOB_NAME', 'city-orchestrator');
const getExtractorJob    = env('CITY_EXTRACTOR_JOB_NAME',    'city-extractor');
const getBlobExtractorJob = env('CITY_BLOB_EXTRACTOR_JOB_NAME', 'city-blob-extractor');
const getKeyFile         = env('GCP_KEY_FILE');

let cachedAuth = null;

function getAuth() {
  if (cachedAuth) return cachedAuth;
  const keyFile = getKeyFile();
  const projectId = getProjectId();
  cachedAuth = new GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    ...(keyFile ? { keyFile, projectId } : {}),
  });
  return cachedAuth;
}

function jobResourceName(jobName) {
  return `projects/${getProjectId()}/locations/${getRunLocation()}/jobs/${jobName}`;
}

/**
 * Run a Cloud Run Job with env-var overrides for the single container.
 *
 * @param {string} jobName     Resource id (e.g. "city-orchestrator")
 * @param {Record<string,string>} envOverrides
 * @returns {Promise<{ executionName: string }>}
 */
async function runJob(jobName, envOverrides) {
  if (!getProjectId()) {
    throw new Error('[jobDispatcher] GCP_PROJECT_ID not set — cannot launch Cloud Run Job');
  }
  const auth   = getAuth();
  const client = await auth.getClient();
  const url    = `https://run.googleapis.com/v2/${jobResourceName(jobName)}:run`;

  const env = Object.entries(envOverrides ?? {}).map(([name, value]) => ({
    name,
    value: value == null ? '' : String(value),
  }));

  const body = {
    overrides: {
      containerOverrides: [{ env }],
    },
  };

  const res = await client.request({
    url,
    method: 'POST',
    data: body,
  });

  // Long-running operation; the response.data.name is the operation name.
  // Cloud Run sets metadata.name to the execution resource once started.
  const op = res?.data ?? {};
  const executionName = op?.metadata?.name ?? op?.name ?? '';
  console.log(`[jobDispatcher] ${jobName} launched: ${executionName}`);
  return { executionName };
}

/**
 * Launch the city-orchestrator Cloud Run Job. The job enumerates plans for
 * the given city via ArcGIS, dedups against the bucket, and fans out tasks
 * to the existing plans-refresh Cloud Tasks queue with skip_extraction=true.
 */
async function launchOrchestrator({ jobId, citySlug, downloadMode }) {
  return runJob(getOrchestratorJob(), {
    JOB_ID:        jobId,
    CITY_SLUG:     citySlug,
    DOWNLOAD_MODE: downloadMode,
  });
}

/**
 * Launch the city-extractor Cloud Run Job. The job walks the city's
 * <slug>/instructions/*.pdf prefix, calls extractOne() on each non-extracted
 * plan, and aborts cleanly when cumulative cost exceeds budgetCapUsd.
 */
async function launchExtractor({ jobId, citySlug, budgetCapUsd, concurrency }) {
  return runJob(getExtractorJob(), {
    JOB_ID:              jobId,
    CITY_SLUG:           citySlug,
    MAX_BUDGET_USD:      budgetCapUsd != null ? String(budgetCapUsd) : '',
    EXTRACT_CONCURRENCY: concurrency  != null ? String(concurrency)  : '',
  });
}

/**
 * Launch the city-blob-extractor Cloud Run Job. The job walks the city's
 * <slug>/instructions/*.pdf prefix, calls extractBlobJson() on each plan not
 * yet in plan_insights, imports into RAG, and aborts at budgetCapUsd.
 */
async function launchBlobExtractor({ jobId, citySlug, budgetCapUsd, concurrency }) {
  return runJob(getBlobExtractorJob(), {
    JOB_ID:              jobId,
    CITY_SLUG:           citySlug,
    MAX_BUDGET_USD:      budgetCapUsd != null ? String(budgetCapUsd) : '',
    EXTRACT_CONCURRENCY: concurrency  != null ? String(concurrency)  : '',
  });
}

export {
  runJob,
  launchOrchestrator,
  launchExtractor,
  launchBlobExtractor,
};
