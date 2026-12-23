/**
 * costEstimator.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Estimates the dollar cost of scraping and extracting a city's plans BEFORE
 * the operator commits real spend.
 *
 * Two telemetry tables drive the math:
 *   - scrape_telemetry  — duration_ms, bytes_downloaded, pdf_page_count
 *   - extract_telemetry — input_tokens, output_tokens, pages
 *
 * Strategy:
 *   1. Try per-city averages first (the same city has scraped before? use its history).
 *   2. Fall back to GLOBAL averages across all cities when a city has no telemetry.
 *   3. Fall back to HARDCODED defaults below when telemetry is empty entirely.
 *
 * `used_global_fallback: true` is reported up the stack so the UI can warn the
 * operator that the estimate is approximate.
 *
 * Pricing constants live here as a single editable table — update when Vertex /
 * Cloud Run prices change. Source links in the table.
 */

const DATASET  = process.env.BQ_DATASET_ID ?? 'plans_dataset';
const LOCATION = process.env.BQ_LOCATION   ?? 'me-west1';

// ─── Pricing table (USD) ──────────────────────────────────────────────────────
//
// Numbers are intentionally explicit and human-readable. Update when GCP prices
// change. All values in USD.
//
// Sources (current as of 2026-04, verify before relying for big spends):
//   - Vertex Gemini 2.5 Flash:
//       https://cloud.google.com/vertex-ai/generative-ai/pricing
//   - Cloud Run on-demand (vCPU-second / GiB-second):
//       https://cloud.google.com/run/pricing
//   - Cloud Storage standard (network egress + class A operations):
//       https://cloud.google.com/storage/pricing
const PRICING = Object.freeze({
  // Gemini 2.5 Flash multimodal pricing (per 1M tokens)
  gemini_input_per_1m_usd:  0.30,
  gemini_output_per_1m_usd: 2.50,

  // Cloud Run scraper (1 vCPU / 512 MiB during scrape — match cloudbuild.yaml)
  cloud_run_vcpu_per_second_usd: 0.000024,
  cloud_run_mem_gib_per_second_usd: 0.0000025,
  scraper_vcpu: 1,
  scraper_mem_gib: 0.5,

  // Egress (mavat -> Cloud Run -> GCS): ~free internally, but treat outbound
  // GCS network from the bucket region as the dominant external cost.
  // Average IL plan PDF is ~2 MiB. Most of this stays inside GCP so we under-count.
  gcs_egress_per_gib_usd: 0.12,
  gcs_class_a_per_1k_ops_usd: 0.005, // writes
});

// ─── Hardcoded defaults (used when ALL telemetry tables are empty) ────────────
//
// These are calibrated guesses; they exist so a brand-new install can still
// produce a sensible (but clearly-flagged) estimate before a single plan has
// ever been scraped or extracted.
const DEFAULTS = Object.freeze({
  scrape_duration_ms: 30_000,         // 30s avg per plan
  scrape_bytes_downloaded: 2_500_000, // 2.5 MiB avg
  extract_input_tokens: 18_000,       // ~30-page Hebrew planning PDF
  extract_output_tokens: 4_000,
});

function bytesToGib(bytes) {
  return Number(bytes) / (1024 * 1024 * 1024);
}

/**
 * Per-plan scrape cost from raw averages.
 */
function scrapeCostPerPlanFromAvgs({ duration_ms, bytes_downloaded }) {
  const seconds = (Number(duration_ms) || 0) / 1000;
  const cpuCost = seconds * PRICING.scraper_vcpu * PRICING.cloud_run_vcpu_per_second_usd;
  const memCost = seconds * PRICING.scraper_mem_gib * PRICING.cloud_run_mem_gib_per_second_usd;
  const egressCost = bytesToGib(bytes_downloaded || 0) * PRICING.gcs_egress_per_gib_usd;
  // One class-A op per uploaded file (instructions + sketch ≈ 2 ops)
  const opsCost = (2 / 1000) * PRICING.gcs_class_a_per_1k_ops_usd;
  return cpuCost + memCost + egressCost + opsCost;
}

/**
 * Per-plan extract cost from raw averages.
 */
function extractCostPerPlanFromAvgs({ input_tokens, output_tokens }) {
  const inCost  = (Number(input_tokens)  || 0) / 1_000_000 * PRICING.gemini_input_per_1m_usd;
  const outCost = (Number(output_tokens) || 0) / 1_000_000 * PRICING.gemini_output_per_1m_usd;
  return inCost + outCost;
}

/**
 * Resolve scrape averages with the three-tier fallback chain.
 *
 *   1. AVG over scrape_telemetry WHERE city_slug = X AND success
 *   2. AVG over scrape_telemetry WHERE success (global)
 *   3. DEFAULTS
 *
 * @param {import('@google-cloud/bigquery').BigQuery} bq
 * @param {string} projectId
 * @param {string} citySlug
 * @returns {Promise<{ duration_ms: number, bytes_downloaded: number, source: 'city'|'global'|'default' }>}
 */
