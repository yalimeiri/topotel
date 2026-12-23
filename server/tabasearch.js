// RMI TabaSearch (apps.land.gov.il/TabaSearch) proxy helpers.
//
// TabaSearch is the canonical metadata + scanned-document store for *historical*
// (pre-Mavat) plans that are not indexed by iplan/Xplan. It also has scanned
// PDFs for many post-Mavat plans. Both the JSON API and the document CDN sit
// behind a WAF that requires browser-like headers + a Referer; we proxy through
// our backend so the frontend never deals with that.
//
// Public surface:
//   - searchPlans(planNumber)        -> raw TabaSearch JSON (totalRecords, plansSmall, ...)
//   - findPlanByNumber(planNumber)   -> normalized first-match record, or null
//   - fetchPlanData(planId)          -> rich plan metadata (areas, statuses, objectives, …)
//   - fetchPlanPlots(planId)         -> per-plot designations array
//   - normalizeDocumentPath(path)    -> "/IturTabotData/..." with forward slashes
//   - isAllowedDocumentPath(path)    -> SSRF allow-list guard
//   - fetchDocument(path)            -> { ok, status, headers, body } stream-friendly
//
// Endpoints we hit:
//   POST https://apps.land.gov.il/TabaSearch/api/SerachPlans/GetPlans
//        body: {"planNumber":"...", "statuses":[], "districts":[]}
//   GET  https://apps.land.gov.il/TabaSearch/api/Plan/GetPlanData?planID=...
//   GET  https://apps.land.gov.il/TabaSearch/api/Plan/getPlanPlots?planID=...
//   GET  https://apps.land.gov.il/IturTabotData/...

const TABASEARCH_API = 'https://apps.land.gov.il/TabaSearch/api/SerachPlans/GetPlans';
const TABASEARCH_PLAN_DATA_API = 'https://apps.land.gov.il/TabaSearch/api/Plan/GetPlanData';
const TABASEARCH_PLAN_PLOTS_API = 'https://apps.land.gov.il/TabaSearch/api/Plan/getPlanPlots';
const TABASEARCH_FILE_BASE = 'https://apps.land.gov.il';
const ALLOWED_PATH_PREFIX = '/IturTabotData/';

const WAF_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Referer': 'https://apps.land.gov.il/TabaSearch/',
  'Origin': 'https://apps.land.gov.il',
  'Accept-Language': 'he-IL,he;q=0.9,en;q=0.8',
};

/**
 * Convert TabaSearch's mixed-slash paths (`/IturTabotData\nispachim\darom\6006845\4.pdf`)
 * into clean forward-slash URLs that we can safely append to TABASEARCH_FILE_BASE.
 */
export function normalizeDocumentPath(rawPath) {
  if (typeof rawPath !== 'string') return null;
  const cleaned = rawPath.replace(/\\/g, '/').trim();
  if (!cleaned) return null;
  // Some entries are already absolute http(s) URLs (e.g. the `map` link). Pass through.
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
}

/**
 * Allow-list guard for the file proxy. Only `/IturTabotData/...` paths are
 * forwarded; absolute URLs and anything else are rejected to prevent SSRF.
 */
export function isAllowedDocumentPath(path) {
  if (typeof path !== 'string') return false;
  if (!path.startsWith(ALLOWED_PATH_PREFIX)) return false;
  // Reject path traversal and any scheme-like prefix.
  if (path.includes('..')) return false;
  if (path.includes('://')) return false;
  return true;
}

/**
 * Hit the TabaSearch GetPlans endpoint. Returns the raw JSON.
 * Throws on non-2xx so callers can distinguish "no match" (200, totalRecords=0,
 * plansSmall may still have results) from upstream errors.
 */
