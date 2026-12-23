/**
 * PlanVectorizer.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Step 7 of the pipeline: generates semantic vector embeddings for plan data.
 *
 * Pipeline:
 *   Phase A  Gemini (parallel)        → general_use: 2-sentence Hebrew summary per designation
 *   Phase B  Vertex text-embedding-004 → general_vector: float[256] per designation
 *   Phase C  BigQuery UPDATE           → plan_designations.general_use + general_vector
 *   Phase D  BigQuery SQL JOIN         → plan_lots.lot_vector = general_vector (no specific_use)
 *   Phase E  Vertex + BigQuery         → plan_lots.lot_vector = embed(designation+specific_use)
 *
 * ⚠️ BigQuery schema — run once if tables already exist:
 *   ALTER TABLE `<project>.plans_dataset.plan_designations`
 *   ADD COLUMN IF NOT EXISTS general_use    STRING,
 *   ADD COLUMN IF NOT EXISTS general_vector ARRAY<FLOAT64>;
 *
 *   ALTER TABLE `<project>.plans_dataset.plan_lots`
 *   ADD COLUMN IF NOT EXISTS lot_vector ARRAY<FLOAT64>;
 */

import { VertexAI }    from '@google-cloud/vertexai';
import { BigQuery }    from '@google-cloud/bigquery';
import { GoogleAuth }  from 'google-auth-library';

// ─── Config ───────────────────────────────────────────────────────────────────

const PROJECT_ID    = process.env.GCP_PROJECT_ID!;
const VERTEX_LOC    = process.env.VERTEX_LOCATION  ?? 'us-central1';
const MODEL         = process.env.GEMINI_MODEL     ?? 'gemini-2.5-flash';
const DATASET_ID    = process.env.BQ_DATASET_ID    ?? 'plans_dataset';
const BQ_LOC        = process.env.BQ_LOCATION      ?? 'me-west1';

// Embedding model is always called from us-central1 regardless of BQ region.
const EMBED_ENDPOINT = (projectId: string) =>
  `https://us-central1-aiplatform.googleapis.com/v1/projects/${projectId}` +
  `/locations/us-central1/publishers/google/models/text-embedding-004:predict`;

const LOTS_TABLE  = 'plan_lots';
const DESIG_TABLE = 'plan_designations';

// ─── Auth singleton ───────────────────────────────────────────────────────────

let _authClient: Awaited<ReturnType<GoogleAuth['getClient']>> | null = null;

async function getAuthToken(): Promise<string> {
  if (!_authClient) {
    const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' });
    _authClient = await auth.getClient();
  }
  const token = await _authClient.getAccessToken();
  if (!token.token) throw new Error('[Vectorizer] Could not obtain access token');
  return token.token;
}

// ─── Embedding helper ─────────────────────────────────────────────────────────

/**
 * Generates a 256-dimensional embedding for the given text using
 * Vertex AI text-embedding-004 via REST.
 *
 * Hebrew text is fully supported (multilingual model).
 */
export async function getEmbeddingVector(text: string): Promise<number[]> {
  const token = await getAuthToken();

  const res = await fetch(EMBED_ENDPOINT(PROJECT_ID), {
    method:  'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body:    JSON.stringify({
      instances:  [{ content: text }],
      parameters: { outputDimensionality: 256 },
    }),
  });

  const data = await res.json() as {
    predictions?: Array<{ embeddings: { values: number[] } }>;
    error?: { message: string };
  };

  if (!res.ok) {
    throw new Error(
      `[Vectorizer] Embedding API ${res.status}: ` +
      JSON.stringify(data.error ?? data).slice(0, 300),
    );
  }
  return data.predictions![0].embeddings.values; // number[256]
}

// ─── Main function ────────────────────────────────────────────────────────────

/**
 * Vectorizes all designations and lots for a single plan.
 *
 * Call this after enrichPlanLots() has finished for the same plNumber.
 */
