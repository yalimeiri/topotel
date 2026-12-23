// GovMap (MAPI / Survey of Israel) proxy.
//
// Single entry point for any GovMap-backed spatial layer used by the
// frontend. Layers are described in LAYER_CATALOG below; adding a new layer
// is a config edit, not a code change.
//
// Two modes:
//   - LIVE     (GOVMAP_LIVE=true && GOVMAP_API_TOKEN present): real upstream calls.
//   - FIXTURE  (default): hand-built sample datasets covering Eilat / Beit Shemesh
//              so the entire UI can be developed and demoed before the token
//              arrives. Fixture data is intentionally small and clearly
//              labelled "[FIXTURE]" in the `pl_name` field so it is obvious
//              in the UI.
//
// On token-arrival day, set GOVMAP_API_TOKEN + ENABLE_GOVMAP_LAYERS=true,
// confirm the upstream URL/headers below match what MAPI returned in their
// onboarding email, and remove or tweak the LIVE branch if needed. The
// component contracts (input shape, output shape) do not change.

import proj4 from 'proj4';

// ─── Coordinate systems ───────────────────────────────────────────────────────
// EPSG:2039 — Israel Transverse Mercator (ITM), the native CRS of GovMap.
// Definition courtesy of epsg.io. Includes the +towgs84 grid-shift so we
// don't drift more than a few meters from Mapbox's WGS84 basemap.
proj4.defs(
  'EPSG:2039',
  '+proj=tmerc +lat_0=31.7343936111111 +lon_0=35.2045169444444 ' +
    '+k=1.0000067 +x_0=219529.584 +y_0=626907.39 +ellps=GRS80 ' +
    '+towgs84=-23.772,-17.493,11.911,-0.4503,-0.1701,1.0833,5.7901 +units=m +no_defs',
);

/** ITM -> WGS84 (EPSG:2039 -> EPSG:4326). Returns [lng, lat]. */
export function itmToWgs84(x, y) {
  return proj4('EPSG:2039', 'EPSG:4326', [x, y]);
}

/** WGS84 -> ITM (EPSG:4326 -> EPSG:2039). Returns [x, y] in meters. */
export function wgs84ToItm(lng, lat) {
  return proj4('EPSG:4326', 'EPSG:2039', [lng, lat]);
}

/** Web Mercator -> WGS84 (EPSG:3857 -> EPSG:4326). Returns [lng, lat]. */
function mercToWgs84(x, y) {
  return proj4('EPSG:3857', 'EPSG:4326', [x, y]);
}

/** WGS84 -> Web Mercator (EPSG:4326 -> EPSG:3857). Returns [x, y] in meters. */
function wgs84ToMerc(lng, lat) {
  return proj4('EPSG:4326', 'EPSG:3857', [lng, lat]);
}

// ─── Mode + cache ─────────────────────────────────────────────────────────────
// Evaluated lazily so that dotenv.config() in server.js has time to run before
// we read process.env (ES module imports are hoisted above imperative code).

let _liveMemo;
function isLiveMode() {
  if (_liveMemo === undefined) {
    // Token is optional — the WFS GeoServer endpoint is publicly accessible
    // without authentication. The token is still sent when present (it may
    // unlock rate-limit tiers and authenticated endpoints like WMTS), but live
    // mode must not be gated on it because the Cloud Run deploy pipeline does
    // not inject the token by default.
    _liveMemo =
      String(process.env.ENABLE_GOVMAP_LAYERS || 'false').toLowerCase() === 'true';
  }
  return _liveMemo;
}

function getToken() {
  return process.env.GOVMAP_API_TOKEN || '';
}

const cache = new Map(); // key -> { timestamp, data, ttl }

function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.timestamp < hit.ttl) return hit.data;
  return fn().then((data) => {
    cache.set(key, { timestamp: Date.now(), data, ttl });
    return data;
  });
}

/** Round bbox coords to ~10m so cache keys hit even with tiny pan jitter. */
function roundBbox([minLng, minLat, maxLng, maxLat]) {
  const r = (n) => Math.round(n * 1e4) / 1e4;
  return [r(minLng), r(minLat), r(maxLng), r(maxLat)].join(',');
}

// ─── Fixture data (Eilat / Beit Shemesh) ──────────────────────────────────────
// Centered around plan 17/110/03/2 in Eilat (TabaSearch planId 6006845,
// "שיקום ופיתוח אזור שכונת המאפייה"). Coordinates are approximate WGS84.

