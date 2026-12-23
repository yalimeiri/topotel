/**
 * GeminiExtractor.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Compact two-part extraction strategy:
 *
 *   designations_metadata  — VERBATIM copy of section 4.X.1 + 4.X.2 per designation.
 *   lot_groups             — compact lot-ID ranges from Table 3.1. Node.js expands.
 *
 * Verbatim extraction (no summarisation) ensures legal accuracy.
 * Compact lot_groups keep Gemini output small regardless of plan size.
 */

import { VertexAI } from '@google-cloud/vertexai';
import type { GeminiRichOutput } from '../types.js';

// ─── Config ──────────────────────────────────────────────────────────────────

const PROJECT_ID = process.env.GCP_PROJECT_ID!;
const LOCATION   = process.env.VERTEX_LOCATION ?? 'us-central1';
const MODEL      = process.env.GEMINI_MODEL    ?? 'gemini-2.5-flash';
const KEY_FILE   = process.env.GOOGLE_APPLICATION_CREDENTIALS;

if (KEY_FILE) process.env.GOOGLE_APPLICATION_CREDENTIALS = KEY_FILE;

// ─── System Prompt ───────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `אתה מחלץ נתונים ממסמכי תכנון עירוני ישראליים. תפקידך הוא להעתיק טקסט במדויק — לא לסכם, לא לפרש, לא לנסח מחדש.

### שלב 1: מטא-דאטה וסיכום

חלץ את הפרטים הבאים לאובייקט "metadata":
- pl_number: מספר התוכנית בפורמט ArcGIS — בדיוק 3 ספרות, מקף, 7 ספרות (לדוגמה: "102-0055277"). חפש "מספר תוכנית" או "מס' תוכנית" בראש המסמך.
- pl_name: שם התוכנית הרשמי המלא בעברית כפי שכתוב במסמך.
- district: המחוז (לדוגמה: "צפון", "מרכז", "דרום", "ירושלים"). מופיע בדרך כלל בעמוד 1 ליד שם התוכנית.
- plan_type: סוג התוכנית (לדוגמה: "תכנית מפורטת", "תכנית מתאר מקומית"). חפש בסעיף 1 ("זיהוי וסיווג התוכנית"), שורה "סוג תוכנית".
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
- instructions: העתק את הטקסט המלא מסעיף 4.X.2 ("הוראות") — כל מילה, כל פסיק, כל סעיף — כפי שכתוב במסמך. לא לשנות דבר.

כלל: ייעוד המופיע פעמיים בטבלה — מופיע פעם אחת בלבד ב-designations_metadata.

### שלב 3: קיבוצי תאי שטח (lot_groups)

מקור יחיד מותר: הטבלה הראשונה בלבד בסעיף 3.1 — זו הטבלה בעלת שתי עמודות: ייעוד | תאי שטח.

⛔ תנאי עצירה חד ובלתי ניתן לוויתור:
- אם אתה רואה את כותרת העמודה "סימון בתשריט" — עצור מיידית. זו טבלת סימונים למפה ואין לכלול את נתוניה ב-lot_groups.
- אם אתה רואה את כותרת העמודה "תאי שטח כפופים" — עצור מיידית. טבלה זו שייכת לאיגרות ואין לדלל ממנה.
- הטבלה הנכונה מסתיימת כאשר רשימת הייעודים (מגורים, תעסוקה, שטחים פתוחים...) מסתיימת. הטבלה הבאה באותו עמוד היא למפת בלבד — דלג עליה.

עבור כל שורה בטבלה הראשונה (לפני עצירת הסימון) ספק:
- lot_id: מחרוזת (תמיד במרכאות ב-JSON): מספר תא השטח או הטווח בדיוק כפי שכתוב בטבלה (לדוגמה: "1101-1180", "301 - 323", "205", "305, 306", "37A").
  ⚠️ בטווחים חובה להשאיר את המקף/מקף הארוך בין שני הקצוות — אסור לצמצם טווח לספרה אחת ממוזגת (למשל אסור "111106" במקום 106 עד 111).
  ⚠️ אין לפרט טווחים למערך תאים — הקוד ירחיב. רשום בדיוק מה שבטבלה כולל מקפים ופסיקים כפי שמופיעים.
  ⚠️ אם מספר התא כולל אות (למשל "37A") — שמור אותה.
- designation: שם הייעוד של שורה זו — חייב להיות זהה לאחד השמות ב-designations_metadata.

בדיקה פנימית לפני וידוא: "האם עצרתי לפני השורה שכותרתה סימון בתשריט?" אם כן — המשך. אם לא — חתוך את המערך לגבול הנכון.

### כללי פלט

