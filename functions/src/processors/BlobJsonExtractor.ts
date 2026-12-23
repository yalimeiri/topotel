/**
 * BlobJsonExtractor.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Deep plan extraction via Gemini 2.5 Flash — multi-pass approach.
 *
 * Pass 1 + dual cell inventory  (all three run in parallel):
 *   - Pass 1: full plan_summary (metadata, land use, rules, footnotes, cell map)
 *   - Inventory A + B: two independent passes extracting ONLY the Table 3.1
 *     cell list; their results are unioned to maximise coverage.
 *
 * Pass 2 — chunked cell extraction:
 *   - Small plans (< 80 cells): attempt full extraction; fall back to chunks
 *     if truncated.
 *   - Large plans (≥ 80 cells): go straight to N parallel chunks of
 *     MAX_CELLS_PER_CHUNK cells each, anchored by exact cell numbers from the
 *     inventory.  Each chunk that still hits MAX_TOKENS is recursively halved.
 *
 * Backfill: any cell present in the inventory but absent from Pass 2 gets a
 * stub CellProfile (designation only, all numbers zero, is_pdf_stub = true).
 */

import { VertexAI, FinishReason, type GenerationConfig } from '@google-cloud/vertexai';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import type { PlanExtractionOutput, PlanSummary, CellProfile } from '../extraction-output-schema.js';
import {
  pass1RootResponseSchema,
  pass2RootResponseSchema,
  cellInventoryResponseSchema,
} from '../vertex-response-schemas.js';

// ─── Config ──────────────────────────────────────────────────────────────────

const PROJECT_ID = process.env.GCP_PROJECT_ID!;
const LOCATION   = process.env.VERTEX_LOCATION ?? 'us-central1';
const MODEL      = process.env.GEMINI_MODEL    ?? 'gemini-2.5-flash';
const KEY_FILE   = process.env.GOOGLE_APPLICATION_CREDENTIALS;

if (KEY_FILE) process.env.GOOGLE_APPLICATION_CREDENTIALS = KEY_FILE;

// ─── Load extraction instructions ────────────────────────────────────────────

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);

const EXTRACTION_INSTRUCTIONS = readFileSync(
  join(__dirname, '..', 'plan-extraction-instructions.md'),
  'utf-8',
);

// ─── Prompts (schema enforced via API `responseSchema`; keep instructions only) ─

const PASS1_PROMPT = `${EXTRACTION_INSTRUCTIONS}

---

## Your Task — Pass 1: Plan Summary

Extract ONLY the plan-level summary (NOT the individual cells).
Return JSON with a single key "plan_summary" matching the API response schema.

Rules:
1. pl_number must be in ArcGIS format: 3 digits, dash, 7 digits (e.g. 217-1475185).
2. Keep ALL Hebrew text exactly as-is (UTF-8). Do NOT transliterate.
3. Use 0 for numeric fields that cannot be found. Use "" for string fields that cannot be found.
4. Use [] for array fields that cannot be found.
5. For completion_cells: use an array of { "key": "<completion cell id string>", "parent_cell_number": <number> }. Use [] if none.
6. Extract ALL footnotes from Section 5.
7. Extract the COMPLETE cell-designation mapping from Table 3.1 into cell_designation_map.
   Expand ALL ranges into individual entries: e.g. "251-257" becomes 7 separate entries (251, 252, 253, 254, 255, 256, 257).
   Include EVERY cell from the table — residential, commercial, public buildings, AND non-buildable designations (paths, roads, parks, forests, open spaces).
   Each entry: { "cell_number": <number>, "designation": "<designation name>" }.`;

const PASS2_PROMPT = `${EXTRACTION_INSTRUCTIONS}

---

## Your Task — Pass 2: Cell Profiles

Extract ONLY the per-cell / per-lot profiles from Section 5.
Return JSON with a single key "cells" — an array of cell objects.

For each cell, cross-reference:
- Section 3 → land use designation and Mavat code
- Section 4 → building rights table
- Section 5 → permitted uses, conditions, overlays
- Footnotes → special constraints, hotel requirements, unit sizes

Rules:
1. Extract ALL cells from Section 5, not just a sample.
2. Keep ALL Hebrew text exactly as-is (UTF-8). Do NOT transliterate.
3. Use 0 for numeric fields that cannot be found. Use "" for string fields that cannot be found.
4. Use [] for array fields that cannot be found.`;

