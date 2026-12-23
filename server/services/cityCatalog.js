/**
 * cityCatalog.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Maps city slugs (the top-level GCS folder convention used by Topotel) to:
 *   - the canonical Hebrew city name (for UI display)
 *   - a rough bounding box in WGS-84 (for ArcGIS Layer 1 spatial enumeration)
 *
 * The bboxes are intentionally a hand-edited table rather than a query against
 * iplan's muni-boundaries layer. Reasons:
 *   - The single operator scrapes only a handful of cities; a 10-line table
 *     beats a 200-line layer integration.
 *   - We want predictable, version-controlled scrape scopes — adjusting
 *     someone's bbox by 0.01° should be a code review, not a runtime detail.
 *
 * To add a city:
 *   1. Add a row below with slug, hebrewName, and bbox.
 *   2. Optionally add the slug to citySlugResolver.HEBREW_CITY_TO_SLUG so
 *      brand-new plans auto-route to the correct GCS folder.
 *
 * Bboxes were sketched from public city limits and intentionally err on the
 * generous side — we'd rather over-fetch than miss boundary plans. Trim if the
 * resulting plan count looks suspiciously high.
 */

import { fetchArcGIS } from '../arcgis.js';

/**
 * @typedef {{ minLng: number, minLat: number, maxLng: number, maxLat: number }} Bbox
 *
 * @typedef {{
 *   slug:        string,
 *   hebrewName:  string,
 *   bbox:        Bbox,
 * }} CityEntry
 */