async function resolveScrapeAvgs(bq, projectId, citySlug) {
  const T = `\`${projectId}.${DATASET}.scrape_telemetry\``;
  try {
    // City-scoped
    const [cityRows] = await bq.query({
      query: `
        SELECT
          AVG(duration_ms)      AS duration_ms,
          AVG(bytes_downloaded) AS bytes_downloaded,
          COUNT(*)              AS n
        FROM ${T}
        WHERE city_slug = @citySlug AND success = TRUE
      `,
      params: { citySlug },
      location: LOCATION,
    });
    if (cityRows[0] && Number(cityRows[0].n) > 0) {
      return {
        duration_ms:      Number(cityRows[0].duration_ms),
        bytes_downloaded: Number(cityRows[0].bytes_downloaded),
        source: 'city',
      };
    }

    // Global
    const [globalRows] = await bq.query({
      query: `
        SELECT
          AVG(duration_ms)      AS duration_ms,
          AVG(bytes_downloaded) AS bytes_downloaded,
          COUNT(*)              AS n
        FROM ${T}
        WHERE success = TRUE
      `,
      location: LOCATION,
    });
    if (globalRows[0] && Number(globalRows[0].n) > 0) {
      return {
        duration_ms:      Number(globalRows[0].duration_ms),
        bytes_downloaded: Number(globalRows[0].bytes_downloaded),
        source: 'global',
      };
    }
  } catch (err) {
    // 404 = table not yet created. Fall through to defaults.
    if (err?.code !== 404) {
      console.error('[costEstimator] scrape avgs query failed (non-fatal):', err?.message ?? err);
    }
  }
  return {
    duration_ms:      DEFAULTS.scrape_duration_ms,
    bytes_downloaded: DEFAULTS.scrape_bytes_downloaded,
    source: 'default',
  };
}

/**
 * Resolve extract averages with the same three-tier fallback chain.
 */
async function resolveExtractAvgs(bq, projectId, citySlug) {
  const T = `\`${projectId}.${DATASET}.extract_telemetry\``;
  try {
    const [cityRows] = await bq.query({
      query: `
        SELECT
          AVG(input_tokens)  AS input_tokens,
          AVG(output_tokens) AS output_tokens,
          COUNT(*)           AS n
        FROM ${T}
        WHERE city_slug = @citySlug AND success = TRUE
      `,
      params: { citySlug },
      location: LOCATION,
    });
    if (cityRows[0] && Number(cityRows[0].n) > 0) {
      return {
        input_tokens:  Number(cityRows[0].input_tokens),
        output_tokens: Number(cityRows[0].output_tokens),
        source: 'city',
      };
    }

    const [globalRows] = await bq.query({
      query: `
        SELECT
          AVG(input_tokens)  AS input_tokens,
          AVG(output_tokens) AS output_tokens,
          COUNT(*)           AS n
        FROM ${T}
        WHERE success = TRUE
      `,
      location: LOCATION,
    });
    if (globalRows[0] && Number(globalRows[0].n) > 0) {
      return {
        input_tokens:  Number(globalRows[0].input_tokens),
        output_tokens: Number(globalRows[0].output_tokens),
        source: 'global',
      };
    }
  } catch (err) {
    if (err?.code !== 404) {
      console.error('[costEstimator] extract avgs query failed (non-fatal):', err?.message ?? err);
    }
  }
  return {
    input_tokens:  DEFAULTS.extract_input_tokens,
    output_tokens: DEFAULTS.extract_output_tokens,
    source: 'default',
  };
}

/**
 * Estimate total cost to scrape and/or extract a city.
 *
 * @param {{
 *   bigqueryClient: import('@google-cloud/bigquery').BigQuery,
 *   projectId: string,
 *   citySlug: string,
 *   plansToScrape: number,
 *   plansToExtract: number,
 * }} ctx
 * @returns {Promise<{
 *   plans_to_scrape: number,
 *   plans_to_extract: number,
 *   per_plan_scrape_usd: number,
 *   per_plan_extract_usd: number,
 *   scrape_cost_usd: number,
 *   extract_cost_usd: number,
 *   total_cost_usd: number,
 *   scrape_avgs_source: 'city' | 'global' | 'default',
 *   extract_avgs_source: 'city' | 'global' | 'default',
 *   used_global_fallback: boolean,
 *   pricing_snapshot: typeof PRICING
 * }>}
 */
async function estimateCity(ctx) {
  const { bigqueryClient, projectId, citySlug, plansToScrape, plansToExtract } = ctx;

  const [scrapeAvgs, extractAvgs] = await Promise.all([
    resolveScrapeAvgs(bigqueryClient, projectId, citySlug),
    resolveExtractAvgs(bigqueryClient, projectId, citySlug),
  ]);

  const perPlanScrape  = scrapeCostPerPlanFromAvgs(scrapeAvgs);
  const perPlanExtract = extractCostPerPlanFromAvgs(extractAvgs);

  const plansToScrapeN  = Math.max(0, Number(plansToScrape)  || 0);
  const plansToExtractN = Math.max(0, Number(plansToExtract) || 0);

  const scrapeCost  = perPlanScrape  * plansToScrapeN;
  const extractCost = perPlanExtract * plansToExtractN;

  return {
    plans_to_scrape:      plansToScrapeN,
    plans_to_extract:     plansToExtractN,
    per_plan_scrape_usd:  perPlanScrape,
    per_plan_extract_usd: perPlanExtract,
    scrape_cost_usd:      scrapeCost,
    extract_cost_usd:     extractCost,
    total_cost_usd:       scrapeCost + extractCost,
    scrape_avgs_source:   scrapeAvgs.source,
    extract_avgs_source:  extractAvgs.source,
    used_global_fallback: scrapeAvgs.source !== 'city' || extractAvgs.source !== 'city',
    pricing_snapshot:     PRICING,
  };
}

export {
  estimateCity,
  scrapeCostPerPlanFromAvgs,
  extractCostPerPlanFromAvgs,
  resolveScrapeAvgs,
  resolveExtractAvgs,
  PRICING,
  DEFAULTS,
};
