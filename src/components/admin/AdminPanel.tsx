/**
 * AdminPanel.tsx
 *
 * Single-operator admin surface for the city bulk-scrape flow. Renders only
 * for the explicitly allowed signed-in user.
 *
 * Three-step flow:
 *   1. Estimate    — POST /api/admin/cities/preview (read-only)
 *   2. Type-to-confirm + Run — POST /api/admin/cities/{scrape,extract}
 *   3. Poll        — GET  /api/admin/jobs/:jobId every 5s
 *
 * Auth: the backend authorizes only the allowed Firebase user email, so this
 * UI no longer exposes a token-based override.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import TextField from "@mui/material/TextField";
import Select from "@mui/material/Select";
import MenuItem from "@mui/material/MenuItem";
import Button from "@mui/material/Button";
import Alert from "@mui/material/Alert";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import LinearProgress from "@mui/material/LinearProgress";
import Stack from "@mui/material/Stack";
import { useAuth } from "../../contexts/AuthContext";
import { useNotifications } from "../../contexts/NotificationsContext";
import { apiFetch } from "../../lib/apiClient";

const ALLOWED_ADMIN_EMAIL = "yotamc19@gmail.com";

interface CityOption {
  slug: string;
  hebrewName: string;
}

interface PreviewResponse {
  citySlug: string;
  hebrewName: string;
  downloadMode: string;
  counts: {
    plans_total: number;
    already_downloaded: number;
    plans_to_scrape: number;
    already_extracted: number;
    plans_to_extract: number;
  };
  cost: {
    plans_to_scrape: number;
    plans_to_extract: number;
    per_plan_scrape_usd: number;
    per_plan_extract_usd: number;
    scrape_cost_usd: number;
    extract_cost_usd: number;
    total_cost_usd: number;
    scrape_avgs_source: string;
    extract_avgs_source: string;
    used_global_fallback: boolean;
  };
}

interface JobRow {
  job_id: string;
  city_slug: string;
  phase: string;
  status: string;
  total_candidates: number | null;
  total_enqueued: number | null;
  total_done: number | null;
  total_failed: number | null;
  estimated_usd: number | null;
  cumulative_cost_usd: number | null;
  budget_cap_usd: number | null;
  error_message: string | null;
  created_at: { value: string } | string;
  updated_at: { value: string } | string;
}

function fmtUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (Math.abs(v) < 0.01) return `$${v.toFixed(4)}`;
  if (Math.abs(v) < 1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

function asString(t: { value: string } | string | undefined | null): string {
  if (!t) return "";
  return typeof t === "string" ? t : t.value;
}

export default function AdminPanel() {
  const { user } = useAuth();
  const { notify } = useNotifications();
  const isAllowedAdmin = user?.email?.toLowerCase() === ALLOWED_ADMIN_EMAIL;
  const [cities, setCities] = useState<CityOption[]>([]);
  const [citySlug, setCitySlug] = useState<string>("");
  const [downloadMode, setDownloadMode] = useState<string>("plans");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewErr, setPreviewErr] = useState<string | null>(null);

  const [scrapeConfirmText, setScrapeConfirmText] = useState("");
  const [extractConfirmText, setExtractConfirmText] = useState("");
  const [blobConfirmText, setBlobConfirmText] = useState("");
  const [budgetCap, setBudgetCap] = useState<string>("");
  const [blobBudgetCap, setBlobBudgetCap] = useState<string>("");
  const [running, setRunning] = useState(false);

  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<JobRow | null>(null);

  const headers = useMemo(() => ({ "Content-Type": "application/json" }), []);

  // Load city catalog only for the allowed admin user.
  useEffect(() => {
    if (!isAllowedAdmin) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await apiFetch("/api/admin/cities", { headers });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        if (!cancelled) setCities(j.cities ?? []);
      } catch (err) {
        if (!cancelled) console.error("[admin] load cities failed", err);
      }
    })();
    return () => { cancelled = true; };
  }, [isAllowedAdmin, headers]);

  // Poll job status
  useEffect(() => {
    if (!jobId || !isAllowedAdmin) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      try {
        const r = await apiFetch(`/api/admin/jobs/${encodeURIComponent(jobId)}`, { headers });
        if (r.ok) {
          const j = await r.json();
          if (!cancelled) setJob(j.job ?? null);
        }
      } catch (err) {
        console.error("[admin] poll failed", err);
      }
      if (!cancelled) timer = setTimeout(poll, 5000);
    };
    poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [jobId, isAllowedAdmin, headers]);

  const runPreview = useCallback(async () => {
    if (!citySlug) return;
    setPreviewing(true);
    setPreviewErr(null);
    setPreview(null);
    setScrapeConfirmText("");
    setExtractConfirmText("");
    setBlobConfirmText("");
    try {
      const r = await apiFetch("/api/admin/cities/preview", {
        method: "POST",
        headers,
        body: JSON.stringify({ citySlug, downloadMode }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error ?? `HTTP ${r.status}`);
      }
      setPreview(await r.json());
    } catch (err) {
      setPreviewErr(err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewing(false);
    }
  }, [citySlug, downloadMode, headers]);

  const runScrape = useCallback(async () => {
    if (!preview || scrapeConfirmText !== citySlug) return;
    setRunning(true);
    try {
      const r = await apiFetch("/api/admin/cities/scrape", {
        method: "POST",
        headers,
        body: JSON.stringify({
          citySlug,
          downloadMode,
          confirmedTotalUsd: preview.cost.scrape_cost_usd,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setJobId(j.jobId);
      notify("success", `Scrape job started: ${j.jobId}`);
    } catch (err) {
      notify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }, [preview, scrapeConfirmText, citySlug, downloadMode, headers, notify]);

  const runExtract = useCallback(async () => {
    if (!preview || extractConfirmText !== citySlug) return;
    setRunning(true);
    try {
      const body: Record<string, unknown> = {
        citySlug,
        confirmedTotalUsd: preview.cost.extract_cost_usd,
      };
      const cap = Number(budgetCap);
      if (Number.isFinite(cap) && cap > 0) body.budgetCapUsd = cap;
      const r = await apiFetch("/api/admin/cities/extract", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setJobId(j.jobId);
      notify("success", `Extract job started: ${j.jobId}`);
    } catch (err) {
      notify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }, [preview, extractConfirmText, citySlug, budgetCap, headers, notify]);

  const runBlobExtract = useCallback(async () => {
    if (!preview || blobConfirmText !== citySlug) return;
    setRunning(true);
    try {
      const body: Record<string, unknown> = {
        citySlug,
        confirmedTotalUsd: preview.cost.extract_cost_usd * 3,
      };
      const cap = Number(blobBudgetCap);
      if (Number.isFinite(cap) && cap > 0) body.budgetCapUsd = cap;
      const r = await apiFetch("/api/admin/cities/blob-extract", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setJobId(j.jobId);
      notify("success", `Blob extract job started: ${j.jobId}`);
    } catch (err) {
      notify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }, [preview, blobConfirmText, citySlug, blobBudgetCap, headers, notify]);

  if (!isAllowedAdmin) return null;

  return (
    <Paper
      variant="outlined"
      sx={{ p: 2.5, mb: 3, borderRadius: 2, direction: "ltr" }}
    >
      <Stack direction="row" alignItems="center" gap={1.5} sx={{ mb: 1.5 }}>
        <Typography variant="h6" fontWeight={700}>Admin · City bulk-scrape</Typography>
        <Chip label="ADMIN" size="small" color="warning" />
      </Stack>

      <Stack direction={{ xs: "column", md: "row" }} gap={1.5} alignItems="flex-end" sx={{ mb: 2 }}>
        <Select
          size="small"
          value={citySlug}
          onChange={(e) => { setCitySlug(String(e.target.value)); setPreview(null); }}
          displayEmpty
          disabled={cities.length === 0}
          sx={{ minWidth: 220 }}
        >
          <MenuItem value="" disabled>
            {cities.length > 0 ? "Select city" : "Loading cities…"}
          </MenuItem>
          {cities.map((c) => (
            <MenuItem key={c.slug} value={c.slug}>
              {c.slug} — {c.hebrewName}
            </MenuItem>
          ))}
        </Select>
        <Select
          size="small"
          value={downloadMode}
          onChange={(e) => { setDownloadMode(String(e.target.value)); setPreview(null); }}
          disabled={!citySlug}
          sx={{ minWidth: 140 }}
        >
          <MenuItem value="plans">plans</MenuItem>
          <MenuItem value="sketches">sketches</MenuItem>
          <MenuItem value="both">both</MenuItem>
        </Select>
        <Button
          variant="contained"
          onClick={runPreview}
          disabled={!citySlug || previewing}
        >
          {previewing ? "Estimating…" : "Estimate"}
        </Button>
      </Stack>

      {previewErr && (
        <Alert severity="error" sx={{ mb: 2 }}>{previewErr}</Alert>
      )}

      {preview && (
        <>
          <Divider sx={{ mb: 2 }} />
          <Box sx={{ mb: 2 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              Estimate for <code>{preview.citySlug}</code> ({preview.hebrewName})
            </Typography>
            {preview.cost.used_global_fallback && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                Estimate uses a fallback baseline (scrape: {preview.cost.scrape_avgs_source}, extract: {preview.cost.extract_avgs_source}).
                It will tighten as more plans are processed for this city.
              </Alert>
            )}
            <Stack direction="row" gap={3} flexWrap="wrap">
              <Box>
                <Typography variant="caption" color="text.secondary">Plans total</Typography>
                <Typography fontWeight={600}>{preview.counts.plans_total}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">Already downloaded</Typography>
                <Typography fontWeight={600}>{preview.counts.already_downloaded}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">To scrape</Typography>
                <Typography fontWeight={600} color="primary.main">{preview.counts.plans_to_scrape}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">Already extracted</Typography>
                <Typography fontWeight={600}>{preview.counts.already_extracted}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">To extract</Typography>
                <Typography fontWeight={600} color="primary.main">{preview.counts.plans_to_extract}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">Scrape cost</Typography>
                <Typography fontWeight={600}>{fmtUsd(preview.cost.scrape_cost_usd)}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">Extract cost</Typography>
                <Typography fontWeight={600}>{fmtUsd(preview.cost.extract_cost_usd)}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">Total</Typography>
                <Typography fontWeight={700}>{fmtUsd(preview.cost.total_cost_usd)}</Typography>
              </Box>
            </Stack>
          </Box>

          <Stack direction={{ xs: "column", md: "row" }} gap={2}>
            {/* Scrape card */}
            <Paper variant="outlined" sx={{ flex: 1, p: 2, borderRadius: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>
                Scrape to GCS (skip extraction)
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Downloads {preview.counts.plans_to_scrape} plans for ~{fmtUsd(preview.cost.scrape_cost_usd)}.
                Extraction stays gated; trigger manually below afterwards.
              </Typography>
              <TextField
                fullWidth size="small" sx={{ mt: 1.5 }}
                placeholder={`Type "${citySlug}" to confirm`}
                value={scrapeConfirmText}
                onChange={(e) => setScrapeConfirmText(e.target.value)}
              />
              <Button
                variant="contained"
                color="primary"
                fullWidth
                sx={{ mt: 1.5 }}
                disabled={running || scrapeConfirmText !== citySlug || preview.counts.plans_to_scrape === 0}
                onClick={runScrape}
              >
                Run scrape
              </Button>
            </Paper>

            {/* Extract card */}
            <Paper variant="outlined" sx={{ flex: 1, p: 2, borderRadius: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>
                Run extraction for city
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Extracts {preview.counts.plans_to_extract} downloaded plans for ~{fmtUsd(preview.cost.extract_cost_usd)}.
                Aborts cleanly when the budget cap is reached.
              </Typography>
              <TextField
                fullWidth size="small" sx={{ mt: 1.5 }}
                label="Budget cap (USD, optional)"
                value={budgetCap}
                onChange={(e) => setBudgetCap(e.target.value.replace(/[^\d.]/g, ""))}
              />
              <TextField
                fullWidth size="small" sx={{ mt: 1.5 }}
                placeholder={`Type "${citySlug}" to confirm`}
                value={extractConfirmText}
                onChange={(e) => setExtractConfirmText(e.target.value)}
              />
              <Button
                variant="contained"
                color="warning"
                fullWidth
                sx={{ mt: 1.5 }}
                disabled={running || extractConfirmText !== citySlug || preview.counts.plans_to_extract === 0}
                onClick={runExtract}
              >
                Run extraction
              </Button>
            </Paper>

            {/* Blob extract + RAG card */}
            <Paper variant="outlined" sx={{ flex: 1, p: 2, borderRadius: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>
                Run blob extract + RAG
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Deep JSON extraction + RAG import for ~{fmtUsd(preview.cost.extract_cost_usd * 3)} (est. ~3x extract cost).
                Run after compact extraction is done.
              </Typography>
              <TextField
                fullWidth size="small" sx={{ mt: 1.5 }}
                label="Budget cap (USD, optional)"
                value={blobBudgetCap}
                onChange={(e) => setBlobBudgetCap(e.target.value.replace(/[^\d.]/g, ""))}
              />
              <TextField
                fullWidth size="small" sx={{ mt: 1.5 }}
                placeholder={`Type "${citySlug}" to confirm`}
                value={blobConfirmText}
                onChange={(e) => setBlobConfirmText(e.target.value)}
              />
              <Button
                variant="contained"
                color="secondary"
                fullWidth
                sx={{ mt: 1.5 }}
                disabled={running || blobConfirmText !== citySlug}
                onClick={runBlobExtract}
              >
                Run blob extract + RAG
              </Button>
            </Paper>
          </Stack>
        </>
      )}

      {jobId && (
        <Box sx={{ mt: 3 }}>
          <Divider sx={{ mb: 2 }} />
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
            Job status — <code>{jobId}</code>
          </Typography>
          {!job ? (
            <LinearProgress />
          ) : (
            <Stack gap={1}>
              <Stack direction="row" gap={3} flexWrap="wrap">
                <Box>
                  <Typography variant="caption" color="text.secondary">Phase</Typography>
                  <Typography fontWeight={600}>{job.phase}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Status</Typography>
                  <Chip
                    size="small"
                    label={job.status}
                    color={
                      job.status === "done" ? "success"
                      : job.status === "failed" ? "error"
                      : job.status === "budget_capped" ? "warning"
                      : "default"
                    }
                  />
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Candidates</Typography>
                  <Typography fontWeight={600}>{job.total_candidates ?? "—"}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Enqueued</Typography>
                  <Typography fontWeight={600}>{job.total_enqueued ?? "—"}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Done</Typography>
                  <Typography fontWeight={600}>{job.total_done ?? "—"}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Failed</Typography>
                  <Typography fontWeight={600}>{job.total_failed ?? "—"}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Estimated</Typography>
                  <Typography fontWeight={600}>{fmtUsd(job.estimated_usd)}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Cumulative</Typography>
                  <Typography fontWeight={600}>{fmtUsd(job.cumulative_cost_usd)}</Typography>
                </Box>
                {job.budget_cap_usd != null && (
                  <Box>
                    <Typography variant="caption" color="text.secondary">Budget cap</Typography>
                    <Typography fontWeight={600}>{fmtUsd(job.budget_cap_usd)}</Typography>
                  </Box>
                )}
                <Box>
                  <Typography variant="caption" color="text.secondary">Updated</Typography>
                  <Typography fontWeight={600} sx={{ fontVariantNumeric: "tabular-nums" }}>
                    {asString(job.updated_at).slice(11, 19)}
                  </Typography>
                </Box>
              </Stack>
              {job.error_message && (
                <Alert severity={job.status === "budget_capped" ? "warning" : "error"}>
                  {job.error_message}
                </Alert>
              )}
            </Stack>
          )}
        </Box>
      )}
    </Paper>
  );
}
