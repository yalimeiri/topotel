/**
 * LotEnricher.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Enriches plan_lots.specific_use by reading permitted_uses from
 * plan_designations, asking Gemini to identify per-lot specific uses,
 * and batch-updating plan_lots in BigQuery.
 *
 * Pipeline:
 *   1. Query plan_designations WHERE pl_number = X AND permitted_uses != NULL
 *   2. For each designation → call Gemini (text-only prompt)
 *      Gemini returns:  { "101-105": ["מוסד לימודי דתי"], "200": ["מסחר"] }
 *   3. Expand lot ranges → flat Map<lot_id, string[]>
 *   4. Single batch MERGE into plan_lots (specific_use column)
 *
 * ⚠️ BigQuery schema note — run once if plan_lots already exists:
 *   ALTER TABLE `<project>.plans_dataset.plan_lots`
 *   ADD COLUMN IF NOT EXISTS specific_use ARRAY<STRING>;
 */

import { VertexAI } from '@google-cloud/vertexai';
import { BigQuery }  from '@google-cloud/bigquery';
import { expandRawLotKey } from '../utils/lotRangeExpander.js';

// ─── Config ──────────────────────────────────────────────────────────────────

const PROJECT_ID  = process.env.GCP_PROJECT_ID!;
const VERTEX_LOC  = process.env.VERTEX_LOCATION ?? 'us-central1';
const MODEL       = process.env.GEMINI_MODEL    ?? 'gemini-2.5-flash';
const DATASET_ID  = process.env.BQ_DATASET_ID   ?? 'plans_dataset';
const BQ_LOC      = process.env.BQ_LOCATION     ?? 'me-west1';

const LOTS_TABLE  = 'plan_lots';
const DESIG_TABLE = 'plan_designations';

// ─── Gemini Prompt ────────────────────────────────────────────────────────────

function buildEnrichmentPrompt(designation: string, permittedUsesText: string): string {
  return `You are analyzing a planning document section for the land designation: "${designation}".

Permitted uses text:
"""
${permittedUsesText}
"""

Analyze this text and identify if specific uses are assigned to individual lot IDs or ranges.

Output Requirements:
- Return a JSON object ONLY. No markdown, no explanation, no surrounding text.
- Keys: lot IDs or ranges exactly as they appear in the text (e.g., "101-105", "200", "301-310, 401").
- Values: an ARRAY of concise, exact phrases extracted VERBATIM from the text.
  Example phrases: "מוסד לימודי דתי", "מסחר קמעונאי", "בית מלון".
- Do NOT categorize, summarize, or paraphrase.
- Ignore technical/service uses: parking lots, trash rooms, infrastructure facilities, shelters.
- If no specific lot-level breakdown exists in this text, return an empty object: {}

Example valid output:
{
  "101-105": ["מוסד לימודי דתי", "מסחר קמעונאי"],
  "200": ["מגורים"],
  "301-310, 401": ["תעסוקה", "בית מלון"]
}`;
}

// ─── Gemini Call ──────────────────────────────────────────────────────────────

async function callGeminiForDesignation(
  designation:    string,
  permittedUses:  string,
): Promise<Record<string, string[]>> {
  const vertex = new VertexAI({ project: PROJECT_ID, location: VERTEX_LOC });
  const model  = vertex.getGenerativeModel({ model: MODEL });

  let rawText = '';
  try {
    const response = await model.generateContent({
      contents: [{ role: 'user', parts: [{ text: buildEnrichmentPrompt(designation, permittedUses) }] }],
      generationConfig: {
        temperature:      0.1,
        responseMimeType: 'application/json',
        maxOutputTokens:  4096,
      },
    });
    rawText = response.response.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  } catch (err) {
    throw new Error(
      `[LotEnricher] Gemini call failed for "${designation}": ` +
      `${err instanceof Error ? err.message : String(err)}`,
    );
  }

  rawText = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();

  if (!rawText || rawText === '{}') return {};

  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const result: Record<string, string[]> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (Array.isArray(val)) {
        result[key] = (val as unknown[]).map(String).filter(Boolean);
      } else if (typeof val === 'string' && val) {
        result[key] = [val];
      }
    }
    return result;
  } catch (_) {
    console.warn(
      `[LotEnricher] JSON parse failed for "${designation}" — skipping.\n` +
      `Raw: ${rawText.slice(0, 500)}`,
    );
    return {};
  }
}

