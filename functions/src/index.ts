/**
 * index.ts — 2nd Gen Cloud Functions (Storage Triggers)
 * ──────────────────────────────────────────────────────────────────────────────
 * Two independent pipelines triggered when a new PDF is uploaded to GCS:
 *
 * 1. processPlanpdf1     — compact 3-table extraction → plans_metadata, plan_designations, plan_lots
 * 2. processBlobInsights — deep JSON blob extraction  → plan_insights table
 *
 * Pipeline (processPlanpdf1):
 *   1. GCS Upload triggers CloudEvent
 *   2. Gemini extracts compact JSON:
 *        - metadata (incl. district + plan_type) + plan_analysis
 *        - designations_metadata  (verbatim text per unique designation)
 *        - lot_groups             (compact ranges from Table 3.1)
 *   3. expandLots() expands all ranges into individual lot records
 *   4. Three BigQuery tables are updated:
 *        - plans_metadata      (1 row — incl. district + plan_type)
 *        - plan_designations   (N unique designations — verbatim text)
 *        - plan_lots           (M individual lots — slim: lot_id + designation)
 */

import { cloudEvent }                                                    from '@google-cloud/functions-framework';
import { BigQuery }                                                      from '@google-cloud/bigquery';
import { Storage }                                                       from '@google-cloud/storage';
import { extractWithGemini }                                             from './processors/GeminiExtractor.js';
import { extractBlobJson }                                               from './processors/BlobJsonExtractor.js';
import { upsertPlanMetadata, upsertPlanDesignations, upsertPlanLots, checkMetadataExists } from './db/BigQueryUpserter.js';
import { upsertBlobInsights, checkInsightsExist }                        from './db/BlobBigQueryUpserter.js';
import { upsertTourismExport }                                           from './db/TourismExportUpserter.js';
import { buildTourismExportRecords }                                     from './processors/TourismExportBuilder.js';
import { upsertPlanVersion }                                             from './db/PlanVersionsUpserter.js';
import { expandRawLotKey }                                               from './utils/lotRangeExpander.js';
import { enrichPlanLots }                                                from './processors/LotEnricher.js';
import { vectorizePlan }                                                 from './processors/PlanVectorizer.js';
import { fetchArcGisVersions }                                           from './services/ArcGisFetcher.js';
import { importFileToRagCorpus }                                         from './processors/RagImporter.js';
import type {
  PlanMetadataRecord,
  PlanDesignationRecord,
  PlanLotRecord,
  GeminiLotGroup,
  BlobInsightsRecord,
} from './types.js';

// ─── Lot Range Expander ───────────────────────────────────────────────────────

/**
 * Expands Gemini's compact lot_groups into individual PlanLotRecord rows.
 * Delegates range expansion to the shared lotRangeExpander utility.
 */
export function expandLots(
  lotGroups:   GeminiLotGroup[],
  plNumber:    string,
  processedAt: string,
): PlanLotRecord[] {
  const result: PlanLotRecord[] = [];
  for (const group of lotGroups) {
    const lotIds      = expandRawLotKey(group.lot_id ?? '');
    const designation = group.designation ?? '';
    for (const lot_id of lotIds) {
      result.push({ pl_number: plNumber, lot_id, designation, processed_at: processedAt });
    }
  }
  return result;
}

// ─── Shared PDF Guard ─────────────────────────────────────────────────────────

function guardPdf(data: any): { bucket: string; name: string; gcsUri: string } | null {
  const bucket      = data.bucket       as string;
  const name        = data.name         as string;
  const contentType = (data.contentType as string) || '';

  const isPdf          = name.toLowerCase().endsWith('.pdf');
  const isOutput       = name.includes('docai-output/');
  const isInstructions = name.includes('instructions/');
  const isPdfMime      = contentType === 'application/pdf';

  if (!isPdf || isOutput || !isInstructions || !isPdfMime) return null;
  return { bucket, name, gcsUri: `gs://${bucket}/${name}` };
}

