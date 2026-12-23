/**
 * export-insights-for-rag.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Exports plan_insights.analysis_json from BigQuery as text files to GCS,
 * groups them by district, and imports both insight .txt files AND raw PDFs
 * (best-effort) into the correct district RAG corpus.
 *
 * Usage:
 *   node server/scripts/export-insights-for-rag.js                 # test subset
 *   node server/scripts/export-insights-for-rag.js --all           # ALL insights
 *   node server/scripts/export-insights-for-rag.js --export-only   # write to GCS, skip RAG import
 *
 * Prerequisites:
 *   - server/.env with GCP_PROJECT_ID, GCP_KEY_FILE, GCS_BUCKET_NAME, BQ_DATASET_ID
 *   - RAG_CORPORA JSON in .env (from setup-rag-corpus.js)
 */

import dotenv from 'dotenv';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { BigQuery } from '@google-cloud/bigquery';
import { Storage } from '@google-cloud/storage';
import { GoogleAuth } from 'google-auth-library';
import { resolveDistrict, parseRagCorpora, DISTRICTS } from '../rag-districts.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, '..', '.env') });

// ─── Config ──────────────────────────────────────────────────────────────────

const PROJECT_ID   = process.env.GCP_PROJECT_ID;
const KEY_FILE     = process.env.GCP_KEY_FILE;
const BUCKET       = process.env.GCS_BUCKET_NAME ?? 'topotel-plans';
const BQ_DATASET   = process.env.BQ_DATASET_ID ?? 'plans_dataset';
const BQ_LOCATION  = process.env.BQ_LOCATION ?? 'me-west1';
const LOCATION     = process.env.RAG_LOCATION ?? process.env.VERTEX_LOCATION ?? 'europe-west4';

const GCS_PREFIX = 'rag-insights';
const BATCH_SIZE = 25;

// Same test subset as before
const TEST_PL_NUMBERS = [
  '102-0055277', '102-0081398', '102-0234153', '102-0396457', '102-0937896',
  '217-1475185',
  '407-0121749', '407-0730606', '407-1238658',
  '413-0117374', '413-0122317', '413-0135707',
  '413-0144402', '413-0159830', '413-0180570',
];

// ─── Auth ────────────────────────────────────────────────────────────────────

let _authClient = null;