/** @type {Record<string, CityEntry>} */
const CITY_CATALOG = Object.freeze({
  // ── Existing cities (already scraped / in bucket) ──────────────────────────
  'rishon-lezion': {
    slug:       'rishon-lezion',
    hebrewName: 'ראשון לציון',
    bbox: { minLng: 34.74, minLat: 31.94, maxLng: 34.85, maxLat: 32.04 },
  },
  'bet-shemesh': {
    slug:       'bet-shemesh',
    hebrewName: 'בית שמש',
    bbox: { minLng: 34.94, minLat: 31.69, maxLng: 35.05, maxLat: 31.78 },
  },
  'kiryat-shmona': {
    slug:       'kiryat-shmona',
    hebrewName: 'קרית שמונה',
    bbox: { minLng: 35.55, minLat: 33.18, maxLng: 35.62, maxLat: 33.24 },
  },

  // ── Major metro ────────────────────────────────────────────────────────────
  'tel-aviv': {
    slug:       'tel-aviv',
    hebrewName: 'תל אביב-יפו',
    bbox: { minLng: 34.74, minLat: 32.03, maxLng: 34.83, maxLat: 32.15 },
  },
  'jerusalem': {
    slug:       'jerusalem',
    hebrewName: 'ירושלים',
    bbox: { minLng: 35.16, minLat: 31.71, maxLng: 35.30, maxLat: 31.85 },
  },
  'haifa': {
    slug:       'haifa',
    hebrewName: 'חיפה',
    bbox: { minLng: 34.94, minLat: 32.77, maxLng: 35.07, maxLat: 32.84 },
  },

  // ── Gush Dan / Central ─────────────────────────────────────────────────────
  'petah-tikva': {
    slug:       'petah-tikva',
    hebrewName: 'פתח תקווה',
    bbox: { minLng: 34.83, minLat: 32.06, maxLng: 34.93, maxLat: 32.13 },
  },
  'netanya': {
    slug:       'netanya',
    hebrewName: 'נתניה',
    bbox: { minLng: 34.82, minLat: 32.28, maxLng: 34.90, maxLat: 32.37 },
  },
  'holon': {
    slug:       'holon',
    hebrewName: 'חולון',
    bbox: { minLng: 34.76, minLat: 32.00, maxLng: 34.82, maxLat: 32.04 },
  },
  'bat-yam': {
    slug:       'bat-yam',
    hebrewName: 'בת ים',
    bbox: { minLng: 34.73, minLat: 32.01, maxLng: 34.77, maxLat: 32.04 },
  },
  'bnei-brak': {
    slug:       'bnei-brak',
    hebrewName: 'בני ברק',
    bbox: { minLng: 34.82, minLat: 32.07, maxLng: 34.86, maxLat: 32.10 },
  },
  'ramat-gan': {
    slug:       'ramat-gan',
    hebrewName: 'רמת גן',
    bbox: { minLng: 34.79, minLat: 32.06, maxLng: 34.84, maxLat: 32.10 },
  },
  'givatayim': {
    slug:       'givatayim',
    hebrewName: 'גבעתיים',
    bbox: { minLng: 34.80, minLat: 32.06, maxLng: 34.82, maxLat: 32.08 },
  },
  'herzliya': {
    slug:       'herzliya',
    hebrewName: 'הרצליה',
    bbox: { minLng: 34.76, minLat: 32.14, maxLng: 34.84, maxLat: 32.19 },
  },
  'raanana': {
    slug:       'raanana',
    hebrewName: 'רעננה',
    bbox: { minLng: 34.84, minLat: 32.17, maxLng: 34.89, maxLat: 32.21 },
  },
  'kfar-saba': {
    slug:       'kfar-saba',
    hebrewName: 'כפר סבא',
    bbox: { minLng: 34.87, minLat: 32.16, maxLng: 34.93, maxLat: 32.21 },
  },
  'hod-hasharon': {
    slug:       'hod-hasharon',
    hebrewName: 'הוד השרון',
    bbox: { minLng: 34.86, minLat: 32.13, maxLng: 34.91, maxLat: 32.18 },
  },
  'rosh-haayin': {
    slug:       'rosh-haayin',
    hebrewName: 'ראש העין',
    bbox: { minLng: 34.93, minLat: 32.08, maxLng: 34.99, maxLat: 32.12 },
  },
  'modiin': {
    slug:       'modiin',
    hebrewName: 'מודיעין-מכבים-רעות',
    bbox: { minLng: 34.99, minLat: 31.87, maxLng: 35.08, maxLat: 31.93 },
  },
  'lod': {
    slug:       'lod',
    hebrewName: 'לוד',
    bbox: { minLng: 34.87, minLat: 31.93, maxLng: 34.92, maxLat: 31.97 },
  },
  'ramla': {
    slug:       'ramla',
    hebrewName: 'רמלה',
    bbox: { minLng: 34.85, minLat: 31.91, maxLng: 34.89, maxLat: 31.94 },
  },
  'rehovot': {
    slug:       'rehovot',
    hebrewName: 'רחובות',
    bbox: { minLng: 34.78, minLat: 31.87, maxLng: 34.84, maxLat: 31.92 },
  },
  'nes-ziona': {
    slug:       'nes-ziona',
    hebrewName: 'נס ציונה',
    bbox: { minLng: 34.78, minLat: 31.91, maxLng: 34.82, maxLat: 31.95 },
  },
  'yavne': {
    slug:       'yavne',
    hebrewName: 'יבנה',
    bbox: { minLng: 34.72, minLat: 31.85, maxLng: 34.78, maxLat: 31.89 },
  },

  // ── Sharon / North-Central ─────────────────────────────────────────────────
  'hadera': {
    slug:       'hadera',
    hebrewName: 'חדרה',
    bbox: { minLng: 34.85, minLat: 32.42, maxLng: 34.94, maxLat: 32.48 },
  },
  'ramat-hasharon': {
    slug:       'ramat-hasharon',
    hebrewName: 'רמת השרון',
    bbox: { minLng: 34.81, minLat: 32.13, maxLng: 34.86, maxLat: 32.16 },
  },

  // ── Haifa metro / North ────────────────────────────────────────────────────
  'krayot': {
    slug:       'krayot',
    hebrewName: 'קריות',
    bbox: { minLng: 35.04, minLat: 32.82, maxLng: 35.12, maxLat: 32.87 },
  },
  'akko': {
    slug:       'akko',
    hebrewName: 'עכו',
    bbox: { minLng: 35.06, minLat: 32.90, maxLng: 35.11, maxLat: 32.94 },
  },
  'nahariya': {
    slug:       'nahariya',
    hebrewName: 'נהריה',
    bbox: { minLng: 35.07, minLat: 32.98, maxLng: 35.12, maxLat: 33.02 },
  },
  'karmiel': {
    slug:       'karmiel',
    hebrewName: 'כרמיאל',
    bbox: { minLng: 35.28, minLat: 32.89, maxLng: 35.33, maxLat: 32.93 },
  },
  'nazareth': {
    slug:       'nazareth',
    hebrewName: 'נצרת',
    bbox: { minLng: 35.28, minLat: 32.68, maxLng: 35.33, maxLat: 32.72 },
  },
  'nof-hagalil': {
    slug:       'nof-hagalil',
    hebrewName: 'נוף הגליל',
    bbox: { minLng: 35.30, minLat: 32.71, maxLng: 35.34, maxLat: 32.74 },
  },
  'afula': {
    slug:       'afula',
    hebrewName: 'עפולה',
    bbox: { minLng: 35.26, minLat: 32.59, maxLng: 35.31, maxLat: 32.63 },
  },
  'tiberias': {
    slug:       'tiberias',
    hebrewName: 'טבריה',
    bbox: { minLng: 35.51, minLat: 32.77, maxLng: 35.56, maxLat: 32.81 },
  },
  'tzfat': {
    slug:       'tzfat',
    hebrewName: 'צפת',
    bbox: { minLng: 35.48, minLat: 32.95, maxLng: 35.53, maxLat: 32.99 },
  },

  // ── South ──────────────────────────────────────────────────────────────────
  'ashdod': {
    slug:       'ashdod',
    hebrewName: 'אשדוד',
    bbox: { minLng: 34.61, minLat: 31.77, maxLng: 34.70, maxLat: 31.84 },
  },
  'ashkelon': {
    slug:       'ashkelon',
    hebrewName: 'אשקלון',
    bbox: { minLng: 34.53, minLat: 31.64, maxLng: 34.60, maxLat: 31.70 },
  },
  'beer-sheva': {
    slug:       'beer-sheva',
    hebrewName: 'באר שבע',
    bbox: { minLng: 34.74, minLat: 31.22, maxLng: 34.84, maxLat: 31.30 },
  },
  'eilat': {
    slug:       'eilat',
    hebrewName: 'אילת',
    bbox: { minLng: 34.92, minLat: 29.53, maxLng: 34.98, maxLat: 29.58 },
  },
  'arad': {
    slug:       'arad',
    hebrewName: 'ערד',
    bbox: { minLng: 35.19, minLat: 31.24, maxLng: 35.24, maxLat: 31.28 },
  },
  'dimona': {
    slug:       'dimona',
    hebrewName: 'דימונה',
    bbox: { minLng: 35.00, minLat: 31.05, maxLng: 35.06, maxLat: 31.09 },
  },
  'kiryat-gat': {
    slug:       'kiryat-gat',
    hebrewName: 'קרית גת',
    bbox: { minLng: 34.74, minLat: 31.59, maxLng: 34.79, maxLat: 31.63 },
  },
  'sderot': {
    slug:       'sderot',
    hebrewName: 'שדרות',
    bbox: { minLng: 34.57, minLat: 31.50, maxLng: 34.61, maxLat: 31.53 },
  },
  'ofakim': {
    slug:       'ofakim',
    hebrewName: 'אופקים',
    bbox: { minLng: 34.59, minLat: 31.30, maxLng: 34.64, maxLat: 31.34 },
  },
  'netivot': {
    slug:       'netivot',
    hebrewName: 'נתיבות',
    bbox: { minLng: 34.56, minLat: 31.40, maxLng: 34.61, maxLat: 31.43 },
  },

  // ── Judea & Samaria / Golan ────────────────────────────────────────────────
  'ariel': {
    slug:       'ariel',
    hebrewName: 'אריאל',
    bbox: { minLng: 35.15, minLat: 32.09, maxLng: 35.20, maxLat: 32.12 },
  },
  'maaleh-adumim': {
    slug:       'maaleh-adumim',
    hebrewName: 'מעלה אדומים',
    bbox: { minLng: 35.28, minLat: 31.74, maxLng: 35.33, maxLat: 31.78 },
  },
  'katzrin': {
    slug:       'katzrin',
    hebrewName: 'קצרין',
    bbox: { minLng: 35.67, minLat: 32.98, maxLng: 35.71, maxLat: 33.01 },
  },
});