function plNumberFromFilename(filename: string): string | null {
  const match = filename.match(/(\d{3}-\d{7})/);
  return match ? match[1] : null;
}

/**
 * True when the GCS object was uploaded by the plans-downloader scraper as
 * part of a staleness-driven refresh. The scraper stamps `source=scraper-refresh`
 * on the object's custom metadata (see plans-downloader-agent/src/download_manager.py).
 *
 * When true, the pipelines must bypass their "already processed" dedup guard
 * and re-run the full extraction — ArcGIS just told us the plan's version
 * bumped, so the PDF content may have changed and our BigQuery rows need
 * to be regenerated end-to-end (metadata, designations, lots, insights,
 * embeddings, and finally the plan_versions stamp that clears the
 * staleness flag).
 */
function isScraperRefresh(data: any): boolean {
  return data?.metadata?.source === 'scraper-refresh';
}

const FORCE_REPROCESS_PDF1 = process.env.FORCE_REPROCESS === 'true';

// ─── Post-pipeline version stamp ──────────────────────────────────────────────

const storageClient = new Storage();

/**
 * After a plan's PDF is processed, record the ArcGIS-reported version integers
 * for this plan — both as custom metadata on the GCS object and as a row in
 * plans_dataset.plan_versions. This is the "stored baseline" that the server
 * diffs live ArcGIS values against on every /api/get-plan to detect staleness.
 *
 * Intentionally non-fatal: if ArcGIS is down or BQ rejects, we log and move on.
 */
async function stampPlanVersion(params: {
  bucket:   string;
  name:     string;
  gcsUri:   string;
  plNumber: string;
}): Promise<void> {
  const { bucket, name, gcsUri, plNumber } = params;

  const versions = await fetchArcGisVersions(plNumber);
  if (!versions) {
    console.warn(`[VersionStamp] no ArcGIS data for ${plNumber} — skipping stamp`);
    return;
  }

  const recordedAt = new Date().toISOString();

  // Stamp GCS object custom metadata. GCS metadata values must be strings.
  try {
    const file = storageClient.bucket(bucket).file(name);
    await file.setMetadata({
      metadata: {
        pl_order_print_version: versions.pl_order_print_version !== null
          ? String(versions.pl_order_print_version) : '',
        pl_tasrit_prn_version:  versions.pl_tasrit_prn_version !== null
          ? String(versions.pl_tasrit_prn_version) : '',
        last_update_date:       versions.last_update_date ?? '',
        mp_id:                  versions.mp_id ?? '',
        version_recorded_at:    recordedAt,
      },
    });
    console.log(
      `[VersionStamp] GCS metadata patched on ${gcsUri} ` +
      `(order=${versions.pl_order_print_version}, tasrit=${versions.pl_tasrit_prn_version})`,
    );
  } catch (err) {
    console.error('[VersionStamp] GCS setMetadata failed (non-fatal):', err);
  }

  // Upsert the plan_versions BQ row.
  try {
    await upsertPlanVersion({
      pl_number:              plNumber,
      pl_order_print_version: versions.pl_order_print_version,
      pl_tasrit_prn_version:  versions.pl_tasrit_prn_version,
      last_update_date:       versions.last_update_date,
      mp_id:                  versions.mp_id,
      pl_url:                 versions.pl_url,
      gcs_instructions_uri:   gcsUri,
      source:                 'upload',
      recorded_at:            recordedAt,
    });
  } catch (err) {
    console.error('[VersionStamp] plan_versions upsert failed (non-fatal):', err);
  }
}

// ─── Pipeline 1: Compact 3-Table Extraction ───────────────────────────────────

