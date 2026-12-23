/**
 * index.js — GCS-triggered Cloud Function (2nd Gen, ESM)
 * ─────────────────────────────────────────────────────────────────────────────
 * Normalized three-table pipeline:
 *   plans_metadata     — one row per plan (incl. district + plan_type)
 *   plan_designations  — one row per unique designation (verbatim text)
 *   plan_lots          — one row per individual lot (slim: id + designation)
 *
 * Entry point: processPlanpdf1
 *
 * ⚠️ If plans_metadata already exists in BigQuery, run once:
 *   ALTER TABLE `<project>.plans_dataset.plans_metadata`
 *   ADD COLUMN IF NOT EXISTS district  STRING,
 *   ADD COLUMN IF NOT EXISTS plan_type STRING;
 */

import { cloudEvent } from '@google-cloud/functions-framework';
import { VertexAI }   from '@google-cloud/vertexai';
import { BigQuery }   from '@google-cloud/bigquery';
import { GoogleAuth } from 'google-auth-library';

// ═══════════════════════════════════════════════════════════════════════════════
// CONFIG
// ═══════════════════════════════════════════════════════════════════════════════

const PROJECT_ID        = process.env.GCP_PROJECT_ID;
const VERTEX_LOCATION   = process.env.VERTEX_LOCATION ?? 'us-central1';
const GEMINI_MODEL      = process.env.GEMINI_MODEL    ?? 'gemini-2.5-flash';
const BQ_DATASET_ID     = process.env.BQ_DATASET_ID   ?? 'plans_dataset';
const BQ_LOCATION       = process.env.BQ_LOCATION     ?? 'me-west1';

const METADATA_TABLE    = 'plans_metadata';
const DESIGNATION_TABLE = 'plan_designations';
const LOTS_TABLE        = 'plan_lots';

// ═══════════════════════════════════════════════════════════════════════════════
// GEMINI — prompt + extraction
// ═══════════════════════════════════════════════════════════════════════════════

const SYSTEM_PROMPT = `אתה מחלץ נתונים ממסמכי תכנון עירוני ישראליים. תפקידך הוא להעתיק טקסט במדויק — לא לסכם, לא לפרש, לא לנסח מחדש.

### שלב 1: מטא-דאטה וסיכום

חלץ את הפרטים הבאים לאובייקט "metadata":
- pl_number: מספר התוכנית בפורמט ArcGIS — בדיוק 3 ספרות, מקף, 7 ספרות (לדוגמה: "102-0055277"). חפש "מספר תוכנית" או "מס' תוכנית" בראש המסמך.
- pl_name: שם התוכנית הרשמי המלא בעברית כפי שכתוב במסמך.
- district: המחוז (לדוגמה: "צפון", "מרכז", "דרום", "ירושלים"). מופיע בדרך כלל בעמוד 1 ליד שם התוכנית.
- plan_type: סוג התוכנית (לדוגמה: "תכנית מפורטת", "תכנית מתאר מקומית"). חפש בסעיף 1 ("זיהוי וסיווג התוכנית"), שורה "סוג תוכנית".
- city: שם הרשות המקומית כפי שמופיע בשורה "מרחב תכנון מקומי" בעמוד 1.
- area_dunam: שטח התוכנית הכולל בדונמים (מספר בלבד). חפש "שטח התוכנית" או "שטח כולל".
- coordinates: קואורדינטות X ו-Y (מערכת ITM ישראלית) אם קיימות. השתמש ב-0 אם לא נמצאו.

העתק לאובייקט "plan_analysis" — העתקה מילולית בלבד, ללא שינוי:
- vision_summary: העתק את הטקסט המלא מסעיף "דברי הסבר לתוכנית" (מופיע בדרך כלל בעמוד 2). כל מילה כפי שכתובה — לא לסכם.
- main_provisions: העתק את הטקסט המלא מסעיף 2 — "מטרת התוכנית ועיקרי הוראותיה" (כולל 2.1 ו-2.2). כל מילה כפי שכתובה — לא לסכם.

### שלב 2: ייעודי קרקע ייחודיים (designations_metadata)

⚠️ פרוטוקול: העתקה מילולית בלבד. אסור לסכם, לקצר, לפרש, או לנסח מחדש.

עבור על טבלה 3.1. עבור כל ייעוד ייחודי ספק:
- designation: שם הייעוד כפי שמופיע בטבלה 3.1.
- permitted_uses: העתק את הטקסט המלא מסעיף 4.X.1 ("שימושים") — כל מילה, כל פסיק, כל סעיף — כפי שכתוב במסמך. לא לשנות דבר.

כלל: ייעוד המופיע פעמיים בטבלה — מופיע פעם אחת בלבד ב-designations_metadata.

### שלב 3: קיבוצי תאי שטח (lot_groups)

מקור יחיד מותר: הטבלה הראשונה בלבד בסעיף 3.1 — זו הטבלה בעלת שתי עמודות: ייעוד | תאי שטח.

⛔ תנאי עצירה חד ובלתי ניתן לוויתור:
- אם אתה רואה את כותרת העמודה "סימון בתשריט" — עצור מיידית. זו טבלת סימונים למפה ואין לכלול את נתוניה ב-lot_groups.
- אם אתה רואה את כותרת העמודה "תאי שטח כפופים" — עצור מיידית. טבלה זו שייכת לאיגרות ואין לדלל ממנה.
- הטבלה הנכונה מסתיימת כאשר רשימת הייעודים (מגורים, תעסוקה, שטחים פתוחים...) מסתיימת. הטבלה הבאה באותו עמוד היא למפת בלבד — דלג עליה.

עבור כל שורה בטבלה הראשונה (לפני עצירת הסימון) ספק:
- lot_id: מחרוזת (תמיד במרכאות ב-JSON): מספר תא השטח או הטווח בדיוק כפי שכתוב בטבלה (לדוגמה: "1101-1180", "301 - 323", "205", "305, 306", "37A", "37B").
  ⚠️ בטווחים חובה להשאיר את המקף/מקף הארוך בין שני הקצוות — אסור לצמצם טווח לספרה אחת ממוזגת (למשל אסור 111106 במקום 106 עד 111).
  ⚠️ אין לפרט טווחים למערך תאים — הקוד ירחיב. רשום בדיוק מה שבטבלה כולל מקפים ופסיקים כפי שמופיעים.
  ⚠️ אם מספר תא השטח כולל אות (לדוגמה "37A", "37B") — שמור על האות בדיוק. אסור להסיר אותיות ממספרי תאי שטח.
- designation: שם הייעוד של שורה זו — חייב להיות זהה לאחד השמות ב-designations_metadata.

בדיקה פנימית לפני וידוא: "האם עצרתי לפני השורה שכותרתה סימון בתשריט?" אם כן — המשך. אם לא — חתוך את המערך לגבול הנכון.


### כללי פלט

- החזר אובייקט JSON בלבד. ללא Markdown, ללא גושי קוד, ללא הסברים.
- כל טקסט עברי — כפי שהוא, UTF-8. אסור להמיר לאנגלית.
- מספרים חסרים: 0. מחרוזות חסרות: "".
- אם אין טבלת תאי שטח — מערכים ריקים.`;

// ─── Hebrew geresh normalizer ─────────────────────────────────────────────────
//
// Gemini sometimes converts the Hebrew geresh/apostrophe (׳ or ') to the
// letter י. This is common in ordinal designations like:
//   "מגורים ד'" → Gemini outputs → "מגורים די"
//   "אזור ב'"  → Gemini outputs → "אזור בי"
//
// Fix: when a SINGLE Hebrew letter (ordinal: א-ז, or י, מ etc.) is immediately
// followed by the letter י at a word boundary, replace י with an apostrophe.
// We also normalize the Unicode geresh character (U+05F3) → standard apostrophe.