function listCities() {
  return Object.values(CITY_CATALOG);
}

function getCityEntry(slug) {
  return CITY_CATALOG[slug] ?? null;
}

/**
 * Enumerate all (pl_number, pl_url) pairs whose plan boundary intersects the
 * city's bbox.
 *
 * Calls ArcGIS Layer 1 (Plan Boundaries) with `returnGeometry=false` and a
 * narrow `outFields` list — bytes-on-the-wire is roughly ~150B per plan vs.
 * the ~5KB per plan that the bounded-map flow streams.
 *
 * Deduplicates by `pl_number` because ArcGIS occasionally returns multiple
 * features for the same plan when geometry is split across tiles.
 *
 * @param {string} slug
 * @returns {Promise<Array<{ pl_number: string, pl_url: string | null }>>}
 */
async function enumerateCity(slug) {
  const entry = getCityEntry(slug);
  if (!entry) {
    throw new Error(`[cityCatalog] unknown city slug: ${slug}`);
  }
  const { minLng, minLat, maxLng, maxLat } = entry.bbox;

  const fc = await fetchArcGIS(1, {
    geometry:        `${minLng},${minLat},${maxLng},${maxLat}`,
    geometryType:    'esriGeometryEnvelope',
    spatialRel:      'esriSpatialRelIntersects',
    inSR:            '4326',
    outSR:           '4326',
    where:           '1=1',
    f:               'geojson',
    outFields:       'pl_number,pl_url',
    returnGeometry:  'false',
  });

  const seen = new Set();
  const out  = [];
  for (const f of fc?.features ?? []) {
    const pl = String(f?.properties?.pl_number ?? '').trim();
    if (!pl || seen.has(pl)) continue;
    seen.add(pl);
    out.push({
      pl_number: pl,
      pl_url:    f?.properties?.pl_url ?? null,
    });
  }
  return out;
}

