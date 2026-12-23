#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
# Deploy the processPlanpdf1 Cloud Function (2nd Gen, GCS trigger)
# Uses gcp-inline-index.js (self-contained, no TypeScript build required)
#
# Prerequisites:
#   1. gcloud CLI authenticated and project set
#   2. .env file at server/.env with GCP_PROJECT_ID, GCS_BUCKET_NAME, etc.
#
# Usage:
#   cd functions && bash deploy-plan-pdf1.sh
#
# Optional env (override defaults):
#   GCF_REGION / GCS_BUCKET_REGION — Gen2 + Eventarc must match the bucket location (default me-west1)
#   VERTEX_LOCATION — Gemini API region (default us-central1)
# ──────────────────────────────────────────────────────────────────────────────

set -euo pipefail

# Load env vars — check server/.env first, then root .env
ENV_FILE=""
for candidate in "../server/.env" "../.env"; do
  if [ -f "$candidate" ]; then
    ENV_FILE="$candidate"
    break
  fi
done

if [ -n "$ENV_FILE" ]; then
  echo "[Deploy] Loading env from $ENV_FILE"
  set -a
  source "$ENV_FILE"
  set +a
else
  echo "[Deploy] No .env file found at ../server/.env or ../.env"
  echo "[Deploy] Expecting GCP_PROJECT_ID and GCS_BUCKET_NAME to be set in the environment"
fi

PROJECT_ID="${GCP_PROJECT_ID:?Missing GCP_PROJECT_ID}"
BUCKET="${GCS_BUCKET_NAME:?Missing GCS_BUCKET_NAME}"
VERTEX_LOCATION="${VERTEX_LOCATION:-us-central1}"
FUNCTION_REGION="${GCF_REGION:-${GCS_BUCKET_REGION:-me-west1}}"
BQ_DATASET="${BQ_DATASET_ID:-plans_dataset}"
BQ_LOCATION="${BQ_LOCATION:-me-west1}"
GEMINI_MODEL="${GEMINI_MODEL:-gemini-2.5-flash}"

FUNCTION_NAME="processPlanpdf1"
RUNTIME="nodejs22"
ENTRY_POINT="processPlanpdf1"
SOURCE="."

echo "═══════════════════════════════════════════════"
echo "Deploying $FUNCTION_NAME"
echo "  Project:         $PROJECT_ID"
echo "  Function region: $FUNCTION_REGION (must match bucket location)"
echo "  Vertex region:   $VERTEX_LOCATION"
echo "  Bucket:          $BUCKET"
echo "  BQ Dataset:      $BQ_DATASET"
echo "  Gemini model:    $GEMINI_MODEL"
echo "═══════════════════════════════════════════════"

# Point index.js at the inline entry file for this deploy
echo "[Deploy] Setting index.js → gcp-inline-index.js"
echo 'import "./gcp-inline-index.js";' > index.js

echo "[Deploy] Deploying Cloud Function..."
gcloud functions deploy "$FUNCTION_NAME" \
  --project="$PROJECT_ID" \
  --region="$FUNCTION_REGION" \
  --gen2 \
  --runtime="$RUNTIME" \
  --entry-point="$ENTRY_POINT" \
  --source="$SOURCE" \
  --trigger-event-filters="type=google.cloud.storage.object.v1.finalized" \
  --trigger-event-filters="bucket=$BUCKET" \
  --memory=2048MB \
  --cpu=1 \
  --timeout=540s \
  --set-env-vars="GCP_PROJECT_ID=$PROJECT_ID,BQ_DATASET_ID=$BQ_DATASET,BQ_LOCATION=$BQ_LOCATION,VERTEX_LOCATION=$VERTEX_LOCATION,GEMINI_MODEL=$GEMINI_MODEL" \
  --max-instances=5 \
  --min-instances=0 \
  --retry

# Restore index.js to point at the compiled TS build (for processBlobInsights)
echo "[Deploy] Restoring index.js → dist/index.js"
echo 'import "./dist/index.js";' > index.js

echo ""
echo "[Deploy] Done. Verify with:"
echo "  gcloud functions describe $FUNCTION_NAME --region=$FUNCTION_REGION --project=$PROJECT_ID --gen2"
echo "═══════════════════════════════════════════════"