async function getToken() {
  if (!_authClient) {
    const auth = new GoogleAuth({
      scopes: 'https://www.googleapis.com/auth/cloud-platform',
      ...(KEY_FILE && { keyFilename: KEY_FILE }),
    });
    _authClient = await auth.getClient();
  }
  const tok = await _authClient.getAccessToken();
  if (!tok.token) throw new Error('Could not obtain GCP access token');
  return tok.token;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ─── Format insights as readable text for RAG ────────────────────────────────

function formatInsightsAsText(plNumber, analysis) {
  const lines = [];
  lines.push(`=== תוכנית ${plNumber} ===\n`);

  const summary = analysis.plan_summary;
  if (summary) {
    if (summary.pl_name) lines.push(`שם התוכנית: ${summary.pl_name}`);
    if (summary.committee) lines.push(`ועדה: ${summary.committee}`);
    if (summary.municipality) lines.push(`רשות: ${summary.municipality}`);
    if (summary.municipality_name) lines.push(`רשות מקומית: ${summary.municipality_name}`);
    if (summary.plan_county_name) lines.push(`מחוז/נפה: ${summary.plan_county_name}`);
    if (summary.total_units) lines.push(`סה"כ יחידות דיור: ${summary.total_units}`);

    if (summary.land_use_before) lines.push(`ייעוד קרקע קיים: ${typeof summary.land_use_before === 'object' ? JSON.stringify(summary.land_use_before) : summary.land_use_before}`);
    if (summary.land_use_after) lines.push(`ייעוד קרקע מוצע: ${typeof summary.land_use_after === 'object' ? JSON.stringify(summary.land_use_after) : summary.land_use_after}`);

    if (summary.plan_purpose) lines.push(`מטרת התוכנית: ${summary.plan_purpose}`);

    if (summary.global_rules?.length) {
      lines.push(`\nכללים גלובליים:`);
      summary.global_rules.forEach(r => lines.push(`  - ${r}`));
    }

    if (summary.footnotes?.length) {
      lines.push(`\nהערות שוליים:`);
      summary.footnotes.forEach(fn => {
        lines.push(`  [${fn.id}] ${fn.text}`);
      });
    }
  }

  const cells = analysis.cells;
  if (cells?.length) {
    lines.push(`\n--- תאי שטח (${cells.length} תאים) ---\n`);
    for (const cell of cells) {
      lines.push(`תא שטח ${cell.cell_id ?? '?'}:`);
      if (cell.designation) lines.push(`  ייעוד: ${cell.designation}`);

      if (cell.permitted_uses) {
        for (const [floorClass, uses] of Object.entries(cell.permitted_uses)) {
          if (Array.isArray(uses) && uses.length) {
            lines.push(`  שימושים מותרים (${floorClass}): ${uses.join(', ')}`);
          }
        }
      }

      if (cell.building_rights_rows?.length) {
        lines.push(`  זכויות בנייה:`);
        for (const row of cell.building_rights_rows) {
          const parts = [];
          if (row.use_type) parts.push(row.use_type);
          if (row.area_sqm) parts.push(`${row.area_sqm} מ"ר`);
          if (row.floors) parts.push(`${row.floors} קומות`);
          if (row.height_m) parts.push(`גובה ${row.height_m} מ'`);
          if (row.far) parts.push(`תכסית ${row.far}`);
          lines.push(`    - ${parts.join(' | ')}`);
        }
      }

      if (cell.construction_rules) {
        const cr = cell.construction_rules;
        if (cr.max_height_m) lines.push(`  גובה מקסימלי: ${cr.max_height_m} מ'`);
        if (cr.max_floors) lines.push(`  קומות מקסימלי: ${cr.max_floors}`);
        if (cr.max_coverage_pct) lines.push(`  אחוז כיסוי: ${cr.max_coverage_pct}%`);
        if (cr.setbacks) {
          const sb = cr.setbacks;
          const parts = Object.entries(sb).map(([k, v]) => `${k}: ${v} מ'`);
          if (parts.length) lines.push(`  קווי בניין: ${parts.join(', ')}`);
        }
      }

      if (cell.is_hotel) lines.push(`  ** מסומן כמלונאות **`);
      if (cell.is_commercial) lines.push(`  ** מסומן כמסחרי **`);

      if (cell.special_conditions?.length) {
        lines.push(`  תנאים מיוחדים:`);
        cell.special_conditions.forEach(c => lines.push(`    - ${c}`));
      }

      if (cell.overlays?.length) {
        lines.push(`  שכבות-על: ${cell.overlays.join(', ')}`);
      }

      lines.push('');
    }
  }

  return lines.join('\n');
}

// ─── Export to GCS ───────────────────────────────────────────────────────────

async function exportInsights(plNumbers) {
  const bqClient = new BigQuery({ projectId: PROJECT_ID, location: BQ_LOCATION, ...(KEY_FILE && { keyFilename: KEY_FILE }) });
  const storage = new Storage({ keyFilename: KEY_FILE, projectId: PROJECT_ID });
  const bucket = storage.bucket(BUCKET);

  const fullTable = `\`${PROJECT_ID}.${BQ_DATASET}.plan_insights\``;

  let whereClause = '';
  let params = {};
  if (plNumbers) {
    whereClause = 'WHERE pl_number IN UNNEST(@pl_numbers)';
    params = { pl_numbers: plNumbers };
  }

  const query = `SELECT pl_number, analysis_json FROM ${fullTable} ${whereClause} ORDER BY pl_number`;
  const [rows] = await bqClient.query({ query, params, location: BQ_LOCATION });

  console.log(`\nFetched ${rows.length} plan insights from BigQuery`);

  // Group by district while exporting
  const byDistrict = {};
  for (const d of DISTRICTS) byDistrict[d] = [];

  let exported = 0;
  for (const row of rows) {
    try {
      const analysis = JSON.parse(row.analysis_json);
      const text = formatInsightsAsText(row.pl_number, analysis);
      const gcsPath = `${GCS_PREFIX}/${row.pl_number}.txt`;
      const file = bucket.file(gcsPath);

      await file.save(text, {
        contentType: 'text/plain; charset=utf-8',
        metadata: { pl_number: row.pl_number, source: 'rag-export' },
      });

      const gcsUri = `gs://${BUCKET}/${gcsPath}`;
      const countyName = analysis.plan_summary?.plan_county_name ?? '';
      const district = resolveDistrict(row.pl_number, countyName);
      byDistrict[district].push({ plNumber: row.pl_number, insightUri: gcsUri });

      exported++;
      if (exported % 50 === 0 || exported === rows.length) {
        process.stdout.write(`\r  Exported ${exported}/${rows.length}`);
      }
    } catch (err) {
      console.error(`\n  Error exporting ${row.pl_number}: ${err.message}`);
    }
  }

  console.log(`\n  Exported ${exported} files to gs://${BUCKET}/${GCS_PREFIX}/`);

  // Print district distribution
  console.log('\n  District distribution:');
  for (const [district, plans] of Object.entries(byDistrict)) {
    if (plans.length) console.log(`    ${district}: ${plans.length} plans`);
  }

  return byDistrict;
}

// ─── RAG Import (batches of 25) ─────────────────────────────────────────────

async function importBatch(corpusName, gcsUris, label) {
  const token = await getToken();
  const url = `https://${LOCATION}-aiplatform.googleapis.com/v1/${corpusName}/ragFiles:import`;
  const body = {
    importRagFilesConfig: {
      gcsSource: { uris: gcsUris },
      ragFileTransformationConfig: {
        ragFileChunkingConfig: {
          fixedLengthChunking: { chunkSize: 1024, chunkOverlap: 200 },
        },
      },
      maxEmbeddingRequestsPerMin: 900,
    },
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    console.error(`    ${label} request failed: ${JSON.stringify(data.error ?? data).slice(0, 200)}`);
    return { imported: 0, failed: gcsUris.length, skipped: 0 };
  }

  const opName = data.name;
  const opUrl = `https://${LOCATION}-aiplatform.googleapis.com/v1/${opName}`;

  for (let j = 0; j < 180; j++) {
    await sleep(10000);
    const freshToken = await getToken();
    const opRes = await fetch(opUrl, { headers: { Authorization: `Bearer ${freshToken}` } });
    const op = await opRes.json();
    if (op.done) {
      if (op.error) {
        console.error(`    ${label} failed: ${JSON.stringify(op.error).slice(0, 200)}`);
        return { imported: 0, failed: gcsUris.length, skipped: 0 };
      }
      const resp = op.response ?? {};
      const imported = parseInt(resp.importedRagFilesCount ?? '0');
      const failed = parseInt(resp.failedRagFilesCount ?? '0');
      const skipped = parseInt(resp.skippedRagFilesCount ?? '0');
      return { imported, failed, skipped };
    }
    const elapsed = (j + 1) * 10;
    if (elapsed % 60 === 0) process.stdout.write(` ${elapsed}s...`);
  }
  console.log(`    ${label} timed out`);
  return { imported: 0, failed: gcsUris.length, skipped: 0 };
}

async function importToDistrict(corpusName, district, plans) {
  console.log(`\n=== Importing into ${district} (${plans.length} plans) ===`);

  // 1. Import insight .txt files (guaranteed)
  const insightUris = plans.map(p => p.insightUri);
  let totalInsightImported = 0, totalInsightFailed = 0;

  for (let i = 0; i < insightUris.length; i += BATCH_SIZE) {
    const batch = insightUris.slice(i, i + BATCH_SIZE);
    const batchNum = Math.floor(i / BATCH_SIZE) + 1;
    const totalBatches = Math.ceil(insightUris.length / BATCH_SIZE);
    process.stdout.write(`  Insights batch ${batchNum}/${totalBatches}...`);
    const result = await importBatch(corpusName, batch, `insights-${batchNum}`);
    totalInsightImported += result.imported;
    totalInsightFailed += result.failed;
    console.log(` ${result.imported} imported, ${result.failed} failed`);
  }

  // 2. Import raw PDFs (best-effort)
  // Resolve PDF URIs from plan numbers using GCS bucket path convention
  const pdfUris = plans.map(p => {
    // PDF path follows: {city}/instructions/{pl_number}.pdf
    // We don't know the city folder from just the plan number, so use wildcard-less GCS URI
    // Actually, we need to find the actual PDF. Use a convention: search bucket or build from known structure.
    // For now, try all known city folders — the RAG import will simply fail for non-existent URIs
    return null; // We'll resolve these from the actual GCS bucket
  }).filter(Boolean);

  // Better approach: list PDFs from GCS and match by plan number
  const storage = new Storage({ keyFilename: KEY_FILE, projectId: PROJECT_ID });
  const [files] = await storage.bucket(BUCKET).getFiles();
  const pdfByPl = {};
  for (const f of files) {
    if (f.name.endsWith('.pdf') && f.name.includes('/instructions/')) {
      const match = f.name.match(/(\d{3}-\d{7})\.pdf$/);
      if (match) pdfByPl[match[1]] = `gs://${BUCKET}/${f.name}`;
    }
  }

  const districtPdfUris = plans
    .map(p => pdfByPl[p.plNumber])
    .filter(Boolean);

  let totalPdfImported = 0, totalPdfFailed = 0;

  if (districtPdfUris.length) {
    console.log(`  Importing ${districtPdfUris.length} PDFs (best-effort)...`);
    for (let i = 0; i < districtPdfUris.length; i += BATCH_SIZE) {
      const batch = districtPdfUris.slice(i, i + BATCH_SIZE);
      const batchNum = Math.floor(i / BATCH_SIZE) + 1;
      const totalBatches = Math.ceil(districtPdfUris.length / BATCH_SIZE);
      process.stdout.write(`  PDFs batch ${batchNum}/${totalBatches}...`);
      const result = await importBatch(corpusName, batch, `pdfs-${batchNum}`);
      totalPdfImported += result.imported;
      totalPdfFailed += result.failed;
      console.log(` ${result.imported} imported, ${result.failed} failed`);
    }
  } else {
    console.log(`  No PDFs found for this district`);
  }

  console.log(`  Summary — insights: ${totalInsightImported}/${insightUris.length} | PDFs: ${totalPdfImported}/${districtPdfUris.length}`);
  return {
    insightImported: totalInsightImported,
    insightFailed: totalInsightFailed,
    pdfImported: totalPdfImported,
    pdfFailed: totalPdfFailed,
  };
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const exportAll  = args.includes('--all');
  const exportOnly = args.includes('--export-only');

  if (!PROJECT_ID) {
    console.error('GCP_PROJECT_ID not set. Check server/.env');
    process.exit(1);
  }

  console.log(`Project:  ${PROJECT_ID}`);
  console.log(`Bucket:   ${BUCKET}`);
  console.log(`Dataset:  ${BQ_DATASET}`);

  // Step 1: Export insights to GCS, grouped by district
  const plNumbers = exportAll ? null : TEST_PL_NUMBERS;
  console.log(exportAll ? '\nExporting ALL insights...' : `\nExporting test subset (${TEST_PL_NUMBERS.length} plans)...`);
  const byDistrict = await exportInsights(plNumbers);

  // Step 2: Import into district corpora
  if (exportOnly) {
    console.log('\n--export-only: skipping RAG import');
  } else {
    const corpora = parseRagCorpora();
    if (!Object.keys(corpora).length) {
      console.log('\nRAG_CORPORA not set in .env — skipping RAG import.');
      console.log('Run setup-rag-corpus.js first, set RAG_CORPORA, then re-run.');
    } else {
      let grandTotal = { insightImported: 0, insightFailed: 0, pdfImported: 0, pdfFailed: 0 };

      for (const [district, plans] of Object.entries(byDistrict)) {
        if (!plans.length) continue;
        const corpusName = corpora[district];
        if (!corpusName) {
          console.log(`\n  WARNING: No corpus configured for district "${district}" — skipping ${plans.length} plans`);
          continue;
        }
        const result = await importToDistrict(corpusName, district, plans);
        grandTotal.insightImported += result.insightImported;
        grandTotal.insightFailed += result.insightFailed;
        grandTotal.pdfImported += result.pdfImported;
        grandTotal.pdfFailed += result.pdfFailed;
      }

      console.log('\n========= GRAND TOTAL =========');
      console.log(`Insights: ${grandTotal.insightImported} imported, ${grandTotal.insightFailed} failed`);
      console.log(`PDFs:     ${grandTotal.pdfImported} imported, ${grandTotal.pdfFailed} failed (best-effort)`);
      console.log('================================');
    }
  }

  console.log('\n=== Done ===\n');
}

main().catch(err => {
  console.error('\nFATAL:', err.message);
  process.exit(1);
});