const EILAT_CENTER = [34.9551, 29.5577]; // [lng, lat]

function makeRect(centerLng, centerLat, dx, dy) {
  // dx/dy in degrees (~111km/degree)
  const w = dx / 2;
  const h = dy / 2;
  return [
    [
      [centerLng - w, centerLat - h],
      [centerLng + w, centerLat - h],
      [centerLng + w, centerLat + h],
      [centerLng - w, centerLat + h],
      [centerLng - w, centerLat - h],
    ],
  ];
}

function fixturePreMavatPlans() {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          source: 'fixture-govmap-357',
          pl_number: '17/110/03/2',
          pl_name: '[FIXTURE] שיקום ופיתוח אזור שכונת המאפייה',
          pl_landuse_string: 'מגורים, מסחר',
          station_desc: 'אישור',
          internet_short_status: 'מאושרת',
          plan_id: 6006845,
          taba_search_id: 6006845,
          is_pre_mavat: true,
          is_plan_boundary: true,
        },
        geometry: {
          type: 'Polygon',
          coordinates: makeRect(EILAT_CENTER[0] + 0.002, EILAT_CENTER[1] + 0.001, 0.006, 0.004),
        },
      },
      {
        type: 'Feature',
        properties: {
          source: 'fixture-govmap-357',
          pl_number: '2/03/1/19',
          pl_name: '[FIXTURE] תכנית מתאר אילת מערב',
          pl_landuse_string: 'מגורים',
          station_desc: 'אישור',
          internet_short_status: 'מאושרת',
          plan_id: 6001234,
          taba_search_id: 6001234,
          is_pre_mavat: true,
          is_plan_boundary: true,
        },
        geometry: {
          type: 'Polygon',
          coordinates: makeRect(EILAT_CENTER[0] - 0.005, EILAT_CENTER[1] - 0.002, 0.005, 0.005),
        },
      },
      {
        type: 'Feature',
        properties: {
          source: 'fixture-govmap-357',
          pl_number: '2/02/1/47',
          pl_name: '[FIXTURE] תכנית מתאר אילת מרכז',
          pl_landuse_string: 'מסחר, תיירות',
          station_desc: 'אישור',
          internet_short_status: 'מאושרת',
          plan_id: 6002345,
          taba_search_id: 6002345,
          is_pre_mavat: true,
          is_plan_boundary: true,
        },
        geometry: {
          type: 'Polygon',
          coordinates: makeRect(EILAT_CENTER[0] - 0.001, EILAT_CENTER[1] - 0.005, 0.008, 0.004),
        },
      },
    ],
  };
}

function fixtureCadastre(kind) {
  // 4x3 grid of small parcels around the Eilat center.
  const features = [];
  const cols = 4;
  const rows = 3;
  const cellW = 0.0008;
  const cellH = 0.0008;
  const startLng = EILAT_CENTER[0] - (cols * cellW) / 2;
  const startLat = EILAT_CENTER[1] - (rows * cellH) / 2;
  let id = 1;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const cx = startLng + c * cellW + cellW / 2;
      const cy = startLat + r * cellH + cellH / 2;
      features.push({
        type: 'Feature',
        properties: {
          source: `fixture-govmap-${kind === 'gush' ? '15' : '21'}`,
          gush: 40000 + Math.floor(id / 4),
          helka: kind === 'helka' ? 100 + id : null,
          kind,
        },
        geometry: { type: 'Polygon', coordinates: makeRect(cx, cy, cellW, cellH) },
      });
      id += 1;
    }
  }
  return { type: 'FeatureCollection', features };
}

function fixtureNeighborhoodBounds() {
  // Two adjacent neighborhood-sized polygons around Eilat.
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          source: 'fixture-neighborhood',
          neighborhood_name: '[FIXTURE] שכונת המאפייה',
          city: 'אילת',
        },
        geometry: {
          type: 'Polygon',
          coordinates: makeRect(EILAT_CENTER[0] + 0.002, EILAT_CENTER[1] + 0.001, 0.012, 0.008),
        },
      },
      {
        type: 'Feature',
        properties: {
          source: 'fixture-neighborhood',
          neighborhood_name: '[FIXTURE] שכונת שחמון',
          city: 'אילת',
        },
        geometry: {
          type: 'Polygon',
          coordinates: makeRect(EILAT_CENTER[0] - 0.014, EILAT_CENTER[1] - 0.004, 0.018, 0.014),
        },
      },
    ],
  };
}