const PASS2_FIRST_HALF_PROMPT = `${EXTRACTION_INSTRUCTIONS}

---

## Your Task — Pass 2a: Cell Profiles (first half)

Extract per-cell profiles from Section 5 for **only the first half** of the cells **as they appear in order in Section 5** (by table / row order in the PDF). If the number of cells is odd, include the middle cell in this half.

Return JSON with a single key "cells" — an array of those cell objects only. Same field rules as a full extraction.`;

const PASS2_SECOND_HALF_PROMPT = `${EXTRACTION_INSTRUCTIONS}

---

## Your Task — Pass 2b: Cell Profiles (second half)

Extract per-cell profiles from Section 5 for **only the second half** of the cells **as they appear in order in Section 5** (by table / row order in the PDF). Do not repeat cells from the first half.

Return JSON with a single key "cells" — an array of those cell objects only. Same field rules as a full extraction.`;

/**
 * Cell inventory micro-pass prompt.
 * Single job: extract the complete list of cell numbers + designations from Table 3.1.
 * No building rights, no rules — just the mapping table.
 */
const CELL_INVENTORY_PROMPT = `${EXTRACTION_INSTRUCTIONS}

---

## Your Task — Cell Inventory (Table 3.1 only)

Extract ONLY the complete cell number → designation mapping from Table 3.1 (the land cell designation table).

Rules:
1. Return JSON with a single key "cells" — an array of { "cell_number": <number>, "designation": "<string>" }.
2. Expand ALL ranges into individual entries: "251-257" → 7 entries (251, 252, 253, 254, 255, 256, 257).
3. Include EVERY row from Table 3.1 — residential, commercial, public buildings, paths, parks, open spaces — all of them.
4. Do NOT include building rights, permitted uses, or any other data. Only cell_number and designation.
5. Keep Hebrew text exactly as-is.`;

function buildPass2RangePrompt(cellNumbers: number[]): string {
  const list = cellNumbers.join(', ');
  return `${EXTRACTION_INSTRUCTIONS}

---

## Your Task — Pass 2 (targeted cell range)

Extract per-cell profiles from Section 5 for **ONLY** the following cell numbers:
${list}

Find each of these cells in Section 5, cross-reference Sections 3 and 4 as needed, and return their full profiles.
Return JSON with a single key "cells" — an array of those cell objects only. Same field rules as a full extraction.
If a cell number from the list cannot be found in Section 5, skip it (do not include it in the output).`;
}

function baseGenerationConfig(responseSchema: GenerationConfig['responseSchema']): GenerationConfig {
  return {
    temperature: 0,
    topP: 0.95,
    maxOutputTokens: 65536,
    responseMimeType: 'application/json',
    responseSchema,
  };
}

// ─── Main extraction ─────────────────────────────────────────────────────────

