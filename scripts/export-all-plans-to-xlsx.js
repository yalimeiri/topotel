#!/usr/bin/env node

/**
 * export-all-plans-to-xlsx.js
 * ──────────────────────────────────────────────────────────────────────────────
 * CLI script to bulk-export all plans with AI insights to a single Excel workbook.
 *
 * Usage:
 *   bun run export:xlsx                      # Export to local file
 *   bun run export:xlsx --gcs               # Export and upload to GCS
 *   bun run export:xlsx --output /path/file # Export to specific file path
 *
 * Environment variables (from server/.env):
 *   - GCP_PROJECT_ID
 *   - BQ_DATASET_ID (default: plans_dataset)
 *   - GCS_BUCKET_NAME (required for --gcs)
 */

import dotenv from 'dotenv';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { writeFileSync, existsSync, mkdirSync } from 'fs';
import { BigQuery } from '@google-cloud/bigquery';
import { Storage } from '@google-cloud/storage';

// Set up environment
const __dirname = dirname(fileURLToPath(import.meta.url));
const serverDir = join(__dirname, '..', 'server');
dotenv.config({ path: join(serverDir, '.env') });

// Import the excelExporter (ESM)
import('../server/services/excelExporter.js').then(async (module) => {
  const { buildExcelWorkbook } = module;

  // Parse arguments
  const args = process.argv.slice(2);
  const useGcs = args.includes('--gcs');
  const outputIndex = args.indexOf('--output');
  const customOutput = outputIndex >= 0 ? args[outputIndex + 1] : null;

  // Config
  const PROJECT_ID = process.env.GCP_PROJECT_ID;
  const DATASET_ID = process.env.BQ_DATASET_ID ?? 'plans_dataset';
  const LOCATION = process.env.BQ_LOCATION ?? 'me-west1';
  const GCS_BUCKET = process.env.GCS_BUCKET_NAME;
  const KEY_FILE = process.env.GCP_KEY_FILE;

  if (!PROJECT_ID) {
    console.error('[export-all-plans] ERROR: GCP_PROJECT_ID not set in .env');
    process.exit(1);
  }

  if (useGcs && !GCS_BUCKET) {
    console.error('[export-all-plans] ERROR: GCS_BUCKET_NAME not set in .env (required for --gcs)');
    process.exit(1);
  }

  console.log(`[export-all-plans] Starting bulk export...`);
  console.log(`  Project: ${PROJECT_ID} | Dataset: ${DATASET_ID}`);
  if (useGcs) {
    console.log(`  Destination: GCS ${GCS_BUCKET}`);
  }

  try {
    // ─── Query BigQuery for all plans with insights ─────────────────────────

    const bq = new BigQuery({
      projectId: PROJECT_ID,
      location: LOCATION,
      ...(KEY_FILE && { keyFilename: KEY_FILE }),
    });

    const fullTableId = `\`${PROJECT_ID}.${DATASET_ID}.plan_insights\``;
    const query = `
      SELECT DISTINCT pl_number
      FROM ${fullTableId}
      WHERE analysis_json IS NOT NULL
      ORDER BY pl_number
    `;

    console.log('[export-all-plans] Querying BigQuery for plans...');
    const [job] = await bq.createQueryJob({
      query,
      location: LOCATION,
    });

    const [rows] = await job.getQueryResults();
    const planNumbers = rows.map((row) => row.pl_number);

    if (planNumbers.length === 0) {
      console.warn('[export-all-plans] No plans with AI insights found');
      process.exit(0);
    }

    console.log(`[export-all-plans] Found ${planNumbers.length} plans with insights`);

    // ─── Build workbook ─────────────────────────────────────────────────────

    console.log(`[export-all-plans] Building workbook with ${planNumbers.length} plans...`);
    const workbook = await buildExcelWorkbook(planNumbers);

    // ─── Output ─────────────────────────────────────────────────────────────

    if (useGcs) {
      // Upload to GCS
      const storage = new Storage({
        projectId: PROJECT_ID,
        ...(KEY_FILE && { keyFilename: KEY_FILE }),
      });

      const bucket = storage.bucket(GCS_BUCKET);
      const fileName = `topotel-all-plans-${new Date().toISOString().split('T')[0]}.xlsx`;
      const file = bucket.file(`exports/${fileName}`);

      console.log(`[export-all-plans] Writing to GCS: gs://${GCS_BUCKET}/exports/${fileName}`);

      const buffer = await workbook.xlsx.writeBuffer();
      await file.save(buffer, {
        metadata: {
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
      });

      console.log(`[export-all-plans] ✓ Export complete: gs://${GCS_BUCKET}/exports/${fileName}`);
    } else {
      // Write to local file
      const timestamp = new Date().toISOString().split('T')[0];
      const outputPath =
        customOutput ||
        join(serverDir, '..', 'exports', `topotel-all-plans-${timestamp}.xlsx`);

      // Ensure output directory exists
      const outputDir = dirname(outputPath);
      if (!existsSync(outputDir)) {
        mkdirSync(outputDir, { recursive: true });
      }

      console.log(`[export-all-plans] Writing to disk: ${outputPath}`);

      const buffer = await workbook.xlsx.writeBuffer();
      writeFileSync(outputPath, buffer);

      console.log(`[export-all-plans] ✓ Export complete: ${outputPath}`);
    }
  } catch (err) {
    console.error('[export-all-plans] ERROR:', err);
    process.exit(1);
  }
});