function fixtureRmiLands() {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          source: 'fixture-rmi-lands',
          rmi_authority_code: 'RMI-EI-001',
          designation: 'מקרקעין מדינה',
          tag: '[FIXTURE]',
        },
        geometry: {
          type: 'Polygon',
          coordinates: makeRect(EILAT_CENTER[0] + 0.012, EILAT_CENTER[1] + 0.004, 0.01, 0.006),
        },
      },
    ],
  };
}

function fixtureUrbanNature() {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          source: 'fixture-urban-nature',
          name: '[FIXTURE] שמורת חוף הצפוני',
        },
        geometry: {
          type: 'Polygon',
          coordinates: makeRect(EILAT_CENTER[0] - 0.008, EILAT_CENTER[1] + 0.012, 0.014, 0.004),
        },
      },
    ],
  };
}

function fixtureHotels() {
  // A few point features around Eilat.
  const pts = [
    { name: '[FIXTURE] Hotel Royal Beach', dx: 0.001, dy: -0.001 },
    { name: '[FIXTURE] Hotel Dan Eilat', dx: -0.002, dy: 0.001 },
    { name: '[FIXTURE] Hotel Princess', dx: 0.004, dy: 0.003 },
  ];
  return {
    type: 'FeatureCollection',
    features: pts.map((p) => ({
      type: 'Feature',
      properties: { source: 'fixture-hotels', name: p.name, kind: 'hotel' },
      geometry: { type: 'Point', coordinates: [EILAT_CENTER[0] + p.dx, EILAT_CENTER[1] + p.dy] },
    })),
  };
}

function fixtureGeocodeGushHelka(gush, helka) {
  // Deterministic but obviously fake offset around Eilat center.
  const dx = ((gush % 100) - 50) * 0.00005;
  const dy = ((helka % 100) - 50) * 0.00005;
  return {
    source: 'fixture',
    gush,
    helka,
    location: { lng: EILAT_CENTER[0] + dx, lat: EILAT_CENTER[1] + dy },
    label: `גוש ${gush} חלקה ${helka} (Eilat fixture)`,
  };
}

// ─── LIVE upstream calls via GovMap GeoServer WFS ─────────────────────────────
// GovMap exposes a GeoServer instance at /api/geoserver/ows. Layers are
// identified by their GeoServer name (e.g. "retzefgvulot" for layer 357),
// prefixed with "govmap:layer_". We request in EPSG:4326 (WGS84) so no
// reprojection is needed on our side.

const GOVMAP_BASE = 'https://www.govmap.gov.il';
const WFS_BASE = `${GOVMAP_BASE}/api/geoserver/ows`;
const MAX_WFS_FEATURES = 5000;

async function liveLayerFeaturesByBox(geoserverName, bboxWgs84) {
  const params = new URLSearchParams({
    service: 'WFS',
    version: '1.1.0',
    request: 'GetFeature',
    typeName: `govmap:layer_${geoserverName}`,
    outputFormat: 'application/json',
    srsName: 'EPSG:4326',
    maxFeatures: String(MAX_WFS_FEATURES),
    bbox: [...bboxWgs84, 'EPSG:4326'].join(','),
  });
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'application/json',
    'Referer': 'https://topotel.dev/',
    'Origin': 'https://topotel.dev',
  };
  const token = getToken();
  if (token) headers['x-govmap-token'] = token;
  const res = await fetch(`${WFS_BASE}?${params}`, { headers });
  if (!res.ok) {
    throw new Error(`GovMap WFS ${geoserverName} ${res.status} ${res.statusText}`);
  }
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('json')) {
    const snippet = (await res.text()).slice(0, 200);
    throw new Error(`GovMap WFS ${geoserverName} returned non-JSON (${ct}): ${snippet}`);
  }
  return res.json();
}

async function liveGeocodeGushHelka(gush, helka) {
  const url =
    `${GOVMAP_BASE}/api/search-service/searchAndLocate?` +
    `text=${encodeURIComponent(`${gush}/${helka}`)}&type=parcel`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'application/json',
      'x-govmap-token': getToken(),
      'Referer': 'https://topotel.dev/',
      'Origin': 'https://topotel.dev',
    },
  });
  if (!res.ok) throw new Error(`GovMap geocode ${res.status}`);
  return res.json();
}

