# Topotel

Israeli urban planning intelligence tool. Displays zoning plans on a Mapbox map by querying Israel's ArcGIS planning servers (iplan.gov.il), with AI-powered document analysis of plan PDFs via Gemini 2.5 Flash. Supports Hebrew (RTL, default) and English.

## Architecture

The repo contains three distinct pieces:

| Layer | Stack | Port |
|-------|-------|------|
| **Frontend** | React 19 + MUI 6 + Mapbox GL (Vite) | 5173 |
| **Backend** | Express 5 API proxy | 3001 |
| **Cloud Function** | GCS storage trigger → Gemini extraction → BigQuery | — |

Vite proxies `/api/*` and `/plans/*` to the Express backend during development.

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) (or Node 22+)
- A `server/.env` file with GCP credentials, project ID, bucket, BigQuery dataset, and Mapbox token

### Install

```bash
bun install
cd functions && bun install
```

### Run

Both the frontend dev server and the backend must run simultaneously:

```bash
# Terminal 1 — Frontend
bun run dev

# Terminal 2 — Backend
node server/server.js
```

Open http://localhost:5173.

## Scripts

```bash
# Build & lint
bun run build          # tsc -b && vite build
bun run lint           # eslint .

# Tests (Playwright)
bunx playwright test
bunx playwright test tests/map-filter-panel.spec.ts  # single test

# Cloud Function
cd functions && bun run build:ts   # Compile TS locally
cd functions && bun run dev        # Local run with env from server/.env

# Plan upload/processing
bun run upload:pilot     # Upload pilot plans to GCS
bun run trigger:all      # Trigger processing for all plans
bun run trigger:skip     # Skip already-processed plans
bun run trigger:plan     # Process a specific plan
```

## Key Data Flow

1. **Search** — User searches a plan number → frontend calls `/api/get-plan/:planNumber` → Express proxies to ArcGIS Layer 1 + Layer 4
2. **Browse** — User pans/zooms the map → frontend calls `/api/get-plans-in-bounds` with bbox → spatial query
3. **Extract** — Plan PDFs uploaded to GCS → Cloud Function triggers → Gemini extracts building rights → BigQuery stores results
4. **Insights** — Frontend fetches AI analysis via `/api/get-plan-analysis/:planNumber` → BigQuery lookup → structured data + summary
5. **Chat** — `/api/chat` → SSE stream → Gemini with tools (BigQuery query + ArcGIS lookup) + RAG retrieval per district

## Frontend Structure (`src/`)

- `App.tsx` → `LanguageProvider` → `ThemeProvider` → `DashboardLayout`
- `components/layout/` — `DashboardLayout`, `TopBar`, `PlanningDrawer`, `MapFilterPanel`, `DatabaseDialog`
- `components/insights/` — `PlanInsightsPanel`, `CellInsightsPanel`, `AggregatedInsightsPanel`, `HighlightPdfViewer`
- `components/compare/` — `CompareWizard`, `CompareResultView` (Turf.js geometry intersection)
- `components/chat/` — `ChatBubble`, `StreamingMessage`, `ToolTimeline` (SSE streaming)
- `components/explore/` — `ExplorePanel` (city-level browsing)
- `components/admin/` — `AdminPanel`
- `pages/LibraryPage.tsx` — saved/browsed plans
- `i18n.tsx` — inline translation dict (he/en), React context-based
- `theme.ts` — MUI theme config, category colors, glass/radius constants

## Backend Structure (`server/`)

- `server.js` — entry point; mounts all routers
- `arcgis.js` — paginated ArcGIS proxy (iplan.gov.il)
- `chat.js` — SSE streaming AI chat (Vertex AI Gemini + tool use + RAG)
- `govmap.js` — GovMap/MAPI proxy for cadastre & WMTS tiles (fixture mode by default)
- `tabasearch.js` — TabaSearch proxy for historical pre-Mavat plans
- `enrich.js` — location enrichment (Google Places + Nominatim + GovMap overlays)
- `services/` — `cityCatalog`, `planMerge`, `aggregatedSummary`, `compareSummary`, `planVersionsRepository`, `scraperDispatcher`, `jobDispatcher`

## Cloud Function (`functions/`)

GCS storage trigger fires on PDF uploads. Two independent pipelines:

- **Pipeline 1** (`processPlanpdf1`) — compact 3-table extraction: Gemini → BigQuery (`plans_metadata`, `plan_designations`, `plan_lots`) + lot enrichment + vectorization + RAG import
- **Pipeline 2** (`processBlobInsights`) — deep JSON blob extraction → `plan_insights` table + RAG import

## Coordinate Systems

- External GovMap data uses **ITM (EPSG:2039)**
- Converted to **WGS84 (EPSG:4326)** before reaching the frontend
- `proj4` handles conversion in `govmap.js`

## License

Private — all rights reserved.