function fixGeresh(text) {
  if (!text) return text;
  return text
    // Normalize Unicode geresh (׳ U+05F3) → standard apostrophe
    .replace(/\u05F3/g, "'")
    // Fix: Gemini converts geresh (') → letter י in ordinals like ד', ג', ב'
    // Match ONLY when the Hebrew letter is isolated (not part of a longer word):
    //   (?<=[^א-ת]|^)  = preceded by non-Hebrew char or start of string
    //   ([א-ת])         = exactly one Hebrew letter
    //   י               = the letter yod (incorrectly placed)
    //   (?=[^א-ת]|$)   = followed by non-Hebrew char or end of string
    //
    // ✅ "מגורים די" → "מגורים ד'"   (ד is isolated, י at word boundary)
    // ✅ "אזור בי"   → "אזור ב'"
    // ❌ "ציבורי"   → unchanged       (י follows ר which follows Hebrew letters)
    // ❌ "שימושי"   → unchanged       (final י comes after a multi-letter word)
    .replace(/(?<=[^א-ת]|^)([א-ת])י(?=[^א-ת]|$)/g, "$1'");
}


// ─── Sanitiser ────────────────────────────────────────────────────────────────

function toNum(value) {
  const n = Number(value);
  return isNaN(n) ? 0 : n;
}

/** lot_id בתשובת Gemini לפעמים מגיע כמספר JSON — להמיר ל-string בלי להמיר מדעית */
function normalizeLotGroupId(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' && Number.isFinite(value))
    return String(Math.trunc(value));
  return String(value).trim();
}

function sanitiseGeminiOutput(raw) {
  const meta     = raw?.metadata      ?? {};
  const analysis = raw?.plan_analysis  ?? {};
  const coords   = meta?.coordinates   ?? {};

  const designations = Array.isArray(raw?.designations_metadata)
    ? raw.designations_metadata.map((d) => ({
        designation:    fixGeresh(String(d.designation    ?? '')),
        permitted_uses: String(d.permitted_uses ?? ''),
      }))
    : [];

  const lotGroups = Array.isArray(raw?.lot_groups)
    ? raw.lot_groups.map((g) => ({
        lot_id:      normalizeLotGroupId(g.lot_id),
        designation: fixGeresh(String(g.designation ?? '')),
      }))
    : [];

  return {
    metadata: {
      pl_number:  String(meta.pl_number  ?? ''),
      pl_name:    fixGeresh(String(meta.pl_name    ?? '')),
      district:   String(meta.district   ?? ''),
      plan_type:  String(meta.plan_type  ?? ''),
      city:       String(meta.city       ?? ''),
      area_dunam: toNum(meta.area_dunam),
      coordinates: {
        x: toNum(coords.x ?? coords.X ?? 0),
        y: toNum(coords.y ?? coords.Y ?? 0),
      },
    },
    plan_analysis: {
      vision_summary:  String(analysis.vision_summary  ?? ''),
      main_provisions: String(analysis.main_provisions ?? ''),
    },
    designations_metadata: designations,
    lot_groups:            lotGroups,
  };
}


// ─── Gemini Extraction ────────────────────────────────────────────────────────