// ─── Layer catalog ────────────────────────────────────────────────────────────
//
// The single source of truth for what a layer name means on the backend:
// which upstream layer ID, how long to cache, what zoom gate applies, what
// extra properties to stamp on returned features, and which fixture to use
// while we don't have a token yet.
//
// `enabled: false` means the catalog entry is reserved but the route refuses
// to serve it (because we haven't verified the upstream layer ID, license, or
// schema). Frontend can still list it as "coming soon" via /api/govmap/catalog.
//
// `license` is informational for now. When MAPI confirms exactly which
// layers our token unlocks, we may want to enforce it server-side too.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const LAYER_CATALOG = {
  'mavat-land-use': {
    layerId: 14,
    geoserverName: 'mehoziot_app_yk',
    kind: 'polygon',
    category: 'planning',
    minZoom: 10,
    ttlMs: HOUR,
    extraProps: { is_mavat_land_use: true },
    mapProps: (p) => ({
      ...p,
      mavat_code: p.mavat_code ?? null,
      mavat_name: p.mavat_name ?? null,
    }),
    fixture: () => ({ type: 'FeatureCollection', features: [] }),
    description: 'Mavat land-use designations — יעודי קרקע - מבא"ת (GovMap layer 14)',
    license: 'public',
    enabled: true,
  },
  'pre-mavat-plans': {
    layerId: 357,
    geoserverName: 'retzefgvulot',
    kind: 'polygon',
    category: 'planning',
    minZoom: 13,
    ttlMs: HOUR,
    extraProps: { is_pre_mavat: true, is_plan_boundary: true },
    mapProps: (p) => ({
      ...p,
      pl_number: p.tochnit || p.pl_number,
      pl_name: p.shemishuv ? `${p.tochnit} — ${p.shemishuv}` : p.tochnit,
      taba_search_id: p.mishasava || null,
    }),
    fixture: fixturePreMavatPlans,
    description: 'pre-Mavat (RMI) plan boundaries — רצף גבולות תב״ע רמ״י',
    license: 'public',
    enabled: true,
  },
  'cadastre-gush': {
    layerId: 15,
    geoserverName: 'sub_gush_all',
    kind: 'polygon',
    category: 'cadastre',
    minZoom: 14,
    ttlMs: HOUR,
    extraProps: { kind: 'gush' },
    mapProps: (p) => ({ ...p, gush: p.gush_num || p.gush, helka: p.parcel || p.helka }),
    fixture: () => fixtureCadastre('gush'),
    description: 'cadastre gush (block) outlines',
    license: 'public',
    enabled: true,
  },
  'cadastre-helka': {
    layerId: 21,
    geoserverName: 'parcel_all',
    kind: 'polygon',
    category: 'cadastre',
    minZoom: 14,
    ttlMs: HOUR,
    extraProps: { kind: 'helka' },
    mapProps: (p) => ({ ...p, gush: p.gush_num || p.gush, helka: p.parcel || p.helka }),
    fixture: () => fixtureCadastre('helka'),
    description: 'cadastre helka (parcel) outlines',
    license: 'public',
    enabled: true,
  },

  // ─── Seed entries (placeholders until upstream IDs/licensing confirmed) ────
  'neighborhood-bounds': {
    layerId: null,
    kind: 'polygon',
    category: 'context',
    minZoom: 11,
    ttlMs: 7 * DAY,
    extraProps: { is_neighborhood: true },
    fixture: fixtureNeighborhoodBounds,
    description: 'neighborhood polygons — TBD upstream layer ID',
    license: 'tbd',
    enabled: false,
  },
  'rmi-lands': {
    layerId: 359,
    geoserverName: 'tochniotshivuk',
    kind: 'polygon',
    category: 'planning',
    minZoom: 12,
    ttlMs: HOUR,
    extraProps: { is_rmi: true },
    fixture: fixtureRmiLands,
    description: 'RMI marketing plans — תוכניות לשיווק רמ״י (GovMap layer 359)',
    license: 'public',
    enabled: true,
  },
  'urban-nature': {
    layerId: null,
    kind: 'polygon',
    category: 'context',
    minZoom: 12,
    ttlMs: 7 * DAY,
    extraProps: { is_urban_nature: true },
    fixture: fixtureUrbanNature,
    description: 'urban nature reserves — TBD upstream layer ID',
    license: 'tbd',
    enabled: false,
  },
  'hotels': {
    layerId: null,
    kind: 'point',
    category: 'poi',
    minZoom: 11,
    ttlMs: DAY,
    extraProps: { kind: 'hotel' },
    fixture: fixtureHotels,
    description: 'hotel POIs — TBD upstream layer ID',
    license: 'tbd',
    enabled: false,
  },
};