export async function vectorizePlan(plNumber: string): Promise<void> {
  const bq      = new BigQuery({ projectId: PROJECT_ID, location: BQ_LOC });
  const T_LOTS  = `\`${PROJECT_ID}.${DATASET_ID}.${LOTS_TABLE}\``;
  const T_DESIG = `\`${PROJECT_ID}.${DATASET_ID}.${DESIG_TABLE}\``;

  console.log(`[Vectorizer] ═══ Starting vectorization for ${plNumber} ═══`);

  // ── Fetch designations ──────────────────────────────────────────────────────
  const [desigRows] = await bq.query({
    query:    `SELECT designation, permitted_uses FROM ${T_DESIG} WHERE pl_number = @pl_number`,
    params:   { pl_number: plNumber },
    location: BQ_LOC,
  });

  if (!desigRows || desigRows.length === 0) {
    console.log('[Vectorizer] No designations found — skipping.');
    return;
  }
  console.log(`[Vectorizer] ${desigRows.length} designation(s) to vectorize.`);

  const vertex = new VertexAI({ project: PROJECT_ID, location: VERTEX_LOC });
  const model  = vertex.getGenerativeModel({ model: MODEL });

  // ── Phase A: Extract general_use as array of use-phrases (parallel Gemini calls) ──
  const phaseAResults = await Promise.all(
    desigRows.map(async (row) => {
      const designation   = String(row.designation    ?? '');
      const permittedUses = String(row.permitted_uses ?? '');
      let   generalUse: string[] = [];

      if (permittedUses.trim()) {
        try {
          const resp = await model.generateContent({
            contents: [{
              role: 'user',
              parts: [{ text:
                `להלן טקסט שימושים מותרים בייעוד "${designation}":\n\n"""${permittedUses}"""\n\n` +
                `כלל: התעלם לגמרי מכל שורה או משפט המזכיר מספר תא שטח, מגרש או חלקה ספציפית או טווח מספרים ואל תחלץ ממנה שימושים.\n` +
                `מהשורות הכלליות בלבד (שאינן מתייחסות לתאי שטח ספציפיים), חלץ רשימה של ביטויים קצרים המתארים את השימושים המותרים.\n` +
                `החזר מערך JSON בלבד, ללא הסברה ולא בלוקי קוד.\n` +
                `דוגמא: ["מסחר קמעונאי", "בתי אוכל", "מרפאות", "משרדים", "חניה", "מחסנים"]`,
              }],
            }],
            generationConfig: { temperature: 0, maxOutputTokens: 512 },
          });
          const raw     = resp.response.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '[]';
          const cleaned = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
          const parsed  = JSON.parse(cleaned) as unknown;
          generalUse = Array.isArray(parsed) ? (parsed as unknown[]).map(String) : [];
        } catch (err) {
          console.warn(`[Vectorizer] Phase A error for "${designation}": ${(err as Error).message}`);
        }
      }

      return { designation, general_use: generalUse };
    }),
  );
  console.log('[Vectorizer] Phase A ✓ — general_use arrays extracted');


  // ── Phase B: embed each designation (parallel) ──────────────────────────────
  const phaseBResults = await Promise.all(
    phaseAResults.map(async (d) => {
      const embedText = `${d.designation}\n${d.general_use.join(', ')}`.trim();
      try {
        const vector = await getEmbeddingVector(embedText);
        return { ...d, general_vector: vector };
      } catch (err) {
        console.warn(`[Vectorizer] Phase B embedding error for "${d.designation}": ${(err as Error).message}`);
        return { ...d, general_vector: null as number[] | null };
      }
    }),
  );
  const ok = phaseBResults.filter((d) => d.general_vector).length;
  console.log(`[Vectorizer] Phase B ✓ — ${ok}/${phaseBResults.length} general_vectors generated`);

  // ── Phase C: UPDATE plan_designations (sequential — 10-15 rows typical) ─────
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
      location: BQ_LOC,
    });
    await job.getQueryResults();
  }
  console.log('[Vectorizer] Phase C ✓ — plan_designations updated');

  // ── Phase D: copy general_vector → lot_vector for lots without specific_use ──
  // Uses UPDATE...FROM JOIN syntax — BigQuery does NOT support correlated subqueries
  // in UPDATE SET clauses ("Correlated subqueries that reference other tables are
  // not supported unless they can be de-correlated").
  const [phaseD] = await bq.createQueryJob({
    query: `UPDATE ${T_LOTS} AS L
            SET L.lot_vector = D.general_vector
            FROM ${T_DESIG} AS D
            WHERE L.pl_number  = D.pl_number
              AND L.designation = D.designation
              AND L.pl_number  = @pl_number
              AND (L.specific_use IS NULL OR ARRAY_LENGTH(L.specific_use) = 0)`,
    params:   { pl_number: plNumber },
    location: BQ_LOC,
  });
  await phaseD.getQueryResults();
  console.log('[Vectorizer] Phase D ✓ — general_vector copied to lots with empty specific_use');

  // ── Phase E: embed lots WITH specific_use (parallel) ────────────────────────
  const [lotsWithUse] = await bq.query({
    query: `SELECT lot_id, designation, specific_use
            FROM   ${T_LOTS}
            WHERE  pl_number = @pl_number
              AND  specific_use IS NOT NULL
              AND  ARRAY_LENGTH(specific_use) > 0`,
    params:   { pl_number: plNumber },
    location: BQ_LOC,
  });

  if (lotsWithUse && lotsWithUse.length > 0) {
    console.log(`[Vectorizer] Phase E — embedding ${lotsWithUse.length} lot(s) with specific_use`);

    await Promise.all(
      lotsWithUse.map(async (row) => {
        const designation = String(row.designation ?? '');
        const specificUse = Array.isArray(row.specific_use)
          ? (row.specific_use as string[]).join(', ')
          : String(row.specific_use ?? '');
        const lotId = String(row.lot_id);

        try {
          const vector = await getEmbeddingVector(`${designation}\n${specificUse}`.trim());
          const [job]  = await bq.createQueryJob({
            query: `UPDATE ${T_LOTS}
                    SET   lot_vector = @vector
                    WHERE pl_number = @pl_number AND lot_id = @lot_id`,
            params:   { vector, pl_number: plNumber, lot_id: lotId },
            types:    { vector: ['FLOAT64'] },
            location: BQ_LOC,
          });
          await job.getQueryResults();
        } catch (err) {
          console.warn(`[Vectorizer] Phase E lot ${lotId} failed: ${(err as Error).message}`);
        }
      }),
    );
  } else {
    console.log('[Vectorizer] Phase E — no lots with specific_use, skipped.');
  }

  console.log(`[Vectorizer] ✅ Vectorization complete — ${plNumber}`);
  console.log('[Vectorizer] ═════════════════════════════════════════════');
}
