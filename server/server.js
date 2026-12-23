import dotenv from 'dotenv';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import compression from 'compression';
import archiver from 'archiver';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, '.env') });
initFirebaseAdmin();
import cors from 'cors';
import dns from 'dns';
import multer from 'multer';
import { Storage } from '@google-cloud/storage';
import { DocumentProcessorServiceClient } from '@google-cloud/documentai';
import { BigQuery } from '@google-cloud/bigquery';
import chatRouter from './chat.js';
import enrichRouter from './enrich.js';
import { fetchArcGIS, extractVersionFields } from './arcgis.js';
import { mergePlanInsights } from './services/planMerge.js';
import { generateAggregatedSummary } from './services/aggregatedSummary.js';
import { generateCompareSummary } from './services/compareSummary.js';
import {
  searchPlans as tabaSearchPlans,
  findPlanByNumber as tabaFindPlanByNumber,
  fetchPlanData as tabaFetchPlanData,
  fetchPlanPlots as tabaFetchPlanPlots,
  fetchDocument as tabaFetchDocument,
  isAllowedDocumentPath as tabaIsAllowedPath,
} from './tabasearch.js';
import {
  getLayerByBox,
  getCatalog as getGovmapCatalog,
  getPreMavatPlansByBox,
  getCadastreByBox,
  geocodeGushHelka,
  buildWmtsTileUrl,
  buildWmsTileUrl,
  buildLegendGraphicUrl,
  isLive as govmapIsLive,
} from './govmap.js';
import {
  getStoredVersion,
  insertLazyBackfill,
  recordRefreshAttempt,
} from './services/planVersionsRepository.js';
import { enqueueScrape } from './services/scraperDispatcher.js';
import { resolveCitySlug } from './services/citySlugResolver.js';
import {
  listCities,
  getCityEntry,
  enumerateCity,
  listDownloadedPlNumbers,
  listExtractedPlNumbers,
  listBlobExtractedPlNumbers,
} from './services/cityCatalog.js';
import { estimateCity } from './services/costEstimator.js';
import {
  createJob as adminCreateJob,
  getJob as adminGetJob,
} from './services/adminJobsRepository.js';
import {
  launchOrchestrator,
  launchExtractor,
  launchBlobExtractor,
} from './services/jobDispatcher.js';
import { buildExcelWorkbook } from './services/excelExporter.js';
import { requireUser, initFirebaseAdmin } from './auth.js';
import {
  upsertUserProfile,
  getUserProfile,
  updateUserPreferences,
  getSavedPlans,
  addSavedPlan,
  removeSavedPlan,
  getExcelTemplates,
  createExcelTemplate,
  updateExcelTemplate,
  deleteExcelTemplate,
} from './services/userRepository.js';

// Fix for Node 18+ connect timeout issues with some Israeli gov servers via IPv6
dns.setDefaultResultOrder('ipv4first');

const app = express();
app.use(compression({
  filter: (req, res) => {
    // SSE endpoints must not be compressed — compression buffers the stream
    if (req.url === '/api/chat' && req.method === 'POST') return false;
    return compression.filter(req, res);
  },
}));
app.use(cors());
app.use(express.json({ limit: '5mb' }));

async function proxyGovmapImage(res, url, label) {
  try {
    const upstream = await fetch(url, {
      headers: {
        'Referer': 'https://www.govmap.gov.il/',
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        ...(process.env.GOVMAP_API_TOKEN
          ? { 'x-govmap-token': process.env.GOVMAP_API_TOKEN }
          : {}),
      },
    });
    if (!upstream.ok) {
      return res.status(upstream.status).end();
    }
    const contentType = upstream.headers.get('content-type') || 'image/png';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.end(buf);
  } catch (err) {
    console.error(`[govmap] ${label} failed:`, err.message);
    res.status(502).end();
  }
}

// Health check (public, before auth)
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

// GovMap tile/legend routes stay public because browser tile requests cannot
// attach the Firebase Bearer token that `apiFetch()` adds to normal /api calls.
app.get('/api/govmap/wmts/:layer/:z/:x/:y', async (req, res) => {
  const { layer, z, x, y } = req.params;
  const url = buildWmtsTileUrl(layer, z, x, y);
  if (!url) return res.status(204).end();
  return proxyGovmapImage(res, url, 'wmts tile');
});

app.get('/api/govmap/wms/:name/:z/:x/:y', async (req, res) => {
  const { name, z, x, y } = req.params;
  const url = buildWmsTileUrl(name, z, x, y);
  if (!url) return res.status(204).end();
  return proxyGovmapImage(res, url, 'wms tile');
});

app.get('/api/govmap/legend/:name', async (req, res) => {
  const name = String(req.params.name || '').trim();
  const url = buildLegendGraphicUrl(name);
  if (!url) return res.status(404).end();
  return proxyGovmapImage(res, url, 'legend');
});

// Authenticate all other /api routes
app.use('/api', requireUser);

app.use(chatRouter);
app.use(enrichRouter);

// ─── User profile endpoint ────────────────────────────────────────────────────

app.get('/api/user/profile', async (req, res) => {
  try {
    await upsertUserProfile(req.user);
    const profile = await getUserProfile(req.user.uid);
    res.json(profile);
  } catch (err) {
    console.error('[user] profile error:', err.message);
    res.json({ uid: req.user.uid, preferences: {}, savedPlans: [], excelTemplates: [] });
  }
});

app.patch('/api/user/preferences', async (req, res) => {
  try {
    await updateUserPreferences(req.user.uid, req.body);
    res.json({ ok: true });
  } catch (err) {
    console.error('[user] preferences error:', err.message);
    res.status(500).json({ error: 'Failed to update preferences' });
  }
});

// ─── Saved Plans ──────────────────────────────────────────────────────────────

app.get('/api/user/saved-plans', async (req, res) => {
  try {
    const plans = await getSavedPlans(req.user.uid);
    res.json(plans);
  } catch (err) {
    console.error('[user] saved-plans list error:', err.message);
    res.json([]);
  }
});

app.post('/api/user/saved-plans', async (req, res) => {
  try {
    const { planNumber, planName, city } = req.body;
    if (!planNumber) return res.status(400).json({ error: 'planNumber is required' });
    const plans = await addSavedPlan(req.user.uid, { planNumber, planName, city });
    res.json(plans);
  } catch (err) {
    console.error('[user] saved-plans add error:', err.message);
    res.status(500).json({ error: 'Failed to save plan' });
  }
});

app.delete('/api/user/saved-plans/:planNumber', async (req, res) => {
  try {
    const plans = await removeSavedPlan(req.user.uid, req.params.planNumber);
    res.json(plans);
  } catch (err) {
    console.error('[user] saved-plans remove error:', err.message);
    res.status(500).json({ error: 'Failed to remove saved plan' });
  }
});

// ─── Excel Templates ──────────────────────────────────────────────────────────

app.get('/api/user/templates', async (req, res) => {
  try {
    const templates = await getExcelTemplates(req.user.uid);
    res.json(templates);
  } catch (err) {
    console.error('[user] templates list error:', err.message);
    res.json([]);
  }
});

app.post('/api/user/templates', async (req, res) => {
  try {
    const { name, columns, isDefault } = req.body;
    if (!name || !columns?.length) {
      return res.status(400).json({ error: 'name and columns are required' });
    }
    const template = await createExcelTemplate(req.user.uid, { name, columns, isDefault });
    res.json(template);
  } catch (err) {
    console.error('[user] templates create error:', err.message);
    res.status(500).json({ error: 'Failed to create template' });
  }
});

app.put('/api/user/templates/:id', async (req, res) => {
  try {
    const result = await updateExcelTemplate(req.user.uid, req.params.id, req.body);
    if (!result) return res.status(404).json({ error: 'Template not found' });
    res.json(result);
  } catch (err) {
    console.error('[user] templates update error:', err.message);
    res.status(500).json({ error: 'Failed to update template' });
  }
});

app.delete('/api/user/templates/:id', async (req, res) => {
  try {
    const templates = await deleteExcelTemplate(req.user.uid, req.params.id);
    res.json(templates);
  } catch (err) {
    console.error('[user] templates delete error:', err.message);
    res.status(500).json({ error: 'Failed to delete template' });
  }
});

const PORT = process.env.PORT || 3001;

// ─── GovMap integration flags ─────────────────────────────────────────────────
// Token registered via service@mapi.gov.il and bound to whitelisted domains.
// While missing/disabled the GovMap proxy serves a Beit Shemesh fixture so the
// rest of the UI can develop and demo without the real token.
export const GOVMAP_API_TOKEN = process.env.GOVMAP_API_TOKEN || '';
export const ENABLE_GOVMAP_LAYERS =
  String(process.env.ENABLE_GOVMAP_LAYERS || 'false').toLowerCase() === 'true';
export const GOVMAP_LIVE = ENABLE_GOVMAP_LAYERS;

console.log(
  `[govmap] mode=${GOVMAP_LIVE ? 'live' : 'fixture'} ` +
  `(ENABLE_GOVMAP_LAYERS=${ENABLE_GOVMAP_LAYERS}, token=${GOVMAP_API_TOKEN ? 'set' : 'missing'})`,
);

// ─── GCP Client Initialisation ────────────────────────────────────────────────
const GCP_KEY_FILE = process.env.GCP_KEY_FILE;
const GCP_PROJECT_ID = process.env.GCP_PROJECT_ID;
const GCS_BUCKET = process.env.GCS_BUCKET_NAME;
const DOCAI_LOCATION = process.env.DOCAI_LOCATION;
const DOCAI_PROC_ID = process.env.DOCAI_PROCESSOR_ID;
const BQ_DATASET = process.env.BQ_DATASET_ID;
const BQ_TABLE = process.env.BQ_TABLE_ID;

// On Cloud Run the attached service account provides credentials automatically;
// locally we fall back to the explicit key file from .env.
const gcpAuth = GCP_KEY_FILE
  ? { keyFilename: GCP_KEY_FILE, projectId: GCP_PROJECT_ID }
  : { projectId: GCP_PROJECT_ID };

const storageClient = new Storage(gcpAuth);
const docaiClient = new DocumentProcessorServiceClient(GCP_KEY_FILE ? { keyFilename: GCP_KEY_FILE } : {});
const bigqueryClient = new BigQuery(gcpAuth);

// Multer: store uploaded files in memory (max 50 MB)
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

// fetchArcGIS imported from ./arcgis.js

// How long to wait between consecutive scraper refresh enqueues for the
// same plan. Tuned to absorb both accidental re-opens and longer network
// flakiness while a scrape is in flight (mavat sessions sometimes take
// 30-60s per document).
const REFRESH_COOLDOWN_MS = 15 * 60 * 1000;

/** Returns true if no prior attempt, or the last attempt is older than the cooldown. */
function isCooldownExpired(lastRefreshAttemptAtIso) {
  if (!lastRefreshAttemptAtIso) return true;
  const prev = Date.parse(lastRefreshAttemptAtIso);
  if (!Number.isFinite(prev)) return true;
  return Date.now() - prev >= REFRESH_COOLDOWN_MS;
}