// ─── Public API ───────────────────────────────────────────────────────────────

export const isLive = () => isLiveMode();

/**
 * Catalog descriptor exposed to the frontend so it can render a "coming soon"
 * state for `enabled: false` entries instead of hiding them entirely.
 */
export function getCatalog() {
  return Object.fromEntries(
    Object.entries(LAYER_CATALOG).map(([name, spec]) => [
      name,
      {
        kind: spec.kind,
        category: spec.category,
        minZoom: spec.minZoom,
        enabled: spec.enabled,
        description: spec.description,
        license: spec.license,
      },
    ]),
  );
}

/**
 * Generic bbox-driven layer fetch. Returns a GeoJSON FeatureCollection or
 * throws { status, message }-shaped errors that server.js maps to HTTP codes.
 */
export async function getLayerByBox(name, bboxWgs84) {
  const spec = LAYER_CATALOG[name];
  if (!spec) {
    const err = new Error(`Unknown GovMap layer: ${name}`);
    err.status = 404;
    throw err;
  }
  if (!spec.enabled) {
    const err = new Error(`GovMap layer ${name} is not enabled yet`);
    err.status = 503;
    throw err;
  }
  const key = `layer:${name}:${roundBbox(bboxWgs84)}`;
  return cached(key, spec.ttlMs, async () => {
    if (!isLiveMode()) {
      const fc = spec.fixture();
      // Stamp extraProps onto fixture features too (so click-routing on the
      // frontend can rely on the same flags regardless of mode).
      return stampExtraProps(fc, spec.extraProps);
    }
    if (!spec.geoserverName) {
      const err = new Error(`GovMap layer ${name} has no geoserverName mapped`);
      err.status = 501;
      throw err;
    }
    const raw = await liveLayerFeaturesByBox(spec.geoserverName, bboxWgs84);
    return normalizeWgs84FeatureCollection(raw, spec.extraProps, spec.mapProps);
  });
}

// ─── Backwards-compatible convenience wrappers ────────────────────────────────
// Older call sites (existing routes, scripts) keep working. New code should
// prefer getLayerByBox(name, bbox) directly.

export async function getPreMavatPlansByBox(bboxWgs84) {
  return getLayerByBox('pre-mavat-plans', bboxWgs84);
}

export async function getCadastreByBox(bboxWgs84, kind = 'helka') {
  return getLayerByBox(`cadastre-${kind === 'gush' ? 'gush' : 'helka'}`, bboxWgs84);
}

/**
 * Geocode "<gush>/<helka>" to a WGS84 point. Returns:
 *   { gush, helka, location: { lng, lat }, label }
 */
export async function geocodeGushHelka(gush, helka) {
  const g = Number(gush);
  const h = Number(helka);
  if (!Number.isFinite(g) || !Number.isFinite(h) || g <= 0 || h <= 0) {
    throw new Error('gush and helka must be positive integers');
  }
  if (!isLiveMode()) return fixtureGeocodeGushHelka(g, h);

  const raw = await liveGeocodeGushHelka(g, h);
  // Try to extract an ITM point from the upstream response. Schemas vary
  // across GovMap revisions; this normalizer tries a few common shapes.
  const itm = pickItmFromGeocode(raw);
  if (!itm) {
    throw new Error('GovMap geocode returned no usable coordinates');
  }
  const [lng, lat] = itmToWgs84(itm[0], itm[1]);
  return {
    source: 'live',
    gush: g,
    helka: h,
    location: { lng, lat },
    label: `גוש ${g} חלקה ${h}`,
  };
}

/**
 * Build a WMTS-tile URL for the optional GovMap-look basemap. Caller streams
 * the tile through; this module just builds the URL because Mapbox raster
 * sources accept template URLs and we don't want to round-trip every tile
 * through Node when we don't have to.
 *
 * In live mode, this returns a URL pointing at our own /api/govmap/wmts proxy
 * (which forwards with the token attached). In fixture mode, it returns null
 * and the frontend keeps its current basemap.
 */
export function buildWmtsTileUrl(layer, z, x, y) {
  if (!isLiveMode()) return null;
  // GovMap WMTS layout uses TileMatrixSet=EPSG:3857 and axis order x/y.
  // Adjust if onboarding documents specify otherwise.
  return (
    `https://tiles.govmap.gov.il/Hadshanut/${encodeURIComponent(layer)}/` +
    `${z}/${x}/${y}.png`
  );
}