export async function extractBlobJson(gcsUri: string): Promise<PlanExtractionOutput> {
  const vertex = new VertexAI({ project: PROJECT_ID, location: LOCATION });
  const model  = vertex.getGenerativeModel({ model: MODEL });

  const pdfPart = {
    fileData: { mimeType: 'application/pdf' as const, fileUri: gcsUri },
  };

  const pass1Config     = baseGenerationConfig(pass1RootResponseSchema);
  const inventoryConfig = baseGenerationConfig(cellInventoryResponseSchema);

  // ── Pass 1 + dual cell inventory (all three in parallel) ─────────────────
  console.log('[BlobJson] Pass 1 + 2× Cell Inventory — running in parallel for:', gcsUri);

  const [pass1Response, invResponseA, invResponseB] = await Promise.all([
    model.generateContent({
      contents: [{ role: 'user', parts: [pdfPart, { text: PASS1_PROMPT }] }],
      generationConfig: pass1Config,
    }),
    model.generateContent({
      contents: [{ role: 'user', parts: [pdfPart, { text: CELL_INVENTORY_PROMPT }] }],
      generationConfig: inventoryConfig,
    }),
    model.generateContent({
      contents: [{ role: 'user', parts: [pdfPart, { text: CELL_INVENTORY_PROMPT }] }],
      generationConfig: inventoryConfig,
    }),
  ]);

  const pass1Candidate = pass1Response.response.candidates?.[0];
  console.log(`[BlobJson] Pass 1 finish reason: ${pass1Candidate?.finishReason}`);
  const pass1Raw = pass1Candidate?.content?.parts?.[0]?.text ?? '';
  const { data: pass1Json } = await extractAndParse(model, pass1Raw, 'Pass 1');

  if (!pass1Json.plan_summary) {
    throw new Error('[BlobJson] Pass 1 did not return plan_summary');
  }

  // Build cell map: start from Pass 1's embedded map, then union both inventory
  // passes on top.  Taking the union of two independent runs compensates for
  // Gemini's non-deterministic attention on large Table 3.1 tables.
  let cellMap: { cell_number: number; designation: string }[] =
    pass1Json.plan_summary.cell_designation_map ?? [];

  for (const [label, invResponse] of [['A', invResponseA], ['B', invResponseB]] as const) {
    const invCandidate = invResponse.response.candidates?.[0];
    console.log(`[BlobJson] Cell inventory ${label} finish reason: ${invCandidate?.finishReason}`);
    const invRaw = invCandidate?.content?.parts?.[0]?.text ?? '';
    try {
      const { data: invJson } = await extractAndParse(model, invRaw, `Cell inventory ${label}`);
      const invCells: { cell_number: number; designation: string }[] = invJson.cells ?? [];
      cellMap = unionCellMaps(cellMap, invCells);
      console.log(`[BlobJson] Cell inventory ${label}: ${invCells.length} cells → union now ${cellMap.length}`);
    } catch (err) {
      console.warn(`[BlobJson] Cell inventory ${label} parse failed (non-fatal):`, err);
    }
  }

  pass1Json.plan_summary.cell_designation_map = cellMap;
  console.log(`[BlobJson] Final cell map: ${cellMap.length} cells`);

  // ── Pass 2: cells ─────────────────────────────────────────────────────────
  const pass2Config = baseGenerationConfig(pass2RootResponseSchema);

  // ── Pass 2: cells ─────────────────────────────────────────────────────────
  // MAX_CELLS_PER_CHUNK: each cell profile is ~1.5K chars; 40 cells ≈ 60K chars,
  // safely under the 65K output token limit.
  const MAX_CELLS_PER_CHUNK = 40;
  const LARGE_PLAN_THRESHOLD = MAX_CELLS_PER_CHUNK * 2; // skip full attempt when > 80 cells

  let cells: CellProfile[];

  if (cellMap.length >= LARGE_PLAN_THRESHOLD) {
    // Large plan: go straight to chunked extraction — a full attempt would always
    // hit MAX_TOKENS and waste several minutes before the split.
    console.log(
      `[BlobJson] Large plan (${cellMap.length} cells) — chunked extraction, ${MAX_CELLS_PER_CHUNK} cells/chunk`,
    );
    cells = await runChunkedPass2(model, pdfPart, cellMap, pass2Config, MAX_CELLS_PER_CHUNK);
  } else {
    // Small plan: try full extraction first, fall back to chunks if truncated.
    console.log('[BlobJson] Pass 2 — full extraction attempt for:', gcsUri);
    const pass2Attempt = await runPass2Cells(model, pdfPart, PASS2_PROMPT, pass2Config);

    if (
      pass2Attempt.finishReason === FinishReason.MAX_TOKENS
      || pass2Attempt.usedRepair
    ) {
      if (cellMap.length > 0) {
        console.warn(
          `[BlobJson] Pass 2 truncated — falling back to chunked extraction`,
        );
        cells = await runChunkedPass2(model, pdfPart, cellMap, pass2Config, MAX_CELLS_PER_CHUNK);
      } else {
        // No cell inventory available — fall back to original vague halves
        console.warn(
          '[BlobJson] Pass 2 truncated, no cell inventory — retrying as first/second half of Section 5',
        );
        const [first, second] = await Promise.all([
          runPass2Cells(model, pdfPart, PASS2_FIRST_HALF_PROMPT, pass2Config),
          runPass2Cells(model, pdfPart, PASS2_SECOND_HALF_PROMPT, pass2Config),
        ]);
        cells = mergeCellArrays(first.cells, second.cells);
        console.log(
          `[BlobJson] Pass 2 vague-split — ${first.cells.length} + ${second.cells.length} → ${cells.length} unique cells`,
        );
      }
    } else {
      cells = pass2Attempt.cells;
    }
  }

  cells = backfillMissingCells(cells, cellMap);

  const output: PlanExtractionOutput = {
    plan_summary: pass1Json.plan_summary,
    cells,
  };

  validateOutput(output);

  console.log(
    `[BlobJson] Extracted plan ${output.plan_summary.pl_number} — ` +
    `${output.cells.length} cells, ${output.plan_summary.total_units} units`,
  );

  return output;
}

