/**
 * citySlugResolver.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Resolves the GCS city-slug (top-level folder in `gs://<bucket>/`) for a plan
 * that's about to be re-scraped.
 *
 * Ordering matters — the bucket is treated as the source of truth so v2 of a
 * plan always lands in the same folder as v1:
 *
 *   1) BUCKET LOOKUP (authoritative)
 *      If any object already exists at `<slug>/instructions/<pl>.pdf`
 *      (or `<slug>/sketches/<pl>.pdf`), reuse that slug. This guarantees
 *      "v2 replaces v1 in the same folder" even when plans_metadata.city
 *      disagrees with where the PDF was originally placed.
 *
 *   2) METADATA FALLBACK (best-effort)
 *      For brand-new plans that have no PDF yet (e.g. baselines created by
 *      `insertLazyBackfill`), map the Hebrew `plans_metadata.city` through
 *      HEBREW_CITY_TO_SLUG. This only fires when step 1 returns nothing.
 *
 *   3) NONE
 *      If neither yields a slug, return null. Callers must refuse to enqueue
 *      — we never want to invent a new folder or write into `refresh/`.
 *
 * Notes:
 * - This module deliberately does NOT read `plans_metadata.city` and map it
 *   when a bucket hit already exists: Gemini-extracted city strings can drift
 *   from the historical folder layout, and the user-visible "library" listing
 *   keys off the folder, not off metadata.
 * - Adding a new city to HEBREW_CITY_TO_SLUG only affects brand-new plans
 *   that have no prior PDF.
 */

const DATASET        = process.env.BQ_DATASET_ID ?? 'plans_dataset';
const LOCATION       = process.env.BQ_LOCATION   ?? 'me-west1';
const METADATA_TABLE = 'plans_metadata';

/**
 * Canonical Hebrew city name → GCS city-slug. Values must match folders that
 * already exist in the bucket (or that you intend to create) — see:
 *   gsutil ls gs://topotel-plans/
 */
const HEBREW_CITY_TO_SLUG = Object.freeze({
  // Existing
  'ראשון לציון':       'rishon-lezion',
  'בית שמש':           'bet-shemesh',
  'קרית שמונה':        'kiryat-shmona',
  // Major metro
  'תל אביב-יפו':      'tel-aviv',
  'תל אביב':           'tel-aviv',
  'ירושלים':            'jerusalem',
  'חיפה':               'haifa',
  // Gush Dan / Central
  'פתח תקווה':         'petah-tikva',
  'נתניה':              'netanya',
  'חולון':              'holon',
  'בת ים':              'bat-yam',
  'בני ברק':            'bnei-brak',
  'רמת גן':             'ramat-gan',
  'גבעתיים':            'givatayim',
  'הרצליה':             'herzliya',
  'רעננה':              'raanana',
  'כפר סבא':            'kfar-saba',
  'הוד השרון':          'hod-hasharon',
  'ראש העין':           'rosh-haayin',
  'מודיעין-מכבים-רעות': 'modiin',
  'מודיעין':            'modiin',
  'לוד':                'lod',
  'רמלה':               'ramla',
  'רחובות':             'rehovot',
  'נס ציונה':           'nes-ziona',
  'יבנה':               'yavne',
  // Sharon / North-Central
  'חדרה':               'hadera',
  'רמת השרון':          'ramat-hasharon',
  // Haifa metro / North
  'עכו':                'akko',
  'נהריה':              'nahariya',
  'כרמיאל':             'karmiel',
  'נצרת':               'nazareth',
  'נוף הגליל':          'nof-hagalil',
  'עפולה':              'afula',
  'טבריה':              'tiberias',
  'צפת':                'tzfat',
  // South
  'אשדוד':              'ashdod',
  'אשקלון':             'ashkelon',
  'באר שבע':            'beer-sheva',
  'אילת':               'eilat',
  'ערד':                'arad',
  'דימונה':             'dimona',
  'קרית גת':            'kiryat-gat',
  'שדרות':              'sderot',
  'אופקים':             'ofakim',
  'נתיבות':             'netivot',
  // Judea & Samaria / Golan
  'אריאל':              'ariel',
  'מעלה אדומים':        'maaleh-adumim',
  'קצרין':              'katzrin',
});

