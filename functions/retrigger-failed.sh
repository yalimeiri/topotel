#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
# Re-trigger processBlobInsights for specific plan numbers by re-uploading
# their PDFs in GCS (fires object.finalized → Cloud Function).
#
# Usage:
#   cd functions && bash retrigger-failed.sh 102-0062257 102-0073593 102-0082552 102-0248195
#
# Options (env vars):
#   DELAY=120           Seconds between files (default 120)
#   BUCKET=my-bucket    Override bucket name
#   FORCE_REPROCESS=1   If set, temporarily sets the env var on the function
# ──────────────────────────────────────────────────────────────────────────────

set -euo pipefail

if [ $# -eq 0 ]; then
  echo "Usage: bash retrigger-failed.sh <plan_number> [plan_number ...]"
  echo "Example: bash retrigger-failed.sh 102-0062257 102-0073593"
  exit 1
fi

# Load env for bucket name
ENV_FILE=""
for candidate in "../server/.env" "../.env"; do
  if [ -f "$candidate" ]; then
    ENV_FILE="$candidate"
    break
  fi
done

if [ -n "$ENV_FILE" ]; then
  set -a
  source "$ENV_FILE"
  set +a
fi

BUCKET="${BUCKET:-${GCS_BUCKET_NAME:-beitshemesh-plans}}"
DELAY="${DELAY:-120}"

echo "═══════════════════════════════════════════════"
echo "Re-triggering ${#} plan(s) in gs://${BUCKET}/plans/"
echo "Delay between files: ${DELAY}s"
echo "═══════════════════════════════════════════════"

for plan in "$@"; do
  GCS_PATH="gs://${BUCKET}/plans/${plan}.pdf"

  # Verify file exists before re-uploading
  if ! gsutil -q stat "$GCS_PATH" 2>/dev/null; then
    echo "⚠️  SKIP — $GCS_PATH not found in bucket"
    continue
  fi

  LOCAL_TMP="/tmp/retrigger-${plan}.pdf"

  echo "Re-triggering: $plan"
  gsutil cp "$GCS_PATH" "$LOCAL_TMP" && \
  gsutil cp "$LOCAL_TMP" "$GCS_PATH" && \
  rm -f "$LOCAL_TMP"
  echo "  ✓ Uploaded — Cloud Function should trigger shortly"

  if [ "$plan" != "${@: -1}" ]; then
    echo "  Waiting ${DELAY}s before next file..."
    sleep "$DELAY"
  fi
done

echo ""
echo "═══════════════════════════════════════════════"
echo "Done. Monitor with:"
echo "  gcloud functions logs read processBlobInsights --region=me-west1 --project=${GCP_PROJECT_ID:-bgu-2026-09} --gen2 --limit=50"
echo "═══════════════════════════════════════════════"
