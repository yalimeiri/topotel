# Scraper change: passthrough `skip_extraction` flag

This change lives in the **`plans-downloader`** repo (the Python Cloud Run service
that's invoked by Cloud Tasks via [server/services/scraperDispatcher.js](../server/services/scraperDispatcher.js)).
It is required for the city bulk-scrape admin flow to gate extractor cost.

## Why

Today, every PDF the scraper writes to `gs://topotel-plans/` triggers the
`processPlanpdf1` Cloud Function via the GCS finalize event, which immediately
runs Gemini extraction. For per-plan stale refreshes that's exactly what we
want. For a bulk city scrape (10k+ plans uploaded back-to-back) that would
auto-burn the entire extract budget with no operator confirmation.

The Topotel-side fix (already shipped — see
[functions/gcp-inline-index.js](../functions/gcp-inline-index.js)) is to early-return
in the Cloud Function when the GCS object carries the metadata key
`skip_extraction=true`:

```js
const skipExtract = file?.metadata?.skip_extraction === 'true';
if (skipExtract) {
  console.log(`[Pipeline] SKIP — skip_extraction=true on ${name} ...`);
  return;
}
```

The scraper's job is just to stamp that metadata key on the upload **when, and
only when, the task body explicitly requests it**.

## What to change

`plans-downloader-agent/src/download_manager.py` already stamps
`source=scraper-refresh` for staleness-driven refreshes. Add a sibling key.

### 1. Read the flag from the task body

Where the task handler parses the JSON body (currently reads `pl_number`,
`pl_url`, `city_slug`, `download_mode`), add:

```python
# Bulk-scrape mode (only set by the city-orchestrator Cloud Run Job).
# When true, the GCS upload is stamped with skip_extraction=true so the
# Cloud Function early-returns and does not run Gemini extraction.
# The operator triggers extraction later via the city-extractor Cloud Run
# Job. Default False preserves per-plan stale-refresh behaviour byte-for-byte.
skip_extraction: bool = bool(payload.get("skip_extraction", False))
```

### 2. Stamp the GCS object metadata only when true

In the GCS upload helper (same file as the existing `source=scraper-refresh`
stamping), conditionally include the new key:

```python
metadata = {}

# Existing — staleness-driven refresh
if is_staleness_refresh:
    metadata["source"] = "scraper-refresh"

# New — bulk city scrape from the admin panel
if skip_extraction:
    metadata["skip_extraction"] = "true"

if metadata:
    blob.metadata = metadata
    blob.patch()  # or set during upload, depending on the existing pattern
```

**Critical:** if `skip_extraction` is False (or absent), do NOT write
`metadata["skip_extraction"] = "false"`. The Cloud Function's check is
`metadata?.skip_extraction === 'true'`, so writing `'false'` is harmless,
but writing nothing keeps the upload byte-for-byte identical to today's
per-plan refresh path. This is the key invariant that guarantees the
existing stale-refresh flow at `/api/get-plan/:planNumber` keeps
auto-extracting.

## How to test

1. Send a task body with `skip_extraction: true` and confirm the resulting
   GCS object has the metadata key.
2. Confirm the Cloud Function logs show `SKIP — skip_extraction=true on …`
   and does not call Gemini.
3. Send a task body without the field; confirm metadata key is absent and
   extraction runs as before.

## Coexistence with `source=scraper-refresh`

The two flags are independent and orthogonal:

| Flow                          | `source=scraper-refresh` | `skip_extraction=true` | Cloud Function decision |
|-------------------------------|--------------------------|------------------------|-------------------------|
| Per-plan stale refresh        | yes                      | no                     | force re-extract        |
| Bulk city scrape (admin)      | no                       | yes                    | early-return            |
| Theoretical: both             | yes                      | yes                    | early-return (skip wins)|

Decision order in the Cloud Function: `skip_extraction` is checked first.
This means a hypothetical upload that carries both flags would skip
extraction (safer default), but no code path produces such an upload.