/**
 * List `pl_number`s already present in the bucket for this city slug, by
 * scanning `<slug>/{instructions,sketches}/*.pdf`. Single GCS round-trip.
 *
 * @param {{ storageClient: import('@google-cloud/storage').Storage, bucketName: string, slug: string }} ctx
 * @returns {Promise<Set<string>>}
 */
async function listDownloadedPlNumbers({ storageClient, bucketName, slug }) {
  if (!storageClient || !bucketName || !slug) return new Set();
  const bucket = storageClient.bucket(bucketName);
  const [files] = await bucket.getFiles({
    matchGlob: `${slug}/{instructions,sketches}/*.pdf`,
  });
  const out = new Set();
  for (const f of files ?? []) {
    const m = f.name.match(/(\d{3}-\d{7})\.pdf$/);
    if (m) out.add(m[1]);
  }
  return out;
}

/**
 * Subset of downloaded plans which have NOT yet been extracted (i.e. are not
 * present in `plans_metadata`). Used by the extract preview & extractor job.
 *
 * @param {{
 *   bigqueryClient: import('@google-cloud/bigquery').BigQuery,
 *   projectId: string,
 *   plNumbers: string[],
 * }} ctx
 * @returns {Promise<Set<string>>} plNumbers that ARE already extracted
 */
async function listExtractedPlNumbers({ bigqueryClient, projectId, plNumbers }) {
  if (!bigqueryClient || !projectId || !plNumbers || plNumbers.length === 0) return new Set();
  const dataset = process.env.BQ_DATASET_ID ?? 'plans_dataset';
  const location = process.env.BQ_LOCATION ?? 'me-west1';
  try {
    const [rows] = await bigqueryClient.query({
      query: `
        SELECT pl_number
        FROM \`${projectId}.${dataset}.plans_metadata\`
        WHERE pl_number IN UNNEST(@plNumbers)
      `,
      params: { plNumbers },
      location,
    });
    return new Set((rows ?? []).map((r) => String(r.pl_number)));
  } catch (err) {
    console.error('[cityCatalog] listExtractedPlNumbers failed (non-fatal):', err?.message ?? err);
    return new Set();
  }
}

/**
 * Subset of downloaded plans which have already been blob-extracted (i.e. are
 * present in `plan_insights`). Used by the blob-extract preview.
 *
 * @param {{
 *   bigqueryClient: import('@google-cloud/bigquery').BigQuery,
 *   projectId: string,
 *   plNumbers: string[],
 * }} ctx
 * @returns {Promise<Set<string>>} plNumbers that ARE already blob-extracted
 */
async function listBlobExtractedPlNumbers({ bigqueryClient, projectId, plNumbers }) {
  if (!bigqueryClient || !projectId || !plNumbers || plNumbers.length === 0) return new Set();
  const dataset = process.env.BQ_DATASET_ID ?? 'plans_dataset';
  const location = process.env.BQ_LOCATION ?? 'me-west1';
  try {
    const [rows] = await bigqueryClient.query({
      query: `
        SELECT pl_number
        FROM \`${projectId}.${dataset}.plan_insights\`
        WHERE pl_number IN UNNEST(@plNumbers)
      `,
      params: { plNumbers },
      location,
    });
    return new Set((rows ?? []).map((r) => String(r.pl_number)));
  } catch (err) {
    console.error('[cityCatalog] listBlobExtractedPlNumbers failed (non-fatal):', err?.message ?? err);
    return new Set();
  }
}

export {
  CITY_CATALOG,
  listCities,
  getCityEntry,
  enumerateCity,
  listDownloadedPlNumbers,
  listExtractedPlNumbers,
  listBlobExtractedPlNumbers,
};
