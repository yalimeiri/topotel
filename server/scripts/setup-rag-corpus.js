/**
 * setup-rag-corpus.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Creates 6 district-based RAG Engine corpora (one per Israeli planning district)
 * and outputs the RAG_CORPORA JSON for server/.env.
 *
 * Usage:
 *   node server/scripts/setup-rag-corpus.js              # create all 6 corpora
 *   node server/scripts/setup-rag-corpus.js --delete-old  # also delete the old single corpus
 *
 * Prerequisites:
 *   - server/.env with GCP_PROJECT_ID, GCP_KEY_FILE
 *   - aiplatform.googleapis.com enabled
 *   - Service account with roles/aiplatform.user
 *
 * After running, copy the printed RAG_CORPORA line into server/.env
 */

import dotenv from 'dotenv';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { GoogleAuth } from 'google-auth-library';
import { DISTRICTS, DISTRICT_LABELS } from '../rag-districts.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, '..', '.env') });

const PROJECT_ID = process.env.GCP_PROJECT_ID;
const KEY_FILE   = process.env.GCP_KEY_FILE;
const LOCATION   = process.env.RAG_LOCATION ?? process.env.VERTEX_LOCATION ?? 'europe-west4';

const BASE_URL = `https://${LOCATION}-aiplatform.googleapis.com/v1beta1`;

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

async function apiCall(method, url, body = null) {
  const token = await getToken();
  const opts = {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`API ${res.status}: ${JSON.stringify(data.error ?? data).slice(0, 500)}`);
  }
  return data;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ─── Corpus Creation ─────────────────────────────────────────────────────────

async function createCorpus(districtKey) {
  const label = DISTRICT_LABELS[districtKey] ?? districtKey;
  const displayName = `topotel_${districtKey}`;
  const description = `תוכניות בנייה - מחוז ${label} | Topotel urban planning docs — ${districtKey} district`;

  console.log(`  Creating corpus: ${displayName} (${label})...`);

  const url = `${BASE_URL}/projects/${PROJECT_ID}/locations/${LOCATION}/ragCorpora`;
  const operation = await apiCall('POST', url, { display_name: displayName, description });

  // Poll until done
  const opUrl = operation.name.startsWith('http')
    ? operation.name
    : `https://${LOCATION}-aiplatform.googleapis.com/v1beta1/${operation.name}`;

  for (let i = 0; i < 60; i++) {
    await sleep(5000);
    const op = await apiCall('GET', opUrl);
    if (op.done) {
      if (op.error) throw new Error(`Create failed: ${JSON.stringify(op.error)}`);
      const corpusName = op.response?.name ?? op.metadata?.resource;
      if (!corpusName) throw new Error('Could not extract corpus name from operation response');
      console.log(`  ✓ ${districtKey}: ${corpusName}`);
      return corpusName;
    }
    process.stdout.write('.');
  }
  throw new Error(`Create timed out for ${districtKey}`);
}

// ─── Delete old corpus ───────────────────────────────────────────────────────

async function deleteCorpus(corpusName) {
  console.log(`\nDeleting old corpus: ${corpusName}...`);
  try {
    const url = `${BASE_URL}/${corpusName}?force=true`;
    await apiCall('DELETE', url);
    console.log('  ✓ Deleted');
  } catch (err) {
    console.log(`  Could not delete: ${err.message.slice(0, 200)}`);
  }
}

// ─── List existing corpora ───────────────────────────────────────────────────

async function listCorpora() {
  const url = `${BASE_URL}/projects/${PROJECT_ID}/locations/${LOCATION}/ragCorpora`;
  const data = await apiCall('GET', url);
  return data.ragCorpora ?? [];
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const deleteOld = args.includes('--delete-old');

  if (!PROJECT_ID) {
    console.error('GCP_PROJECT_ID not set. Check server/.env');
    process.exit(1);
  }

  console.log(`Project:  ${PROJECT_ID}`);
  console.log(`Location: ${LOCATION}`);
  console.log(`Districts: ${DISTRICTS.join(', ')}`);

  // Check existing corpora
  console.log('\n=== Existing corpora ===\n');
  const existing = await listCorpora();
  existing.forEach(c => console.log(`  ${c.displayName ?? c.name}`));
  if (!existing.length) console.log('  (none)');

  // Optionally delete old single corpus
  if (deleteOld) {
    const oldCorpus = process.env.RAG_CORPUS_NAME;
    if (oldCorpus) {
      await deleteCorpus(oldCorpus);
    } else {
      console.log('\nNo RAG_CORPUS_NAME in .env to delete');
    }
  }

  // Create 6 district corpora
  console.log('\n=== Creating district corpora ===\n');
  const corporaMap = {};

  for (const district of DISTRICTS) {
    // Skip if a corpus with this display name already exists
    const existingCorpus = existing.find(c => c.displayName === `topotel_${district}`);
    if (existingCorpus) {
      console.log(`  ${district}: already exists → ${existingCorpus.name}`);
      corporaMap[district] = existingCorpus.name;
      continue;
    }

    try {
      corporaMap[district] = await createCorpus(district);
    } catch (err) {
      console.error(`  ✗ ${district}: ${err.message.slice(0, 200)}`);
    }
  }

  // Output the JSON for .env
  console.log('\n=== Configuration ===\n');
  const json = JSON.stringify(corporaMap);
  console.log(`RAG_CORPORA=${json}`);
  console.log('\nCopy the line above into server/.env');
  console.log(`\n=== Done — created ${Object.keys(corporaMap).length}/${DISTRICTS.length} corpora ===\n`);
}

main().catch(err => {
  console.error('\nFATAL:', err.message);
  process.exit(1);
});
