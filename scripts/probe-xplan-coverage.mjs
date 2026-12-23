// Probe whether plans returned by mavat.iplan.gov.il/rest/api/sv3/Search
// are also present (with geometry) in the public Xplan ArcGIS layer that
// our /api/get-plans-in-bounds endpoint reads from.
//
// Usage:  node scripts/probe-xplan-coverage.mjs
//
// Reads the Mavat Search response from a sibling JSON file
// (`scripts/mavat-search-sample.json`) so we can rerun without re-pasting.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_PATH = path.join(__dirname, 'mavat-search-sample.json');

const ARCGIS_BASE =
  'https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/xplan_without_77_78/MapServer';
const WAF_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Referer': 'https://ags.iplan.gov.il/xplan/',
  'Origin': 'https://ags.iplan.gov.il',
  'Accept': 'application/json, text/plain, */*',
};

// Mavat returns numbers with cosmetic spaces around slashes ("רצ/ מק/ 1/ 9/ 31").
// Xplan stores them without those spaces. We try a couple of variants per plan.
function normalize(num) {
  return String(num)
    .replace(/\s+/g, '')
    .replace(/\u200E|\u200F/g, '')
    .trim();
}

async function queryXplan(where) {
  const params = new URLSearchParams({
    where,
    outFields: 'pl_number,pl_name,station_desc,quantity_delta_120,plan_county_name',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
    resultRecordCount: '5',
  });
  const url = `${ARCGIS_BASE}/1/query?${params.toString()}`;
  const res = await fetch(url, { headers: WAF_HEADERS });
  if (!res.ok) {
    return { ok: false, status: res.status, features: [] };
  }
  const data = await res.json();
  return {
    ok: true,
    status: 200,
    features: Array.isArray(data.features) ? data.features : [],
  };
}

function describeGeometry(feature) {
  const g = feature?.geometry;
  if (!g) return 'no-geom';
  if (g.type === 'Polygon') return `Polygon(${g.coordinates?.[0]?.length || 0} pts)`;
  if (g.type === 'MultiPolygon')
    return `MultiPolygon(${g.coordinates?.length || 0} polys)`;
  return g.type;
}

async function probePlan(num) {
  const variants = Array.from(
    new Set([num, normalize(num), num.replace(/\s+/g, '')]),
  ).filter(Boolean);

  // 1) Exact (or whitespace-normalized) match against pl_number.
  for (const v of variants) {
    const safe = v.replace(/'/g, "''");
    const r = await queryXplan(`pl_number = N'${safe}'`);
    if (r.ok && r.features.length > 0) {
      return { mode: 'exact', variant: v, ...summarize(r.features) };
    }
  }
  // 2) LIKE fallback (handles trailing-slash / minor punctuation drift).
  for (const v of variants) {
    const safe = v.replace(/'/g, "''");
    const r = await queryXplan(`pl_number LIKE N'%${safe}%'`);
    if (r.ok && r.features.length > 0) {
      return { mode: 'like', variant: v, ...summarize(r.features) };
    }
  }
  return { mode: 'miss', variant: null, count: 0, withGeom: 0, sample: null };
}

function summarize(features) {
  const withGeom = features.filter((f) => !!f.geometry).length;
  const sample = features[0]
    ? {
        pl_number: features[0].properties?.pl_number,
        station_desc: features[0].properties?.station_desc,
        county: features[0].properties?.plan_county_name,
        geom: describeGeometry(features[0]),
      }
    : null;
  return { count: features.length, withGeom, sample };
}

async function main() {
  const raw = await fs.readFile(SAMPLE_PATH, 'utf8');
  const payload = JSON.parse(raw);
  const planRecords = payload?.[0]?.result?.dtResults ?? [];
  if (planRecords.length === 0) {
    console.error('No plans found in mavat-search-sample.json');
    process.exit(1);
  }

  console.log(
    `Probing ${planRecords.length} Mavat-Search plans against Xplan Layer 1...\n`,
  );

  const rows = [];
  for (const rec of planRecords) {
    const num = rec.ENTITY_NUMBER;
    const plMavat = rec.PL_MAVAT === 1 ? 'mavat' : 'pre-mavat';
    const yr = rec.BI_STATUS_DATE?.slice(-4) || rec.APP_DATE_DATE?.slice(0, 4) || '?';
    const status = rec.UNIFIED_STATUS_DESC || rec.INTERNET_SHORT_STATUS || '';
    process.stdout.write(`  ${num.padEnd(28)} (${plMavat}, ${yr}, ${status})  `);
    try {
      const r = await probePlan(num);
      if (r.mode === 'miss') {
        console.log('MISS');
      } else {
        console.log(
          `${r.mode.toUpperCase()}  count=${r.count} geom=${r.withGeom}  iplan.station_desc="${r.sample?.station_desc ?? ''}"  geom=${r.sample?.geom}`,
        );
      }
      rows.push({
        mavatNum: num,
        plMavat,
        year: yr,
        mavatStatus: status,
        ...r,
      });
    } catch (err) {
      console.log(`ERROR ${err.message}`);
      rows.push({ mavatNum: num, plMavat, year: yr, mode: 'error', error: err.message });
    }
  }

  console.log('\n──────── Summary ────────');
  const byBucket = (filterFn) => rows.filter(filterFn).length;
  const total = rows.length;
  const inXplanWithGeom = byBucket(
    (r) => r.mode !== 'miss' && r.mode !== 'error' && (r.withGeom || 0) > 0,
  );
  const inXplanNoGeom = byBucket(
    (r) =>
      r.mode !== 'miss' && r.mode !== 'error' && (r.withGeom || 0) === 0 && (r.count || 0) > 0,
  );
  const missing = byBucket((r) => r.mode === 'miss');
  console.log(`  total                   ${total}`);
  console.log(`  in Xplan, with geometry ${inXplanWithGeom}  (already on our map)`);
  console.log(`  in Xplan, NO geometry   ${inXplanNoGeom}`);
  console.log(`  missing from Xplan      ${missing}  (GovMap 357 / TabaSearch territory)`);

  console.log('\n──────── Pre-Mavat only ────────');
  const pre = rows.filter((r) => r.plMavat === 'pre-mavat');
  const preWith = pre.filter((r) => (r.withGeom || 0) > 0).length;
  const preNoGeom = pre.filter(
    (r) => r.mode !== 'miss' && r.mode !== 'error' && (r.withGeom || 0) === 0 && (r.count || 0) > 0,
  ).length;
  const preMiss = pre.filter((r) => r.mode === 'miss').length;
  console.log(`  pre-mavat total         ${pre.length}`);
  console.log(`  pre-mavat with geometry ${preWith}`);
  console.log(`  pre-mavat NO geometry   ${preNoGeom}`);
  console.log(`  pre-mavat missing       ${preMiss}`);

  await fs.writeFile(
    path.join(__dirname, 'probe-results.json'),
    JSON.stringify(rows, null, 2),
    'utf8',
  );
  console.log(`\nFull results written to scripts/probe-results.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