export async function searchPlans(planNumber) {
  const res = await fetch(TABASEARCH_API, {
    method: 'POST',
    headers: {
      ...WAF_HEADERS,
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/plain, */*',
    },
    body: JSON.stringify({
      planNumber: String(planNumber || '').trim(),
      statuses: [],
      districts: [],
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`TabaSearch ${res.status} ${res.statusText}: ${text.slice(0, 200)}`);
  }
  return res.json();
}

/**
 * Find the best-matching plan record for a given plan number. Prefers an
 * exact `planNumber` match; falls back to the first record. Returns a
 * frontend-friendly shape with normalized document URLs (still as paths,
 * not absolute URLs — the frontend points them at /api/tabasearch/file).
 */
export async function findPlanByNumber(planNumber) {
  const data = await searchPlans(planNumber);
  const records = Array.isArray(data?.plansSmall) ? data.plansSmall : [];
  if (records.length === 0) return null;

  const target = String(planNumber || '').trim();
  const exact = records.find((r) => String(r?.planNumber || '').trim() === target);
  const record = exact ?? records[0];

  const docs = record?.documentsSet || {};
  const mapDoc = (d) => {
    if (!d) return null;
    const path = normalizeDocumentPath(d.path);
    if (!path) return null;
    return { path, info: d.info ?? null, codeMismach: d.codeMismach ?? null };
  };
  const mapDocList = (list) =>
    Array.isArray(list) ? list.map(mapDoc).filter(Boolean) : [];

  return {
    planNumber: record.planNumber ?? null,
    planId: record.planId ?? null,
    cityText: record.cityText ?? null,
    mahut: record.mahut ?? null,
    status: record.status ?? null,
    statusDate: record.statusDate ?? null,
    documents: {
      takanon: mapDoc(docs.takanon),
      mmg: mapDoc(docs.mmg),
      map: mapDoc(docs.map),
      tasritim: mapDocList(docs.tasritim),
      nispachim: mapDocList(docs.nispachim),
    },
  };
}

/**
 * Fetch rich plan metadata by TabaSearch planID (the `mishasava` field from
 * GovMap WFS). Returns areas breakdown, status timeline, objectives, general
 * info, location, documents, and related plans.
 */
export async function fetchPlanData(planId) {
  const id = Number(planId);
  if (!Number.isFinite(id) || id <= 0) throw new Error('Invalid planId');

  const url = `${TABASEARCH_PLAN_DATA_API}?planID=${id}`;
  const res = await fetch(url, {
    headers: { ...WAF_HEADERS, Accept: 'application/json' },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`TabaSearch GetPlanData ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = await res.json();

  const mapDoc = (d) => {
    if (!d) return null;
    const path = normalizeDocumentPath(d.path);
    if (!path) return null;
    return { path, info: d.info ?? null, codeMismach: d.codeMismach ?? null };
  };
  const mapDocList = (list) =>
    Array.isArray(list) ? list.map(mapDoc).filter(Boolean) : [];

  const docSet = data.documentsWithStatus?.[0]?.documents || {};

  return {
    planNumber: data.planNumber ?? null,
    planId: id,
    mahut: data.planMahut ?? null,
    statusText: data.statusText ?? null,
    aboutThePlan: data.aboutThePlan ?? null,
    generalInfo: data.generalInfo ?? null,
    location: data.location ?? null,
    areas: Array.isArray(data.areas) ? data.areas : [],
    statuses: Array.isArray(data.statuses) ? data.statuses : [],
    relationToPreviousPlans: Array.isArray(data.relationToPreviousPlans) ? data.relationToPreviousPlans : [],
    relationToLaterPlans: Array.isArray(data.relationToLaterPlans) ? data.relationToLaterPlans : [],
    documents: {
      takanon: mapDoc(docSet.takanon),
      mmg: mapDoc(docSet.mmg),
      map: mapDoc(docSet.map),
      tasritim: mapDocList(docSet.tasritim),
      nispachim: mapDocList(docSet.nispachim),
    },
  };
}

/**
 * Fetch per-plot/cell designations by TabaSearch planID. Each entry includes
 * plot number, land-use designation, area in dunam, and building-rights figures.
 */
export async function fetchPlanPlots(planId) {
  const id = Number(planId);
  if (!Number.isFinite(id) || id <= 0) throw new Error('Invalid planId');

  const url = `${TABASEARCH_PLAN_PLOTS_API}?planID=${id}`;
  const res = await fetch(url, {
    headers: { ...WAF_HEADERS, Accept: 'application/json' },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`TabaSearch getPlanPlots ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json();
}

/**
 * Stream-friendly fetch of a TabaSearch document. Returns the upstream Response
 * so the caller can pipe headers + body directly to the client.
 */
export async function fetchDocument(path) {
  if (!isAllowedDocumentPath(path)) {
    throw new Error(`TabaSearch path not allowed: ${path}`);
  }
  const url = `${TABASEARCH_FILE_BASE}${path}`;
  return fetch(url, { headers: WAF_HEADERS });
}
