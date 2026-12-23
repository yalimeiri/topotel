/**
 * aggregatedSummary.js — single-shot Gemini summary for the merged ruleset
 * returned by planMerge.js.
 *
 * Lazy-init Vertex client mirrors the pattern in chat.js so we don't pay the
 * cost (or fail at import time) on servers running without Vertex creds.
 */

import { VertexAI } from '@google-cloud/vertexai';

let _model = null;

function cfg() {
  return {
    keyFile:     process.env.GCP_KEY_FILE,
    projectId:   process.env.GCP_PROJECT_ID,
    vertexLoc:   process.env.VERTEX_LOCATION ?? 'us-central1',
    geminiModel: process.env.GEMINI_MODEL    ?? 'gemini-2.5-flash',
  };
}

function getModel() {
  if (_model) return _model;
  const c = cfg();
  if (!c.projectId) throw new Error('GCP_PROJECT_ID not configured');
  const vertex = new VertexAI({
    project:  c.projectId,
    location: c.vertexLoc,
    googleAuthOptions: c.keyFile ? { keyFilename: c.keyFile } : undefined,
  });
  _model = vertex.getGenerativeModel({
    model: c.geminiModel,
    systemInstruction: [
      'אתה מסכם הוראות תכנון ובנייה משולבות מתוך מספר תוכניות בניין-עיר תקפות שחלות על אותה נקודה.',
      'המשתמש בוחר נקודה (או שטח) במפה. אנו מספקים את ה-merged JSON שכבר מאחד את הכללים מהתוכניות התקפות,',
      'כשהתוכנית החדשה ביותר גוברת לכל שדה ובמקרה של ערך חסר חוזרים אחורה לפי תאריך אישור.',
      '',
      'כללים:',
      '1. ענה בעברית בלבד, 4-7 משפטים, ללא bullet points או רשימות.',
      '2. התמקד במה שמותר עכשיו בנקודה הזו: גובה / מספר קומות, אחוזי בינוי, שימושים מותרים, וההגבלות העיקריות.',
      '3. אם יש 2+ תוכניות, ציין במפורש שהמידע מאחד אותן וציין כמה תוכניות תרמו.',
      '4. ציין את התוכנית הראשית (החדשה ביותר) במספרה כשאתה מציין כללים מרכזיים.',
      '5. אל תמציא מספרים או הוראות שאינם מופיעים ב-merged JSON.',
      '6. אם נתון מסוים אינו זמין במאגר ה-AI, ציין זאת בקצרה במקום לנחש.',
    ].join('\n'),
    generationConfig: { temperature: 0.2, maxOutputTokens: 1024 },
  });
  return _model;
}

/**
 * Generate a Hebrew summary from the merged insights + the contributing plan
 * list. Returns null if Vertex isn't configured or the call fails — callers
 * MUST treat the AI summary as best-effort enrichment, never as the source of
 * truth for the JSON itself.
 *
 * @param {{
 *   merged: object,
 *   contributingPlans: Array<{pl_number:string, pl_name?:string, approval_date?:string|null, station_desc?:string|null, has_insights?:boolean}>,
 *   point?: { lng:number, lat:number },
 *   geometryKind?: 'point' | 'polygon',
 * }} input
 * @returns {Promise<string|null>}
 */
export async function generateAggregatedSummary({ merged, contributingPlans, point, geometryKind = 'point' }) {
  try {
    const model = getModel();
    const used = (contributingPlans ?? []).filter((p) => p?.has_insights);
    if (used.length === 0) return null;

    const planList = used
      .map((p) => `- ${p.pl_number} | ${p.pl_name ?? ''} | אישור: ${p.approval_date ?? 'לא ידוע'}`)
      .join('\n');

    const userPrompt = [
      `סוג בחירה: ${geometryKind === 'polygon' ? 'שטח שצויר' : 'נקודה'}.`,
      point ? `נקודה: lng=${point.lng}, lat=${point.lat}.` : '',
      `מספר תוכניות מאוחדות: ${used.length}.`,
      'תוכניות תורמות (חדשה→ישנה):',
      planList,
      '',
      'merged JSON (כללים נוכחיים שהוסקו עם newest-wins + fallback):',
      '```json',
      JSON.stringify(merged, null, 2).slice(0, 60_000), // cap context size
      '```',
      '',
      'סכם בקצרה את הכללים הנוכחיים החלים על הנקודה/השטח הזה.',
    ].filter(Boolean).join('\n');

    const result = await model.generateContent({
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    });
    const text = result?.response?.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text ?? null;
    return text ? text.trim() : null;
  } catch (err) {
    console.error('[aggregatedSummary] generation failed (non-fatal):', err?.message ?? err);
    return null;
  }
}
