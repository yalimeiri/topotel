#!/usr/bin/env bash
#
# Deploy the current code to Cloud Run.
# Usage:  bash deploy/deploy.sh
#
# Reads secrets from .env.deploy (gitignored) automatically.
# Create it once:   cp .env.deploy.example .env.deploy
# Then just run:    bash deploy/deploy.sh
#
set -euo pipefail

PROJECT="bgu-2026-09"
SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

# Auto-load .env.deploy if it exists
if [ -f "$SCRIPT_DIR/.env.deploy" ]; then
  set -a
  source "$SCRIPT_DIR/.env.deploy"
  set +a
fi

TOKEN="${VITE_MAPBOX_TOKEN:-}"
STYLE="${VITE_MAPBOX_STYLE:-}"

if [ -z "$TOKEN" ]; then
  echo "Error: VITE_MAPBOX_TOKEN is required."
  echo "Create .env.deploy from the example:  cp .env.deploy.example .env.deploy"
  echo "Then fill in your tokens and run again."
  exit 1
fi

SUBS="_VITE_MAPBOX_TOKEN=$TOKEN,_VITE_AI_FILTERS_MODE=true"
if [ -n "$STYLE" ]; then
  SUBS="$SUBS,_VITE_MAPBOX_STYLE=$STYLE"
fi

# Firebase Auth (required for production)
FB_API_KEY="${VITE_FIREBASE_API_KEY:-}"
FB_AUTH_DOMAIN="${VITE_FIREBASE_AUTH_DOMAIN:-}"
FB_PROJECT_ID="${VITE_FIREBASE_PROJECT_ID:-}"
FB_STORAGE_BUCKET="${VITE_FIREBASE_STORAGE_BUCKET:-}"
FB_MESSAGING_ID="${VITE_FIREBASE_MESSAGING_SENDER_ID:-}"
FB_APP_ID="${VITE_FIREBASE_APP_ID:-}"
if [ -n "$FB_API_KEY" ]; then
  SUBS="$SUBS,_VITE_FIREBASE_API_KEY=$FB_API_KEY,_VITE_FIREBASE_AUTH_DOMAIN=$FB_AUTH_DOMAIN,_VITE_FIREBASE_PROJECT_ID=$FB_PROJECT_ID,_VITE_FIREBASE_STORAGE_BUCKET=$FB_STORAGE_BUCKET,_VITE_FIREBASE_MESSAGING_SENDER_ID=$FB_MESSAGING_ID,_VITE_FIREBASE_APP_ID=$FB_APP_ID"
fi

# Scraper dispatcher wiring — passing empty values leaves the dispatcher
# dormant, which is safe: /api/get-plan still returns staleness info, it
# just won't enqueue a background refresh.
SCRAPER_URL="${SCRAPER_SERVICE_URL:-}"
SCRAPER_SA="${SCRAPER_INVOKER_SA:-}"
TASKS_QUEUE="${CLOUD_TASKS_QUEUE:-plans-refresh}"
TASKS_LOCATION="${CLOUD_TASKS_LOCATION:-me-central1}"
SUBS="$SUBS,_CLOUD_TASKS_QUEUE=$TASKS_QUEUE,_CLOUD_TASKS_LOCATION=$TASKS_LOCATION,_SCRAPER_SERVICE_URL=$SCRAPER_URL,_SCRAPER_INVOKER_SA=$SCRAPER_SA"

# Google Places / Geocoding API keys for location search
GOOGLE_PLACES="${GOOGLE_PLACES_API_KEY:-}"
GOOGLE_GEOCODING="${GOOGLE_GEOCODING_API_KEY:-}"
if [ -n "$GOOGLE_PLACES" ]; then
  SUBS="$SUBS,_GOOGLE_PLACES_API_KEY=$GOOGLE_PLACES"
fi
if [ -n "$GOOGLE_GEOCODING" ]; then
  SUBS="$SUBS,_GOOGLE_GEOCODING_API_KEY=$GOOGLE_GEOCODING"
fi

# GovMap (MAPI) token for live RMI / cadastre layers
GOVMAP_TOKEN="${GOVMAP_API_TOKEN:-}"
GOVMAP_ENABLE="${ENABLE_GOVMAP_LAYERS:-true}"
if [ -n "$GOVMAP_TOKEN" ]; then
  SUBS="$SUBS,_GOVMAP_API_TOKEN=$GOVMAP_TOKEN,_ENABLE_GOVMAP_LAYERS=$GOVMAP_ENABLE"
fi

echo "==> Submitting build to Cloud Build..."
gcloud builds submit \
  --config=cloudbuild.yaml \
  --substitutions="$SUBS" \
  --project="$PROJECT"

echo ""
echo "==> Deploy complete! Site is live at https://topotel.dev"
