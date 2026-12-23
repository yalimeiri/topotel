/**
 * ArcGisFetcher.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Minimal ArcGIS client scoped to fetching the version-tracking fields for a
 * single plan number. Used by the post-pipeline hook in index.ts.
 *
 * Mirrors the WAF headers used by the server-side arcgis.js so iplan's
 * firewall accepts the request.
 */

const ARCGIS_BASE =
  'https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/xplan_without_77_78/MapServer';

const WAF_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Referer: 'https://ags.iplan.gov.il/xplan/',
  Origin:  'https://ags.iplan.gov.il',
  Accept:  'application/json, text/plain, */*',
};

/** What we extract from an ArcGIS plan feature to track staleness. */
export interface ArcGisPlanVersions {
  pl_order_print_version: number | null;
  pl_tasrit_prn_version:  number | null;
  /** ISO-8601 timestamp or null */
  last_update_date:       string | null;
  mp_id:                  string | null;
  pl_url:                 string | null;
}

/**
 * Query ArcGIS Layer 1 (plan boundaries) for a single plan number and return
 * its version-tracking fields. Returns null if no feature is found.
 */
export async function fetchArcGisVersions(
  plNumber: string,
): Promise<ArcGisPlanVersions | null> {
  const params = new URLSearchParams({
    // LIKE match mirrors server/arcgis.js behaviour. We still filter for an
    // exact pl_number match on the client side.
    where:          `pl_number LIKE '%${plNumber}%'`,
    f:              'json',
    outSR:          '4326',
    outFields:
      'pl_number,pl_order_print_version,pl_tasrit_prn_version,last_update_date,mp_id,pl_url',
    returnGeometry: 'false',
    resultRecordCount: '2000',
  });

  const url = `${ARCGIS_BASE}/1/query?${params.toString()}`;

  let response: Response;
  try {
    response = await fetch(url, { headers: WAF_HEADERS });
  } catch (err) {
    console.error('[ArcGisFetcher] network error:', err);
    return null;
  }

  if (!response.ok) {
    console.error(
      `[ArcGisFetcher] HTTP ${response.status} ${response.statusText} for ${plNumber}`,
    );
    return null;
  }

  const data: any = await response.json();
  const features: any[] = Array.isArray(data?.features) ? data.features : [];

  if (features.length === 0) {
    console.warn(`[ArcGisFetcher] no features returned for ${plNumber}`);
    return null;
  }

  // Prefer the feature whose pl_number exactly matches; fall back to the first.
  const exact = features.find(
    (f) => (f?.attributes?.pl_number ?? '').toString().trim() === plNumber,
  );
  const feature = exact ?? features[0];
  const props = feature?.attributes ?? {};

  return extractVersionFieldsFromProps(props);
}

/** Shared field-extraction logic used by both the cloud fn and (via duplication) the server. */
export function extractVersionFieldsFromProps(props: Record<string, any>): ArcGisPlanVersions {
  const toInt = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  };

  const toIsoFromMs = (v: unknown): string | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    try {
      return new Date(n).toISOString();
    } catch {
      return null;
    }
  };

  const toStr = (v: unknown): string | null => {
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