- החזר אובייקט JSON בלבד. ללא Markdown, ללא גושי קוד, ללא הסברים.
- כל טקסט עברי — כפי שהוא, UTF-8. אסור להמיר לאנגלית.
- מספרים חסרים: 0. מחרוזות חסרות: "".
- אם אין טבלת תאי שטח — מערכים ריקים.`;

// ─── Sanitiser ────────────────────────────────────────────────────────────────

function toNum(value: unknown): number {
  const n = Number(value);
  return isNaN(n) ? 0 : n;
}

function normalizeLotGroupId(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value));
  return String(value).trim();
}

function sanitise(raw: Record<string, unknown>): GeminiRichOutput {
  const meta     = (raw?.metadata      ?? {}) as Record<string, unknown>;
  const analysis = (raw?.plan_analysis  ?? {}) as Record<string, unknown>;
  const coords   = (meta?.coordinates   ?? {}) as Record<string, unknown>;

  const designations = Array.isArray(raw?.designations_metadata)
    ? (raw.designations_metadata as Record<string, unknown>[]).map((d) => ({
        designation:    String(d.designation    ?? ''),
        permitted_uses: String(d.permitted_uses ?? ''),
        instructions:   String(d.instructions   ?? ''),
      }))
    : [];

  const lotGroups = Array.isArray(raw?.lot_groups)
    ? (raw.lot_groups as Record<string, unknown>[]).map((g) => ({
        lot_id:      normalizeLotGroupId(g.lot_id),
        designation: String(g.designation ?? ''),
      }))
    : [];

  return {
    metadata: {
      pl_number:   String(meta.pl_number  ?? ''),
      pl_name:     String(meta.pl_name    ?? ''),
      district:    String(meta.district   ?? ''),
      plan_type:   String(meta.plan_type  ?? ''),
      area_dunam:  toNum(meta.area_dunam),
      coordinates: {
        x: toNum(coords.x ?? coords.X),
        y: toNum(coords.y ?? coords.Y),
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

// ─── Extraction ───────────────────────────────────────────────────────────────

export async function extractWithGemini(gcsUri: string): Promise<GeminiRichOutput> {
  const vertex = new VertexAI({ project: PROJECT_ID, location: LOCATION });
  const model  = vertex.getGenerativeModel({ model: MODEL });

  console.log('[Gemini] Sending multimodal request for:', gcsUri);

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
        maxOutputTokens:  32768, // raised: verbatim text per designation is longer
        // Note: responseSchema omitted — requires vertexai SDK >=1.9.0
      },
    });

    const candidate = response.response.candidates?.[0];
    if (!candidate) {
      const blockReason = (response.response as any).promptFeedback?.blockReason ?? 'unknown';
      throw new Error(`[Gemini] No candidates returned. Block reason: ${blockReason}`);
    }

    rawText = candidate.content?.parts?.[0]?.text ?? '';
    const finishReason = (candidate as any).finishReason;
    console.log(`[Gemini] Raw response: ${rawText.length} chars | finishReason: ${finishReason}`);

    if (finishReason === 'MAX_TOKENS') {
      console.warn('[Gemini] ⚠️ Response cut off at MAX_TOKENS — output may be incomplete!');
    }

  } catch (err) {
    if (err instanceof Error && err.message.startsWith('[Gemini]')) throw err;
    throw new Error(
      `[Gemini] API call failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // Strip markdown fences as a safety net
  rawText = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();

  if (!rawText) {
    throw new Error('[Gemini] Empty response received — cannot proceed.');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch (_) {
    console.error('[Gemini] JSON parse failed. Full raw output:\n', rawText.slice(0, 2000));
    console.warn('[Gemini] Retrying with strict JSON extraction prompt…');
    try {
      parsed = await retryJsonExtraction(model, rawText);
    } catch (retryErr) {
      throw new Error(
        `[Gemini] JSON parse still failed after retry: ${retryErr instanceof Error ? retryErr.message : String(retryErr)}`,
      );
    }
  }

  const output = sanitise(parsed);

  console.log(
    `[Gemini] Extracted pl_number: ${output.metadata.pl_number}` +
    ` | district: ${output.metadata.district}` +
    ` | plan_type: ${output.metadata.plan_type}` +
    ` | ${output.designations_metadata.length} designations` +
    ` | ${output.lot_groups.length} lot groups`,
  );

  return output;
}

// ─── Retry on bad JSON ────────────────────────────────────────────────────────

async function retryJsonExtraction(
  model:          ReturnType<VertexAI['getGenerativeModel']>,
  previousOutput: string,
): Promise<Record<string, unknown>> {
  const retryPrompt =
    `The text below should be a JSON object but has formatting issues. ` +
    `Extract and return ONLY the valid JSON object — no markdown, no explanation, no extra text.\n\n` +
    `Text:\n${previousOutput.slice(0, 3000)}\n\nReturn ONLY valid JSON:`;

  const response = await model.generateContent({
    contents: [{ role: 'user', parts: [{ text: retryPrompt }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json' },
  });

  const text  = response.response.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  const clean = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  return JSON.parse(clean) as Record<string, unknown>;
}