cloudEvent('processPlanpdf1', async (event: any) => {
  const guard = guardPdf(event.data);
  if (!guard) {
    console.log(`[Pipeline] Skipping: ${event.data?.name} (${event.data?.contentType})`);
    return;
  }

  const { name, gcsUri } = guard;
  console.log('═══════════════════════════════════════════════');
  console.log(`[Pipeline] TRIGGERED — ${gcsUri}`);
  console.log('═══════════════════════════════════════════════');

  // Hard skip: bulk-scrape uploads set skip_extraction=true on GCS metadata.
  // Must bail before dedup so FORCE_REPROCESS can't override it.
  try {
    const skipFile = storageClient.bucket(guard.bucket).file(guard.name);
    const [skipMeta] = await skipFile.getMetadata();
    if ((skipMeta as any)?.metadata?.skip_extraction === 'true') {
      console.log(`[Pipeline] SKIP — skip_extraction=true on ${name} (bulk scrape)`);
      console.log('═══════════════════════════════════════════════');
      return;
    }
  } catch (metaErr) {
    console.warn(`[Pipeline] Could not read object metadata for ${name} — proceeding with extraction`, metaErr);
  }

  // Dedup: skip if already processed.
  // Bypassed when:
  //   - FORCE_REPROCESS env flag is set (manual full-reprocess), or
  //   - The object was uploaded by the scraper as a staleness refresh
  //     (we *want* to re-run extraction so BigQuery reflects the new PDF
  //     and plan_versions gets stamped with the fresh version numbers).
  const scraperRefresh = isScraperRefresh(event.data);
  if (!FORCE_REPROCESS_PDF1 && !scraperRefresh) {
    const plNumberGuess = plNumberFromFilename(name);
    if (plNumberGuess) {
      const exists = await checkMetadataExists(plNumberGuess);
      if (exists) {
        console.log(`[Pipeline] SKIP — ${plNumberGuess} already in plans_metadata`);
        console.log('═══════════════════════════════════════════════');
        return;
      }
    }
  } else if (scraperRefresh) {
    console.log(`[Pipeline] REFRESH — scraper-driven re-upload, forcing full re-extraction for ${name}`);
  }

  try {
    // Step 1: Gemini compact extraction
    const geminiOutput = await extractWithGemini(gcsUri);

    // Step 2: Validate / fallback pl_number
    let plNumber = geminiOutput.metadata.pl_number;
    if (!plNumber || !/^\d{3}-\d{7}$/.test(plNumber)) {
      const fallback = plNumberFromFilename(name);
      if (fallback) {
        plNumber = fallback;
        console.log(`[Pipeline] Assigned pl_number from filename: ${plNumber}`);
      } else {
        throw new Error(`[Pipeline] UNKNOWN plan number for ${name}. Aborting.`);
      }
    }

    const processedAt = new Date().toISOString();

    // Step 3: Build BigQuery records
    const metadataRecord: PlanMetadataRecord = {
      pl_number:       plNumber,
      pl_name:         geminiOutput.metadata.pl_name,
      district:        geminiOutput.metadata.district,
      plan_type:       geminiOutput.metadata.plan_type,
      area_dunam:      geminiOutput.metadata.area_dunam,
      coordinates_x:   geminiOutput.metadata.coordinates.x,
      coordinates_y:   geminiOutput.metadata.coordinates.y,
      vision_summary:  geminiOutput.plan_analysis.vision_summary,
      main_provisions: geminiOutput.plan_analysis.main_provisions,
      source_gcs_uri:  gcsUri,
      processed_at:    processedAt,
    };

    const designationRecords: PlanDesignationRecord[] =
      geminiOutput.designations_metadata.map((d) => ({
        pl_number:      plNumber,
        designation:    d.designation,
        permitted_uses: d.permitted_uses,
        instructions:   d.instructions,
        processed_at:   processedAt,
      }));

    // Step 4: Expand compact lot ranges → individual lot rows
    const lotRecords: PlanLotRecord[] = expandLots(
      geminiOutput.lot_groups,
      plNumber,
      processedAt,
    );

    console.log(
      `[Pipeline] Expanding lots: ${geminiOutput.lot_groups.length} groups → ${lotRecords.length} individual lots`,
    );

    // Step 5: Write to BigQuery
    await upsertPlanMetadata(metadataRecord);
    await upsertPlanDesignations(designationRecords);
    await upsertPlanLots(lotRecords);

    console.log(
      `[Pipeline] ✅ SUCCESS — ${plNumber}` +
      ` | district: ${metadataRecord.district}` +
      ` | plan_type: ${metadataRecord.plan_type}` +
      ` | ${designationRecords.length} designations` +
      ` | ${lotRecords.length} lots written`,
    );
    console.log('═══════════════════════════════════════════════');

    // Step 6: Enrich plan_lots.specific_use via second Gemini pass (non-fatal)
    try {
      await enrichPlanLots(plNumber);
    } catch (enrichErr) {
      console.error(`[Pipeline] ⚠️ enrichPlanLots failed (non-fatal): ${enrichErr instanceof Error ? enrichErr.message : enrichErr}`);
    }

    // Step 7: Generate vector embeddings for designations and lots (non-fatal)
    try {
      await vectorizePlan(plNumber);
    } catch (vectorErr) {
      console.error(`[Pipeline] ⚠️ vectorizePlan failed (non-fatal): ${vectorErr instanceof Error ? vectorErr.message : vectorErr}`);
    }

    // Step 8: Stamp ArcGIS version fields (GCS metadata + plan_versions) (non-fatal)
    try {
      await stampPlanVersion({ bucket: guard.bucket, name: guard.name, gcsUri, plNumber });
    } catch (stampErr) {
      console.error(`[Pipeline] ⚠️ stampPlanVersion failed (non-fatal): ${stampErr instanceof Error ? stampErr.message : stampErr}`);
    }

    // Step 9: Import PDF + insight into RAG corpus for AI assistant retrieval (non-fatal)
    try {
      await importFileToRagCorpus(gcsUri, plNumber);
    } catch (ragErr) {
      console.error(`[Pipeline] ⚠️ importFileToRagCorpus failed (non-fatal): ${ragErr instanceof Error ? ragErr.message : ragErr}`);
    }

  } catch (err) {
    console.error('❌ [Pipeline] FATAL ERROR:', err);
    throw err;
  }
});