async function runPass2Cells(
  model: GeminiModel,
  pdfPart: { fileData: { mimeType: 'application/pdf'; fileUri: string } },
  prompt: string,
  generationConfig: GenerationConfig,
): Promise<{ cells: CellProfile[]; finishReason?: FinishReason; usedRepair: boolean }> {
  const pass2Response = await model.generateContent({
    contents: [{ role: 'user', parts: [pdfPart, { text: prompt }] }],
    generationConfig,
  });

  const candidate = pass2Response.response.candidates?.[0];
  console.log(`[BlobJson] Pass 2 finish reason: ${candidate?.finishReason}`);
  const raw = candidate?.content?.parts?.[0]?.text ?? '';
  const { data: json, usedRepair } = await extractAndParse(model, raw, 'Pass 2');

  if (!Array.isArray(json.cells)) {
    throw new Error('[BlobJson] Pass 2 did not return cells array');
  }

  return {
    cells: json.cells as CellProfile[],
    finishReason: candidate?.finishReason,
    usedRepair,
  };
}

/**
 * Splits the cell list into chunks of `chunkSize` and runs them in batches of
 * MAX_CONCURRENT_CHUNKS to avoid Vertex AI 429 rate limits.
 * Any chunk that still hits MAX_TOKENS is recursively halved (down to MIN_CHUNK_SIZE = 10).
 */
const MIN_CHUNK_SIZE    = 10;
const MAX_CONCURRENT_CHUNKS = 4; // safe ceiling for concurrent Gemini requests

