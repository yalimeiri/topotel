/**
 * Shape of the `version` block attached to /api/get-plan responses.
 * When present, it signals whether the PDF currently stored in GCS is
 * still the same version that Mavat/ArcGIS reports today.
 *
 * `version === null` means the server was unable to determine staleness
 * (e.g. ArcGIS returned no features, or the BQ lookup failed). Treat as
 * "unknown" — do not show a stale banner.
 */
export interface PlanVersionInfo {
  is_stale: boolean;
  live: {
    order:            number | null;
    tasrit:           number | null;
    last_update_date: string | null;
  };
  stored: {
    order:  number | null;
    tasrit: number | null;
  };
  source: 'upload' | 'lazy_backfill' | 'refresh' | null;
}