// ─── Pipeline 2: Deep JSON Blob Extraction ──────────────────────────────────

const FORCE_REPROCESS = process.env.FORCE_REPROCESS === 'true';

cloudEvent('processBlobInsights', async (event: any) => {
  const guard = guardPdf(event.data);
  if (!guard) {
    console.log(`[BlobPipeline] Skipping non-PDF: ${event.data?.name}`);
    return;
  }

  const { name, gcsUri } = guard;
  console.log('═══════════════════════════════════════════════');
  console.log(`[BlobPipeline] TRIGGERED — ${gcsUri}`);
  console.log('═══════════════════════════════════════════════');

  // Hard skip: bulk-scrape uploads set skip_extraction=true on GCS metadata.
  // Must bail before dedup so FORCE_REPROCESS can't override it.
  try {
    const skipFile = storageClient.bucket(guard.bucket).file(guard.name);
    const [skipMeta] = await skipFile.getMetadata();
    if ((skipMeta as any)?.metadata?.skip_extraction === 'true') {
      console.log(`[BlobPipeline] SKIP — skip_extraction=true on ${name} (bulk scrape)`);
      console.log('═══════════════════════════════════════════════');
      return;
    }
  } catch (metaErr) {
    console.warn(`[BlobPipeline] Could not read object metadata for ${name} — proceeding with extraction`, metaErr);
  }

  try {
    // Dedup: skip if already processed. Same bypass rules as Pipeline 1 —
    // scraper-driven refreshes must re-run so plan_insights reflects the
    // new PDF content.
    const scraperRefresh = isScraperRefresh(event.data);
    if (!FORCE_REPROCESS && !scraperRefresh) {
      const plNumberGuess = plNumberFromFilename(name);
      if (plNumberGuess) {
        const exists = await checkInsightsExist(plNumberGuess);
        if (exists) {
          console.log(`[BlobPipeline] SKIP — ${plNumberGuess} already in plan_insights`);
          return;
        }
      }
    } else if (scraperRefresh) {
      console.log(`[BlobPipeline] REFRESH — scraper-driven re-upload, forcing re-extraction for ${name}`);
    }

    const blobOutput = await extractBlobJson(gcsUri);

    let plNumber = blobOutput.plan_summary.pl_number;
    if (!plNumber || !/^\d{3}-\d{7}$/.test(plNumber)) {
      const fallback = plNumberFromFilename(name);
      if (fallback) {
        plNumber = fallback;
        blobOutput.plan_summary.pl_number = plNumber;
        console.log(`[BlobPipeline] Assigned pl_number from filename: ${plNumber}`);
      } else {
        throw new Error(`[BlobPipeline] UNKNOWN plan number for ${name}. Aborting.`);
      }
    }

    const processedAt = new Date().toISOString();

    const record: BlobInsightsRecord = {
      pl_number:      plNumber,
      analysis_json:  JSON.stringify(blobOutput),
      source_gcs_uri: gcsUri,
      processed_at:   processedAt,
    };

    await upsertBlobInsights(record);

    // Step: populate plan_tourism_export with flat pre-computed rows.
    // Coordinates come from plans_metadata (written by Pipeline 1).
    try {
      let fetchedX = 0;
      let fetchedY = 0;

      const PROJECT  = process.env.GCP_PROJECT_ID!;
      const LOC      = process.env.BQ_LOCATION ?? 'me-west1';
      const DS       = process.env.BQ_DATASET_ID ?? 'plans_dataset';
      const KF       = process.env.GOOGLE_APPLICATION_CREDENTIALS;

      const bq = new BigQuery({ projectId: PROJECT, location: LOC, ...(KF && { keyFilename: KF }) });
      try {
        const [coordJob] = await bq.createQueryJob({
          query:    `SELECT coordinates_x, coordinates_y FROM \`${PROJECT}.${DS}.plans_metadata\` WHERE pl_number = @pl LIMIT 1`,
          params:   { pl: plNumber },
          location: LOC,
        });
        const [coordRows] = await coordJob.getQueryResults();
        fetchedX = coordRows[0]?.coordinates_x ?? 0;
        fetchedY = coordRows[0]?.coordinates_y ?? 0;
      } catch { /* plans_metadata may not have this plan yet */ }

      const tourismRows = buildTourismExportRecords(
        blobOutput, fetchedX, fetchedY, '', '', processedAt,
      );
      await upsertTourismExport(tourismRows);
      console.log(`[BlobPipeline] plan_tourism_export — ${tourismRows.length} rows written for ${plNumber}`);
    } catch (tourismErr) {
      console.error(
        `[BlobPipeline] ⚠️ plan_tourism_export failed (non-fatal): ` +
        `${tourismErr instanceof Error ? tourismErr.message : tourismErr}`,
      );
    }

    console.log(
      `[BlobPipeline] SUCCESS — ${plNumber} | ` +
      `${blobOutput.cells.length} cells | ${blobOutput.plan_summary.total_units} units`,
    );

    // Import insight + PDF into RAG corpus (non-fatal)
    try {
      await importFileToRagCorpus(gcsUri, plNumber);
    } catch (ragErr) {
      console.error(`[BlobPipeline] ⚠️ importFileToRagCorpus failed (non-fatal): ${ragErr instanceof Error ? ragErr.message : ragErr}`);
    }

    console.log('═══════════════════════════════════════════════');
  } catch (err) {
    console.error('❌ [BlobPipeline] FATAL ERROR:', err);
    throw err;
  }
});