async function runChunkedPass2(
  model: GeminiModel,
  pdfPart: { fileData: { mimeType: 'application/pdf'; fileUri: string } },
  cellMap: { cell_number: number; designation: string }[],
  config: GenerationConfig,
  chunkSize: number,
): Promise<CellProfile[]> {
  const sorted = [...cellMap].sort((a, b) => a.cell_number - b.cell_number);
  const chunks: number[][] = [];
  for (let i = 0; i < sorted.length; i += chunkSize) {
    chunks.push(sorted.slice(i, i + chunkSize).map((e) => e.cell_number));
  }

  console.log(
    `[BlobJson] Running ${chunks.length} chunks (${chunkSize} cells each, max ${MAX_CONCURRENT_CHUNKS} concurrent)`,
  );

  // Process chunks in batches to stay under rate limits.
  const allResults: CellProfile[][] = [];
  for (let i = 0; i < chunks.length; i += MAX_CONCURRENT_CHUNKS) {
    const batch = chunks.slice(i, i + MAX_CONCURRENT_CHUNKS);
    const batchResults = await Promise.all(
      batch.map((nums) => runChunkWithRetry(model, pdfPart, nums, config, chunkSize)),
    );
    allResults.push(...batchResults);
    if (i + MAX_CONCURRENT_CHUNKS < chunks.length) {
      // Small pause between batches to ease rate pressure.
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  const totalExtracted = allResults.reduce((s, r) => s + r.length, 0);
  console.log(
    `[BlobJson] Chunks done — ${allResults.map((r) => r.length).join('+')} = ${totalExtracted} cells across ${chunks.length} chunks`,
  );

  return allResults.reduce<CellProfile[]>((acc, r) => mergeCellArrays(acc, r), []);
}

/**
 * Runs a single chunk.  If it truncates and chunkSize > MIN_CHUNK_SIZE,
 * splits it in half and recurses.
 */
async function runChunkWithRetry(
  model: GeminiModel,
  pdfPart: { fileData: { mimeType: 'application/pdf'; fileUri: string } },
  cellNumbers: number[],
  config: GenerationConfig,
  chunkSize: number,
): Promise<CellProfile[]> {
  const result = await runPass2Cells(model, pdfPart, buildPass2RangePrompt(cellNumbers), config);

  if (
    (result.finishReason === FinishReason.MAX_TOKENS || result.usedRepair)
    && chunkSize > MIN_CHUNK_SIZE
  ) {
    const half      = Math.ceil(cellNumbers.length / 2);
    const newSize   = Math.max(MIN_CHUNK_SIZE, Math.floor(chunkSize / 2));
    console.warn(
      `[BlobJson] Chunk [${cellNumbers[0]}…${cellNumbers[cellNumbers.length - 1]}] truncated — halving to ${newSize} cells/chunk`,
    );
    const [firstHalf, secondHalf] = await Promise.all([
      runChunkWithRetry(model, pdfPart, cellNumbers.slice(0, half),  config, newSize),
      runChunkWithRetry(model, pdfPart, cellNumbers.slice(half),     config, newSize),
    ]);
    return mergeCellArrays(firstHalf, secondHalf);
  }

  return result.cells;
}

function mergeCellArrays(a: CellProfile[], b: CellProfile[]): CellProfile[] {
  const map = new Map<number, CellProfile>();
  for (const c of a) map.set(c.cell_number, c);
  for (const c of b) {
    if (!map.has(c.cell_number)) map.set(c.cell_number, c);
  }
  return [...map.values()].sort((x, y) => x.cell_number - y.cell_number);
}

/** Union two cell-designation maps by cell_number; prefer non-empty designations. */
function unionCellMaps(
  a: { cell_number: number; designation: string }[],
  b: { cell_number: number; designation: string }[],
): { cell_number: number; designation: string }[] {
  const map = new Map<number, string>();
  for (const e of a) map.set(e.cell_number, e.designation);
  for (const e of b) {
    if (!map.has(e.cell_number) || !map.get(e.cell_number)) {
      map.set(e.cell_number, e.designation);
    }
  }
  return [...map.entries()]
    .map(([cell_number, designation]) => ({ cell_number, designation }))
    .sort((x, y) => x.cell_number - y.cell_number);
}

// ─── Table 3.1 backfill ──────────────────────────────────────────────────────

function backfillMissingCells(
  cells: CellProfile[],
  cellDesignationMap: { cell_number: number; designation: string }[],
): CellProfile[] {
  if (!cellDesignationMap.length) return cells;

  const extracted = new Set(cells.map(c => c.cell_number));
  const stubs: CellProfile[] = [];

  for (const entry of cellDesignationMap) {
    if (extracted.has(entry.cell_number)) continue;
    stubs.push(makeStubCell(entry.cell_number, entry.designation));
  }

  if (stubs.length > 0) {
    console.log(`[BlobJson] Backfilled ${stubs.length} stub cells from Table 3.1`);
  }

  return [...cells, ...stubs].sort((a, b) => a.cell_number - b.cell_number);
}

function makeStubCell(cellNumber: number, designation: string): CellProfile {
  return {
    cell_number:  cellNumber,
    designation,
    is_pdf_stub:  true,
    mavat_code:   0,
    plot_size_sqm: 0,
    completion_for: 0,
    has_completion_cell: 0,
    permitted_uses: { ground_floor: [], upper_floors: [], below_ground: [] },
    building_rights_rows: [],
    building_rights: {
      above_ground_sqm: 0,
      below_ground_sqm: 0,
      total_sqm: 0,
      above_main_sqm: 0,
      above_service_sqm: 0,
      below_main_sqm: 0,
      below_service_sqm: 0,
      coverage_pct: 0,
      num_units: 0,
      avg_unit_size_sqm: 0,
      floors_above: 0,
      floors_below: 0,
      balcony_sqm: 0,
    },
    construction_rules: {
      min_floors_main_street: 0,
      colonnade_required: false,
      colonnade_width_m: 0,
      active_frontage_min_pct: 0,
      no_above_ground_parking: false,
      green_area_min_pct: 0,
    },
    unit_type: '',
    overlays: [],
    special_conditions: [],
    footnote_refs: [],
    has_hotel: false,
    has_commercial_front: false,
    hotel_min_sqm: 0,
  };
}

// ─── JSON parsing helpers ────────────────────────────────────────────────────

type GeminiModel = ReturnType<VertexAI['getGenerativeModel']>;

async function extractAndParse(
  model: GeminiModel,
  raw: string,
  label: string,
): Promise<{ data: any; usedRepair: boolean }> {
  let text = raw.trim();

  const fenceMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/i);
  if (fenceMatch) text = fenceMatch[1].trim();

  const first = text.indexOf('{');
  const last  = text.lastIndexOf('}');
  if (first !== -1 && last > first) {
    text = text.slice(first, last + 1);
  }

  console.log(`[BlobJson] ${label} response: ${text.length} chars`);

  // Layer 1: direct parse
  try {
    return { data: JSON.parse(text), usedRepair: false };
  } catch (e1) {
    console.warn(`[BlobJson] ${label} L1 JSON.parse failed: ${e1 instanceof Error ? e1.message : e1}`);
  }

  // Layer 2: truncation repair (unclosed strings/brackets)
  try {
    const repaired = repairTruncatedJson(text);
    return { data: JSON.parse(repaired), usedRepair: true };
  } catch (e2) {
    console.warn(`[BlobJson] ${label} L2 truncation repair failed: ${e2 instanceof Error ? e2.message : e2}`);
  }

  // Layer 3: missing-comma insertion
  try {
    const commaFixed = insertMissingCommas(text);
    return { data: JSON.parse(commaFixed), usedRepair: true };
  } catch (e3) {
    console.warn(`[BlobJson] ${label} L3 comma repair failed: ${e3 instanceof Error ? e3.message : e3}`);
  }

  // Layer 4: truncation + comma combined
  try {
    const combined = insertMissingCommas(repairTruncatedJson(text));
    return { data: JSON.parse(combined), usedRepair: true };
  } catch (e4) {
    console.warn(`[BlobJson] ${label} L4 combined repair failed: ${e4 instanceof Error ? e4.message : e4}`);
  }

  // Layer 5: ask Gemini to fix the JSON
  console.warn(`[BlobJson] ${label} L5 — sending to Gemini for AI repair (${text.length} chars)`);
  const aiRepaired = await geminiRepairJson(model, text);
  return { data: JSON.parse(aiRepaired), usedRepair: true };
}

// ─── Missing-comma repair ─────────────────────────────────────────────────────

function insertMissingCommas(text: string): string {
  let result = text;

  // Pattern: value token followed by whitespace then a property key opening quote.
  // Covers: "value"\n"key":  |  number\n"key":  |  ]\n"key":  |  }\n"key":
  //         true/false/null\n"key":
  result = result.replace(
    /("|true|false|null|\d|]|})\s*\n(\s*")/g,
    '$1,\n$2',
  );

  // Same but without a newline (space-separated on same line)
  result = result.replace(
    /("|true|false|null|\d|]|})\s{2,}(")/g,
    '$1, $2',
  );

  return result;
}

// ─── Gemini AI JSON repair ────────────────────────────────────────────────────

async function geminiRepairJson(model: GeminiModel, brokenJson: string): Promise<string> {
  const truncated = brokenJson.length > 120_000
    ? brokenJson.slice(0, 120_000)
    : brokenJson;

  const response = await model.generateContent({
    contents: [{
      role: 'user',
      parts: [{ text:
        'The following JSON has syntax errors (likely missing commas between properties). ' +
        'Fix it so it parses correctly. Return ONLY the corrected JSON, nothing else.\n\n' +
        truncated,
      }],
    }],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 65536,
      responseMimeType: 'application/json',
    },
  });

  const repaired = response.response.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  console.log(`[BlobJson] AI repair returned ${repaired.length} chars`);

  const f = repaired.indexOf('{');
  const l = repaired.lastIndexOf('}');
  if (f !== -1 && l > f) return repaired.slice(f, l + 1);
  return repaired;
}