async function extractWithGemini(gcsUri) {
  const vertex = new VertexAI({ project: PROJECT_ID, location: VERTEX_LOCATION });
  const model  = vertex.getGenerativeModel({ model: GEMINI_MODEL });

  console.log('[Gemini] Sending multimodal request for:', gcsUri);

  // Token-usage capture for extract_telemetry. Vertex's Gemini SDK exposes
  // these via response.usageMetadata. We default to 0 if a future SDK release
  // moves them — telemetry should never break extraction.
  const usage = { inputTokens: 0, outputTokens: 0, durationMs: 0 };
  const startedAt = Date.now();

  let rawText = '';
  try {
    const response = await model.generateContent({
      contents: [
        {
          role: 'user',
          parts: [
            { fileData: { mimeType: 'application/pdf', fileUri: gcsUri } },
            { text: SYSTEM_PROMPT },
          ],
        },
      ],
      generationConfig: {
        temperature:      0.1,
        responseMimeType: 'application/json',
        maxOutputTokens:  32768, // raised: verbatim designation text is longer
      },
    });

    const candidate = response.response.candidates?.[0];
    if (!candidate) {
      const blockReason = response.response.promptFeedback?.blockReason ?? 'unknown';
      throw new Error(`[Gemini] No candidates returned. Block reason: ${blockReason}`);
    }

    rawText = candidate.content?.parts?.[0]?.text ?? '';
    const finishReason = candidate.finishReason;
    console.log(`[Gemini] Raw response: ${rawText.length} chars | finishReason: ${finishReason}`);
    if (finishReason === 'MAX_TOKENS') {
      console.warn('[Gemini] ⚠️ Response cut off at MAX_TOKENS!');
    }

    const usageMeta = response.response?.usageMetadata ?? {};
    usage.inputTokens  = Number(usageMeta.promptTokenCount    ?? 0);
    usage.outputTokens = Number(usageMeta.candidatesTokenCount ?? 0);
  } catch (err) {
    if (err.message?.startsWith('[Gemini]')) throw err;
    throw new Error(`[Gemini] API call failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    usage.durationMs = Date.now() - startedAt;
  }

  rawText = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();

  if (!rawText) throw new Error('[Gemini] Empty response received.');

  // Pre-sanitize: fix common Gemini JSON issues before attempting parse
  // 1. Remove control characters (U+0000–U+001F) that break JSON parsers
  // 2. Fix literal newlines/tabs inside string values → escaped versions
  function sanitizeJson(str) {
    return str
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '') // strip control chars
      .replace(/(?<=":[ ]*"[^"\\]*?)(?:\\(?!["\\/bfnrtu]))/g, '\\\\') // fix lone backslashes
      // Fix unescaped newlines inside JSON string values only
      .replace(/"((?:[^"\\]|\\.)*)"/g, (match) =>
        match.replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')
      );
  }

  let parsed;
  try {
    parsed = JSON.parse(sanitizeJson(rawText));
  } catch (_) {
    console.error('[Gemini] JSON parse failed. Raw output:\n', rawText.slice(0, 2000));
    console.warn('[Gemini] Retrying…');
    try {
      parsed = await retryJsonExtraction(model, rawText);
    } catch (retryErr) {
      throw new Error(`[Gemini] JSON parse still failed: ${retryErr.message}`);
    }
  }

  const output = sanitiseGeminiOutput(parsed);
  console.log(
    `[Gemini] pl_number: ${output.metadata.pl_number}` +
    ` | district: ${output.metadata.district}` +
    ` | city: ${output.metadata.city}` +
    ` | plan_type: ${output.metadata.plan_type}` +
    ` | ${output.designations_metadata.length} designations` +
    ` | ${output.lot_groups.length} lot groups` +
    ` | tokens=${usage.inputTokens}/${usage.outputTokens} (${usage.durationMs}ms)`,
  );
  return { output, usage };
}

async function retryJsonExtraction(model, previousOutput) {
  const response = await model.generateContent({
    contents: [{ role: 'user', parts: [{ text:
      `The text below should be a JSON object but has formatting issues. ` +
      `Return ONLY the valid JSON object — no markdown, no extra text.\n\n${previousOutput.slice(0, 3000)}`
    }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json' },
  });
  const text  = response.response.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  const clean = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  return JSON.parse(clean);
}

// ═══════════════════════════════════════════════════════════════════════════════
// LOT RANGE EXPANDER
// ═══════════════════════════════════════════════════════════════════════════════

const MIN_PLATE_ID       = 1;
const MAX_PLATE_ID       = 999_999;
const MAX_RANGE_SPAN     = 5_001;
const MAX_GLUE_TOTAL_LEN = 14;

function isLikelyGlueTwoIds(segment) {
  return typeof segment === 'string' && /^\d{6,}$/.test(segment) && segment.length <= MAX_GLUE_TOTAL_LEN;
}

/** Gemini לפעמים מוציא ספרות מודבקות (למשל "111106" במקום 106–111) — פיצול היוריסטי עם מינימום span */
function recoverConcatenatedNumericRange(segment) {
  if (!isLikelyGlueTwoIds(segment)) return null;

  let best = null; // { start, end, score }

  for (let split = 2; split <= segment.length - 2; split++) {
    const left  = segment.slice(0, split);
    const right = segment.slice(split);
    if (left.length > 1 && left.startsWith('0')) continue;
    if (right.length > 1 && right.startsWith('0')) continue;

    const a = parseInt(left, 10);
    const b = parseInt(right, 10);
    if (
      Number.isNaN(a) ||
      Number.isNaN(b) ||
      a < MIN_PLATE_ID ||
      b < MIN_PLATE_ID ||
      a > MAX_PLATE_ID ||
      b > MAX_PLATE_ID
    )
      continue;

    const start = Math.min(a, b);
    const end   = Math.max(a, b);
    const span  = end - start + 1;

    if (span > MAX_RANGE_SPAN || span < 2 || a === b) continue;

    const symmetry = Math.abs(split - segment.length / 2);
    const score    = span * 1_000_000 + symmetry;

    if (!best || score < best.score) best = { start, end, score };
  }

  if (!best) return null;

  const span = best.end - best.start + 1;
  console.warn(
    `[expandLots] Recovered glued range "${segment}" → ${best.start}..${best.end} (${span} cells)`,
  );
  const ids = [];
  for (let i = best.start; i <= best.end; i++) ids.push(String(i));
  return ids;
}

/**
 * Expands compact lot_groups into individual lot rows.
 *
 * Two-tier parsing:
 *   Tier 1 — split by comma:       "100-111, 322, 204-202" → 3 segments
 *   Tier 2 — process each segment:
 *     • contains hyphen → Math.min/max range (RTL-safe: "321-301" → 301..321)
 *     • glued digits heuristic (e.g. "111106" → 106..111)
 *     • otherwise       → single ID
 *
 * Handles en-dash (–), em-dash (—), regular hyphen (-).
 * Skips empty or non-numeric segments with a warning.
 */
function expandLots(lotGroups, plNumber, processedAt) {
  const result = [];

  for (const group of lotGroups) {
    const rawId       = (group.lot_id ?? '').trim();
    const designation = group.designation ?? '';

    // Tier 1: split by comma
    const segments = rawId.split(',').map((s) => s.trim()).filter(Boolean);

    for (const segment of segments) {
      // Tier 2a: range segment (hyphen / en-dash / em-dash)
      const dashMatch = segment.match(/^(\d+)\s*[-\u2013\u2014]\s*(\d+)$/);
      if (dashMatch) {
        const a = parseInt(dashMatch[1], 10);
        const b = parseInt(dashMatch[2], 10);
        if (isNaN(a) || isNaN(b)) {
          console.warn(`[expandLots] Non-numeric range: "${segment}" — skipping`);
          continue;
        }
        const start = Math.min(a, b); // RTL-safe: "321-301" → start=301
        const end   = Math.max(a, b); //                        end=321
        if (a > b) {
          console.warn(`[expandLots] RTL-flipped range: "${segment}" → expanding ${start}..${end}`);
        }
        for (let i = start; i <= end; i++) {
          result.push({ pl_number: plNumber, lot_id: String(i), designation, processed_at: processedAt });
        }
        continue;
      }

      const recovered = recoverConcatenatedNumericRange(segment);
      if (recovered?.length) {
        for (const lid of recovered) {
          result.push({ pl_number: plNumber, lot_id: lid, designation, processed_at: processedAt });
        }
        continue;
      }

      // Single ID — numeric ("101") or alphanumeric ("101A", "101B"). Store as-is.
      // ⚠️ Do NOT use parseInt — parseInt("101A",10)===101 silently drops the letter.
      if (/^\d/.test(segment)) {
        result.push({ pl_number: plNumber, lot_id: segment, designation, processed_at: processedAt });
      } else {
        console.warn(`[expandLots] Unrecognised segment: "${segment}" — skipping`);
      }
    }
  }

  return result;
}


// ═══════════════════════════════════════════════════════════════════════════════
// BIGQUERY
// ═══════════════════════════════════════════════════════════════════════════════

const METADATA_SCHEMA = [
  { name: 'pl_number',       type: 'STRING',    mode: 'REQUIRED' },
  { name: 'pl_name',         type: 'STRING',    mode: 'NULLABLE' },
  { name: 'district',        type: 'STRING',    mode: 'NULLABLE' },
  { name: 'plan_type',       type: 'STRING',    mode: 'NULLABLE' },
  { name: 'city',            type: 'STRING',    mode: 'NULLABLE' },
  { name: 'area_dunam',      type: 'FLOAT64',   mode: 'NULLABLE' },
  { name: 'coordinates_x',   type: 'FLOAT64',   mode: 'NULLABLE' },
  { name: 'coordinates_y',   type: 'FLOAT64',   mode: 'NULLABLE' },
  { name: 'vision_summary',  type: 'STRING',    mode: 'NULLABLE' },
  { name: 'main_provisions', type: 'STRING',    mode: 'NULLABLE' },
  { name: 'source_gcs_uri',  type: 'STRING',    mode: 'NULLABLE' },
  { name: 'processed_at',    type: 'TIMESTAMP', mode: 'NULLABLE' },
];

const DESIGNATION_SCHEMA = [
  { name: 'pl_number',      type: 'STRING',    mode: 'REQUIRED' },
  { name: 'designation',    type: 'STRING',    mode: 'REQUIRED' },
  { name: 'permitted_uses', type: 'STRING',    mode: 'NULLABLE' },
  { name: 'instructions',   type: 'STRING',    mode: 'NULLABLE' },
  { name: 'processed_at',   type: 'TIMESTAMP', mode: 'NULLABLE' },
];

const LOTS_SCHEMA = [
  { name: 'pl_number',    type: 'STRING',    mode: 'REQUIRED' },
  { name: 'lot_id',       type: 'STRING',    mode: 'REQUIRED' },
  { name: 'designation',  type: 'STRING',    mode: 'NULLABLE' },
  { name: 'specific_use', type: 'STRING',    mode: 'REPEATED' }, // ARRAY<STRING> — populated by enrichPlanLots
  { name: 'processed_at', type: 'TIMESTAMP', mode: 'NULLABLE' },
];

function makeBQ() {
  return new BigQuery({ projectId: PROJECT_ID, location: BQ_LOCATION });
}

async function ensureTable(bq, tableId, schema) {
  const table = bq.dataset(BQ_DATASET_ID).table(tableId);
  const [exists] = await table.exists();
  if (!exists) {
    console.log(`[BigQuery] Creating ${BQ_DATASET_ID}.${tableId}`);
    await table.create({ schema, location: BQ_LOCATION });
  }
}

// ─── plan_versions stamp (mirrors functions/src/index.ts + ArcGisFetcher.ts + PlanVersionsUpserter.ts) ─
//
// After a successful extraction we MUST write the live ArcGIS version ints
// into plans_dataset.plan_versions for this pl_number. That row is what the
// Express server diffs against on every /api/get-plan to decide whether a
// plan is stale — if we skip this stamp on a scraper-driven refresh, the
// banner never clears and we'd just loop forever.
//
// Non-fatal by design: a failure here should never roll back the extraction.

const ARCGIS_VERSIONS_URL =
  'https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/xplan_without_77_78/MapServer/1/query';

const ARCGIS_WAF_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Referer: 'https://ags.iplan.gov.il/xplan/',
  Origin:  'https://ags.iplan.gov.il',
  Accept:  'application/json, text/plain, */*',
};

async function fetchArcGisVersions(plNumber) {
  const params = new URLSearchParams({
    where:             `pl_number LIKE '%${plNumber}%'`,
    f:                 'json',
    outSR:             '4326',
    outFields:         'pl_number,pl_order_print_version,pl_tasrit_prn_version,last_update_date,mp_id,pl_url',
    returnGeometry:    'false',
    resultRecordCount: '2000',
  });
  const url = `${ARCGIS_VERSIONS_URL}?${params.toString()}`;
  let response;
  try {
    response = await fetch(url, { headers: ARCGIS_WAF_HEADERS });
  } catch (err) {
    console.error('[ArcGisFetcher] network error:', err);
    return null;
  }
  if (!response.ok) {
    console.error(`[ArcGisFetcher] HTTP ${response.status} ${response.statusText} for ${plNumber}`);
    return null;
  }
  const data = await response.json();
  const features = Array.isArray(data?.features) ? data.features : [];
  if (features.length === 0) {
    console.warn(`[ArcGisFetcher] no features returned for ${plNumber}`);
    return null;
  }
  const exact = features.find(
    (f) => (f?.attributes?.pl_number ?? '').toString().trim() === plNumber,
  );
  const props = (exact ?? features[0])?.attributes ?? {};
  const toInt = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  };
  const toIsoFromMs = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    try { return new Date(n).toISOString(); } catch { return null; }
  };
  const toStr = (v) => {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s.length > 0 ? s : null;
  };
  return {
    pl_order_print_version: toInt(props.pl_order_print_version),
    pl_tasrit_prn_version:  toInt(props.pl_tasrit_prn_version),
    last_update_date:       toIsoFromMs(props.last_update_date),
    mp_id:                  toStr(props.mp_id),
    pl_url:                 toStr(props.pl_url),
  };
}

const PLAN_VERSIONS_TABLE = 'plan_versions';
const PLAN_VERSIONS_SCHEMA = [
  { name: 'pl_number',               type: 'STRING',    mode: 'REQUIRED' },
  { name: 'pl_order_print_version',  type: 'INT64',     mode: 'NULLABLE' },
  { name: 'pl_tasrit_prn_version',   type: 'INT64',     mode: 'NULLABLE' },
  { name: 'last_update_date',        type: 'TIMESTAMP', mode: 'NULLABLE' },
  { name: 'mp_id',                   type: 'STRING',    mode: 'NULLABLE' },
  { name: 'pl_url',                  type: 'STRING',    mode: 'NULLABLE' },
  { name: 'gcs_instructions_uri',    type: 'STRING',    mode: 'NULLABLE' },
  { name: 'source',                  type: 'STRING',    mode: 'NULLABLE' },
  { name: 'recorded_at',             type: 'TIMESTAMP', mode: 'NULLABLE' },
  { name: 'last_refresh_attempt_at', type: 'TIMESTAMP', mode: 'NULLABLE' },
];

async function upsertPlanVersion(record) {
  const bq = makeBQ();
  await ensureTable(bq, PLAN_VERSIONS_TABLE, PLAN_VERSIONS_SCHEMA);
  const T = `\`${PROJECT_ID}.${BQ_DATASET_ID}.${PLAN_VERSIONS_TABLE}\``;
  const query = `
    MERGE ${T} AS target
    USING (SELECT @pl_number AS pl_number) AS src
    ON target.pl_number = src.pl_number
    WHEN MATCHED THEN UPDATE SET
      pl_order_print_version = @pl_order_print_version,
      pl_tasrit_prn_version  = @pl_tasrit_prn_version,
      last_update_date       = CASE WHEN @last_update_date IS NULL THEN NULL ELSE TIMESTAMP(@last_update_date) END,
      mp_id                  = @mp_id,
      pl_url                 = @pl_url,
      gcs_instructions_uri   = @gcs_instructions_uri,
      source                 = @source,
      recorded_at            = TIMESTAMP(@recorded_at)
    WHEN NOT MATCHED THEN INSERT (
      pl_number, pl_order_print_version, pl_tasrit_prn_version,
      last_update_date, mp_id, pl_url, gcs_instructions_uri,
      source, recorded_at
    ) VALUES (
      @pl_number, @pl_order_print_version, @pl_tasrit_prn_version,
      CASE WHEN @last_update_date IS NULL THEN NULL ELSE TIMESTAMP(@last_update_date) END,
      @mp_id, @pl_url, @gcs_instructions_uri,
      @source, TIMESTAMP(@recorded_at)
    )
  `;
  const params = {
    pl_number:              record.pl_number,
    pl_order_print_version: record.pl_order_print_version,
    pl_tasrit_prn_version:  record.pl_tasrit_prn_version,
    last_update_date:       record.last_update_date,
    mp_id:                  record.mp_id,
    pl_url:                 record.pl_url,
    gcs_instructions_uri:   record.gcs_instructions_uri,
    source:                 record.source,
    recorded_at:            record.recorded_at,
  };
  const types = {
    pl_number:              'STRING',
    pl_order_print_version: 'INT64',
    pl_tasrit_prn_version:  'INT64',
    last_update_date:       'STRING',
    mp_id:                  'STRING',
    pl_url:                 'STRING',
    gcs_instructions_uri:   'STRING',
    source:                 'STRING',
    recorded_at:            'STRING',
  };
  const [job] = await bq.createQueryJob({ query, params, types, location: BQ_LOCATION });
  await job.getQueryResults();
  console.log(
    `[BigQuery] plan_versions MERGE — pl_number=${record.pl_number} ` +
    `order=${record.pl_order_print_version} tasrit=${record.pl_tasrit_prn_version} source=${record.source}`,
  );
}

async function stampPlanVersion(plNumber, gcsUri) {
  const versions = await fetchArcGisVersions(plNumber);
  if (!versions) {
    console.warn(`[VersionStamp] no ArcGIS data for ${plNumber} — skipping stamp`);
    return;
  }
  await upsertPlanVersion({
    pl_number:              plNumber,
    pl_order_print_version: versions.pl_order_print_version,
    pl_tasrit_prn_version:  versions.pl_tasrit_prn_version,
    last_update_date:       versions.last_update_date,
    mp_id:                  versions.mp_id,
    pl_url:                 versions.pl_url,
    gcs_instructions_uri:   gcsUri,
    source:                 'upload',
    recorded_at:            new Date().toISOString(),
  });
}

// ─── Dedup check ──────────────────────────────────────────────────────────────

async function checkMetadataExists(plNumber) {
  const bq = makeBQ();
  const T  = `\`${PROJECT_ID}.${BQ_DATASET_ID}.${METADATA_TABLE}\``;
  try {
    const [job] = await bq.createQueryJob({
      query:    `SELECT 1 FROM ${T} WHERE pl_number = @plNumber LIMIT 1`,
      params:   { plNumber },
      location: BQ_LOCATION,
    });
    const [rows] = await job.getQueryResults();
    return rows.length > 0;
  } catch (err) {
    if (err?.code === 404) return false;
    throw err;
  }
}

/**
 * Best-effort streaming insert into extract_telemetry. Drives the cost
 * estimator (server/services/costEstimator.js). Never throws — telemetry
 * failures must not break the extraction pipeline.
 */
async function recordExtractTelemetry({
  plNumber,
  citySlug,
  inputTokens,
  outputTokens,
  durationMs,
  success,
  errorMessage,
  triggerSource,
}) {
  try {
    const bq = makeBQ();
    await bq.dataset(BQ_DATASET_ID).table('extract_telemetry').insert([{
      pl_number:      plNumber ?? null,
      city_slug:      citySlug ?? null,
      input_tokens:   Number.isFinite(inputTokens)  ? inputTokens  : null,
      output_tokens: Number.isFinite(outputTokens) ? outputTokens : null,
      pages:          null,
      model:          GEMINI_MODEL,
      duration_ms:    Number.isFinite(durationMs) ? durationMs : null,
      success:        Boolean(success),
      error_message:  errorMessage ?? null,
      trigger_source: triggerSource ?? null,
      extracted_at:   new Date().toISOString(),
    }]);
  } catch (err) {
    console.error('[Telemetry] extract_telemetry insert failed (non-fatal):', err?.message ?? err);
  }
}

// ─── plans_metadata ────────────────────────────────────────────────────────────

async function upsertPlanMetadata(record) {
  const bq = makeBQ();
  await ensureTable(bq, METADATA_TABLE, METADATA_SCHEMA);
  const T = `\`${PROJECT_ID}.${BQ_DATASET_ID}.${METADATA_TABLE}\``;

  const query = `
    MERGE ${T} AS T USING (SELECT @pl_number AS pl_number) AS S ON T.pl_number = S.pl_number
    WHEN MATCHED THEN UPDATE SET
      pl_name=@pl_name, district=@district, plan_type=@plan_type, city=@city,
      area_dunam=@area_dunam, coordinates_x=@coordinates_x, coordinates_y=@coordinates_y,
      vision_summary=@vision_summary, main_provisions=@main_provisions,
      source_gcs_uri=@source_gcs_uri, processed_at=TIMESTAMP(@processed_at)
    WHEN NOT MATCHED THEN INSERT
      (pl_number,pl_name,district,plan_type,city,area_dunam,coordinates_x,coordinates_y,
       vision_summary,main_provisions,source_gcs_uri,processed_at)
      VALUES(@pl_number,@pl_name,@district,@plan_type,@city,@area_dunam,@coordinates_x,@coordinates_y,
             @vision_summary,@main_provisions,@source_gcs_uri,TIMESTAMP(@processed_at))`;

  const params = {
    pl_number: record.pl_number, pl_name: record.pl_name ?? '',
    district: record.district ?? '', plan_type: record.plan_type ?? '', city: record.city ?? '',
    area_dunam: record.area_dunam ?? 0,
    coordinates_x: record.coordinates_x ?? 0, coordinates_y: record.coordinates_y ?? 0,
    vision_summary: record.vision_summary ?? '', main_provisions: record.main_provisions ?? '',
    source_gcs_uri: record.source_gcs_uri ?? '', processed_at: record.processed_at,
  };

  const [job] = await bq.createQueryJob({ query, params, location: BQ_LOCATION });
  await job.getQueryResults();
  console.log(`[BigQuery] plans_metadata updated — ${record.pl_number}`);
}

// ─── plan_designations ────────────────────────────────────────────────────────

async function upsertPlanDesignations(designations) {
  if (!designations.length) { console.log('[BigQuery] No designations.'); return; }
  const bq = makeBQ();
  const plNumber = designations[0].pl_number;
  await ensureTable(bq, DESIGNATION_TABLE, DESIGNATION_SCHEMA);
  const T = `\`${PROJECT_ID}.${BQ_DATASET_ID}.${DESIGNATION_TABLE}\``;

  // Step 1: delete all existing designations for this plan
  const [delJob] = await bq.createQueryJob({
    query: `DELETE FROM ${T} WHERE pl_number = @pl_number`,
    params: { pl_number: plNumber }, location: BQ_LOCATION,
  });
  await delJob.getQueryResults();
  console.log(`[BigQuery] plan_designations — deleted existing rows for ${plNumber}`);

  // Step 2: insert fresh batch
  console.log(`[BigQuery] plan_designations — inserting ${designations.length} items`);
  const [insJob] = await bq.createQueryJob({
    query: `INSERT INTO ${T} (pl_number,designation,permitted_uses,processed_at)
            SELECT pl_number,designation,permitted_uses,TIMESTAMP(processed_at)
            FROM UNNEST(@designations_array)`,
    params: { designations_array: designations.map((d) => ({
      pl_number: d.pl_number, designation: d.designation ?? '',
      permitted_uses: d.permitted_uses ?? '',
      processed_at: d.processed_at,
    })) },
    location: BQ_LOCATION,
  });
  await insJob.getQueryResults();
  console.log(`[BigQuery] plan_designations complete — ${designations.length} inserted`);
}

// ─── plan_lots ────────────────────────────────────────────────────────────────

async function upsertPlanLots(lots) {
  if (!lots.length) { console.log('[BigQuery] No lots.'); return; }
  const bq = makeBQ();
  const plNumber = lots[0].pl_number;
  await ensureTable(bq, LOTS_TABLE, LOTS_SCHEMA);
  const T = `\`${PROJECT_ID}.${BQ_DATASET_ID}.${LOTS_TABLE}\``;

  // Step 1: delete all existing lots for this plan
  const [delJob] = await bq.createQueryJob({
    query: `DELETE FROM ${T} WHERE pl_number = @pl_number`,
    params: { pl_number: plNumber }, location: BQ_LOCATION,
  });
  await delJob.getQueryResults();
  console.log(`[BigQuery] plan_lots — deleted existing rows for ${plNumber}`);

  // Step 2: insert in batches to avoid BigQuery 10MB job payload limit
  const BATCH_SIZE = 500;
  console.log(`[BigQuery] plan_lots — inserting ${lots.length} individual lots (batch size ${BATCH_SIZE})`);
  for (let i = 0; i < lots.length; i += BATCH_SIZE) {
    const batch = lots.slice(i, i + BATCH_SIZE);
    const [insJob] = await bq.createQueryJob({
      query: `INSERT INTO ${T} (pl_number,lot_id,designation,processed_at)
              SELECT pl_number,lot_id,designation,TIMESTAMP(processed_at)
              FROM UNNEST(@lots_array)`,
      params: { lots_array: batch.map((l) => ({
        pl_number: l.pl_number, lot_id: l.lot_id,
        designation: l.designation ?? '', processed_at: l.processed_at,
      })) },
      location: BQ_LOCATION,
    });
    await insJob.getQueryResults();
    console.log(`[BigQuery] plan_lots batch ${Math.floor(i / BATCH_SIZE) + 1} — inserted ${batch.length} rows`);
  }
  console.log(`[BigQuery] plan_lots complete — ${lots.length} lots inserted`);
}

// ═══════════════════════════════════════════════════════════════════════════════
// LOT ENRICHER
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Expands a raw lot key string (may contain ranges and commas) into individual lot IDs.
 * RTL-safe: "321-301" → ["301", ..., "321"] via Math.min/max.
 */
function expandRawLotKey(rawKey) {
  const result = [];
  const segments = rawKey.split(',').map((s) => s.trim()).filter(Boolean);
  for (const segment of segments) {
    const dashMatch = segment.match(/^(\d+)\s*[-\u2013\u2014]\s*(\d+)$/);
    if (dashMatch) {
      const a = parseInt(dashMatch[1], 10);
      const b = parseInt(dashMatch[2], 10);
      if (isNaN(a) || isNaN(b)) continue;
      const start = Math.min(a, b);
      const end   = Math.max(a, b);
      for (let i = start; i <= end; i++) result.push(String(i));
    } else {
      const recovered = recoverConcatenatedNumericRange(segment);
      if (recovered?.length) {
        result.push(...recovered);
        continue;
      }
      // Single ID — numeric ("101") or alphanumeric ("101A", "101B"). Store as-is.
      // ⚠️ Do NOT use parseInt — parseInt("101A",10)===101 silently drops the letter.
      if (/^\d/.test(segment)) result.push(segment);
      else console.warn(`[expandRawLotKey] Unrecognised segment: "${segment}" — skipping`);
    }
  }
  return result;
}

/**
 * Second Gemini pass: reads permitted_uses text from plan_designations,
 * extracts per-lot specific use phrases, and batch-updates plan_lots.specific_use.
 *
 * Strategy: specific_use is passed as a JSON string (specific_use_json) inside
 * the UNNEST STRUCT, then converted to ARRAY<STRING> via JSON_VALUE_ARRAY() in SQL.
 * This avoids the BigQuery client limitation of nested arrays within parameterized STRUCTs.
 *
 * ⚠️ Run once in BigQuery if plan_lots already exists:
 *   ALTER TABLE `<project>.plans_dataset.plan_lots`
 *   ADD COLUMN IF NOT EXISTS specific_use ARRAY<STRING>;
 */
async function enrichPlanLots(plNumber) {
  const bq = makeBQ();
  const T_LOTS  = `\`${PROJECT_ID}.${BQ_DATASET_ID}.${LOTS_TABLE}\``;
  const T_DESIG = `\`${PROJECT_ID}.${BQ_DATASET_ID}.${DESIGNATION_TABLE}\``;

  console.log(`[LotEnricher] ═══ Starting enrichment for ${plNumber} ═══`);

  // Step 1: fetch designations with permitted_uses
  const [rows] = await bq.query({
    query:    `SELECT designation, permitted_uses FROM ${T_DESIG}
               WHERE pl_number = @pl_number AND permitted_uses IS NOT NULL AND TRIM(permitted_uses) != ''`,
    params:   { pl_number: plNumber },
    location: BQ_LOCATION,
  });

  if (!rows || rows.length === 0) {
    console.log('[LotEnricher] No designations with permitted_uses — nothing to enrich.');
    return;
  }
  console.log(`[LotEnricher] Found ${rows.length} designation(s) to process.`);

  const vertex = new VertexAI({ project: PROJECT_ID, location: VERTEX_LOCATION });
  const model  = vertex.getGenerativeModel({ model: GEMINI_MODEL });

  // Step 2: call Gemini per designation, build flat Map: lot_id → string[]
  const lotUseMap = new Map();

  for (const row of rows) {
    const designation   = String(row.designation    ?? '');
    const permittedUses = String(row.permitted_uses ?? '');
    console.log(`[LotEnricher] Processing: "${designation}" (${permittedUses.length} chars)`);

    const prompt = `You are analyzing a planning document section for the land designation: "${designation}".

Permitted uses text:
"""
${permittedUses}
"""

Analyze this text and identify if specific uses are assigned to individual lot IDs or ranges.

Output Requirements:
- Return a JSON object ONLY. No markdown, no explanation.
- Keys: lot IDs or ranges exactly as they appear in the text (e.g., "101-105", "200").
- Values: an ARRAY of concise, exact phrases extracted VERBATIM from the text.
- Do NOT categorize, summarize, or paraphrase.
- Ignore technical/service uses: parking, trash rooms, infrastructure, shelters.
- If no specific lot-level breakdown exists, return an empty object: {}`;

    let geminiResult = {};
    try {
      const response = await model.generateContent({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.1, responseMimeType: 'application/json', maxOutputTokens: 4096 },
      });
      let rawText = response.response.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      rawText = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
      if (rawText && rawText !== '{}') {
        const parsed = JSON.parse(rawText);
        for (const [key, val] of Object.entries(parsed)) {
          if (Array.isArray(val)) geminiResult[key] = val.map(String).filter(Boolean);
          else if (typeof val === 'string' && val) geminiResult[key] = [val];
        }
      }
    } catch (err) {
      console.warn(`[LotEnricher] Gemini/parse error for "${designation}" — skipping. ${err.message}`);
      continue;
    }

    const keyCount = Object.keys(geminiResult).length;
    console.log(`[LotEnricher] "${designation}" → ${keyCount} lot key(s)`);

    // Expand ranges and merge into flat map
    for (const [rawKey, uses] of Object.entries(geminiResult)) {
      for (const lotId of expandRawLotKey(rawKey)) {
        const existing = lotUseMap.get(lotId) ?? [];
        lotUseMap.set(lotId, Array.from(new Set([...existing, ...uses])));
      }
    }
  }

  if (lotUseMap.size === 0) {
    console.log('[LotEnricher] No lot-level specific uses found — nothing to write.');
    return;
  }
  console.log(`[LotEnricher] Updating ${lotUseMap.size} lot(s) with specific_use data.`);

  // Step 3: single batch MERGE — specific_use passed as JSON string, converted via JSON_VALUE_ARRAY()
  const updates = Array.from(lotUseMap.entries()).map(([lot_id, specific_use]) => ({
    pl_number:         plNumber,
    lot_id,
    specific_use_json: JSON.stringify(specific_use),
  }));

  const [job] = await bq.createQueryJob({
    query: `MERGE ${T_LOTS} AS T
            USING (SELECT * FROM UNNEST(@updates)) AS S
            ON T.pl_number = S.pl_number AND T.lot_id = S.lot_id
            WHEN MATCHED THEN UPDATE SET specific_use = JSON_VALUE_ARRAY(S.specific_use_json)`,
    params:   { updates },
    location: BQ_LOCATION,
  });
  await job.getQueryResults();
  console.log(`[LotEnricher] ✅ Done — ${plNumber} | ${lotUseMap.size} lots enriched`);
  console.log('[LotEnricher] ═════════════════════════════════════════════');
}

// ═══════════════════════════════════════════════════════════════════════════════
// VECTOR EMBEDDINGS
// ═══════════════════════════════════════════════════════════════════════════════

// Singleton auth client — reuse across calls within the same function instance.
let _authClient = null;
async function getAuthToken() {
  if (!_authClient) {
    const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' });
    _authClient = await auth.getClient();
  }
  const token = await _authClient.getAccessToken();
  return token.token;
}

/**
 * Calls Vertex AI text-embedding-004 (256 dimensions) for a given text string.
 * Returns number[256] or throws on API error.
 *
 * Model endpoint is always us-central1 — cross-region calls to BigQuery me-west1 are fine.
 */
async function getEmbeddingVector(text) {
  const token    = await getAuthToken();
  const endpoint = `https://us-central1-aiplatform.googleapis.com/v1/projects/${PROJECT_ID}` +
                   `/locations/us-central1/publishers/google/models/text-embedding-004:predict`;

  const res = await fetch(endpoint, {
    method:  'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body:    JSON.stringify({
      instances:  [{ content: text }],
      parameters: { outputDimensionality: 256 },
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`[Embedding] ${res.status} — ${JSON.stringify(data.error ?? data).slice(0, 300)}`);
  }
  return data.predictions[0].embeddings.values; // number[256]
}

/**
 * Step 7: Vectorization pipeline for a single plan.
 *
 * Phase A  Gemini (parallel) — generate 2-sentence Hebrew summary (general_use) per designation.
 * Phase B  Vertex Embeddings (parallel) — embed "{designation}\n{general_use}" → general_vector.
 * Phase C  BigQuery UPDATE — write general_use + general_vector to plan_designations.
 * Phase D  BigQuery UPDATE — copy general_vector → lot_vector for lots with empty specific_use.
 * Phase E  Vertex Embeddings + BigQuery UPDATE (parallel per lot) — embed
 *           "{designation}\n{specific_use}" for lots that have specific uses.
 *
 * ⚠️ Run these ALTER TABLE statements once in BigQuery before first deployment:
 *   ALTER TABLE `<project>.plans_dataset.plan_designations`
 *   ADD COLUMN IF NOT EXISTS general_use    STRING,
 *   ADD COLUMN IF NOT EXISTS general_vector ARRAY<FLOAT64>;
 *
 *   ALTER TABLE `<project>.plans_dataset.plan_lots`
 *   ADD COLUMN IF NOT EXISTS lot_vector ARRAY<FLOAT64>;
 */
async function vectorizePlan(plNumber) {
  const bq      = makeBQ();
  const T_LOTS  = `\`${PROJECT_ID}.${BQ_DATASET_ID}.${LOTS_TABLE}\``;
  const T_DESIG = `\`${PROJECT_ID}.${BQ_DATASET_ID}.${DESIGNATION_TABLE}\``;

  console.log(`[Vectorizer] ═══ Starting vectorization for ${plNumber} ═══`);

  // ── Fetch all designations for this plan ─────────────────────────────────────
  const [desigRows] = await bq.query({
    query:    `SELECT designation, permitted_uses FROM ${T_DESIG} WHERE pl_number = @pl_number`,
    params:   { pl_number: plNumber },
    location: BQ_LOCATION,
  });

  if (!desigRows || desigRows.length === 0) {
    console.log('[Vectorizer] No designations found — skipping.');
    return;
  }
  console.log(`[Vectorizer] ${desigRows.length} designation(s) to vectorize.`);

  const vertex = new VertexAI({ project: PROJECT_ID, location: VERTEX_LOCATION });
  const model  = vertex.getGenerativeModel({ model: GEMINI_MODEL });

  // ── Phase A: Extract general_use (sequential — 1 Gemini call at a time) ──────────
  const phaseAResults = [];
  for (const row of desigRows) {
    const designation   = String(row.designation    ?? '');
    const permittedUses = String(row.permitted_uses ?? '');
    let   generalUse    = []; // string[]

    if (permittedUses.trim()) {
      try {
        const resp = await model.generateContent({
          contents: [{ role: 'user', parts: [{ text:
            `להלן טקסט שימושים מותרים בייעוד "${designation}":\n\n"""${permittedUses}"""\n\n` +
            `כלל: התעלם לגמרי מכל שורה או משפט המזכיר מספר תא שטח, מגרש או חלקה ספציפית או טווח מספרים ואל תחלץ ממנה שימושים.\n` +
            `מהשורות הכלליות בלבד (שאינן מתייחסות לתאי שטח), חלץ רשימה של ביטויים קצרים המתארים את השימושים המותרים.\n` +
            `החזר מערך JSON בלבד, ללא הסברה וללא בלוקי קוד.\n` +
            `דוגמא: ["מסחר קמעונאי", "בתי אוכל", "מרפאות", "משרדים", "חניה", "מחסנים"]`
          }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 2048 },
        });
        const raw     = resp.response.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '[]';
        const cleaned = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
        console.log(`[Vectorizer] Phase A raw for "${designation}": ${cleaned.slice(0, 200)}`);
        try {
          const parsed = JSON.parse(cleaned);
          generalUse = Array.isArray(parsed) ? parsed.map(String) : [];
          if (generalUse.length === 0) {
            console.warn(`[Vectorizer] Phase A empty array for "${designation}". Raw: ${cleaned.slice(0, 200)}`);
          }
        } catch (parseErr) {
          console.warn(`[Vectorizer] Phase A parse failed for "${designation}": ${parseErr.message}. Raw: ${cleaned.slice(0, 200)}`);
        }
      } catch (err) {
        console.warn(`[Vectorizer] Phase A error for "${designation}": ${err.message}`);
      }
    }
    phaseAResults.push({ designation, general_use: generalUse });
  }
  console.log('[Vectorizer] Phase A ✓ — general_use arrays extracted');

  // ── Phase B: Embed each designation (sequential — 1 embedding call at a time) ────
  const phaseBResults = [];
  for (const d of phaseAResults) {
    const embedText = `${d.designation}\n${d.general_use.join(', ')}`.trim();
    try {
      const vector = await getEmbeddingVector(embedText);
      phaseBResults.push({ ...d, general_vector: vector });
    } catch (err) {
      console.warn(`[Vectorizer] Phase B embedding error for "${d.designation}": ${err.message}`);
      phaseBResults.push({ ...d, general_vector: null });
    }
  }
  const embeddedCount = phaseBResults.filter((d) => d.general_vector).length;
  console.log(`[Vectorizer] Phase B ✓ — ${embeddedCount}/${phaseBResults.length} general_vectors generated`);

  // ── Phase C: UPDATE plan_designations (sequential — typically 10-15 rows) ─────
  for (const d of phaseBResults) {
    if (!d.general_vector) continue;
    const [job] = await bq.createQueryJob({
      query: `UPDATE ${T_DESIG}
              SET general_use = @general_use, general_vector = @general_vector
              WHERE pl_number = @pl_number AND designation = @designation`,
      params: {
        general_use:    d.general_use,
        general_vector: d.general_vector,
        pl_number:      plNumber,
        designation:    d.designation,
      },
      types:    { general_use: ['STRING'], general_vector: ['FLOAT64'] },
      location: BQ_LOCATION,
    });
    await job.getQueryResults();
  }
  console.log('[Vectorizer] Phase C ✓ — plan_designations updated');

  // ── Phase D: Copy general_vector → lot_vector for lots WITHOUT specific_use ────
  // Uses UPDATE...FROM JOIN syntax — BigQuery does NOT support correlated subqueries
  // in UPDATE SET clauses (would throw "Correlated subqueries...not supported").
  const [phaseD] = await bq.createQueryJob({
    query: `UPDATE ${T_LOTS} AS L
            SET L.lot_vector = D.general_vector
            FROM ${T_DESIG} AS D
            WHERE L.pl_number  = D.pl_number
              AND L.designation = D.designation
              AND L.pl_number  = @pl_number
              AND (L.specific_use IS NULL OR ARRAY_LENGTH(L.specific_use) = 0)`,
    params:   { pl_number: plNumber },
    location: BQ_LOCATION,
  });
  await phaseD.getQueryResults();
  console.log('[Vectorizer] Phase D ✓ — general_vector copied to lots with empty specific_use');

  // ── Phase E: Embed lots WITH specific_use, update in parallel ─────────────────
  const [lotsWithUse] = await bq.query({
    query: `SELECT lot_id, designation, specific_use
            FROM   ${T_LOTS}
            WHERE  pl_number = @pl_number
              AND  specific_use IS NOT NULL
              AND  ARRAY_LENGTH(specific_use) > 0`,
    params:   { pl_number: plNumber },
    location: BQ_LOCATION,
  });

  if (lotsWithUse && lotsWithUse.length > 0) {
    console.log(`[Vectorizer] Phase E — embedding ${lotsWithUse.length} lot(s) with specific_use (sequential)`);

    for (const row of lotsWithUse) {
      const designation = String(row.designation ?? '');
      const specificUse = Array.isArray(row.specific_use)
        ? row.specific_use.join(', ')
        : String(row.specific_use ?? '');
      const embedText   = `${designation}\n${specificUse}`.trim();
      const lotId       = String(row.lot_id);

      try {
        const vector = await getEmbeddingVector(embedText);
        const [job]  = await bq.createQueryJob({
          query: `UPDATE ${T_LOTS}
                  SET   lot_vector = @vector
                  WHERE pl_number = @pl_number AND lot_id = @lot_id`,
          params:   { vector, pl_number: plNumber, lot_id: lotId },
          types:    { vector: ['FLOAT64'] },
          location: BQ_LOCATION,
        });
        await job.getQueryResults();
      } catch (err) {
        console.warn(`[Vectorizer] Phase E lot ${lotId} failed: ${err.message}`);
      }
    }
  } else {
    console.log('[Vectorizer] Phase E — no lots with specific_use, skipped.');
  }

  console.log(`[Vectorizer] ✅ Vectorization complete — ${plNumber}`);
  console.log('[Vectorizer] ═════════════════════════════════════════════');
}

// ═══════════════════════════════════════════════════════════════════════════════
// ENTRY POINT
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Run the full extraction pipeline for a single GCS PDF.
 *
 * This is the core unit of work shared by:
 *   - the GCS finalize event handler (cloudEvent('processPlanpdf1')) below
 *   - the city-extractor Cloud Run Job (jobs/city-extractor/index.js)
 *
 * It does ONLY the extraction work (Gemini → BQ upserts → enrich → vectorize →
 * stamp version). It does NOT do filename guards, dedup, or skip-extraction
 * gating — those checks live in the callers, which know their own context.
 *
 * @param {{
 *   bucket: string,
 *   name: string,
 *   citySlug?: string | null,    // derived from name if omitted
 *   triggerSource?: string,      // 'gcs-event' | 'city-extractor-job'
 * }} ctx
 *
 * @returns {Promise<{
 *   pl_number: string,
 *   success: true,
 *   usage: { inputTokens: number, outputTokens: number, durationMs: number },
 * }>}
 */
async function extractOne(ctx) {
  const { bucket, name } = ctx;
  const triggerSource = ctx.triggerSource ?? 'gcs-event';
  // City slug is the first segment of the GCS path (e.g. "tel-aviv/instructions/foo.pdf").
  const citySlug = ctx.citySlug ?? name.split('/')[0] ?? null;
  const gcsUri = `gs://${bucket}/${name}`;

  let extractedPlNumber = null;
  let usage = { inputTokens: 0, outputTokens: 0, durationMs: 0 };

  try {
    const { output: geminiOutput, usage: geminiUsage } = await extractWithGemini(gcsUri);
    usage = geminiUsage;

    let plNumber = geminiOutput.metadata.pl_number;
    if (!plNumber || !/^\d{3}-\d{7}$/.test(plNumber)) {
      const match = name.match(/(\d{3}-\d{7})/);
      if (match) { plNumber = match[1]; console.log(`[Pipeline] pl_number from filename: ${plNumber}`); }
      else throw new Error(`[Pipeline] UNKNOWN plan number for ${name}. Aborting.`);
    }
    extractedPlNumber = plNumber;

    const processedAt = new Date().toISOString();

    const designationRecords = geminiOutput.designations_metadata.map((d) => ({
      pl_number: plNumber, designation: d.designation,
      permitted_uses: d.permitted_uses, instructions: d.instructions, processed_at: processedAt,
    }));

    const rawLotRecords = expandLots(geminiOutput.lot_groups, plNumber, processedAt);

    // Deduplicate by lot_id — if Gemini extracted the same lot_id twice (e.g. different
    // designation rows both containing lot "37"), keep the last occurrence and log a warning.
    const lotMap = new Map();
    for (const lot of rawLotRecords) lotMap.set(lot.lot_id, lot);
    const lotRecords = Array.from(lotMap.values());
    if (lotRecords.length !== rawLotRecords.length) {
      console.warn(`[Pipeline] Deduplicated lots: ${rawLotRecords.length} → ${lotRecords.length} (${rawLotRecords.length - lotRecords.length} duplicate lot_id(s) removed)`);
    }
    console.log(`[Pipeline] ${geminiOutput.lot_groups.length} groups → ${lotRecords.length} lots`);

    await upsertPlanMetadata({
      pl_number: plNumber, pl_name: geminiOutput.metadata.pl_name,
      district: geminiOutput.metadata.district, plan_type: geminiOutput.metadata.plan_type,
      city: geminiOutput.metadata.city,
      area_dunam: geminiOutput.metadata.area_dunam,
      coordinates_x: geminiOutput.metadata.coordinates.x,
      coordinates_y: geminiOutput.metadata.coordinates.y,
      vision_summary: geminiOutput.plan_analysis.vision_summary,
      main_provisions: geminiOutput.plan_analysis.main_provisions,
      source_gcs_uri: gcsUri, processed_at: processedAt,
    });
    await upsertPlanDesignations(designationRecords);
    await upsertPlanLots(lotRecords);

    console.log(
      `[Pipeline] ✅ SUCCESS — ${plNumber}` +
      ` | district: ${geminiOutput.metadata.district}` +
      ` | plan_type: ${geminiOutput.metadata.plan_type}` +
      ` | ${designationRecords.length} designations | ${lotRecords.length} lots`,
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

    // Step 8: Stamp ArcGIS version fields into plan_versions so the Express
    // server's staleness check clears on the next /api/get-plan. Mirrors the
    // TS pipeline in functions/src/index.ts (stampPlanVersion at step 8).
    try {
      await stampPlanVersion(plNumber, gcsUri);
    } catch (stampErr) {
      console.error(`[Pipeline] ⚠️ stampPlanVersion failed (non-fatal): ${stampErr instanceof Error ? stampErr.message : stampErr}`);
    }

    // Step 9: Best-effort telemetry. Used by costEstimator to refine future
    // estimates; failures must not affect the extraction outcome.
    await recordExtractTelemetry({
      plNumber, citySlug,
      inputTokens:  usage.inputTokens,
      outputTokens: usage.outputTokens,
      durationMs:   usage.durationMs,
      success:      true,
      errorMessage: null,
      triggerSource,
    });

    return { pl_number: plNumber, success: true, usage };
  } catch (err) {
    // Best-effort telemetry on failure — captures token cost incurred even
    // when extraction failed downstream of Gemini (e.g. BQ upsert errors).
    await recordExtractTelemetry({
      plNumber:     extractedPlNumber,
      citySlug,
      inputTokens:  usage.inputTokens,
      outputTokens: usage.outputTokens,
      durationMs:   usage.durationMs,
      success:      false,
      errorMessage: err instanceof Error ? err.message : String(err),
      triggerSource,
    });
    throw err;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// ENTRY POINT (GCS finalize event)
// ═══════════════════════════════════════════════════════════════════════════════

cloudEvent('processPlanpdf1', async (event) => {
  const file        = event.data;
  const bucket      = file.bucket;
  const name        = file.name;
  const contentType = file.contentType ?? '';

  if (!name.toLowerCase().endsWith('.pdf') || name.includes('docai-output/') || !name.includes('instructions/') || contentType !== 'application/pdf') {
    console.log(`[Pipeline] Skipping: ${name}`); return;
  }

  const gcsUri = `gs://${bucket}/${name}`;
  console.log('═══════════════════════════════════════════════');
  console.log(`[Pipeline] TRIGGERED — ${gcsUri}`);
  console.log('═══════════════════════════════════════════════');

  // ─── Hard skip: bulk-scrape uploads ────────────────────────────────────────
  // Set by the city-orchestrator Cloud Run Job via the scraper task body and
  // stamped onto GCS object metadata by plans-downloader. Means: "the operator
  // is downloading a whole city; do NOT auto-extract — they will trigger the
  // city-extractor Job manually after confirming the cost."
  // This check sits ABOVE the dedup/refresh block so a skip_extraction upload
  // is a hard no-op regardless of FORCE_REPROCESS or scraper-refresh.
  const skipExtract = file?.metadata?.skip_extraction === 'true';
  if (skipExtract) {
    console.log(`[Pipeline] SKIP — skip_extraction=true on ${name} (bulk scrape; awaiting manual extract)`);
    console.log('═══════════════════════════════════════════════');
    return;
  }

  // Dedup: skip if already processed.
  // Bypassed when FORCE_REPROCESS=true OR when the upload was made by the
  // scraper as a staleness-driven refresh (custom object metadata
  // `source=scraper-refresh`, stamped in plans-downloader-agent/src/download_manager.py).
  // In the refresh case we MUST re-run extraction so BigQuery reflects the
  // new PDF content and plan_versions gets stamped with the fresh version
  // numbers — otherwise the staleness banner never clears.
  const scraperRefresh = file?.metadata?.source === 'scraper-refresh';
  if (process.env.FORCE_REPROCESS !== 'true' && !scraperRefresh) {
    const plGuess = (name.match(/(\d{3}-\d{7})/) || [])[1];
    if (plGuess) {
      const exists = await checkMetadataExists(plGuess);
      if (exists) {
        console.log(`[Pipeline] SKIP — ${plGuess} already in plans_metadata`);
        console.log('═══════════════════════════════════════════════');
        return;
      }
    }
  } else if (scraperRefresh) {
    console.log(`[Pipeline] REFRESH — scraper-driven re-upload, forcing full re-extraction for ${name}`);
  }

  try {
    await extractOne({ bucket, name, triggerSource: 'gcs-event' });
  } catch (err) {
    console.error('[Pipeline] FATAL ERROR:', err);
    throw err;
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// EXPORTS — for re-use by the city-extractor Cloud Run Job and by tests
// ═══════════════════════════════════════════════════════════════════════════════

export {
  extractOne,
  checkMetadataExists,
  recordExtractTelemetry,
};