app.get('/api/get-plan/:planNumber', async (req, res) => {
  try {
    const { planNumber } = req.params;
    if (!planNumber) {
      return res.status(400).json({ error: 'Plan number is required' });
    }

    // Fetch Layer 1: Detailed Plans (Blue Lines)
    const planData = await fetchArcGIS(1, planNumber);

    // Check if we also want Lots. The requirement said "Constructs a query to Layer 0 (Detailed Plans) OR Layer 1 (Lots)".
    // Let's just return the detailed plan from Layer 1 for simplicity and map rendering.
    // XPlan uses Layer 4 for lots, let's also fetch it so the frontend has both!
    let lotsData = { features: [] };
    try {
      lotsData = await fetchArcGIS(4, planNumber);
    } catch (e) {
      console.error('Could not fetch lots data', e.message);
    }

    // ─── Staleness check (non-blocking) ───────────────────────────────────────
    // Diff live ArcGIS versions vs. the stored baseline in plan_versions.
    // On first-ever read for a plan we lazy-backfill the baseline and report
    // is_stale=false. Any failure here is logged and reported as version:null
    // — it must never break the main response.
    let versionBlock = null;
    try {
      const live = extractVersionFields(planData, planNumber);
      if (live) {
        const stored = await getStoredVersion(bigqueryClient, GCP_PROJECT_ID, planNumber);

        if (!stored) {
          // First time we've seen this plan in plan_versions. Record the live
          // values as the baseline; the user isn't shown a stale warning.
          try {
            await insertLazyBackfill(bigqueryClient, GCP_PROJECT_ID, planNumber, live, null);
          } catch (bfErr) {
            console.error('[get-plan] lazy-backfill failed (non-fatal):', bfErr?.message ?? bfErr);
          }
          versionBlock = {
            is_stale: false,
            live: {
              order:            live.pl_order_print_version,
              tasrit:           live.pl_tasrit_prn_version,
              last_update_date: live.last_update_date,
            },
            stored: {
              order:  live.pl_order_print_version,
              tasrit: live.pl_tasrit_prn_version,
            },
            source: 'lazy_backfill',
          };
        } else {
          // Compare. If either side is null on a given field, skip that field
          // (don't flag stale just because one side is missing data).
          const orderDiff =
            stored.pl_order_print_version != null &&
            live.pl_order_print_version   != null &&
            Number(stored.pl_order_print_version) !== Number(live.pl_order_print_version);
          const tasritDiff =
            stored.pl_tasrit_prn_version != null &&
            live.pl_tasrit_prn_version   != null &&
            Number(stored.pl_tasrit_prn_version) !== Number(live.pl_tasrit_prn_version);

          const isStale = orderDiff || tasritDiff;

          versionBlock = {
            is_stale: isStale,
            live: {
              order:            live.pl_order_print_version,
              tasrit:           live.pl_tasrit_prn_version,
              last_update_date: live.last_update_date,
            },
            stored: {
              order:  stored.pl_order_print_version,
              tasrit: stored.pl_tasrit_prn_version,
            },
            source: stored.source ?? null,
          };

          // ─── Scraper dispatch (fire-and-forget) ─────────────────────────
          // On staleness, enqueue a Cloud Task to re-scrape the mavat PDF
          // for this plan. A 15-min cooldown prevents hot-loops if the user
          // keeps re-opening the same stale plan.
          if (isStale) {
            const plUrl = live.pl_url ?? stored.pl_url ?? null;
            if (!plUrl) {
              console.warn(
                `[get-plan] ${planNumber} stale but no pl_url available — cannot scrape`,
              );
            } else if (!isCooldownExpired(stored.last_refresh_attempt_at)) {
              console.log(
                `[get-plan] ${planNumber} stale but within cooldown ` +
                `(last_refresh_attempt_at=${stored.last_refresh_attempt_at}) — skipping enqueue`,
              );
            } else {
              // Resolve the plan's municipality *before* stamping the
              // cooldown. If we don't know the city we must NOT scrape —
              // we'd otherwise write to the wrong folder and Topotel's
              // library/listing wouldn't pick it up. Skipping keeps the
              // cooldown free so we can retry once the mapping is added.
              const cityInfo = await resolveCitySlug({
                storageClient,
                bucketName: GCS_BUCKET,
                bigqueryClient,
                projectId: GCP_PROJECT_ID,
                planNumber,
              });
              if (!cityInfo) {
                console.warn(
                  `[get-plan] ${planNumber} stale but no city folder was ` +
                  `found in gs://${GCS_BUCKET}/ and plans_metadata had no ` +
                  `mappable city — skipping enqueue. ` +
                  `Upload a PDF to the correct folder once, or add the ` +
                  `Hebrew city name to citySlugResolver.js, to enable refresh.`,
                );
              } else {
                // Stamp the cooldown BEFORE enqueuing so concurrent
                // requests on the same plan don't both enqueue.
                recordRefreshAttempt(bigqueryClient, GCP_PROJECT_ID, planNumber)
                  .catch((err) =>
                    console.error('[get-plan] cooldown stamp failed (non-fatal):', err?.message ?? err),
                  );
                enqueueScrape({
                  plNumber: planNumber,
                  plUrl,
                  citySlug: cityInfo.slug,
                  // Refresh both the instructions PDF (drives the extraction
                  // pipeline) and the sketch PDF (archive-only — guardPdf in
                  // the CFs ignores anything outside instructions/). Keeps
                  // the bucket's two folders in sync on every staleness hit.
                  downloadMode: 'both',
                }).catch((err) =>
                  console.error('[get-plan] enqueueScrape failed (non-fatal):', err?.message ?? err),
                );
                const origin = cityInfo.source === 'bucket'
                  ? `existing folder gs://${GCS_BUCKET}/${cityInfo.slug}/`
                  : `plans_metadata.city='${cityInfo.rawCity}'`;
                console.log(
                  `[get-plan] ${planNumber} stale → enqueued scrape ` +
                  `(slug='${cityInfo.slug}', via ${origin})`,
                );
              }
            }
          }
        }
      }
    } catch (vErr) {
      console.error('[get-plan] version check failed (non-fatal):', vErr?.message ?? vErr);
      versionBlock = null;
    }

    res.json({
      plan: planData,
      lots: lotsData,
      version: versionBlock,
    });

  } catch (err) {
    console.error('Error fetching plan:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// Simple in-memory cache for BBox responses
const bboxCache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

// New Endpoint for Bounding Box (BBox) Dynamic Polygons Loading
// e.g. /api/get-plans-in-bounds?minLng=34.9&minLat=29.5&maxLng=35.0&maxLat=29.6&hotelsOnly=true
// Sanitize a single station_desc value for safe use inside an ArcGIS SQL LIKE.
// ArcGIS escapes single quotes by doubling them; we drop everything that isn't
// a Hebrew letter, ASCII letter, digit, space, slash, hyphen or paren.
function sanitizeStatusValue(raw) {
  return String(raw)
    .replace(/'/g, "''")
    .replace(/[^\u0590-\u05FFA-Za-z0-9 /()\-]/g, '')
    .trim();
}

app.get('/api/get-plans-in-bounds', async (req, res) => {
  try {
    const { minLng, minLat, maxLng, maxLat, hotelsOnly, statuses } = req.query;

    if (!minLng || !minLat || !maxLng || !maxLat) {
      return res.status(400).json({ error: 'Bounding box coordinates required.' });
    }

    // Parse the status whitelist. Empty/missing => all statuses (no regression).
    const statusList = typeof statuses === 'string' && statuses.trim().length > 0
      ? statuses.split(',').map(sanitizeStatusValue).filter(Boolean)
      : [];

    const cacheKey = `${minLng},${minLat},${maxLng},${maxLat},${hotelsOnly},${statusList.join('|')}`;
    const cachedEntry = bboxCache.get(cacheKey);
    if (cachedEntry && Date.now() - cachedEntry.timestamp < CACHE_TTL_MS) {
      console.log(`Serving from cache: ${cacheKey}`);
      return res.json(cachedEntry.data);
    }

    // A spatial envelope (Bounding Box)
    const geometry = `${minLng},${minLat},${maxLng},${maxLat}`;

    // Compose the SQL where clause: hotels narrowing AND status whitelist (both optional).
    const clauses = [];
    if (hotelsOnly === 'true') {
      clauses.push(
        `(pl_landuse_string LIKE N'%מלונאות%' OR pl_landuse_string LIKE N'%מלון%' OR pl_name LIKE N'%מלון%' OR pl_name LIKE N'%הארחה%')`,
      );
    }
    if (statusList.length > 0) {
      const inList = statusList.map((s) => `N'${s}'`).join(', ');
      clauses.push(`station_desc IN (${inList})`);
    }
    const whereClause = clauses.length > 0 ? clauses.join(' AND ') : '1=1';

    const bboxParams = {
      geometry,
      geometryType: 'esriGeometryEnvelope',
      spatialRel: 'esriSpatialRelIntersects',
      inSR: '4326',
      outSR: '4326',
      where: whereClause,
      f: 'geojson',
      outFields: '*',
      returnGeometry: 'true'
    };

    console.log(
      `Querying area: ${geometry} (hotelsOnly=${hotelsOnly}, statuses=[${statusList.join(', ')}])`,
    );

    // Fetch Layer 1 (Plan Boundaries) and Layer 4 (Land Cells / Lots) in parallel.
    // Cap features to avoid OOM / exceeding Cloud Run's 32 MB response limit.
    const [planBoundaries, landCells] = await Promise.all([
      fetchArcGIS(1, bboxParams, { maxFeatures: 1000 }),
      fetchArcGIS(4, bboxParams, { maxFeatures: 2000 }).catch(err => {
        console.error('Layer 4 (Land Cells) fetch failed, continuing with Layer 1 only:', err.message);
        return { type: 'FeatureCollection', features: [] };
      })
    ]);

    (planBoundaries.features || []).forEach(f => {
      f.properties.is_plan_boundary = true;
    });
    (landCells.features || []).forEach(f => {
      f.properties.is_plan_boundary = false;
    });

    const allFeatures = [
      ...(planBoundaries.features || []),
      ...(landCells.features || [])
    ];

    console.log(`Fetched ${planBoundaries.features?.length ?? 0} boundaries + ${landCells.features?.length ?? 0} land cells`);

    // Stream as JSON to avoid buffering a huge string in memory.
    res.setHeader('Content-Type', 'application/json');
    res.write('{"type":"FeatureCollection","features":[');
    for (let i = 0; i < allFeatures.length; i++) {
      if (i > 0) res.write(',');
      res.write(JSON.stringify(allFeatures[i]));
    }
    res.write(']}');
    res.end();

    // Save to cache (only store if total count is reasonable for memory)
    if (allFeatures.length <= 3000) {
      const combinedData = { type: 'FeatureCollection', features: allFeatures };
      bboxCache.set(cacheKey, { data: combinedData, timestamp: Date.now() });
    }
  } catch (err) {
    console.error('Error fetching bbox plans:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Point-stack & area-aggregate plan endpoints ──────────────────────────────
//
// Two separate concerns share the same machinery:
//   1) "What plans contain this point?" — the click-stack picker. Should be
//      permissive (all statuses) so the user sees deposited / in-review plans
//      that govmaps would otherwise hide.
//   2) "What are the current rules at this point/area?" — the aggregated
//      insights view. Restricted to approved (אישור) plans only, because
//      merging deposited plans into a "current rules" view would mislead.

// Default whitelist that matches PLAN_STATUS_OPTIONS in the frontend. Mirrors
// `src/constants/planStatus.ts` so the picker shows every recognised status
// when the caller doesn't explicitly request one.
const ALL_PLAN_STATUSES = [
  'אישור',
  'הפקדה להתנגדויות',
  'החלטה להפקיד',
  'בבדיקה תכנונית',
  'החלטה בתכנית',
];
const APPROVED_ONLY = ['אישור'];

const stackCache = new Map();
const STACK_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

/**
 * Pick the canonical approval/recency ISO date from an ArcGIS Layer 1 props
 * bag. We try the most-authoritative-first order matching what the drawer
 * already surfaces (status_date → last_update_date → depositing_date →
 * open_date). Returns null if none parse.
 */
function pickApprovalDate(props) {
  const candidates = [
    props?.status_date,
    props?.last_update_date,
    props?.depositing_date,
    props?.open_date,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const ts = typeof raw === 'number' ? raw : Date.parse(String(raw));
    if (Number.isFinite(ts)) {
      return new Date(ts).toISOString().slice(0, 10);
    }
  }
  return null;
}

/** Map a Layer 1 ArcGIS feature → PlanRef (sans has_insights). */
function arcgisFeatureToPlanRef(f) {
  const p = f?.properties ?? {};
  return {
    pl_number:        String(p.pl_number ?? '').trim(),
    pl_name:          p.pl_name ?? '',
    station_desc:     p.station_desc ?? null,
    approval_date:    pickApprovalDate(p),
    pl_area_dunam:    typeof p.pl_area_dunam === 'number' ? p.pl_area_dunam : Number(p.pl_area_dunam) || 0,
    plan_type:        p.plan_type ?? p.entity_subtype_desc ?? null,
    municipality_name: p.jurstiction_area_name ?? p.ja_concat ?? p.plan_area_name ?? p.municipality_name ?? null,
    plan_county_name:  p.plan_county_name ?? null,
    district_name:    p.district_name ?? null,
    pl_url:           p.pl_url ?? null,
  };
}

/**
 * Run a Layer 1 ArcGIS spatial query for the given geometry, filtered by
 * status. Returns an array of PlanRef sorted newest-approved-first.
 */
async function fetchPlansForGeometry({ geometry, geometryType, statusList }) {
  const safeStatuses = (statusList ?? ALL_PLAN_STATUSES)
    .map(sanitizeStatusValue)
    .filter(Boolean);
  const where = safeStatuses.length > 0
    ? `station_desc IN (${safeStatuses.map((s) => `N'${s}'`).join(', ')})`
    : '1=1';

  const params = {
    geometry,
    geometryType,
    spatialRel: 'esriSpatialRelIntersects',
    inSR: '4326',
    outSR: '4326',
    where,
    f: 'geojson',
    outFields: '*',
    returnGeometry: 'false',
  };

  const { features } = await fetchArcGIS(1, params);
  const refs = (features ?? []).map(arcgisFeatureToPlanRef).filter((r) => r.pl_number);

  // Dedupe by pl_number (a plan can occasionally appear twice via overlapping
  // multipart geometry).
  const seen = new Map();
  for (const r of refs) {
    if (!seen.has(r.pl_number)) seen.set(r.pl_number, r);
  }

  return [...seen.values()].sort((a, b) => {
    const ta = a.approval_date ? Date.parse(a.approval_date) : 0;
    const tb = b.approval_date ? Date.parse(b.approval_date) : 0;
    return tb - ta;
  });
}

/**
 * Enrich a list of PlanRef with `has_insights: boolean` in a single
 * BigQuery roundtrip. Fail-soft: if the query errors we still return the
 * list with `has_insights: false` so the UI can render.
 */
async function attachHasInsights(plans) {
  if (!Array.isArray(plans) || plans.length === 0) return plans ?? [];
  const dataset  = process.env.BQ_DATASET_ID ?? 'plans_dataset';
  const location = process.env.BQ_LOCATION   ?? 'me-west1';
  const nums = plans.map((p) => p.pl_number).filter(Boolean);
  if (nums.length === 0) return plans.map((p) => ({ ...p, has_insights: false }));

  try {
    const [rows] = await bigqueryClient.query({
      query: `
        SELECT DISTINCT pl_number
        FROM \`${GCP_PROJECT_ID}.${dataset}.plan_insights\`
        WHERE pl_number IN UNNEST(@nums)
      `,
      params: { nums },
      location,
    });
    const present = new Set((rows ?? []).map((r) => String(r.pl_number)));
    return plans.map((p) => ({ ...p, has_insights: present.has(p.pl_number) }));
  } catch (err) {
    console.error('[stack] attachHasInsights failed:', err?.message ?? err);
    return plans.map((p) => ({ ...p, has_insights: false }));
  }
}

/**
 * Fetch analysis_json rows for the given pl_numbers in one BigQuery
 * roundtrip. Returns Map<pl_number, parsedAnalysisJson|null>.
 */
async function fetchInsightsForPlans(planNumbers) {
  const out = new Map();
  if (!Array.isArray(planNumbers) || planNumbers.length === 0) return out;

  const dataset  = process.env.BQ_DATASET_ID ?? 'plans_dataset';
  const location = process.env.BQ_LOCATION   ?? 'me-west1';

  try {
    const [rows] = await bigqueryClient.query({
      query: `
        SELECT pl_number, analysis_json
        FROM \`${GCP_PROJECT_ID}.${dataset}.plan_insights\`
        WHERE pl_number IN UNNEST(@nums)
      `,
      params: { nums: planNumbers },
      location,
    });
    for (const row of rows ?? []) {
      try {
        out.set(String(row.pl_number), row.analysis_json ? JSON.parse(row.analysis_json) : null);
      } catch (parseErr) {
        console.error(`[stack] failed to parse plan_insights for ${row.pl_number}:`, parseErr?.message ?? parseErr);
        out.set(String(row.pl_number), null);
      }
    }
  } catch (err) {
    console.error('[stack] fetchInsightsForPlans failed:', err?.message ?? err);
  }
  return out;
}

/**
 * GET /api/get-plans-at-point?lng=&lat=&statuses=
 *
 * Returns every Layer 1 boundary that contains the given point. Defaults to
 * ALL recognised statuses so the UI can render the full govmaps-style stack;
 * narrow via ?statuses=אישור,...
 */
app.get('/api/get-plans-at-point', async (req, res) => {
  try {
    const lng = Number(req.query.lng);
    const lat = Number(req.query.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return res.status(400).json({ error: 'lng and lat query params are required' });
    }

    const statusList = typeof req.query.statuses === 'string' && req.query.statuses.trim().length > 0
      ? req.query.statuses.split(',').map((s) => s.trim()).filter(Boolean)
      : ALL_PLAN_STATUSES;

    const cacheKey = `pt:${lng.toFixed(6)},${lat.toFixed(6)}|${statusList.join('|')}`;
    const cached = stackCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < STACK_CACHE_TTL_MS) {
      return res.json(cached.data);
    }

    const plans = await fetchPlansForGeometry({
      geometry:     `${lng},${lat}`,
      geometryType: 'esriGeometryPoint',
      statusList,
    });
    const enriched = await attachHasInsights(plans);

    const payload = { point: { lng, lat }, plans: enriched };
    stackCache.set(cacheKey, { data: payload, timestamp: Date.now() });
    res.json(payload);
  } catch (err) {
    console.error('[get-plans-at-point] error:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

/**
 * GET /api/get-plans-at-point/insights?lng=&lat=
 *
 * Approved-only by design: deposited / in-review plans are not authoritative
 * for "current rules", so we never merge them in. Pipeline:
 *   ArcGIS spatial query → BigQuery batch fetch → planMerge → Gemini summary.
 */
app.get('/api/get-plans-at-point/insights', async (req, res) => {
  try {
    const lng = Number(req.query.lng);
    const lat = Number(req.query.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return res.status(400).json({ error: 'lng and lat query params are required' });
    }

    const plans = await fetchPlansForGeometry({
      geometry:     `${lng},${lat}`,
      geometryType: 'esriGeometryPoint',
      statusList:   APPROVED_ONLY,
    });

    const insightsMap = await fetchInsightsForPlans(plans.map((p) => p.pl_number));
    const ordered = plans.map((p) => ({
      planRef: { ...p, has_insights: insightsMap.has(p.pl_number) && insightsMap.get(p.pl_number) !== null },
      data:    insightsMap.get(p.pl_number) ?? null,
    }));

    const { merged, provenance, contributingPlans } = mergePlanInsights(ordered);
    const ai_summary = await generateAggregatedSummary({
      merged,
      contributingPlans,
      point: { lng, lat },
      geometryKind: 'point',
    });

    res.json({
      point: { lng, lat },
      contributingPlans,
      merged,
      provenance,
      ai_summary,
    });
  } catch (err) {
    console.error('[get-plans-at-point/insights] error:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

/**
 * POST /api/get-plans-in-area
 * Body: { geometry: GeoJSON Polygon | MultiPolygon }
 *
 * Phase B: same merge pipeline as the point endpoint, but the user draws a
 * polygon. We translate to ArcGIS rings format and run an esriGeometryPolygon
 * spatial query.
 */
app.post('/api/get-plans-in-area', express.json(), async (req, res) => {
  try {
    const geom = req.body?.geometry;
    if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) {
      return res.status(400).json({ error: 'GeoJSON Polygon or MultiPolygon required in body.geometry' });
    }

    // Translate GeoJSON → ArcGIS "rings" format (array of arrays of [x,y]).
    const rings = geom.type === 'Polygon'
      ? geom.coordinates
      : geom.coordinates.flat(); // MultiPolygon → flatten one level
    const arcgisGeometry = JSON.stringify({
      rings,
      spatialReference: { wkid: 4326 },
    });

    const plans = await fetchPlansForGeometry({
      geometry:     arcgisGeometry,
      geometryType: 'esriGeometryPolygon',
      statusList:   APPROVED_ONLY,
    });

    const insightsMap = await fetchInsightsForPlans(plans.map((p) => p.pl_number));
    const ordered = plans.map((p) => ({
      planRef: { ...p, has_insights: insightsMap.has(p.pl_number) && insightsMap.get(p.pl_number) !== null },
      data:    insightsMap.get(p.pl_number) ?? null,
    }));

    const { merged, provenance, contributingPlans } = mergePlanInsights(ordered);
    const ai_summary = await generateAggregatedSummary({
      merged,
      contributingPlans,
      geometryKind: 'polygon',
    });

    res.json({ contributingPlans, merged, provenance, ai_summary });
  } catch (err) {
    console.error('[get-plans-in-area] error:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

/**
 * POST /api/compare-plans/summary
 * Body: { miniCells, contributingPlans }
 *
 * Generates a Gemini-powered Hebrew summary explaining the plan comparison
 * results (which plan wins on each subject and why).
 */
app.post('/api/compare-plans/summary', express.json({ limit: '2mb' }), async (req, res) => {
  try {
    const { miniCells, contributingPlans } = req.body ?? {};
    if (!miniCells || !Array.isArray(miniCells)) {
      return res.status(400).json({ error: 'miniCells array required' });
    }
    const summary = await generateCompareSummary({ miniCells, contributingPlans });
    res.json({ summary });
  } catch (err) {
    console.error('[compare-plans/summary] error:', err);
    res.status(500).json({ error: 'Internal Server Error', summary: null });
  }
});

// ─── TabaSearch (RMI) Routes ──────────────────────────────────────────────────
//
// TabaSearch is the only public source of metadata + scanned documents for
// pre-Mavat (pre-~2011) plans, and also carries scanned PDFs/Takanonim/Tasritim
// for many post-Mavat plans. We proxy through our backend so the frontend
// doesn't need to handle the WAF or the path-traversal allow-list.

const tabaSearchCache = new Map();
const TABA_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const tabaAutocompleteTTL = 5 * 60 * 1000; // 5 minutes

app.get('/api/tabasearch/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ results: [] });

  try {
    const cacheKey = `ac:${q}`;
    const cached = tabaSearchCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < tabaAutocompleteTTL) {
      return res.json(cached.data);
    }

    const raw = await tabaSearchPlans(q);
    const records = Array.isArray(raw?.plansSmall) ? raw.plansSmall : [];
    const results = records.slice(0, 20).map((r) => ({
      planNumber: r.planNumber ?? null,
      planId: r.planId ?? null,
      mahut: r.mahut ?? null,
      cityText: r.cityText ?? null,
      status: r.status ?? null,
    }));

    const payload = { results };
    tabaSearchCache.set(cacheKey, { data: payload, timestamp: Date.now() });
    res.json(payload);
  } catch (err) {
    console.error('[tabasearch] autocomplete search failed:', err.message);
    res.status(502).json({ error: 'TabaSearch upstream error' });
  }
});

app.get('/api/tabasearch/plan/:planNumber', async (req, res) => {
  try {
    const planNumber = String(req.params.planNumber || '').trim();
    if (!planNumber) {
      return res.status(400).json({ error: 'planNumber is required' });
    }

    const cached = tabaSearchCache.get(planNumber);
    if (cached && Date.now() - cached.timestamp < TABA_CACHE_TTL_MS) {
      return res.json(cached.data);
    }

    const record = await tabaFindPlanByNumber(planNumber);
    if (!record) {
      return res.status(404).json({ error: 'Plan not found in TabaSearch', planNumber });
    }

    tabaSearchCache.set(planNumber, { data: record, timestamp: Date.now() });
    res.json(record);
  } catch (err) {
    console.error('[tabasearch] plan lookup failed:', err.message);
    res.status(502).json({ error: 'TabaSearch upstream error' });
  }
});

const tabaPlanDataCache = new Map();
const TABA_PLAN_DATA_TTL_MS = 30 * 60 * 1000;

app.get('/api/tabasearch/plan-data/:planId', async (req, res) => {
  try {
    const planId = String(req.params.planId || '').trim();
    if (!planId || !Number.isFinite(Number(planId))) {
      return res.status(400).json({ error: 'Invalid planId' });
    }
    const cached = tabaPlanDataCache.get(planId);
    if (cached && Date.now() - cached.timestamp < TABA_PLAN_DATA_TTL_MS) {
      return res.json(cached.data);
    }
    const data = await tabaFetchPlanData(planId);
    tabaPlanDataCache.set(planId, { data, timestamp: Date.now() });
    res.json(data);
  } catch (err) {
    console.error('[tabasearch] plan-data lookup failed:', err.message);
    res.status(502).json({ error: 'TabaSearch upstream error' });
  }
});

app.get('/api/tabasearch/plan-plots/:planId', async (req, res) => {
  try {
    const planId = String(req.params.planId || '').trim();
    if (!planId || !Number.isFinite(Number(planId))) {
      return res.status(400).json({ error: 'Invalid planId' });
    }
    const cached = tabaPlanDataCache.get(`plots:${planId}`);
    if (cached && Date.now() - cached.timestamp < TABA_PLAN_DATA_TTL_MS) {
      return res.json(cached.data);
    }
    const data = await tabaFetchPlanPlots(planId);
    tabaPlanDataCache.set(`plots:${planId}`, { data, timestamp: Date.now() });
    res.json(data);
  } catch (err) {
    console.error('[tabasearch] plan-plots lookup failed:', err.message);
    res.status(502).json({ error: 'TabaSearch upstream error' });
  }
});

// Streams a TabaSearch document (PDF/ZIP) through our backend. The path must
// start with "/IturTabotData/" and contain no traversal/scheme; everything
// else is rejected. We forward Content-Type, Content-Length, and Last-Modified
// from upstream and replace cookies/auth headers with our own minimal set.
app.get('/api/tabasearch/file', async (req, res) => {
  const path = typeof req.query.path === 'string' ? req.query.path : '';
  if (!tabaIsAllowedPath(path)) {
    return res.status(400).json({ error: 'Path not allowed' });
  }
  try {
    const upstream = await tabaFetchDocument(path);
    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: 'TabaSearch file not available' });
    }
    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const contentLength = upstream.headers.get('content-length');
    const lastModified = upstream.headers.get('last-modified');
    res.setHeader('Content-Type', contentType);
    if (contentLength) res.setHeader('Content-Length', contentLength);
    if (lastModified) res.setHeader('Last-Modified', lastModified);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    // Inline PDFs so the browser can preview them; fall back to attachment for ZIPs.
    const isPdf = contentType.toLowerCase().includes('pdf');
    res.setHeader('Content-Disposition', isPdf ? 'inline' : 'attachment');

    // Pipe the upstream Web Stream into the Express Response.
    const reader = upstream.body.getReader();
    const pump = async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
      res.end();
    };
    await pump();
  } catch (err) {
    console.error('[tabasearch] file proxy failed:', err.message);
    if (!res.headersSent) {
      res.status(502).json({ error: 'TabaSearch upstream error' });
    } else {
      res.end();
    }
  }
});

// ─── GovMap (MAPI) Routes ─────────────────────────────────────────────────────
//
// All GovMap calls go through these endpoints so the token never reaches the
// browser. While ENABLE_GOVMAP_LAYERS=false or GOVMAP_API_TOKEN is unset, the
// underlying module returns Beit Shemesh / Eilat fixture data so the UI is
// fully demoable. On token-arrival day, set both env vars and the same
// endpoints start returning real data.

function parseBboxQuery(req) {
  const { minLng, minLat, maxLng, maxLat } = req.query;
  const nums = [minLng, minLat, maxLng, maxLat].map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return nums;
}

app.get('/api/govmap/status', (_req, res) => {
  res.json({ live: govmapIsLive() });
});

// Catalog descriptor — frontend uses this to render "coming soon" placeholders
// for layers that exist in the catalog but aren't enabled yet upstream.
app.get('/api/govmap/catalog', (_req, res) => {
  res.json({ live: govmapIsLive(), layers: getGovmapCatalog() });
});

// Generic GovMap layer endpoint. Looks up `name` in LAYER_CATALOG and returns
// a GeoJSON FeatureCollection (live or fixture). Errors carry a `status` so we
// can map them to meaningful HTTP responses (404 unknown / 503 disabled / 501
// no upstream layerId / 502 upstream error).
app.get('/api/govmap/layer/:name', async (req, res) => {
  const bbox = parseBboxQuery(req);
  if (!bbox) {
    return res.status(400).json({ error: 'minLng/minLat/maxLng/maxLat required' });
  }
  const name = String(req.params.name || '').trim();
  try {
    const fc = await getLayerByBox(name, bbox);
    res.json(fc);
  } catch (err) {
    const status = Number.isFinite(err?.status) ? err.status : 502;
    if (status >= 500 && status !== 503) {
      console.error(`[govmap] layer ${name} failed:`, err.message);
    }
    res.status(status).json({ error: err.message || 'GovMap upstream error' });
  }
});

// ─── Legacy routes (kept for backwards compatibility) ─────────────────────────
// New code should use /api/govmap/layer/:name instead.

app.get('/api/govmap/pre-mavat-plans', async (req, res) => {
  const bbox = parseBboxQuery(req);
  if (!bbox) {
    return res.status(400).json({ error: 'minLng/minLat/maxLng/maxLat required' });
  }
  try {
    const fc = await getPreMavatPlansByBox(bbox);
    res.json(fc);
  } catch (err) {
    console.error('[govmap] pre-mavat-plans failed:', err.message);
    res.status(502).json({ error: 'GovMap upstream error' });
  }
});

app.get('/api/govmap/cadastre', async (req, res) => {
  const bbox = parseBboxQuery(req);
  if (!bbox) {
    return res.status(400).json({ error: 'minLng/minLat/maxLng/maxLat required' });
  }
  const kind = req.query.kind === 'gush' ? 'gush' : 'helka';
  try {
    const fc = await getCadastreByBox(bbox, kind);
    res.json(fc);
  } catch (err) {
    console.error('[govmap] cadastre failed:', err.message);
    res.status(502).json({ error: 'GovMap upstream error' });
  }
});

app.get('/api/govmap/geocode', async (req, res) => {
  const { gush, helka } = req.query;
  if (!gush || !helka) {
    return res.status(400).json({ error: 'gush and helka required' });
  }
  try {
    const out = await geocodeGushHelka(gush, helka);
    res.json(out);
  } catch (err) {
    console.error('[govmap] geocode failed:', err.message);
    res.status(502).json({ error: 'GovMap upstream error', detail: err.message });
  }
});

// ─── GCP Routes ───────────────────────────────────────────────────────────────

/**
 * POST /api/upload-plan
 * Accepts a PDF (multipart/form-data field: "file") and uploads it to GCS.
 * Returns the GCS object name on success.
 */
app.post('/api/upload-plan', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded. Use field name "file".' });
    }

    const destinationName = `plans/${Date.now()}-${req.file.originalname}`;
    const bucket = storageClient.bucket(GCS_BUCKET);
    const blob = bucket.file(destinationName);

    await blob.save(req.file.buffer, {
      contentType: req.file.mimetype || 'application/pdf',
      resumable: false,
    });

    console.log(`[GCS] Uploaded: gs://${GCS_BUCKET}/${destinationName}`);
    res.json({
      success: true,
      gcsUri: `gs://${GCS_BUCKET}/${destinationName}`,
      objectName: destinationName,
    });
  } catch (err) {
    console.error('[GCS] Upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/process-plan
 * Body: { gcsUri: "gs://beitshemesh-plans/plans/..." }
 * Sends the GCS file to Document AI Form Parser and returns extracted entities.
 */
app.post('/api/process-plan', async (req, res) => {
  try {
    const { gcsUri } = req.body;
    if (!gcsUri) {
      return res.status(400).json({ error: 'Body must include { gcsUri }' });
    }

    const processorName = docaiClient.processorPath(GCP_PROJECT_ID, DOCAI_LOCATION, DOCAI_PROC_ID);

    const [result] = await docaiClient.processDocument({
      name: processorName,
      gcsDocument: {
        gcsUri,
        mimeType: 'application/pdf',
      },
    });

    const entities = result.document.entities ?? [];
    const extracted = entities.map(e => ({
      type: e.type,
      mentionText: e.mentionText,
      confidence: e.confidence,
    }));

    console.log(`[DocAI] Processed ${gcsUri} — ${entities.length} entities found`);
    res.json({ success: true, gcsUri, entities: extracted });
  } catch (err) {
    console.error('[DocAI] Processing error:', err);
    res.status(500).json({ error: err.message });
  }
});


/**
 * GET /api/get-plan-insights/:planNumber
 * Queries BigQuery plan_insights table for the deep JSON blob.
 * Returns the full PlanExtractionOutput (plan_summary + cells[]).
 */
app.get('/api/get-plan-insights/:planNumber', async (req, res) => {
  try {
    const { planNumber } = req.params;
    if (!planNumber) {
      return res.status(400).json({ error: 'Plan number is required' });
    }

    const dataset  = process.env.BQ_DATASET_ID ?? 'plans_dataset';
    const location = process.env.BQ_LOCATION   ?? 'me-west1';

    const query = `
      SELECT analysis_json, processed_at
      FROM \`${GCP_PROJECT_ID}.${dataset}.plan_insights\`
      WHERE pl_number = @planNumber
      LIMIT 1
    `;

    const [rows] = await bigqueryClient.query({
      query,
      params: { planNumber },
      location,
    });

    if (!rows || rows.length === 0) {
      return res.json({ found: false, planNumber });
    }

    const row = rows[0];
    const data = JSON.parse(row.analysis_json);

    console.log(`[BigQuery] Plan insights found for ${planNumber} — ${data.cells?.length ?? 0} cells`);
    res.json({ found: true, planNumber, data, processed_at: row.processed_at });

  } catch (err) {
    console.error('[BigQuery] get-plan-insights error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── AI Filter Categories ─────────────────────────────────────────────────────
const AI_CATEGORIES = [
  { id: 'hotel',       label_he: 'מלונאות',       label_en: 'Hotel',        keywords: ['מלון', 'מלונאות', 'הארחה', 'בתי מלון', 'אכסניות', 'בתי הארחה', 'תיירות'] },
  { id: 'commerce',    label_he: 'מסחר',          label_en: 'Commerce',     keywords: ['מסחר', 'מסחרי', 'קמעונאי', 'חנויות', 'קיוסקים', 'בתי קפה', 'מסעדות', 'בתי אוכל'] },
  { id: 'residential', label_he: 'מגורים',        label_en: 'Residential',  keywords: ['מגורים', 'דיור'] },
  { id: 'employment',  label_he: 'תעסוקה',        label_en: 'Employment',   keywords: ['תעסוקה', 'משרדים', 'משרד'] },
  { id: 'industry',    label_he: 'תעשיה',         label_en: 'Industry',     keywords: ['תעשיה', 'תעשייה', 'מפעל', 'מעבדות'] },
  { id: 'public',      label_he: 'ציבורי',        label_en: 'Public',       keywords: ['ציבור', 'מוסדות', 'מבנים ומוסדות'] },
  { id: 'education',   label_he: 'חינוך',          label_en: 'Education',    keywords: ['חינוך', 'מבני חינוך', 'מעונות סטודנטים'] },
  { id: 'parks',       label_he: 'פארק / שצ"פ',   label_en: 'Parks',        keywords: ['פארק', 'גן ציבורי', 'שטח ציבורי פתוח', 'שצ"פ', 'ירוק', 'נטיעות'] },
  { id: 'sports',      label_he: 'ספורט ופנאי',    label_en: 'Sports',       keywords: ['ספורט', 'מועדון', 'בריכה', 'כושר', 'פנאי', 'נופש'] },
  { id: 'transport',   label_he: 'תחבורה',        label_en: 'Transport',    keywords: ['דרך', 'חניון', 'חניה', 'שביל', 'טיילת', 'מדרכות', 'אופניים'] },
];

function matchCategories(text) {
  const lower = text.toLowerCase();
  const matched = [];
  for (const cat of AI_CATEGORIES) {
    if (cat.keywords.some(kw => lower.includes(kw))) {
      matched.push(cat.id);
    }
  }
  return matched;
}

/**
 * GET /api/plan-lot-designations/:planNumber
 * Returns per-lot designations and curated AI categories derived from
 * plan_lots designations + plan_insights permitted uses.
 */
app.get('/api/plan-lot-designations/:planNumber', async (req, res) => {
  try {
    const { planNumber } = req.params;
    if (!planNumber) return res.status(400).json({ error: 'Plan number is required' });

    const dataset  = process.env.BQ_DATASET_ID ?? 'plans_dataset';
    const location = process.env.BQ_LOCATION   ?? 'me-west1';

    const [lotResult, insightsResult] = await Promise.all([
      bigqueryClient.query({
        query: `SELECT lot_id, designation FROM \`${GCP_PROJECT_ID}.${dataset}.plan_lots\` WHERE pl_number = @planNumber`,
        params: { planNumber },
        location,
      }),
      bigqueryClient.query({
        query: `SELECT analysis_json FROM \`${GCP_PROJECT_ID}.${dataset}.plan_insights\` WHERE pl_number = @planNumber LIMIT 1`,
        params: { planNumber },
        location,
      }).catch(() => [[]])
    ]);

    // Build lot designation map
    const lotRows = lotResult[0];
    const lots = {};
    for (const row of lotRows) {
      if (row.lot_id && row.designation) lots[row.lot_id] = row.designation;
    }

    // Build per-cell uses map from plan_insights.
    // Also track each cell's designation so we can skip mismatched cells
    // (the two extractors sometimes disagree on what a cell/lot is).
    const cellUsesMap = {};
    const cellDesigMap = {};
    const insightsRows = insightsResult[0];
    if (insightsRows.length > 0 && insightsRows[0].analysis_json) {
      try {
        const analysis = JSON.parse(insightsRows[0].analysis_json);
        for (const cell of (analysis.cells ?? [])) {
          const cellId = String(cell.cell_number);
          cellUsesMap[cellId] = [
            ...(cell.permitted_uses?.ground_floor ?? []),
            ...(cell.permitted_uses?.upper_floors ?? []),
          ];
          cellDesigMap[cellId] = cell.designation ?? '';
        }
      } catch (parseErr) {
        console.error('[BigQuery] Failed to parse plan_insights JSON:', parseErr.message);
      }
    }

    // Map each lot into curated categories.
    // Only merge plan_insights permitted_uses when the designation matches
    // plan_lots — prevents a road lot from being tagged as hotel because
    // plan_insights misidentified its cell type.
    const lotCategories = {};
    const presentCatIds = new Set();

    for (const lotId of Object.keys(lots)) {
      const textParts = [lots[lotId]];
      const lotDesig = lots[lotId];
      const cellDesig = cellDesigMap[lotId];
      if (cellUsesMap[lotId] && (!cellDesig || !lotDesig || cellDesig === lotDesig)) {
        textParts.push(...cellUsesMap[lotId]);
      }
      const combined = textParts.join(' ');
      const cats = matchCategories(combined);
      if (cats.length > 0) {
        lotCategories[lotId] = cats;
        cats.forEach(c => presentCatIds.add(c));
      }
    }

    const availableCategories = AI_CATEGORIES
      .filter(c => presentCatIds.has(c.id))
      .map(({ id, label_he, label_en }) => ({ id, label_he, label_en }));

    console.log(`[BigQuery] plan-lot-designations for ${planNumber}: ${lotRows.length} lots, ${availableCategories.length} categories`);
    res.json({ lots, lotCategories, availableCategories });

  } catch (err) {
    console.error('[BigQuery] plan-lot-designations error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── AI Index Cache ────────────────────────────────────────────────────────────
let aiIndexCache = null;
const AI_INDEX_TTL_MS = 30 * 60 * 1000; // 30 minutes

const HOTEL_KEYWORDS  = ['מלון', 'מלונאות', 'הארחה', 'בית מלון', 'אירוח'];
const COMMERCE_KEYWORDS = ['מסחר', 'מסחרי', 'תעסוקה', 'תעשייה', 'משרדים', 'קמעונאי'];

function matchesAny(text, keywords) {
  const lower = text.toLowerCase();
  return keywords.some(k => lower.includes(k));
}

/**
 * GET /api/ai-index
 * Returns a lightweight per-plan summary from Assaf's BigQuery tables.
 * Cross-references plan_designations (+ general_use) and plan_lots (specific_use)
 * to surface designations and uses the official iplan API doesn't report.
 */
app.get('/api/ai-index', async (req, res) => {
  try {
    if (aiIndexCache && Date.now() - aiIndexCache.timestamp < AI_INDEX_TTL_MS) {
      return res.json(aiIndexCache.data);
    }

    const dataset  = process.env.BQ_DATASET_ID ?? 'plans_dataset';
    const location = process.env.BQ_LOCATION   ?? 'me-west1';

    const [metaRows] = await bigqueryClient.query({
      query: `SELECT pl_number, plan_type FROM \`${GCP_PROJECT_ID}.${dataset}.plans_metadata\``,
      location,
    });

    const [desigRows] = await bigqueryClient.query({
      query: `SELECT pl_number, designation, permitted_uses, general_use FROM \`${GCP_PROJECT_ID}.${dataset}.plan_designations\``,
      location,
    });

    const [lotRows] = await bigqueryClient.query({
      query: `SELECT pl_number, designation, specific_use FROM \`${GCP_PROJECT_ID}.${dataset}.plan_lots\``,
      location,
    });

    const index = {};

    for (const row of metaRows) {
      const pl = row.pl_number;
      if (!index[pl]) index[pl] = { designations: [], general_uses: [], has_hotel_lots: false, has_commercial_lots: false, plan_type: '' };
      index[pl].plan_type = row.plan_type ?? '';
    }

    for (const row of desigRows) {
      const pl = row.pl_number;
      if (!index[pl]) index[pl] = { designations: [], general_uses: [], has_hotel_lots: false, has_commercial_lots: false, plan_type: '' };

      // Primary signals — always populated from initial Gemini extraction
      if (row.designation) {
        index[pl].designations.push(row.designation);
        if (matchesAny(row.designation, HOTEL_KEYWORDS))    index[pl].has_hotel_lots = true;
        if (matchesAny(row.designation, COMMERCE_KEYWORDS)) index[pl].has_commercial_lots = true;
      }
      if (row.permitted_uses) {
        if (matchesAny(row.permitted_uses, HOTEL_KEYWORDS))    index[pl].has_hotel_lots = true;
        if (matchesAny(row.permitted_uses, COMMERCE_KEYWORDS)) index[pl].has_commercial_lots = true;
      }

      // Supplemental — populated only if vectorizePlan() ran
      if (Array.isArray(row.general_use)) {
        for (const use of row.general_use) {
          index[pl].general_uses.push(use);
          if (matchesAny(use, HOTEL_KEYWORDS))    index[pl].has_hotel_lots = true;
          if (matchesAny(use, COMMERCE_KEYWORDS)) index[pl].has_commercial_lots = true;
        }
      }
    }

    for (const row of lotRows) {
      const pl = row.pl_number;
      if (!index[pl]) continue;

      // Primary signal — lot designation, always populated from initial extraction
      if (row.designation) {
        if (matchesAny(row.designation, HOTEL_KEYWORDS))    index[pl].has_hotel_lots = true;
        if (matchesAny(row.designation, COMMERCE_KEYWORDS)) index[pl].has_commercial_lots = true;
      }

      // Supplemental — populated only if enrichPlanLots() ran
      if (Array.isArray(row.specific_use)) {
        for (const use of row.specific_use) {
          if (matchesAny(use, HOTEL_KEYWORDS))    index[pl].has_hotel_lots = true;
          if (matchesAny(use, COMMERCE_KEYWORDS)) index[pl].has_commercial_lots = true;
        }
      }
    }

    // Deduplicate arrays
    for (const entry of Object.values(index)) {
      entry.designations = [...new Set(entry.designations)];
      entry.general_uses = [...new Set(entry.general_uses)];
    }

    console.log(`[AI Index] Built index for ${Object.keys(index).length} plans`);
    aiIndexCache = { data: index, timestamp: Date.now() };
    res.json(index);

  } catch (err) {
    console.error('[AI Index] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/plan-files/:planNumber
 * Returns the available GCS paths for a plan's documents (instructions, sketch).
 * Reuses the library cache when warm to avoid extra GCS round-trips.
 */
app.get('/api/plan-files/:planNumber', async (req, res) => {
  try {
    const { planNumber } = req.params;
    if (!planNumber) return res.status(400).json({ error: 'Plan number is required' });

    const bucket = storageClient.bucket(GCS_BUCKET);
    let allFiles = [];

    if (libraryCache && Date.now() - libraryCache.timestamp < LIBRARY_CACHE_TTL_MS) {
      // Library cache stores PDF entries under `cities` (for the library
      // grid) and ZIP sketches separately under `extraPaths` so they don't
      // pollute the grid but remain resolvable here.
      const plans = Object.values(libraryCache.data.cities).flat();
      const pdfPaths = plans.flatMap(p => [p.instructionsPath, p.sketchesPath]).filter(Boolean);
      const zipPaths = libraryCache.data.extraPaths ?? [];
      allFiles = [...pdfPaths, ...zipPaths];
    } else {
      const [gcsFiles] = await bucket.getFiles();
      allFiles = gcsFiles
        .filter(f => (f.name.endsWith('.pdf') || f.name.endsWith('.zip')) && f.name.split('/').length === 3)
        .map(f => f.name);
    }

    const pdfName = `${planNumber}.pdf`;
    const zipName = `${planNumber}.zip`;
    const result = {};
    for (const gcsPath of allFiles) {
      const parts = gcsPath.split('/'); // [city, type, filename]
      if (parts[2] === pdfName) {
        result[parts[1]] = gcsPath;
      } else if (parts[2] === zipName) {
        result[`${parts[1]}_zip`] = gcsPath;
      }
    }

    // Detect .pdf files that are actually ZIPs (multi-sheet sketches
    // uploaded with the wrong extension) by sniffing the first 2 bytes.
    for (const key of Object.keys(result)) {
      if (key.endsWith('_zip')) continue;
      const gcsPath = result[key];
      if (!gcsPath.endsWith('.pdf')) continue;
      try {
        const headBuf = await new Promise((resolve, reject) => {
          const chunks = [];
          const stream = bucket.file(gcsPath).createReadStream({ start: 0, end: 3 });
          stream.on('data', (chunk) => chunks.push(chunk));
          stream.on('end', () => resolve(Buffer.concat(chunks)));
          stream.on('error', reject);
        });
        if (headBuf.length >= 2 && headBuf[0] === 0x50 && headBuf[1] === 0x4b) {
          console.log(`[Plan Files] ${gcsPath} is a misnamed ZIP — reclassifying`);
          result[`${key}_zip`] = gcsPath;
          delete result[key];
        }
      } catch { /* non-fatal — leave classification as-is */ }
    }

    console.log(`[Plan Files] ${planNumber}: ${JSON.stringify(result)}`);
    res.json({ planNumber, files: result });
  } catch (err) {
    console.error('[Plan Files] error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /plans/<city>/<type>/<planNumber>.(pdf|zip)  OR  /plans/<planNumber>.(pdf|zip)
 * Streams a PDF or ZIP from the GCS bucket to the browser.
 * New structure: gs://topotel-plans/<city>/<type>/<planNumber>.(pdf|zip)
 * Fallback: if only a bare filename is supplied (no city path), the server
 * searches the library cache (or a fresh GCS listing) to find the right path.
 *
 * ZIPs only occur for multi-sheet sketches; they're served as attachments
 * while PDFs remain inline (so iframes keep rendering them).
 */
app.get(/^\/plans\/(.+\.(?:pdf|zip))$/, async (req, res) => {
  try {
    const rawPath = req.params[0]; // e.g. "bet-shemesh/sketches/102-0055277.zip" or "102-0055277.pdf"

    if (!GCS_BUCKET) {
      console.error('[GCS] Configuration Error: GCS_BUCKET_NAME is undefined.');
      return res.status(500).send('Server storage configuration error (Bucket missing). Please check your .env file.');
    }

    const bucket = storageClient.bucket(GCS_BUCKET);
    let gcsPath;

    if (rawPath.includes('/')) {
      // Full city/type/filename path — use directly
      gcsPath = rawPath;
    } else {
      // Bare filename (e.g. from PlanningDrawer) — look up via library cache first
      let planList = [];
      if (libraryCache && Date.now() - libraryCache.timestamp < LIBRARY_CACHE_TTL_MS) {
        const plans = Object.values(libraryCache.data.cities).flat();
        const pdfs = plans.flatMap(p =>
          [p.instructionsPath, p.sketchesPath].filter(Boolean).map(gp => ({ gcsPath: gp, filename: gp.split('/').pop() }))
        );
        const zips = (libraryCache.data.extraPaths ?? [])
          .map(p => ({ gcsPath: p, filename: p.split('/').pop() }));
        planList = [...pdfs, ...zips];
      } else {
        const [allFiles] = await bucket.getFiles();
        planList = allFiles
          .filter(f => (f.name.endsWith('.pdf') || f.name.endsWith('.zip')) && f.name.split('/').length === 3)
          .map(f => ({ gcsPath: f.name, filename: f.name.split('/').pop() }));
      }
      const match = planList.find(p => (p.filename ?? p.gcsPath?.split('/').pop()) === rawPath);
      if (!match) {
        console.log(`[GCS] File not found: ${rawPath}`);
        return res.status(404).send(`File not found: ${rawPath}`);
      }
      gcsPath = match.gcsPath;
    }

    const file = bucket.file(gcsPath);
    const [exists] = await file.exists();
    if (!exists) {
      console.log(`[GCS] File not found: gs://${GCS_BUCKET}/${gcsPath}`);
      return res.status(404).send(`File not found: ${gcsPath}`);
    }

    const [metadata] = await file.getMetadata();
    const baseName = gcsPath.split('/').pop();

    // Sniff the first 4 bytes to detect the true file type — some .pdf
    // files in the bucket are actually ZIPs (multi-sheet sketches uploaded
    // with the wrong extension).
    const headBuf = await new Promise((resolve, reject) => {
      const chunks = [];
      const stream = file.createReadStream({ start: 0, end: 3 });
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    });
    const isZip = headBuf.length >= 2 && headBuf[0] === 0x50 && headBuf[1] === 0x4b;
    const actualName = isZip && baseName.endsWith('.pdf')
      ? baseName.replace(/\.pdf$/, '.zip')
      : baseName;

    res.setHeader('Content-Type', isZip ? 'application/zip' : 'application/pdf');
    res.setHeader('Content-Disposition', `${isZip ? 'attachment' : 'inline'}; filename="${actualName}"`);
    if (metadata.size) res.setHeader('Content-Length', metadata.size);

    console.log(`[GCS] Streaming ${isZip ? 'ZIP' : 'PDF'}: gs://${GCS_BUCKET}/${gcsPath}${isZip && baseName.endsWith('.pdf') ? ' (misnamed ZIP)' : ''}`);
    file.createReadStream()
      .on('error', (err) => {
        console.error('[GCS] Stream error:', err);
        if (!res.headersSent) res.status(500).send('Stream error');
      })
      .pipe(res);

  } catch (err) {
    console.error('[GCS] GCS proxy error:', err);
    if (!res.headersSent) res.status(500).send(err.message);
  }
});

// ─── Library Routes ───────────────────────────────────────────────────────────

// In-memory cache for the library plans list.
// Serve TTL: serve cached data for up to 30 min.
// Refresh TTL: trigger a background refresh after 20 min (stale-while-revalidate).
let libraryCache = null;
let libraryRefreshInFlight = false;
const LIBRARY_CACHE_TTL_MS         = 30 * 60 * 1000;
const LIBRARY_CACHE_SOFT_TTL_MS    = 20 * 60 * 1000;

/**
 * Extracts a plan number (e.g. "102-0234153") from a GCS filename.
 */
function extractPlanNumber(filename) {
  const match = filename.match(/(\d{3}-\d+)/);
  return match ? match[1] : null;
}

/**
 * Converts a GCS city slug to a human-readable display name.
 * e.g. "bet-shemesh" → "Bet Shemesh"
 */
function humanizeCitySlug(slug) {
  return slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

const CITY_SLUG_TO_HEBREW = {
  'rishon-lezion':  'ראשון לציון',
  'bet-shemesh':    'בית שמש',
  'kiryat-shmona':  'קרית שמונה',
  'tel-aviv':       'תל אביב-יפו',
  'jerusalem':      'ירושלים',
  'haifa':          'חיפה',
  'petah-tikva':    'פתח תקווה',
  'netanya':        'נתניה',
  'holon':          'חולון',
  'bat-yam':        'בת ים',
  'bnei-brak':      'בני ברק',
  'ramat-gan':      'רמת גן',
  'givatayim':      'גבעתיים',
  'herzliya':       'הרצליה',
  'raanana':        'רעננה',
  'kfar-saba':      'כפר סבא',
  'hod-hasharon':   'הוד השרון',
  'rosh-haayin':    'ראש העין',
  'modiin':         'מודיעין-מכבים-רעות',
  'lod':            'לוד',
  'ramla':          'רמלה',
  'rehovot':        'רחובות',
  'nes-ziona':      'נס ציונה',
  'yavne':          'יבנה',
  'hadera':         'חדרה',
  'ramat-hasharon': 'רמת השרון',
  'krayot':         'קריות',
  'akko':           'עכו',
  'nahariya':       'נהריה',
  'karmiel':        'כרמיאל',
  'nazareth':       'נצרת',
  'nof-hagalil':    'נוף הגליל',
  'afula':          'עפולה',
  'tiberias':       'טבריה',
  'tzfat':          'צפת',
  'ashdod':         'אשדוד',
  'ashkelon':       'אשקלון',
  'beer-sheva':     'באר שבע',
  'eilat':          'אילת',
  'arad':           'ערד',
  'dimona':         'דימונה',
  'kiryat-gat':     'קרית גת',
  'sderot':         'שדרות',
  'ofakim':         'אופקים',
  'netivot':        'נתיבות',
  'ariel':          'אריאל',
  'maaleh-adumim':  'מעלה אדומים',
  'katzrin':        'קצרין',
};

/**
 * Fetches the full library listing from GCS + BigQuery and stores
 * the result in `libraryCache`. Called on server startup and
 * transparently by the endpoint for stale-while-revalidate refreshes.
 */
async function refreshLibraryCache() {
  const t0 = Date.now();
  const bucket = storageClient.bucket(GCS_BUCKET);
  const [files] = await bucket.getFiles();

  const threeSegFiles = files.filter(f => {
    const parts = f.name.split('/');
    return parts.length === 3 && (f.name.endsWith('.pdf') || f.name.endsWith('.zip'));
  });
  const pdfFiles = threeSegFiles.filter(f => f.name.endsWith('.pdf'));
  const extraPaths = threeSegFiles
    .filter(f => f.name.endsWith('.zip'))
    .map(f => f.name);

  if (pdfFiles.length === 0) {
    const empty = { cities: {}, totalCount: 0, extraPaths };
    libraryCache = { data: empty, timestamp: Date.now() };
    return empty;
  }

  const planMap = {};

  for (const f of pdfFiles) {
    const [citySlug, fileType, filename] = f.name.split('/');
    const planNumber = extractPlanNumber(filename);
    const key = planNumber ?? f.name;

    if (!planMap[key]) {
      planMap[key] = {
        planNumber,
        planName: planNumber ?? filename.replace('.pdf', ''),
        city: CITY_SLUG_TO_HEBREW[citySlug] ?? humanizeCitySlug(citySlug),
        citySlug,
        instructionsPath: null,
        instructionsSize: 0,
        sketchesPath: null,
        sketchesSize: 0,
        updatedAt: f.metadata?.updated ?? null,
      };
    }

    const size = parseInt(f.metadata?.size ?? '0', 10);
    if (fileType === 'instructions') {
      planMap[key].instructionsPath = f.name;
      planMap[key].instructionsSize = size;
    } else if (fileType === 'sketches' || fileType === 'sketch') {
      planMap[key].sketchesPath = f.name;
      planMap[key].sketchesSize = size;
    }

    const ts = f.metadata?.updated;
    if (ts && (!planMap[key].updatedAt || ts > planMap[key].updatedAt)) {
      planMap[key].updatedAt = ts;
    }
  }

  const planRecords = Object.values(planMap);

  const planNumbers = planRecords.map(p => p.planNumber).filter(Boolean);
  if (planNumbers.length > 0) {
    const dataset  = process.env.BQ_DATASET_ID ?? 'plans_dataset';
    const location = process.env.BQ_LOCATION   ?? 'me-west1';

    try {
      const [rows] = await bigqueryClient.query({
        query: `
          SELECT pl_number, pl_name, city
          FROM \`${GCP_PROJECT_ID}.${dataset}.plans_metadata\`
          WHERE pl_number IN UNNEST(@planNumbers)
        `,
        params: { planNumbers },
        location,
      });

      const bqMap = {};
      for (const row of rows) {
        bqMap[row.pl_number] = row;
      }

      for (const plan of planRecords) {
        const meta = plan.planNumber ? bqMap[plan.planNumber] : null;
        if (meta) {
          plan.planName = meta.pl_name ?? plan.planName;
          plan.city     = meta.city    ?? plan.city;
        }
      }
    } catch (bqErr) {
      console.error('[Library] BigQuery enrichment failed:', bqErr.message);
    }
  }

  const cities = {};
  for (const plan of planRecords) {
    const city = plan.city ?? 'Unknown';
    if (!cities[city]) cities[city] = [];
    cities[city].push(plan);
  }

  for (const city of Object.keys(cities)) {
    cities[city].sort((a, b) => (a.planNumber ?? '').localeCompare(b.planNumber ?? ''));
  }

  const payload = { cities, totalCount: planRecords.length, extraPaths };
  libraryCache = { data: payload, timestamp: Date.now() };

  console.log(
    `[Library] ${planRecords.length} unique plans across ${Object.keys(cities).length} cities` +
    ` (${pdfFiles.length} files) — refreshed in ${Date.now() - t0}ms`
  );
  return payload;
}

/**
 * GET /api/library/plans
 * Lists all PDFs in the GCS bucket, deduplicates by plan number
 * (merging instructions + sketches into a single record), and groups
 * by city. Uses stale-while-revalidate: serves cached data immediately
 * while refreshing in the background after the soft TTL.
 */
app.get('/api/library/plans', async (req, res) => {
  try {
    const now = Date.now();
    const age = libraryCache ? now - libraryCache.timestamp : Infinity;

    if (libraryCache && age < LIBRARY_CACHE_TTL_MS) {
      // Kick off a background refresh once the soft TTL has elapsed
      if (age > LIBRARY_CACHE_SOFT_TTL_MS && !libraryRefreshInFlight) {
        libraryRefreshInFlight = true;
        refreshLibraryCache()
          .catch(err => console.error('[Library] background refresh failed:', err.message))
          .finally(() => { libraryRefreshInFlight = false; });
      }
      return res.json(libraryCache.data);
    }

    const payload = await refreshLibraryCache();
    res.json(payload);

  } catch (err) {
    console.error('[Library] list error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/library/download-city/:cityName
 * Streams a ZIP archive of all PDFs for the given city.
 */
app.get('/api/library/download-city/:cityName', async (req, res) => {
  try {
    const { cityName } = req.params;

    // Build/use cached plan list
    let data;
    if (libraryCache && Date.now() - libraryCache.timestamp < LIBRARY_CACHE_TTL_MS) {
      data = libraryCache.data;
    } else {
      // Fresh GCS listing using the new city/type/filename structure
      const bucket = storageClient.bucket(GCS_BUCKET);
      const [files] = await bucket.getFiles();
      const pdfFiles = files.filter(f => {
        const parts = f.name.split('/');
        return f.name.endsWith('.pdf') && parts.length === 3;
      });
      const planFiles = pdfFiles.map(f => {
        const [citySlug, , filename] = f.name.split('/');
        return { filename, gcsPath: f.name, city: CITY_SLUG_TO_HEBREW[citySlug] ?? humanizeCitySlug(citySlug) };
      });
      const cities = {};
      for (const plan of planFiles) {
        const city = plan.city ?? 'Unknown';
        if (!cities[city]) cities[city] = [];
        cities[city].push(plan);
      }
      data = { cities };
    }

    const cityPlans = data.cities[cityName];
    if (!cityPlans || cityPlans.length === 0) {
      return res.status(404).json({ error: `No plans found for city: ${cityName}` });
    }

    const safeName = cityName.replace(/[^a-zA-Z0-9א-ת\-_]/g, '_');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.zip"`);

    const archive = archiver('zip', { zlib: { level: 0 } });
    archive.on('error', err => {
      console.error('[Library] ZIP error:', err);
      if (!res.headersSent) res.status(500).send(err.message);
    });
    archive.pipe(res);

    for (const plan of cityPlans) {
      // New shape: plans have instructionsPath/sketchesPath instead of gcsPath
      const paths = [plan.instructionsPath, plan.sketchesPath, plan.gcsPath].filter(Boolean);
      for (const gcsPath of paths) {
        const file = storageClient.bucket(GCS_BUCKET).file(gcsPath);
        const filename = gcsPath.split('/').pop();
        const folderType = gcsPath.split('/')[1] ?? '';
        const zipName = paths.length > 1 ? `${folderType}/${filename}` : filename;
        const stream = file.createReadStream();
        archive.append(stream, { name: zipName });
      }
    }

    await archive.finalize();
    console.log(`[Library] ZIP streamed for city "${cityName}" (${cityPlans.length} files)`);

  } catch (err) {
    console.error('[Library] download-city error:', err);
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

// ─── Google Places Proxy ──────────────────────────────────────────────────────
// Forwards autocomplete + details requests to Google Places so the API key
// stays server-side. Biased to Israel + Hebrew by default.
//
// Key resolution order (first non-empty wins):
//   1. GOOGLE_PLACES_API_KEY      — dedicated key for this feature
//   2. GOOGLE_GEOCODING_API_KEY   — existing chat geocoder key (likely same project)
//   3. VITE_GOOGLE_MAPS_API_KEY   — fallback for local dev parity
function getPlacesApiKey() {
  return (
    process.env.GOOGLE_PLACES_API_KEY ||
    process.env.GOOGLE_GEOCODING_API_KEY ||
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    ''
  );
}

const placesAutocompleteCache = new Map();
const placesDetailsCache = new Map();
const PLACES_AUTOCOMPLETE_TTL_MS = 5 * 60 * 1000;   // 5 min
const PLACES_DETAILS_TTL_MS      = 60 * 60 * 1000;  // 1 h
const PLACES_CACHE_MAX_ENTRIES   = 500;

function readCache(cache, key, ttl) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > ttl) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

function writeCache(cache, key, data) {
  if (cache.size >= PLACES_CACHE_MAX_ENTRIES) {
    // Drop oldest insertion (Map preserves insertion order).
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(key, { data, timestamp: Date.now() });
}

// Google Places "types" that indicate the prediction is a city/locality rather
// than a specific street address. Used to tag each prediction so the client
// can decide pin behavior (only pin specific addresses).
const CITY_LIKE_PLACE_TYPES = new Set([
  'locality',
  'sublocality',
  'sublocality_level_1',
  'sublocality_level_2',
  'administrative_area_level_1',
  'administrative_area_level_2',
  'administrative_area_level_3',
  'country',
  'political',
  'postal_code',
  'neighborhood',
]);

/**
 * GET /api/places/autocomplete?q=...&mode=place|city|address
 * Returns: { predictions: [{ place_id, description, main_text, secondary_text, kind }] }
 *
 * `mode=place` (default) returns both cities and addresses in one combined list,
 * tagged via `kind: "city" | "address"`. The legacy `city`/`address` modes are
 * kept for backwards compatibility.
 */
app.get('/api/places/autocomplete', async (req, res) => {
  try {
    const q = String(req.query.q ?? '').trim();
    const rawMode = String(req.query.mode ?? 'place');
    const mode =
      rawMode === 'address' ? 'address' :
      rawMode === 'city'    ? 'city'    :
                              'place';

    if (q.length < 2) {
      return res.json({ predictions: [] });
    }

    const key = getPlacesApiKey();
    if (!key) {
      return res.status(500).json({
        error: 'Places API key not configured (GOOGLE_PLACES_API_KEY / GOOGLE_GEOCODING_API_KEY)',
      });
    }

    const cacheKey = `${mode}::${q.toLowerCase()}`;
    const cached = readCache(placesAutocompleteCache, cacheKey, PLACES_AUTOCOMPLETE_TTL_MS);
    if (cached) return res.json(cached);

    const url = new URL('https://maps.googleapis.com/maps/api/place/autocomplete/json');
    url.searchParams.set('input', q);
    url.searchParams.set('language', 'iw');
    url.searchParams.set('components', 'country:il');
    // `geocode` covers both addresses and localities — perfect for the merged
    // "place" mode. The narrower modes are kept for legacy callers.
    const placeType =
      mode === 'address' ? 'address' :
      mode === 'city'    ? '(cities)' :
                           'geocode';
    url.searchParams.set('types', placeType);
    url.searchParams.set('key', key);

    const gRes = await fetch(url.toString());
    if (!gRes.ok) {
      console.error('[Places] autocomplete HTTP', gRes.status);
      return res.status(502).json({ error: 'Upstream Places API error' });
    }
    const gJson = await gRes.json();

    if (gJson.status !== 'OK' && gJson.status !== 'ZERO_RESULTS') {
      console.error('[Places] autocomplete status:', gJson.status, gJson.error_message);
      return res.status(502).json({
        error: 'Places API error',
        status: gJson.status,
        message: gJson.error_message,
      });
    }

    const predictions = (gJson.predictions ?? [])
      // Drop "מגרש N" results — those are lot-number entries that aren't
      // useful for navigating to a city/address.
      .filter((p) => {
        const desc = `${p.description ?? ''} ${p.structured_formatting?.main_text ?? ''}`;
        return !/מגרש/.test(desc);
      })
      .map((p) => {
        const types = Array.isArray(p.types) ? p.types : [];
        const hasStreetSignal = types.some((t) =>
          t === 'street_address' || t === 'route' || t === 'premise' || t === 'subpremise',
        );
        const isCity = !hasStreetSignal && types.some((t) => CITY_LIKE_PLACE_TYPES.has(t));
        return {
          place_id:        p.place_id,
          description:     p.description,
          main_text:       p.structured_formatting?.main_text      ?? p.description,
          secondary_text:  p.structured_formatting?.secondary_text ?? '',
          kind:            isCity ? 'city' : 'address',
        };
      });

    const payload = { predictions };
    writeCache(placesAutocompleteCache, cacheKey, payload);
    res.json(payload);
  } catch (err) {
    console.error('[Places] autocomplete error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/places/details?place_id=...
 * Returns: {
 *   place_id, name, formatted_address,
 *   location: { lng, lat },
 *   viewport: [[sw_lng, sw_lat], [ne_lng, ne_lat]] | null
 * }
 */
app.get('/api/places/details', async (req, res) => {
  try {
    const placeId = String(req.query.place_id ?? '').trim();
    if (!placeId) {
      return res.status(400).json({ error: 'place_id is required' });
    }

    const key = getPlacesApiKey();
    if (!key) {
      return res.status(500).json({
        error: 'Places API key not configured (GOOGLE_PLACES_API_KEY / GOOGLE_GEOCODING_API_KEY)',
      });
    }

    const cached = readCache(placesDetailsCache, placeId, PLACES_DETAILS_TTL_MS);
    if (cached) return res.json(cached);

    const url = new URL('https://maps.googleapis.com/maps/api/place/details/json');
    url.searchParams.set('place_id', placeId);
    url.searchParams.set('fields', 'geometry,name,formatted_address');
    url.searchParams.set('language', 'iw');
    url.searchParams.set('key', key);

    const gRes = await fetch(url.toString());
    if (!gRes.ok) {
      console.error('[Places] details HTTP', gRes.status);
      return res.status(502).json({ error: 'Upstream Places API error' });
    }
    const gJson = await gRes.json();

    if (gJson.status !== 'OK') {
      console.error('[Places] details status:', gJson.status, gJson.error_message);
      return res.status(502).json({
        error: 'Places API error',
        status: gJson.status,
        message: gJson.error_message,
      });
    }

    const result = gJson.result ?? {};
    const loc = result.geometry?.location;
    if (!loc) {
      return res.status(502).json({ error: 'Place has no geometry' });
    }

    let viewport = null;
    const vp = result.geometry?.viewport;
    if (vp && vp.southwest && vp.northeast) {
      viewport = [
        [vp.southwest.lng, vp.southwest.lat],
        [vp.northeast.lng, vp.northeast.lat],
      ];
    }

    const payload = {
      place_id:          placeId,
      name:              result.name ?? '',
      formatted_address: result.formatted_address ?? '',
      location:          { lng: loc.lng, lat: loc.lat },
      viewport,
    };

    writeCache(placesDetailsCache, placeId, payload);
    res.json(payload);
  } catch (err) {
    console.error('[Places] details error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── Admin (city bulk-scrape + extract) ───────────────────────────────────────
// Single-operator surface gated by the authenticated Firebase user email.
//   1. POST /api/admin/cities/preview  → cost estimate (read-only)
//   2. POST /api/admin/cities/scrape   → enqueue scrape tasks (skip_extraction=true)
//   3. POST /api/admin/cities/extract  → run extractor for downloaded PDFs
//   4. GET  /api/admin/jobs/:jobId     → live progress polling
// See docs/scraper-skip-extraction.md for the matching scraper-side change.
const ADMIN_EMAIL = 'yotamc19@gmail.com';

function requireAdmin(req, res, next) {
  const userEmail = String(req.user?.email || '').trim().toLowerCase();
  if (userEmail !== ADMIN_EMAIL) {
    return res.status(403).json({ error: 'Admin access denied' });
  }
  next();
}

app.get('/api/admin/cities', requireAdmin, (_req, res) => {
  res.json({
    cities: listCities().map((c) => ({ slug: c.slug, hebrewName: c.hebrewName })),
  });
});

/**
 * POST /api/admin/cities/preview
 * Body: { citySlug: string, downloadMode?: 'plans'|'sketches'|'both' }
 * Returns the cost estimate WITHOUT side effects.
 */
app.post('/api/admin/cities/preview', requireAdmin, async (req, res) => {
  try {
    const citySlug     = String(req.body?.citySlug ?? '').trim();
    const downloadMode = String(req.body?.downloadMode ?? 'plans').trim();
    const entry = getCityEntry(citySlug);
    if (!entry) return res.status(400).json({ error: `Unknown city slug: ${citySlug}` });

    // 1. ArcGIS — total candidate plans for this city.
    const candidates = await enumerateCity(citySlug);
    const allPlNumbers = candidates.map((p) => p.pl_number);

    // 2. GCS — already-downloaded plans in this city's folder.
    const downloaded = await listDownloadedPlNumbers({
      storageClient,
      bucketName: GCS_BUCKET,
      slug: citySlug,
    });

    // 3. BQ — already-extracted (in plans_metadata) among downloaded plans.
    const downloadedArr = [...downloaded].filter((pl) => allPlNumbers.includes(pl));
    const extracted = await listExtractedPlNumbers({
      bigqueryClient,
      projectId: GCP_PROJECT_ID,
      plNumbers: downloadedArr,
    });

    const plansToScrape  = candidates.filter((p) => !downloaded.has(p.pl_number));
    const plansToExtract = downloadedArr.filter((pl) => !extracted.has(pl));

    // 4. Cost estimate.
    const cost = await estimateCity({
      bigqueryClient,
      projectId: GCP_PROJECT_ID,
      citySlug,
      plansToScrape:  plansToScrape.length,
      plansToExtract: plansToExtract.length,
    });

    res.json({
      citySlug,
      hebrewName:        entry.hebrewName,
      downloadMode,
      counts: {
        plans_total:        candidates.length,
        already_downloaded: downloadedArr.length,
        plans_to_scrape:    plansToScrape.length,
        already_extracted:  extracted.size,
        plans_to_extract:   plansToExtract.length,
      },
      cost,
    });
  } catch (err) {
    console.error('[admin] preview error:', err);
    res.status(500).json({ error: err?.message ?? 'preview failed' });
  }
});

/** Reject if the operator's last-seen estimate is more than this fraction off
 * from the live re-computed estimate. Cheap insurance against rapidly-changing
 * pricing or telemetry that would invalidate the operator's confirmation. */
const ESTIMATE_CONFIRMATION_TOLERANCE = 0.20;

function estimatesAgree(confirmedUsd, recomputedUsd) {
  if (!Number.isFinite(confirmedUsd) || !Number.isFinite(recomputedUsd)) return false;
  if (recomputedUsd === 0) return confirmedUsd === 0;
  const ratio = Math.abs(confirmedUsd - recomputedUsd) / recomputedUsd;
  return ratio <= ESTIMATE_CONFIRMATION_TOLERANCE;
}

/**
 * POST /api/admin/cities/scrape
 * Body: { citySlug, downloadMode, confirmedTotalUsd }
 * Side effects: insert admin_jobs row, launch city-orchestrator Cloud Run Job.
 */
app.post('/api/admin/cities/scrape', requireAdmin, async (req, res) => {
  try {
    const citySlug          = String(req.body?.citySlug ?? '').trim();
    const downloadMode      = String(req.body?.downloadMode ?? 'plans').trim();
    const confirmedTotalUsd = Number(req.body?.confirmedTotalUsd);
    const entry = getCityEntry(citySlug);
    if (!entry) return res.status(400).json({ error: `Unknown city slug: ${citySlug}` });
    if (!Number.isFinite(confirmedTotalUsd)) {
      return res.status(400).json({ error: 'confirmedTotalUsd is required' });
    }

    // Re-run the estimate inline as a safety check.
    const candidates = await enumerateCity(citySlug);
    const downloaded = await listDownloadedPlNumbers({
      storageClient,
      bucketName: GCS_BUCKET,
      slug: citySlug,
    });
    const plansToScrape = candidates.filter((p) => !downloaded.has(p.pl_number));
    const cost = await estimateCity({
      bigqueryClient,
      projectId: GCP_PROJECT_ID,
      citySlug,
      plansToScrape:  plansToScrape.length,
      plansToExtract: 0, // scrape phase only
    });

    if (!estimatesAgree(confirmedTotalUsd, cost.scrape_cost_usd)) {
      return res.status(409).json({
        error: 'Estimate diverged since preview — please re-preview and confirm again.',
        confirmed_total_usd:  confirmedTotalUsd,
        recomputed_total_usd: cost.scrape_cost_usd,
        tolerance:            ESTIMATE_CONFIRMATION_TOLERANCE,
      });
    }

    const { jobId } = await adminCreateJob(bigqueryClient, GCP_PROJECT_ID, {
      citySlug,
      phase:           'scrape',
      downloadMode,
      totalCandidates: plansToScrape.length,
      estimatedUsd:    cost.scrape_cost_usd,
      confirmedUsd:    confirmedTotalUsd,
    });

    try {
      await launchOrchestrator({ jobId, citySlug, downloadMode });
    } catch (launchErr) {
      // Job row exists but launch failed — surface so the operator knows.
      console.error('[admin] orchestrator launch failed:', launchErr);
      return res.status(502).json({
        error: 'Failed to launch city-orchestrator Cloud Run Job',
        detail: launchErr?.message ?? String(launchErr),
        jobId,
      });
    }

    res.json({
      jobId,
      citySlug,
      phase:               'scrape',
      total_candidates:    plansToScrape.length,
      estimated_total_usd: cost.scrape_cost_usd,
    });
  } catch (err) {
    console.error('[admin] scrape error:', err);
    res.status(500).json({ error: err?.message ?? 'scrape failed' });
  }
});

/**
 * POST /api/admin/cities/extract
 * Body: { citySlug, confirmedTotalUsd, budgetCapUsd?, concurrency? }
 */
app.post('/api/admin/cities/extract', requireAdmin, async (req, res) => {
  try {
    const citySlug          = String(req.body?.citySlug ?? '').trim();
    const confirmedTotalUsd = Number(req.body?.confirmedTotalUsd);
    const budgetCapUsd      = req.body?.budgetCapUsd != null ? Number(req.body.budgetCapUsd) : null;
    const concurrency       = req.body?.concurrency  != null ? Number(req.body.concurrency)  : null;
    const entry = getCityEntry(citySlug);
    if (!entry) return res.status(400).json({ error: `Unknown city slug: ${citySlug}` });
    if (!Number.isFinite(confirmedTotalUsd)) {
      return res.status(400).json({ error: 'confirmedTotalUsd is required' });
    }

    const candidates = await enumerateCity(citySlug);
    const allPlNumbers = candidates.map((p) => p.pl_number);
    const downloaded = await listDownloadedPlNumbers({
      storageClient,
      bucketName: GCS_BUCKET,
      slug: citySlug,
    });
    const downloadedArr = [...downloaded].filter((pl) => allPlNumbers.includes(pl));
    const extracted = await listExtractedPlNumbers({
      bigqueryClient,
      projectId: GCP_PROJECT_ID,
      plNumbers: downloadedArr,
    });
    const plansToExtract = downloadedArr.filter((pl) => !extracted.has(pl));

    const cost = await estimateCity({
      bigqueryClient,
      projectId: GCP_PROJECT_ID,
      citySlug,
      plansToScrape:  0,
      plansToExtract: plansToExtract.length,
    });

    if (!estimatesAgree(confirmedTotalUsd, cost.extract_cost_usd)) {
      return res.status(409).json({
        error: 'Estimate diverged since preview — please re-preview and confirm again.',
        confirmed_total_usd:  confirmedTotalUsd,
        recomputed_total_usd: cost.extract_cost_usd,
        tolerance:            ESTIMATE_CONFIRMATION_TOLERANCE,
      });
    }

    const { jobId } = await adminCreateJob(bigqueryClient, GCP_PROJECT_ID, {
      citySlug,
      phase:           'extract',
      totalCandidates: plansToExtract.length,
      estimatedUsd:    cost.extract_cost_usd,
      confirmedUsd:    confirmedTotalUsd,
      budgetCapUsd:    budgetCapUsd,
    });

    try {
      await launchExtractor({ jobId, citySlug, budgetCapUsd, concurrency });
    } catch (launchErr) {
      console.error('[admin] extractor launch failed:', launchErr);
      return res.status(502).json({
        error: 'Failed to launch city-extractor Cloud Run Job',
        detail: launchErr?.message ?? String(launchErr),
        jobId,
      });
    }

    res.json({
      jobId,
      citySlug,
      phase:               'extract',
      total_candidates:    plansToExtract.length,
      estimated_total_usd: cost.extract_cost_usd,
      budget_cap_usd:      budgetCapUsd,
    });
  } catch (err) {
    console.error('[admin] extract error:', err);
    res.status(500).json({ error: err?.message ?? 'extract failed' });
  }
});

/**
 * POST /api/admin/cities/blob-extract
 * Body: { citySlug, confirmedTotalUsd, budgetCapUsd?, concurrency? }
 */
app.post('/api/admin/cities/blob-extract', requireAdmin, async (req, res) => {
  try {
    const citySlug          = String(req.body?.citySlug ?? '').trim();
    const confirmedTotalUsd = Number(req.body?.confirmedTotalUsd);
    const budgetCapUsd      = req.body?.budgetCapUsd != null ? Number(req.body.budgetCapUsd) : null;
    const concurrency       = req.body?.concurrency  != null ? Number(req.body.concurrency)  : null;
    const entry = getCityEntry(citySlug);
    if (!entry) return res.status(400).json({ error: `Unknown city slug: ${citySlug}` });
    if (!Number.isFinite(confirmedTotalUsd)) {
      return res.status(400).json({ error: 'confirmedTotalUsd is required' });
    }

    const candidates = await enumerateCity(citySlug);
    const allPlNumbers = candidates.map((p) => p.pl_number);
    const downloaded = await listDownloadedPlNumbers({
      storageClient,
      bucketName: GCS_BUCKET,
      slug: citySlug,
    });
    const downloadedArr = [...downloaded].filter((pl) => allPlNumbers.includes(pl));
    const blobExtracted = await listBlobExtractedPlNumbers({
      bigqueryClient,
      projectId: GCP_PROJECT_ID,
      plNumbers: downloadedArr,
    });
    const plansToBlobExtract = downloadedArr.filter((pl) => !blobExtracted.has(pl));

    const cost = await estimateCity({
      bigqueryClient,
      projectId: GCP_PROJECT_ID,
      citySlug,
      plansToScrape:  0,
      plansToExtract: plansToBlobExtract.length,
    });

    // Blob extraction is ~3x more expensive than compact extraction
    const blobCostUsd = cost.extract_cost_usd * 3;

    if (!estimatesAgree(confirmedTotalUsd, blobCostUsd)) {
      return res.status(409).json({
        error: 'Estimate diverged since preview — please re-preview and confirm again.',
        confirmed_total_usd:  confirmedTotalUsd,
        recomputed_total_usd: blobCostUsd,
        tolerance:            ESTIMATE_CONFIRMATION_TOLERANCE,
      });
    }

    const { jobId } = await adminCreateJob(bigqueryClient, GCP_PROJECT_ID, {
      citySlug,
      phase:           'blob-extract',
      totalCandidates: plansToBlobExtract.length,
      estimatedUsd:    blobCostUsd,
      confirmedUsd:    confirmedTotalUsd,
      budgetCapUsd:    budgetCapUsd,
    });

    try {
      await launchBlobExtractor({ jobId, citySlug, budgetCapUsd, concurrency });
    } catch (launchErr) {
      console.error('[admin] blob-extractor launch failed:', launchErr);
      return res.status(502).json({
        error: 'Failed to launch city-blob-extractor Cloud Run Job',
        detail: launchErr?.message ?? String(launchErr),
        jobId,
      });
    }

    res.json({
      jobId,
      citySlug,
      phase:               'blob-extract',
      total_candidates:    plansToBlobExtract.length,
      estimated_total_usd: blobCostUsd,
      budget_cap_usd:      budgetCapUsd,
    });
  } catch (err) {
    console.error('[admin] blob-extract error:', err);
    res.status(500).json({ error: err?.message ?? 'blob-extract failed' });
  }
});

app.get('/api/admin/jobs/:jobId', requireAdmin, async (req, res) => {
  try {
    const job = await adminGetJob(bigqueryClient, GCP_PROJECT_ID, req.params.jobId);
    if (!job) return res.status(404).json({ error: 'job not found' });
    res.json({ job });
  } catch (err) {
    console.error('[admin] job status error:', err);
    res.status(500).json({ error: err?.message ?? 'job status failed' });
  }
});

// ─── Source Refs (PDF insight locations) ──────────────────────────────────────
import { VertexAI } from '@google-cloud/vertexai';

const sourceRefsJobs = new Map(); // planNumber -> Promise<object>

function getSourceRefsModel() {
  const projectId = process.env.GCP_PROJECT_ID;
  const vertexLoc = process.env.VERTEX_LOCATION ?? 'us-central1';
  const geminiModel = process.env.GEMINI_MODEL ?? 'gemini-2.5-flash';
  const keyFile = process.env.GCP_KEY_FILE;
  if (!projectId) throw new Error('GCP_PROJECT_ID not configured');
  const vertex = new VertexAI({
    project: projectId,
    location: vertexLoc,
    googleAuthOptions: keyFile ? { keyFilename: keyFile } : undefined,
  });
  return vertex.getGenerativeModel({ model: geminiModel });
}

function buildSourceRefsPrompt(analysisJson) {
  const data = typeof analysisJson === 'string' ? JSON.parse(analysisJson) : analysisJson;
  const targetKeys = [];

  // Plan-level fields
  const planFields = [
    'plan_purpose', 'key_provisions', 'definitions',
    'total_units', 'total_building_area_above_sqm', 'pl_area_dunam',
    'plan_type', 'initiator', 'lead_architect', 'authorizing_committee',
    'land_use_before', 'land_use_after',
    'global_rules', 'prior_plans', 'footnotes',
  ];
  for (const f of planFields) {
    const val = data.plan_summary?.[f];
    if (val !== undefined && val !== null && val !== '' && !(Array.isArray(val) && val.length === 0)) {
      targetKeys.push(`plan_summary.${f}`);
    }
  }

  // Per-cell fields
  const cellFields = [
    'permitted_uses', 'building_rights', 'building_rights_rows',
    'construction_rules', 'special_conditions', 'overlays',
    'plot_size_sqm', 'num_units', 'floors', 'hotel_min_sqm',
  ];
  for (const cell of data.cells ?? []) {
    const n = cell.cell_number;
    for (const f of cellFields) {
      let val;
      if (f === 'num_units') val = cell.building_rights?.num_units;
      else if (f === 'floors') val = cell.building_rights?.floors_above;
      else if (f === 'hotel_min_sqm') val = cell.hotel_min_sqm;
      else val = cell[f];
      if (val !== undefined && val !== null && val !== '' && val !== 0 &&
          !(Array.isArray(val) && val.length === 0) &&
          !(typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length === 0)) {
        targetKeys.push(`cells.${n}.${f}`);
      }
    }
  }

  const keysJson = JSON.stringify(targetKeys);

  return `אתה עוזר למצוא מיקומים מדויקים במסמך תכנון (PDF) עבור נתונים שכבר חולצו.

להלן רשימת שדות (keys) שחולצו מהמסמך הזה:
${keysJson}

להלן ה-JSON המלא שחולץ מהמסמך:
${JSON.stringify(data)}

עבור כל key ברשימה, מצא את המיקום המדויק במסמך ה-PDF המצורף:
- section: מספר הסעיף (למשל "2.1", "4.1.1", "5")
- page: מספר העמוד (1-based) שבו נמצא המידע
- quote: ציטוט קצר (עד 80 תווים) מהטקסט המקורי במסמך שממנו חולצו הנתונים

החזר JSON בפורמט הבא בלבד (ללא markdown, ללא הסבר נוסף):
{
  "plan_summary.plan_purpose": { "section": "2.1", "page": 12, "quote": "..." },
  "cells.101.permitted_uses": { "section": "4.1.1", "page": 19, "quote": "..." },
  ...
}

כללים חשובים:
- החזר ONLY valid JSON
- כלול רק keys שאתה מוצא במסמך בוודאות
- page הוא מספר העמוד הפיזי ב-PDF (1-based)
- quote צריך להיות ציטוט מילולי מהמסמך (לא מה-JSON)`;
}

async function runSourceRefsExtraction(planNumber) {
  const dataset = process.env.BQ_DATASET_ID ?? 'plans_dataset';
  const location = process.env.BQ_LOCATION ?? 'me-west1';

  // 1. Fetch plan_insights from BigQuery
  const [insightsRows] = await bigqueryClient.query({
    query: `SELECT analysis_json, processed_at FROM \`${GCP_PROJECT_ID}.${dataset}.plan_insights\` WHERE pl_number = @planNumber LIMIT 1`,
    params: { planNumber },
    location,
  });
  if (!insightsRows?.length || !insightsRows[0].analysis_json) {
    throw new Error(`No plan_insights found for ${planNumber}`);
  }
  const analysisJson = insightsRows[0].analysis_json;
  const insightsProcessedAt = insightsRows[0].processed_at?.value ?? new Date().toISOString();

  // 2. Resolve GCS path for instructions PDF
  const bucket = storageClient.bucket(GCS_BUCKET);
  const [gcsFiles] = await bucket.getFiles({ prefix: '' });
  const pdfName = `${planNumber}.pdf`;
  const instructionsFile = gcsFiles.find(f => {
    const parts = f.name.split('/');
    return parts.length === 3 && parts[1] === 'instructions' && parts[2] === pdfName;
  });
  if (!instructionsFile) {
    throw new Error(`Instructions PDF not found in GCS for ${planNumber}`);
  }
  const gcsUri = `gs://${GCS_BUCKET}/${instructionsFile.name}`;

  // 3. Call Gemini with PDF + prompt
  const model = getSourceRefsModel();
  const prompt = buildSourceRefsPrompt(analysisJson);

  console.log(`[SourceRefs] Starting Gemini call for ${planNumber} (PDF: ${gcsUri})`);
  const result = await model.generateContent({
    contents: [{
      role: 'user',
      parts: [
        { fileData: { mimeType: 'application/pdf', fileUri: gcsUri } },
        { text: prompt },
      ],
    }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      maxOutputTokens: 65536,
    },
  });

  const responseText = result?.response?.candidates?.[0]?.content?.parts?.find(p => p.text)?.text;
  if (!responseText) throw new Error('Empty Gemini response');

  // Parse (strip markdown fences if present)
  const cleaned = responseText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const sourceRefs = JSON.parse(cleaned);
  console.log(`[SourceRefs] Got ${Object.keys(sourceRefs).length} refs for ${planNumber}`);

  // 4. Store in BigQuery
  const fullTableId = `\`${GCP_PROJECT_ID}.${dataset}.plan_source_refs\``;
  const mergeQuery = `
    MERGE ${fullTableId} AS T
    USING (SELECT @pl_number AS pl_number) AS S
    ON T.pl_number = S.pl_number
    WHEN MATCHED THEN
      UPDATE SET source_refs_json = @source_refs_json, insights_processed_at = @insights_processed_at, created_at = @created_at
    WHEN NOT MATCHED THEN
      INSERT (pl_number, source_refs_json, insights_processed_at, created_at)
      VALUES (@pl_number, @source_refs_json, @insights_processed_at, @created_at)
  `;
  await bigqueryClient.query({
    query: mergeQuery,
    params: {
      pl_number: planNumber,
      source_refs_json: JSON.stringify(sourceRefs),
      insights_processed_at: insightsProcessedAt,
      created_at: new Date().toISOString(),
    },
    location,
  });

  console.log(`[SourceRefs] Saved to BigQuery for ${planNumber}`);
  return sourceRefs;
}

/**
 * POST /api/source-refs/:planNumber
 * Triggers source-ref extraction. Returns cached data immediately if available,
 * otherwise starts the Gemini job in background and returns { status: "processing" }.
 */
app.post('/api/source-refs/:planNumber', async (req, res) => {
  try {
    const { planNumber } = req.params;
    if (!planNumber) return res.status(400).json({ error: 'Plan number is required' });

    const dataset = process.env.BQ_DATASET_ID ?? 'plans_dataset';
    const location = process.env.BQ_LOCATION ?? 'me-west1';

    // Check BigQuery cache first
    const [existing] = await bigqueryClient.query({
      query: `SELECT source_refs_json FROM \`${GCP_PROJECT_ID}.${dataset}.plan_source_refs\` WHERE pl_number = @planNumber LIMIT 1`,
      params: { planNumber },
      location,
    });
    if (existing?.length && existing[0].source_refs_json) {
      const data = JSON.parse(existing[0].source_refs_json);
      return res.json({ status: 'ready', data });
    }

    // Check if already processing
    if (sourceRefsJobs.has(planNumber)) {
      return res.json({ status: 'processing' });
    }

    // Start background job
    const jobPromise = runSourceRefsExtraction(planNumber)
      .then(data => {
        sourceRefsJobs.set(planNumber, { resolved: true, data });
        return data;
      })
      .catch(err => {
        console.error(`[SourceRefs] Job failed for ${planNumber}:`, err?.message ?? err);
        sourceRefsJobs.set(planNumber, { resolved: true, error: err?.message ?? 'Unknown error' });
        throw err;
      });

    sourceRefsJobs.set(planNumber, jobPromise);
    res.json({ status: 'processing' });
  } catch (err) {
    console.error('[SourceRefs] POST error:', err);
    res.status(500).json({ error: err?.message ?? 'source-refs trigger failed' });
  }
});

/**
 * GET /api/source-refs/:planNumber
 * Poll endpoint. Returns current status and data if ready.
 */
app.get('/api/source-refs/:planNumber', async (req, res) => {
  try {
    const { planNumber } = req.params;
    if (!planNumber) return res.status(400).json({ error: 'Plan number is required' });

    // Check in-memory job state
    const job = sourceRefsJobs.get(planNumber);
    if (job && job.resolved) {
      if (job.error) {
        sourceRefsJobs.delete(planNumber);
        return res.json({ status: 'error', error: job.error });
      }
      sourceRefsJobs.delete(planNumber);
      return res.json({ status: 'ready', data: job.data });
    }
    if (job) {
      return res.json({ status: 'processing' });
    }

    // Check BigQuery
    const dataset = process.env.BQ_DATASET_ID ?? 'plans_dataset';
    const location = process.env.BQ_LOCATION ?? 'me-west1';
    const [rows] = await bigqueryClient.query({
      query: `SELECT source_refs_json FROM \`${GCP_PROJECT_ID}.${dataset}.plan_source_refs\` WHERE pl_number = @planNumber LIMIT 1`,
      params: { planNumber },
      location,
    });
    if (rows?.length && rows[0].source_refs_json) {
      return res.json({ status: 'ready', data: JSON.parse(rows[0].source_refs_json) });
    }

    res.json({ status: 'not_found' });
  } catch (err) {
    console.error('[SourceRefs] GET error:', err);
    res.status(500).json({ error: err?.message ?? 'source-refs poll failed' });
  }
});

// ─── Excel Export Routes ──────────────────────────────────────────────────────

/**
 * GET /api/export-plan/:planNumber/excel
 * Builds and streams an Excel workbook for a single plan.
 * Returns .xlsx file with browser download via Content-Disposition.
 */
app.get('/api/export-plan/:planNumber/excel', async (req, res) => {
  try {
    const planNumber = String(req.params.planNumber || '').trim();
    if (!planNumber) {
      return res.status(400).json({ error: 'Plan number is required' });
    }

    let columnKeys;
    const templateId = req.query.templateId;
    if (templateId) {
      const templates = await getExcelTemplates(req.user.uid);
      const tmpl = templates.find((t) => t.id === templateId);
      if (tmpl) columnKeys = tmpl.columns;
    } else {
      const templates = await getExcelTemplates(req.user.uid);
      const defaultTmpl = templates.find((t) => t.isDefault);
      if (defaultTmpl) columnKeys = defaultTmpl.columns;
    }

    console.log(`[excelExporter] Building workbook for plan: ${planNumber}`);

    const workbook = await buildExcelWorkbook([planNumber], { columnKeys });

    // Write to buffer and stream to client
    const buffer = await workbook.xlsx.writeBuffer();

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="topotel-${planNumber}.xlsx"`);
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    res.end(buffer);
  } catch (err) {
    console.error('[excelExporter] Export error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to generate Excel file' });
    } else {
      res.end();
    }
  }
});

// ─── Tourism Export Data (JSON) ───────────────────────────────────────────────

/**
 * GET /api/tourism-export?plans=101-1234567,102-7654321
 * Returns pre-computed tourism export rows from BigQuery as JSON.
 * Useful for frontend display or bulk data access.
 */
app.get('/api/tourism-export', async (req, res) => {
  try {
    const plansParam = String(req.query.plans || '').trim();
    if (!plansParam) {
      return res.status(400).json({ error: 'plans query parameter is required (comma-separated plan numbers)' });
    }
    const planNumbers = plansParam.split(',').map((s) => s.trim()).filter(Boolean);

    const bq = new BigQuery({
      projectId: GCP_PROJECT_ID,
      location: process.env.BQ_LOCATION ?? 'me-west1',
      ...(process.env.GCP_KEY_FILE && { keyFilename: process.env.GCP_KEY_FILE }),
    });
    const dataset = process.env.BQ_DATASET_ID ?? 'plans_dataset';
    const fullTable = `\`${GCP_PROJECT_ID}.${dataset}.plan_tourism_export\``;
    const [job] = await bq.createQueryJob({
      query: `SELECT * FROM ${fullTable} WHERE pl_number IN UNNEST(@plan_numbers) ORDER BY pl_number, cell_number`,
      params: { plan_numbers: planNumbers },
      location: process.env.BQ_LOCATION ?? 'me-west1',
    });
    const [rows] = await job.getQueryResults();
    res.json({ count: rows.length, rows });
  } catch (err) {
    console.error('[tourism-export] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/tourism-export/all
 * Returns ALL rows from plan_tourism_export. Use for bulk export / dashboard.
 */
app.get('/api/tourism-export/all', async (req, res) => {
  try {
    const bq = new BigQuery({
      projectId: GCP_PROJECT_ID,
      location: process.env.BQ_LOCATION ?? 'me-west1',
      ...(process.env.GCP_KEY_FILE && { keyFilename: process.env.GCP_KEY_FILE }),
    });
    const dataset = process.env.BQ_DATASET_ID ?? 'plans_dataset';
    const fullTable = `\`${GCP_PROJECT_ID}.${dataset}.plan_tourism_export\``;
    const [job] = await bq.createQueryJob({
      query: `SELECT * FROM ${fullTable} ORDER BY pl_number, cell_number`,
      location: process.env.BQ_LOCATION ?? 'me-west1',
    });
    const [rows] = await job.getQueryResults();
    res.json({ count: rows.length, rows });
  } catch (err) {
    console.error('[tourism-export] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/export-all/excel
 * Builds and streams an Excel workbook for ALL plans in plan_tourism_export.
 */
app.get('/api/export-all/excel', async (req, res) => {
  try {
    const bq = new BigQuery({
      projectId: GCP_PROJECT_ID,
      location: process.env.BQ_LOCATION ?? 'me-west1',
      ...(process.env.GCP_KEY_FILE && { keyFilename: process.env.GCP_KEY_FILE }),
    });
    const dataset = process.env.BQ_DATASET_ID ?? 'plans_dataset';
    const fullTable = `\`${GCP_PROJECT_ID}.${dataset}.plan_tourism_export\``;
    const [job] = await bq.createQueryJob({
      query: `SELECT DISTINCT pl_number FROM ${fullTable}`,
      location: process.env.BQ_LOCATION ?? 'me-west1',
    });
    const [rows] = await job.getQueryResults();
    const planNumbers = rows.map((r) => r.pl_number);

    if (planNumbers.length === 0) {
      return res.status(404).json({ error: 'No plans found in plan_tourism_export table' });
    }

    console.log(`[excelExporter] Building workbook for ALL ${planNumbers.length} plans`);
    const workbook = await buildExcelWorkbook(planNumbers);
    const buffer = await workbook.xlsx.writeBuffer();

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="topotel-all-plans.xlsx"`);
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.end(buffer);
  } catch (err) {
    console.error('[excelExporter] Export-all error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to generate Excel file' });
    } else {
      res.end();
    }
  }
});

// ─── Static Files (production) ────────────────────────────────────────────────
// In production (Cloud Run) Express serves the Vite-built SPA.
// In dev, Vite's own dev server handles this and proxies /api to Express.
import { existsSync } from 'fs';
const distPath = join(__dirname, '..', 'dist');
if (existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('/{*splat}', (_req, res) => res.sendFile(join(distPath, 'index.html')));
}

// ─── Server Start ─────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
  console.log(`GCP Project: ${GCP_PROJECT_ID} | Bucket: ${GCS_BUCKET} | DocAI: ${DOCAI_PROC_ID}`);

  // Warm the library cache so the first request is instant
  refreshLibraryCache()
    .then(() => console.log('[Library] cache warmed on startup'))
    .catch(err => console.error('[Library] startup cache warm failed:', err.message));
});
