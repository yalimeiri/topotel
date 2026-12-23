-- ─────────────────────────────────────────────────────────────────────────────
-- admin_telemetry.sql
--
-- Tables that power the city bulk-scrape admin flow:
--   • scrape_telemetry  — per-plan stats written by plans-downloader after each scrape
--   • extract_telemetry — per-plan stats written by extractWithGemini in the Cloud Function
--   • admin_jobs        — one row per admin-triggered city operation (scrape / extract)
--
-- These power costEstimator.js (per-city averages, falling back to global average) and
-- the GET /api/admin/jobs/:jobId endpoint.
--
-- Run once per environment:
--   bq query --use_legacy_sql=false --location=me-west1 < server/sql/admin_telemetry.sql
--
-- All tables live in `${GCP_PROJECT_ID}.plans_dataset` (BQ_DATASET_ID).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `plans_dataset.scrape_telemetry` (
  pl_number        STRING    NOT NULL,
  city_slug        STRING,
  download_mode    STRING,           -- 'plans' | 'sketches' | 'both'
  duration_ms      INT64,
  bytes_downloaded INT64,
  pdf_page_count   INT64,
  success          BOOL,
  error_message    STRING,
  scraped_at       TIMESTAMP NOT NULL
)
PARTITION BY DATE(scraped_at)
CLUSTER BY city_slug, pl_number
OPTIONS(
  description = "Per-plan scrape telemetry. Written by plans-downloader (Python) after each successful or failed scrape. Used by costEstimator to compute scrape_cost_per_plan averages by city."
);

CREATE TABLE IF NOT EXISTS `plans_dataset.extract_telemetry` (
  pl_number      STRING    NOT NULL,
  city_slug      STRING,
  input_tokens   INT64,
  output_tokens  INT64,
  pages          INT64,
  model          STRING,
  duration_ms    INT64,
  success        BOOL,
  error_message  STRING,
  trigger_source STRING,             -- 'gcs-event' | 'city-extractor-job'
  extracted_at   TIMESTAMP NOT NULL
)
PARTITION BY DATE(extracted_at)
CLUSTER BY city_slug, pl_number
OPTIONS(
  description = "Per-plan Gemini extraction telemetry. Written by extractWithGemini in functions/gcp-inline-index.js and by the city-extractor Cloud Run Job. Used by costEstimator to compute extract_cost_per_plan averages by city."
);

CREATE TABLE IF NOT EXISTS `plans_dataset.admin_jobs` (
  job_id              STRING    NOT NULL,
  city_slug           STRING    NOT NULL,
  phase               STRING    NOT NULL,  -- 'scrape' | 'extract'
  download_mode       STRING,
  status              STRING    NOT NULL,  -- 'queued' | 'running' | 'enqueued' | 'done' | 'failed' | 'budget_capped'
  total_candidates    INT64,
  total_enqueued      INT64,
  total_done          INT64,
  total_failed        INT64,
  estimated_usd       FLOAT64,
  confirmed_usd       FLOAT64,
  budget_cap_usd      FLOAT64,
  cumulative_cost_usd FLOAT64,
  error_message       STRING,
  created_at          TIMESTAMP NOT NULL,
  updated_at          TIMESTAMP NOT NULL
)
PARTITION BY DATE(created_at)
CLUSTER BY city_slug, phase
OPTIONS(
  description = "One row per admin-triggered city scrape or extract operation. Inserted by /api/admin/cities/{scrape,extract}, updated by the corresponding Cloud Run Job and read by GET /api/admin/jobs/:jobId."
);
