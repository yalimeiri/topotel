"""
verify_gcp.py
─────────────
Lists all files (blobs) in the 'beitshemesh-plans' GCS bucket using the
GOOGLE_APPLICATION_CREDENTIALS environment variable for authentication.

Usage (from project root):
    # Load server/.env then run:
    $env:GOOGLE_APPLICATION_CREDENTIALS="server/config/your-service-account.json"
    python server/scripts/verify_gcp.py
"""

import os
import sys

# ── 1. Load server/.env automatically ───────────────────────────────────────
try:
    from dotenv import load_dotenv
    env_path = os.path.join(os.path.dirname(__file__), "..", ".env")
    load_dotenv(dotenv_path=os.path.abspath(env_path))
    print("[dotenv] Loaded server/.env")
except ImportError:
    print("[dotenv] python-dotenv not installed — reading env vars directly.")

# ── 2. Validate that GOOGLE_APPLICATION_CREDENTIALS is set ──────────────────
creds_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
bucket_name = os.environ.get("GCS_BUCKET_NAME")

if not creds_path:
    print("ERROR: GOOGLE_APPLICATION_CREDENTIALS is not set.")
    sys.exit(1)

if not bucket_name:
    print("ERROR: GCS_BUCKET_NAME is not set.")
    sys.exit(1)

if not os.path.isfile(creds_path):
    print(f"ERROR: Key file not found at: {creds_path}")
    sys.exit(1)

print(f"[auth]   Using key: {creds_path}")
print(f"[bucket] Target:    gs://{bucket_name}")
print()

# ── 3. Connect to Google Cloud Storage and list blobs ───────────────────────
try:
    from google.cloud import storage
except ImportError:
    print("ERROR: google-cloud-storage is not installed.")
    print("       Run:  pip install google-cloud-storage")
    sys.exit(1)

client = storage.Client()

try:
    blobs = list(client.list_blobs(bucket_name))
except Exception as e:
    print(f"ERROR listing bucket: {e}")
    sys.exit(1)

# ── 4. Print results ─────────────────────────────────────────────────────────
if not blobs:
    print(f"Bucket '{bucket_name}' is empty (no files uploaded yet).")
else:
    print(f"Found {len(blobs)} file(s) in gs://{bucket_name}:\n")
    print(f"  {'Name':<60} {'Size':>12}  Updated")
    print(f"  {'-'*60} {'-'*12}  {'-'*20}")
    for blob in blobs:
        size_kb = f"{blob.size / 1024:.1f} KB" if blob.size else "  —"
        updated = blob.updated.strftime("%Y-%m-%d %H:%M") if blob.updated else "—"
        print(f"  {blob.name:<60} {size_kb:>12}  {updated}")

print("\n✅ GCP authentication successful.")
