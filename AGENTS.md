# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What is Topotel

Israeli urban planning intelligence tool. Displays zoning plans on a Mapbox map by querying Israel's ArcGIS planning servers (iplan.gov.il), with AI-powered document analysis of plan PDFs via Gemini 2.5 Flash. Supports Hebrew (RTL, default) and English.

## Commands

```bash
# Frontend (Vite + React)
bun run dev          # Start dev server on :5173

# Backend (Express proxy)
node server/server.js   # Start API server on :3001 (needs server/.env)

# Both must run simultaneously — Vite proxies /api/* and /plans/* to Express

# Build & lint
bun run build        # tsc -b && vite build
bun run lint         # eslint .

# Tests (Playwright)
bunx playwright test                          # Run all e2e tests
bunx playwright test tests/map-filter-panel.spec.ts  # Single test

# Cloud Function (separate package in functions/)
cd functions && bun run build    # Compile TS
cd functions && bun run dev      # Local run with env from server/.env

# Server scripts (plan upload/processing)
bun run upload:pilot    # Upload pilot plans to GCS
bun run trigger:all     # Trigger processing for all plans
bun run trigger:skip    # Skip already-processed plans
bun run trigger:plan    # Process a specific plan
```

## Architecture

Three distinct pieces, all in one repo:

### 1. Frontend (`src/`)
- **React 19 + MUI 6 + Mapbox GL** single-page app
- `App.tsx` → `LanguageProvider` → `ThemeProvider` → `DashboardLayout`
- `DashboardLayout` orchestrates all panels: `TopBar`, `PlanMap`, `MapFilterPanel`, `PlanningDrawer`, `DatabaseDialog`
- `PlanMap` renders Mapbox map with GeoJSON layers (plan boundaries = Layer 1, land cells/lots = Layer 4)
  - RTL text plugin loaded for Hebrew labels
  - Satellite / streets style toggle
  - Filters: `MIN_ZOOM_FOR_BBOX=13`, `MAX_CELL_AREA_SQM=1_000_000`, `MAX_BOUNDARY_AREA_SQM=4_000_000`
  - Exposes `PlanMapHandle` ref for imperative `flyToBounds`, `flyToFeature`, `triggerBoundsFetch`
- `components/insights/` — `PlanInsightsPanel`, `CellInsightsPanel`, `AggregatedInsightsPanel`, `HighlightPdfViewer`
- `components/compare/` — `CompareWizard`, `CompareResultView` using Turf.js geometry intersection logic (`services/miniCellComputation.ts`)
- `components/chat/` — `ChatBubble`, `StreamingMessage`, `ToolTimeline` (SSE streaming display)
- `components/explore/` — `ExplorePanel` (city-level browsing)
- `components/admin/` — `AdminPanel`
- `pages/LibraryPage.tsx` — saved/browsed plans
- `i18n.tsx` — inline translation dict (he/en), no external i18n library; uses React context
- `theme.ts` — MUI theme config, category colors, constants like `DRAWER_WIDTH`, `glass`, `radius`
- `types/parcel.ts` — TypeScript types for parcel/plan properties
- `types/PlanAIAnalysis.ts` — types for AI extraction results
- `contexts/` — `NotificationsContext`, `SourceRefsContext`
- `constants/govmapLayers.ts` — GovMap layer specs; `constants/planStatus.ts`
- `lib/boundsCache.ts` — client-side bbox dedup cache

### 2. Backend (`server/`)
- **Express 5** API proxy on port 3001, separate from the Vite dev server
- **`server.js`** — main entry point; loads env, mounts all routers
  - `dns.setDefaultResultOrder('ipv4first')` — fixes IPv6 timeouts with Israeli gov servers
  - Compression middleware disabled for SSE (`/api/chat`)
- **`arcgis.js`** — `fetchArcGIS()` with pagination (2000 records/page, max 15k safety limit); proxies to iplan.gov.il
- **`chat.js`** — SSE streaming AI chat router using Vertex AI Gemini 2.5 Flash with tool use (BigQuery + ArcGIS lookups); logs to Cloud Logging via `monitor.js`; RAG corpora integrated per district (`rag-districts.js`)
- **`govmap.js`** — GovMap (MAPI / Survey of Israel) proxy for cadastre, pre-Mavat plans, WMTS tiles. Has a **fixture mode** (default) that returns hand-built sample data for Eilat/Beit Shemesh when `GOVMAP_LIVE` and `GOVMAP_API_TOKEN` are not set. ITM↔WGS84 coordinate conversion via `proj4` (EPSG:2039).
- **`tabasearch.js`** — proxy for `apps.land.gov.il/TabaSearch` (historical pre-Mavat plans + scanned PDFs). Includes SSRF allow-list guard (`isAllowedDocumentPath`).
- **`enrich.js`** — location enrichment router: nearby POIs via Google Places API + Nominatim, GovMap layer overlays. 30-min in-memory cache.
- **`monitor.js`** — Cloud Logging structured log writer (`topotel-chat` log)
- **`services/`** — server-side service layer:
  - `cityCatalog.js` — enumerate plans per city from GCS
  - `planMerge.js`, `aggregatedSummary.js`, `compareSummary.js` — Gemini-powered insight synthesis
  - `planVersionsRepository.js` — read/write `plan_versions` BigQuery table; `insertLazyBackfill()` queues staleness checks
  - `scraperDispatcher.js` — Cloud Tasks enqueue for re-scrape
  - `jobDispatcher.js` — launch Cloud Run Jobs (orchestrator, extractor, blob extractor)
  - `adminJobsRepository.js`, `costEstimator.js`, `citySlugResolver.js`
