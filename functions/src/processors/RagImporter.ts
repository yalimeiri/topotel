/**
 * RagImporter.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Imports plan files into the correct district-based Vertex AI RAG Engine corpus.
 *
 * For each plan, imports:
 *   1. The insight .txt file (always — guaranteed success)
 *   2. The raw PDF (best-effort — may fail for scanned docs)
 *
 * District resolution uses plan-number prefix mapping.
 * Skips silently when RAG_CORPORA is not configured.
 */

import { GoogleAuth } from 'google-auth-library';

const PROJECT_ID = process.env.GCP_PROJECT_ID!;
const RAG_LOC    = process.env.RAG_LOCATION ?? process.env.VERTEX_LOCATION ?? 'europe-west4';
const BUCKET     = process.env.GCS_BUCKET_NAME ?? 'topotel-plans';

let _authClient: Awaited<ReturnType<GoogleAuth['getClient']>> | null = null;

async function getToken(): Promise<string> {
  if (!_authClient) {
    const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' });
    _authClient = await auth.getClient();
  }
  const tok = await _authClient.getAccessToken();
  if (!tok.token) throw new Error('Could not obtain GCP access token for RAG import');
  return tok.token;
}

// Inline prefix-to-district mapping (same as server/rag-districts.js)
// Kept inline to avoid cross-package import in Cloud Functions
const PREFIX_TO_DISTRICT: Record<string, string> = {
  '000': 'merkaz', '001': 'merkaz',
  '101': 'yerushalayim', '102': 'yerushalayim',
  '201': 'tzafon', '202': 'tzafon', '211': 'tzafon', '212': 'tzafon',
  '213': 'tzafon', '214': 'tzafon', '215': 'tzafon', '216': 'tzafon',
  '217': 'tzafon', '218': 'tzafon', '219': 'tzafon', '220': 'tzafon',
  '253': 'haifa', '254': 'haifa', '255': 'haifa',
  '301': 'haifa', '302': 'haifa', '303': 'haifa', '304': 'haifa',
  '351': 'merkaz', '352': 'merkaz', '353': 'merkaz', '354': 'merkaz',
  '401': 'tel_aviv', '402': 'tel_aviv', '403': 'tel_aviv', '404': 'tel_aviv',
  '405': 'tel_aviv', '406': 'tel_aviv', '407': 'tel_aviv',
  '408': 'merkaz',
  '409': 'tel_aviv', '410': 'tel_aviv', '411': 'tel_aviv', '412': 'tel_aviv',
  '413': 'merkaz', '414': 'merkaz', '415': 'merkaz', '416': 'merkaz',
  '417': 'merkaz', '418': 'merkaz', '419': 'merkaz', '420': 'merkaz',
  '421': 'merkaz', '422': 'merkaz', '423': 'merkaz', '424': 'merkaz',
  '425': 'merkaz', '426': 'merkaz',
  '450': 'merkaz', '451': 'merkaz', '452': 'merkaz', '453': 'merkaz',
  '454': 'merkaz', '455': 'merkaz', '456': 'merkaz', '457': 'merkaz',
  '501': 'tel_aviv', '502': 'tel_aviv', '503': 'tel_aviv', '504': 'tel_aviv',
  '505': 'tel_aviv', '506': 'tel_aviv', '507': 'tel_aviv', '508': 'tel_aviv',
  '551': 'tel_aviv', '552': 'tel_aviv', '553': 'tel_aviv', '554': 'tel_aviv',
  '555': 'tel_aviv', '599': 'tel_aviv',
  '601': 'darom', '602': 'darom', '603': 'darom', '604': 'darom',
  '605': 'darom', '606': 'darom', '607': 'darom', '624': 'darom',
  '990': 'merkaz',
};

function resolveDistrict(plNumber: string): string {
  const prefix = plNumber.slice(0, 3);
  return PREFIX_TO_DISTRICT[prefix] ?? 'merkaz';
}

function parseRagCorpora(): Record<string, string> {
  const json = process.env.RAG_CORPORA;
  if (json) {
    try { return JSON.parse(json); } catch { /* fall through */ }
  }
  return {};
}

async function fireImport(corpusName: string, gcsUris: string[], token: string): Promise<string | null> {
  const url = `https://${RAG_LOC}-aiplatform.googleapis.com/v1/${corpusName}/ragFiles:import`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      importRagFilesConfig: {
        gcsSource: { uris: gcsUris },
        ragFileTransformationConfig: {
          ragFileChunkingConfig: {
            fixedLengthChunking: { chunkSize: 1024, chunkOverlap: 200 },
          },
        },
        maxEmbeddingRequestsPerMin: 900,
      },
    }),
  });

  const data = await res.json() as Record<string, unknown>;
  if (!res.ok) {
    const errDetail = (data.error as Record<string, unknown>) ?? data;
    throw new Error(`RAG import API ${res.status}: ${JSON.stringify(errDetail).slice(0, 300)}`);
  }
  return (data.name as string) ?? null;
}

/**
 * Import a plan's insight .txt file and raw PDF into the correct district corpus.
 * Fire-and-forget — doesn't wait for import completion.
 */
export async function importFileToRagCorpus(gcsUri: string, plNumber?: string): Promise<void> {
  const corpora = parseRagCorpora();
  if (!Object.keys(corpora).length) {
    console.log('[RagImporter] RAG_CORPORA not set — skipping');
    return;
  }

  // Resolve plan number from URI if not provided
  const pl = plNumber ?? gcsUri.match(/(\d{3}-\d{7})/)?.[1];
  if (!pl) {
    console.log(`[RagImporter] Could not extract plan number from ${gcsUri} — skipping`);
    return;
  }

  const district = resolveDistrict(pl);
  const corpusName = corpora[district];
  if (!corpusName) {
    console.log(`[RagImporter] No corpus for district "${district}" — skipping`);
    return;
  }

  const token = await getToken();

  // 1. Import insight .txt file (always)
  const insightUri = `gs://${BUCKET}/rag-insights/${pl}.txt`;
  try {
    const opName = await fireImport(corpusName, [insightUri], token);
    console.log(`[RagImporter] Insight import started for ${pl} → ${district} — op: ${opName}`);
  } catch (err) {
    console.error(`[RagImporter] Insight import failed for ${pl}: ${err instanceof Error ? err.message : err}`);
  }

  // 2. Import raw PDF (best-effort)
  try {
    const opName = await fireImport(corpusName, [gcsUri], token);
    console.log(`[RagImporter] PDF import started for ${pl} → ${district} — op: ${opName}`);
  } catch (err) {
    console.error(`[RagImporter] PDF import failed (best-effort) for ${pl}: ${err instanceof Error ? err.message : err}`);
  }
}