function hebrewCityToSlug(rawCity) {
  if (!rawCity || typeof rawCity !== 'string') return null;
  // Multi-muni strings like "בית שמש, מטה יהודה" — first mapping wins.
  const parts = rawCity.split(',').map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const slug = HEBREW_CITY_TO_SLUG[part];
    if (slug) return slug;
  }
  return null;
}

/**
 * Find an existing PDF for this plan anywhere in the bucket and return the
 * city-slug (the top-level folder in its path).
 *
 * Uses a single `matchGlob` listing, so cost is O(1) round-trip regardless of
 * how many cities exist. Both `instructions/` and `sketches/` are considered
 * — if either exists we've located the plan's canonical folder.
 *
 * @returns {Promise<string | null>}
 */
async function findExistingBucketSlug(storageClient, bucketName, planNumber) {
  if (!storageClient || !bucketName || !planNumber) return null;
  try {
    const bucket = storageClient.bucket(bucketName);
    // Single glob hits both instructions/ and sketches/ subfolders in every
    // city-slug in one listing. `*` in matchGlob doesn't cross `/` boundaries.
    const [files] = await bucket.getFiles({
      matchGlob: `*/{instructions,sketches}/${planNumber}.pdf`,
    });
    if (!files || files.length === 0) return null;
    // If a plan somehow lives in two folders we prefer `instructions/` since
    // the auto-refresh path only re-downloads plans (not sketches). Fall
    // back to the first hit otherwise.
    const preferred =
      files.find((f) => f.name.includes('/instructions/')) ?? files[0];
    const slug = preferred.name.split('/')[0];
    return slug || null;
  } catch (err) {
    console.error(
      '[citySlugResolver] bucket scan failed (non-fatal):',
      err?.message ?? err,
    );
    return null;
  }
}

async function findMetadataSlug(bigqueryClient, projectId, planNumber) {
  if (!bigqueryClient || !projectId || !planNumber) return null;
  try {
    const [rows] = await bigqueryClient.query({
      query: `
        SELECT city
        FROM \`${projectId}.${DATASET}.${METADATA_TABLE}\`
        WHERE pl_number = @plNumber
        LIMIT 1
      `,
      params: { plNumber: String(planNumber) },
      location: LOCATION,
    });
    const rawCity = rows?.[0]?.city ?? null;
    if (!rawCity) return null;
    const slug = hebrewCityToSlug(rawCity);
    if (!slug) return null;
    return { slug, rawCity };
  } catch (err) {
    console.error(
      '[citySlugResolver] metadata lookup failed (non-fatal):',
      err?.message ?? err,
    );
    return null;
  }
}

/**
 * Resolve the city-slug for a plan. Bucket-first, metadata-fallback.
 *
 * @param {{
 *   storageClient: import('@google-cloud/storage').Storage,
 *   bucketName: string,
 *   bigqueryClient: import('@google-cloud/bigquery').BigQuery,
 *   projectId: string,
 *   planNumber: string,
 * }} ctx
 * @returns {Promise<{ slug: string, source: 'bucket' | 'metadata', rawCity?: string } | null>}
 */
async function resolveCitySlug(ctx) {
  const { storageClient, bucketName, bigqueryClient, projectId, planNumber } = ctx;

  const bucketSlug = await findExistingBucketSlug(storageClient, bucketName, planNumber);
  if (bucketSlug) return { slug: bucketSlug, source: 'bucket' };

  const meta = await findMetadataSlug(bigqueryClient, projectId, planNumber);
  if (meta) return { slug: meta.slug, source: 'metadata', rawCity: meta.rawCity };

  return null;
}

export {
  resolveCitySlug,
  hebrewCityToSlug,
  findExistingBucketSlug,
  HEBREW_CITY_TO_SLUG,
};
