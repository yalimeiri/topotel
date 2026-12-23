#!/usr/bin/env bash
#
# One-time GCP setup for deploying Topotel to Cloud Run.
# Run from the repo root:  bash deploy/setup.sh
#
set -euo pipefail

PROJECT="bgu-2026-09"
REGION="me-west1"
SERVICE="topotel"
REPO="topotel"
DOMAIN="topotel.dev"

echo "==> Enabling required APIs..."
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  --project="$PROJECT"

echo "==> Creating Artifact Registry repository..."
gcloud artifacts repositories create "$REPO" \
  --repository-format=docker \
  --location="$REGION" \
  --project="$PROJECT" \
  2>/dev/null || echo "    (already exists)"

echo "==> Granting Cloud Build permission to deploy to Cloud Run..."
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')

gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:${PROJECT_NUMBER}@cloudbuild.gserviceaccount.com" \
  --role="roles/run.admin" \
  --quiet

gcloud iam service-accounts add-iam-policy-binding \
  "${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
  --member="serviceAccount:${PROJECT_NUMBER}@cloudbuild.gserviceaccount.com" \
  --role="roles/iam.serviceAccountUser" \
  --quiet

echo ""
echo "==> Setup complete!"
echo ""
echo "Next steps:"
echo "  1. Run the first deploy:"
echo "     gcloud builds submit --config=cloudbuild.yaml \\"
echo "       --substitutions=_VITE_MAPBOX_TOKEN=your_mapbox_token \\"
echo "       --project=$PROJECT"
echo ""
echo "  2. Map your domain to Cloud Run:"
echo "     gcloud beta run domain-mappings create \\"
echo "       --service=$SERVICE --domain=$DOMAIN \\"
echo "       --region=$REGION --project=$PROJECT"
echo ""
echo "  3. Add the DNS records shown above to your Cloud DNS zone at:"
echo "     https://console.cloud.google.com/net-services/dns/zones?project=$PROJECT"