// ─── Main Function ────────────────────────────────────────────────────────────

/**
 * Enriches plan_lots with lot-specific use phrases for a given plan.
 *
 * This is a standalone background function — call it after the main pipeline
 * has already populated plan_designations with permitted_uses text.
 *
 * Call example:
 *   await enrichPlanLots('217-1475185');
 */
export async function enrichPlanLots(plNumber: string): Promise<void> {
  const bq = new BigQuery({ projectId: PROJECT_ID, location: BQ_LOC });

  const fullLotsTable  = `\`${PROJECT_ID}.${DATASET_ID}.${LOTS_TABLE}\``;
  const fullDesigTable = `\`${PROJECT_ID}.${DATASET_ID}.${DESIG_TABLE}\``;

  console.log(`[LotEnricher] ═══ Starting enrichment for ${plNumber} ═══`);

  // ── Step 1: fetch designations that have permitted_uses ─────────────────────
  const [rows] = await bq.query({
    query: `
      SELECT designation, permitted_uses
      FROM   ${fullDesigTable}
      WHERE  pl_number = @pl_number
        AND  permitted_uses IS NOT NULL
        AND  TRIM(permitted_uses) != ''
    `,
    params:   { pl_number: plNumber },
    location: BQ_LOC,
  });

  if (!rows || rows.length === 0) {
    console.log(`[LotEnricher] No designations with permitted_uses — nothing to enrich.`);
    return;
  }
  console.log(`[LotEnricher] Found ${rows.length} designation(s) to process.`);

  // ── Step 2: call Gemini per designation, build flat lot_id → uses map ───────
  const lotUseMap = new Map<string, string[]>();

  for (const row of rows) {
    const designation  = String(row.designation    ?? '');
    const permittedUses = String(row.permitted_uses ?? '');

    console.log(`[LotEnricher] Processing: "${designation}" (${permittedUses.length} chars)`);

    let geminiResult: Record<string, string[]>;
    try {
      geminiResult = await callGeminiForDesignation(designation, permittedUses);
    } catch (err) {
      console.error(`[LotEnricher] ⚠️ Gemini error for "${designation}" — skipping.`, err);
      continue;
    }

    const keyCount = Object.keys(geminiResult).length;
    console.log(`[LotEnricher] "${designation}" → ${keyCount} lot key(s) with specific uses`);

    // Expand ranges and merge into the flat map
    for (const [rawKey, uses] of Object.entries(geminiResult)) {
      const expandedIds = expandRawLotKey(rawKey);
      for (const lotId of expandedIds) {
        const existing = lotUseMap.get(lotId) ?? [];
        // Deduplicate in case multiple designations target the same lot
        lotUseMap.set(lotId, Array.from(new Set([...existing, ...uses])));
      }
    }
  }

  if (lotUseMap.size === 0) {
    console.log(`[LotEnricher] No lot-level specific uses found — nothing to write.`);
    return;
  }

  console.log(`[LotEnricher] Updating ${lotUseMap.size} lot(s) with specific_use data.`);

  // ── Step 3: single batch MERGE into plan_lots ────────────────────────────────
  //
  // Strategy: pass specific_use as a JSON string (specific_use_json) inside the
  // UNNEST STRUCT, then convert back to ARRAY<STRING> via JSON_VALUE_ARRAY().
  // This avoids the BigQuery client limitation of nested arrays inside structs
  // in parameterized UNNEST queries.

  const updates = Array.from(lotUseMap.entries()).map(([lot_id, specific_use]) => ({
    pl_number:         plNumber,
    lot_id,
    specific_use_json: JSON.stringify(specific_use),
  }));

  const mergeQuery = `
    MERGE ${fullLotsTable} AS T
    USING (SELECT * FROM UNNEST(@updates)) AS S
    ON T.pl_number = S.pl_number AND T.lot_id = S.lot_id
    WHEN MATCHED THEN
      UPDATE SET specific_use = JSON_VALUE_ARRAY(S.specific_use_json)
  `;

  const [job] = await bq.createQueryJob({
    query:    mergeQuery,
    params:   { updates },
    location: BQ_LOC,
  });

  console.log(`[LotEnricher] MERGE job: ${job.id}`);
  await job.getQueryResults();

  console.log(
    `[LotEnricher] ✅ Enrichment complete — ${plNumber}` +
    ` | ${lotUseMap.size} lots enriched`,
  );
  console.log('[LotEnricher] ═══════════════════════════════════════');
}
