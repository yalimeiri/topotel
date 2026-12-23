/**
 * compareSummary.js — Gemini summary for plan comparison / "Calculate Winner" results.
 *
 * Takes the structured winner analysis (mini-cells with per-subject winners)
 * and generates a Hebrew paragraph explaining which plan dominates and why.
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
      'אתה מנתח השוואת תוכניות בניין-עיר. המשתמש בחר תאים ממספר תוכניות שחלות על אותו שטח,',
      'והמערכת חישבה תאי-משנה (mini-cells) המייצגים את אזורי החפיפה. לכל תא-משנה קיים ניתוח',
      'של כל נושא (ייעוד, זכויות בנייה, שימושים, הוראות בינוי, מלונאות) עם ציון התוכנית המנצחת.',
      '',
      'כללים:',
      '1. ענה בעברית בלבד, 4-8 משפטים, ללא bullet points.',
      '2. ציין איזו תוכנית שולטת באופן כללי ומדוע (מבטלת תוכנית קודמת / חדשה יותר / מקור יחיד).',
      '3. הדגש הבדלים מהותיים בזכויות בנייה (גובה, קומות, אחוזי בנייה) ובשימושים מותרים.',
      '4. אם יש אזורים שבהם תוכנית אחת שולטת ואזורים שבהם אחרת — ציין זאת.',
      '5. אל תמציא נתונים שאינם מופיעים בקלט.',
      '6. אם אין מספיק נתוני AI לביצוע השוואה מלאה, ציין זאת בקצרה.',
    ].join('\n'),
    generationConfig: { temperature: 0.2, maxOutputTokens: 4096 },
  });
  return _model;
}

/**
 * Generate a Hebrew comparison summary from the winner analysis results.
 *
 * @param {{
 *   miniCells: Array<{id: string, sources: Array<{planNumber: string, cellNumber: number, cellProfile: object|null}>, winners: Array<{subject: string, winnerPlan: string, winnerValue: unknown, reason: string}>, areaSqm: number}>,
 *   contributingPlans: Array<{pl_number: string, pl_name?: string, approval_date?: string|null, station_desc?: string|null}>,
 * }} input
 * @returns {Promise<string|null>}
 */
export async function generateCompareSummary({ miniCells, contributingPlans }) {
  try {
    const model = getModel();
    if (!miniCells || miniCells.length === 0) return null;

    const planList = (contributingPlans ?? [])
      .map((p) => `- ${p.pl_number} | ${p.pl_name ?? ''} | אישור: ${p.approval_date ?? 'לא ידוע'} | סטטוס: ${p.station_desc ?? 'לא ידוע'}`)
      .join('\n');

    const overlapCells = miniCells.filter((mc) => mc.sources?.length > 1);
    const singleCells = miniCells.filter((mc) => mc.sources?.length === 1);

    const winnerSummary = {};
    for (const mc of overlapCells) {
      for (const w of (mc.winners ?? [])) {
        if (!winnerSummary[w.winnerPlan]) winnerSummary[w.winnerPlan] = { wins: 0, subjects: [] };
        winnerSummary[w.winnerPlan].wins++;
        winnerSummary[w.winnerPlan].subjects.push(w.subject);
      }
    }

    const userPrompt = [
      `השוואת ${contributingPlans.length} תוכניות:`,
      planList,
      '',
      `סה"כ ${miniCells.length} תאי-משנה (${overlapCells.length} עם חפיפה, ${singleCells.length} ללא).`,
      '',
      'סיכום ניצחונות:',
      ...Object.entries(winnerSummary).map(([plan, data]) =>
        `- ${plan}: ${data.wins} ניצחונות בנושאים: ${[...new Set(data.subjects)].join(', ')}`
      ),
      '',
      'פירוט תאי חפיפה:',
      '```json',
      JSON.stringify(
        overlapCells.map((mc) => ({
          id: mc.id,
          areaSqm: Math.round(mc.areaSqm),
          sources: mc.sources?.map((s) => `${s.planNumber}/${s.cellNumber}`),
          winners: mc.winners?.map((w) => ({
            subject: w.subject,
            winner: w.winnerPlan,
            reason: w.reason,
          })),
        })),
        null, 2,
      ).slice(0, 40_000),
      '```',
      '',
      'סכם בעברית: איזו תוכנית שולטת, מדוע, ומה ההבדלים העיקריים.',
    ].filter(Boolean).join('\n');

    const result = await model.generateContent({
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    });
    const text = result?.response?.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text ?? null;
    return text ? text.trim() : null;
  } catch (err) {
    console.error('[compareSummary] generation failed (non-fatal):', err?.message ?? err);
    return null;
  }
}