export function buildWmsTileUrl(name, z, x, y) {
  if (!isLiveMode()) return null;
  const spec = LAYER_CATALOG[name];
  if (!spec?.enabled || !spec?.geoserverName) return null;

  const zi = Number(z);
  const xi = Number(x);
  const yi = Number(y);
  if (![zi, xi, yi].every(Number.isFinite)) return null;

  const WORLD = 20037508.342789244;
  const tiles = 2 ** zi;
  const span = (WORLD * 2) / tiles;
  const minX = -WORLD + xi * span;
  const maxX = minX + span;
  const maxY = WORLD - yi * span;
  const minY = maxY - span;

  const params = new URLSearchParams({
    service: 'WMS',
    version: '1.1.1',
    request: 'GetMap',
    layers: `govmap:layer_${spec.geoserverName}`,
    styles: '',
    format: 'image/png',
    transparent: 'true',
    srs: 'EPSG:3857',
    bbox: [minX, minY, maxX, maxY].join(','),
    width: '256',
    height: '256',
  });

  return `${WFS_BASE}?${params.toString()}`;
}

export function buildLegendGraphicUrl(name) {
  if (!isLiveMode()) return null;
  const spec = LAYER_CATALOG[name];
  if (!spec?.enabled || !spec?.geoserverName) return null;

  const params = new URLSearchParams({
    service: 'WMS',
    version: '1.1.1',
    request: 'GetLegendGraphic',
    format: 'image/png',
    layer: `govmap:layer_${spec.geoserverName}`,
  });

  return `${WFS_BASE}?${params.toString()}`;
}

// ─── Helpers used by the LIVE branch ──────────────────────────────────────────

function stampExtraProps(fc, extraProps = {}) {
  if (!fc || !Array.isArray(fc.features)) return fc;
  return {
    type: 'FeatureCollection',
    features: fc.features.map((f) => ({
      ...f,
      properties: { ...(f.properties || {}), ...extraProps },
    })),
  };
}

function normalizeMercatorFeatureCollection(raw, extraProps = {}, mapProps) {
  const features = Array.isArray(raw?.features) ? raw.features : [];
  return {
    type: 'FeatureCollection',
    features: features.map((f) => {
      let props = { ...(f.properties || f.attributes || {}), ...extraProps };
      if (mapProps) props = mapProps(props);
      return {
        type: 'Feature',
        properties: props,
        geometry: reprojectGeometry(f.geometry, mercToWgs84),
      };
    }),
  };
}

function normalizeWgs84FeatureCollection(raw, extraProps = {}, mapProps) {
  const features = Array.isArray(raw?.features) ? raw.features : [];
  return {
    type: 'FeatureCollection',
    features: features.map((f) => {
      let props = { ...(f.properties || f.attributes || {}), ...extraProps };
      if (mapProps) props = mapProps(props);
      return {
        type: 'Feature',
        properties: props,
        geometry: f.geometry,
      };
    }),
  };
}

function reprojectGeometry(geom, transformFn) {
  if (!geom || typeof geom !== 'object') return geom;
  const reprojectRing = (ring) =>
    ring.map(([x, y]) => transformFn(x, y));
  if (geom.type === 'Polygon') {
    return { type: 'Polygon', coordinates: geom.coordinates.map(reprojectRing) };
  }
  if (geom.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: geom.coordinates.map((poly) => poly.map(reprojectRing)),
    };
  }
  if (geom.type === 'Point') {
    const [x, y] = geom.coordinates;
    return { type: 'Point', coordinates: transformFn(x, y) };
  }
  return geom;
}

function pickItmFromGeocode(raw) {
  // Common GovMap response shapes:
  //   { results: [{ x, y, ... }] }
  //   { features: [{ geometry: { x, y } }] }
  //   { x, y }
  if (!raw) return null;
  if (Number.isFinite(raw.x) && Number.isFinite(raw.y)) return [raw.x, raw.y];
  const first = raw.results?.[0] ?? raw.features?.[0];
  if (!first) return null;
  if (Number.isFinite(first.x) && Number.isFinite(first.y)) return [first.x, first.y];
  const g = first.geometry || first.location;
  if (g && Number.isFinite(g.x) && Number.isFinite(g.y)) return [g.x, g.y];
  return null;
}
