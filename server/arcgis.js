const ARCGIS_BASE = 'https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/xplan_without_77_78/MapServer';

const WAF_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Referer': 'https://ags.iplan.gov.il/xplan/',
  'Origin': 'https://ags.iplan.gov.il',
  'Accept': 'application/json, text/plain, */*',
};

const CONNECT_TIMEOUT_MS = 12_000;
const MAX_FETCH_RETRIES = 2;
const RETRY_BACKOFF_MS = [500, 1_500];

function escapeArcgisSqlString(value) {
  return String(value).replace(/'/g, "''");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableArcgisError(err) {
  const code = err?.cause?.code ?? err?.code ?? null;
  return (
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_SOCKET' ||
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT'
  );
}

async function fetchWithRetry(url, options, context) {
  let lastErr = null;

  for (let attempt = 0; attempt <= MAX_FETCH_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(new Error(`ArcGIS timeout after ${CONNECT_TIMEOUT_MS}ms`)), CONNECT_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      return response;
    } catch (err) {
      clearTimeout(timeoutId);
      lastErr = err;

      if (attempt >= MAX_FETCH_RETRIES || !isRetryableArcgisError(err)) {
        throw err;
      }

      const waitMs = RETRY_BACKOFF_MS[attempt] ?? RETRY_BACKOFF_MS[RETRY_BACKOFF_MS.length - 1] ?? 1_500;
      console.warn(
        `[ArcGIS] ${context} failed (${err?.cause?.code ?? err?.name ?? 'unknown'}), retrying ` +
        `attempt ${attempt + 2}/${MAX_FETCH_RETRIES + 1} after ${waitMs}ms`,
      );
      await sleep(waitMs);
    }
  }

  throw lastErr ?? new Error(`ArcGIS request failed for ${context}`);
}

/**
 * Fetch features from an iplan ArcGIS layer with pagination.
 * @param {number} layerId  – ArcGIS layer (1 = plan boundaries, 4 = land cells)
 * @param {string|object} planOrParams – plan number string OR query params object
 * @param {{maxFeatures?: number}} [opts] – optional limits
 */
export async function fetchArcGIS(layerId, planOrParams, opts) {
  console.log('fetchArcGIS', layerId, planOrParams);
  const url = `${ARCGIS_BASE}/${layerId}/query`;

  let paramsObj;
  if (typeof planOrParams === 'string') {
    const planNumber = planOrParams.trim();
    paramsObj = {
      // Single-plan fetches should be exact. Using LIKE here can fan out into
      // hundreds of unrelated matches, which makes large-plan loads slow and
      // much more likely to hit upstream timeouts.
      where: `pl_number = '${escapeArcgisSqlString(planNumber)}'`,
      f: 'geojson',
      outSR: '4326',
      outFields: '*',
      returnGeometry: 'true',
    };
  } else {
    paramsObj = { ...planOrParams };
  }

  paramsObj.orderByFields = 'OBJECTID ASC';
  paramsObj.resultRecordCount = 2000;

  let allFeatures = [];
  let offset = 0;
  let hasMore = true;
  let baseData = null;

  while (hasMore) {
    paramsObj.resultOffset = offset;
    const params = new URLSearchParams(paramsObj);
    const requestUrl = `${url}?${params.toString()}`;
    const response = await fetchWithRetry(
      requestUrl,
      { headers: WAF_HEADERS },
      `layer ${layerId} offset ${offset}`,
    );

    if (!response.ok) {
      throw new Error(`Failed to fetch ArcGIS data: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();

    if (!baseData) baseData = data;

    if (data.features && data.features.length > 0) {
      allFeatures = allFeatures.concat(data.features);
    }

    if (data.exceededTransferLimit === true) {
      offset += data.features.length;
      const maxFeatures = opts?.maxFeatures ?? 15000;
      if (allFeatures.length >= maxFeatures) {
        console.warn(`[ArcGIS] Reached maximum safe limit of ${maxFeatures} features for layer ${layerId}. Breaking loop.`);
        hasMore = false;
      }
    } else {
      hasMore = false;
    }
  }

  if (baseData) baseData.features = allFeatures;

  console.log(`[ArcGIS] Total features fetched for layer ${layerId}: ${allFeatures.length}`);
  return baseData || { type: 'FeatureCollection', features: [] };
}

/**
 * Extract the staleness-tracking fields from a layer-1 FeatureCollection.
 *
 * ArcGIS can occasionally return multiple rows for the same plan number. We
 * prefer the feature whose pl_number is an exact match; if none matches
 * exactly, we fall back to the first feature.
 *
 * Returns null if the FeatureCollection has no features.
 *
 * @param {any} geojsonFeatureCollection - Output of fetchArcGIS(1, planNumber)
 * @param {string} planNumber
 * @returns {{
 *   pl_order_print_version: number | null,
 *   pl_tasrit_prn_version:  number | null,
 *   last_update_date:       string | null,
 *   mp_id:                  string | null,
 *   pl_url:                 string | null
 * } | null}
 */
export function extractVersionFields(geojsonFeatureCollection, planNumber) {
  const features = geojsonFeatureCollection?.features;
  if (!Array.isArray(features) || features.length === 0) return null;

  const exact = features.find(
    (f) => String(f?.properties?.pl_number ?? '').trim() === String(planNumber).trim(),
  );
  const props = (exact ?? features[0])?.properties ?? {};

  const toInt = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  };

  const toIsoFromMs = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    try {
      return new Date(n).toISOString();
    } catch {
      return null;
    }
  };

  const toStr = (v) => {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s.length > 0 ? s : null;
  };

  return {
    pl_order_print_version: toInt(props.pl_order_print_version),
    pl_tasrit_prn_version:  toInt(props.pl_tasrit_prn_version),
    last_update_date:       toIsoFromMs(props.last_update_date),
    mp_id:                  toStr(props.mp_id),
    pl_url:                 toStr(props.pl_url),
  };
}