// ─── Truncation repair ───────────────────────────────────────────────────────

function repairTruncatedJson(text: string): string {
  let repaired = text.trimEnd();

  let inStr = false;
  let esc = false;
  let lastSafe = -1;

  for (let i = 0; i < repaired.length; i++) {
    const ch = repaired[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\' && inStr) { esc = true; continue; }
    if (ch === '"') {
      inStr = !inStr;
      if (!inStr) lastSafe = i;
      continue;
    }
    if (inStr) continue;
    if (ch === '}' || ch === ']') lastSafe = i;
  }

  if (inStr && lastSafe > 0) {
    repaired = repaired.slice(0, lastSafe + 1);
  }

  repaired = repaired.replace(/,\s*$/, '');

  let openBraces = 0;
  let openBrackets = 0;
  inStr = false;
  esc = false;

  for (const ch of repaired) {
    if (esc) { esc = false; continue; }
    if (ch === '\\' && inStr) { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === '{') openBraces++;
    if (ch === '}') openBraces--;
    if (ch === '[') openBrackets++;
    if (ch === ']') openBrackets--;
  }

  while (openBrackets > 0) { repaired += ']'; openBrackets--; }
  while (openBraces > 0)   { repaired += '}'; openBraces--; }

  return repaired;
}

// ─── Validation ──────────────────────────────────────────────────────────────

function validateOutput(output: PlanExtractionOutput): void {
  if (!output.plan_summary) {
    throw new Error('[BlobJson] Missing plan_summary in extraction output');
  }
  if (!output.plan_summary.pl_number) {
    throw new Error('[BlobJson] Missing pl_number in plan_summary');
  }
  if (!Array.isArray(output.cells)) {
    throw new Error('[BlobJson] Missing or invalid cells array');
  }

  normalizeCompletionCells(output.plan_summary);

  output.plan_summary.pl_area_dunam = toNum(output.plan_summary.pl_area_dunam);
  output.plan_summary.total_units = toNum(output.plan_summary.total_units);
  output.plan_summary.total_building_area_above_sqm = toNum(output.plan_summary.total_building_area_above_sqm);
  output.plan_summary.total_building_area_below_sqm = toNum(output.plan_summary.total_building_area_below_sqm);

  for (const cell of output.cells) {
    cell.cell_number = toNum(cell.cell_number);
    cell.plot_size_sqm = toNum(cell.plot_size_sqm);
    cell.mavat_code = toNum(cell.mavat_code);
    cell.hotel_min_sqm = toNum(cell.hotel_min_sqm);

    if (cell.building_rights) {
      cell.building_rights.above_ground_sqm = toNum(cell.building_rights.above_ground_sqm);
      cell.building_rights.below_ground_sqm = toNum(cell.building_rights.below_ground_sqm);
      cell.building_rights.total_sqm = toNum(cell.building_rights.total_sqm);
      cell.building_rights.above_main_sqm = toNum(cell.building_rights.above_main_sqm);
      cell.building_rights.above_service_sqm = toNum(cell.building_rights.above_service_sqm);
      cell.building_rights.below_main_sqm = toNum(cell.building_rights.below_main_sqm);
      cell.building_rights.below_service_sqm = toNum(cell.building_rights.below_service_sqm);
      cell.building_rights.coverage_pct = toNum(cell.building_rights.coverage_pct);
      cell.building_rights.num_units = toNum(cell.building_rights.num_units);
      cell.building_rights.avg_unit_size_sqm = toNum(cell.building_rights.avg_unit_size_sqm);
      cell.building_rights.floors_above = toNum(cell.building_rights.floors_above);
      cell.building_rights.floors_below = toNum(cell.building_rights.floors_below);
      cell.building_rights.balcony_sqm = toNum(cell.building_rights.balcony_sqm);
    }
  }
}

/** Vertex responseSchema uses completion_cells as an array of { key, parent_cell_number }. */
function normalizeCompletionCells(summary: PlanSummary): void {
  const raw = summary.completion_cells as unknown;
  if (raw == null) {
    summary.completion_cells = {};
    return;
  }
  if (Array.isArray(raw)) {
    const entries = raw as { key: string; parent_cell_number: number }[];
    summary.completion_cells = Object.fromEntries(
      entries.map((e) => [String(e.key), toNum(e.parent_cell_number)]),
    );
    return;
  }
  if (typeof raw === 'object') {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] = toNum(v);
    }
    summary.completion_cells = out;
  }
}

function toNum(value: unknown): number {
  const n = Number(value);
  return isNaN(n) ? 0 : n;
}