- **`sql/admin_telemetry.sql`** — admin analytics query
- In-memory bbox cache (10min TTL) for spatial queries
- Environment: `server/.env` with GCP credentials, project ID, bucket, DocAI processor, BigQuery dataset

### 3. Cloud Function (`functions/`)
- **Separate npm package** with its own `tsconfig.json`
- GCS storage trigger (`google.storage.object.finalize`) — fires when PDF uploaded to GCS path matching `instructions/`
- Two independent pipelines in `functions/src/index.ts`:

**Pipeline 1 — `processPlanpdf1`** (compact 3-table extraction):
  1. `GeminiExtractor` → compact JSON (metadata, designations, lot_groups)
  2. `expandLots()` expands compact lot ranges into individual rows
  3. BigQuery upserts: `plans_metadata`, `plan_designations`, `plan_lots`
  4. `LotEnricher` — second Gemini pass to fill `specific_use` on lots (non-fatal)
  5. `PlanVectorizer` — generate embeddings for designations/lots (non-fatal)
  6. `stampPlanVersion` — fetches ArcGIS version fields, writes to `plan_versions` BQ + GCS metadata (non-fatal)
  7. `RagImporter` — imports PDF into Vertex AI RAG corpus (non-fatal)

**Pipeline 2 — `processBlobInsights`** (deep JSON blob extraction):
  1. `BlobJsonExtractor` → deep JSON (cells, plan_summary)
  2. BigQuery upsert: `plan_insights` table
  3. `RagImporter` — imports into RAG corpus (non-fatal)

**Dedup / Skip logic:**
- `skip_extraction=true` GCS metadata → hard skip (bulk scrape uploads)
- `source=scraper-refresh` GCS metadata → bypasses already-processed guard, forces full re-extraction
- `FORCE_REPROCESS=true` env var → bypasses dedup for both pipelines

## Key Data Flow

1. User searches plan number → frontend calls `/api/get-plan/:planNumber` → Express proxies to ArcGIS Layer 1 + Layer 4
2. User pans/zooms map → frontend calls `/api/get-plans-in-bounds` with bbox → spatial query with optional hotel filter (`hotelsOnly`)
3. Plan PDFs uploaded to GCS → Cloud Function triggers → Gemini extracts building rights → BigQuery stores results
4. Frontend fetches AI analysis via `/api/get-plan-analysis/:planNumber` → BigQuery lookup → returns structured data + `ai_summary`
5. AI chat (`/api/chat`) → SSE stream → Gemini with tools (BigQuery query + ArcGIS lookup) + RAG retrieval per district

## BigQuery Tables (dataset: `plans_dataset`)

| Table | Key Fields |
|---|---|
| `plans_metadata` | `pl_number`, `pl_name`, `district`, `plan_type`, `area_dunam`, `vision_summary`, `main_provisions` |
| `plan_designations` | `pl_number`, `designation`, `permitted_uses`, `instructions` |
| `plan_lots` | `pl_number`, `lot_id`, `designation`, `specific_use` |
| `plan_insights` | `pl_number`, `analysis_json` (full blob), `source_gcs_uri` |
| `plan_versions` | `pl_number`, `pl_order_print_version`, `pl_tasrit_prn_version`, `last_update_date`, `mp_id`, `pl_url`, `gcs_instructions_uri` |

## Plan Version / Staleness System

- On every `/api/get-plan` response, Express compares live ArcGIS version fields against stored `plan_versions` BQ row
- Mismatch triggers `insertLazyBackfill()` → `scraperDispatcher.js` → Cloud Tasks → plans-downloader agent re-downloads PDF
- Re-uploaded PDF gets `source=scraper-refresh` GCS metadata → Cloud Function bypasses dedup and re-runs full pipeline
- Frontend shows `PlanVersionBanner` when a stale plan is detected

## ArcGIS Layer Reference

- Layer 1: Plan Boundaries (Blue Lines) — tagged `is_plan_boundary: true`
- Layer 4: Land Cells / Lots — tagged `is_plan_boundary: false`
- Features are sorted by area (smaller polygons rendered on top)

## Coordinate Systems

- All external GovMap data uses **ITM (EPSG:2039)** — Israel Transverse Mercator
- Converted to **WGS84 (EPSG:4326)** before sending to the frontend
- `proj4` handles conversion; definition in `govmap.js` includes `+towgs84` grid-shift params

## TypeScript Config

Multiple tsconfig files for distinct compilation targets:
- `tsconfig.app.json` — frontend (`src/`), bundler module resolution, strict
- `tsconfig.server.json` — server (`server/`), Node target
- `tsconfig.json` — root, references both
- `functions/tsconfig.json` — Cloud Function, separate package
