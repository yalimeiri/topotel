/**
 * lotRangeExpander.ts — Shared lot-ID range expansion utility.
 *
 * Handles:
 *   "1101-1180"      → 80 lot IDs
 *   "205"            → 1 lot ID
 *   "305, 306"       → 2 lot IDs
 *   "204-202"        → 3 lot IDs (RTL-safe via Math.min/max)
 *   "100-111, 322"   → 12 + 1 lot IDs (multi-segment)
 *   "101A, 101B, 102" → 3 lot IDs (alphanumeric IDs stored verbatim)
 *   en-dash (–) and em-dash (—) variants also handled.
 *
 * Recovery (RTL / Gemini gluing):
 *   "111106"  → 106..111 when it was "106 — 111" read without a hyphen
 *   "12011278"/"12781201" → 1201..1278 split 4|4 — only when span is sane
 */

const MIN_PLATE_ID       = 1;
const MAX_PLATE_ID       = 999_999;
const MAX_RANGE_SPAN     = 5_001;       // IDs in expanded range inclusive
const MAX_GLUE_TOTAL_LEN = 14;           // defensive cap
const RECOVER_LOG_PREFIX = '[expandLots]';

function isLikelyGlueTwoIds(segment: string): boolean {
  // Pure digits string, long enough that two plausible cell IDs might have been pasted
  return /^\d{6,}$/.test(segment) && segment.length <= MAX_GLUE_TOTAL_LEN;
}

/** When Gemini emits "111106" instead of "106-111", pick a split → range. Best-effort only. */
function recoverConcatenatedNumericRange(segment: string): string[] | null {
  if (!isLikelyGlueTwoIds(segment)) return null;

  let best: { start: number; end: number; score: number } | null = null;

  // Try every split — prefer narrowest span, then balanced split width
  for (let split = 2; split <= segment.length - 2; split++) {
    const left  = segment.slice(0, split);
    const right = segment.slice(split);
    if (left.length > 1 && left.startsWith('0')) continue;
    if (right.length > 1 && right.startsWith('0')) continue;

    const a = Number.parseInt(left, 10);
    const b = Number.parseInt(right, 10);
    if (
      Number.isNaN(a) ||
      Number.isNaN(b) ||
      a < MIN_PLATE_ID ||
      b < MIN_PLATE_ID ||
      a > MAX_PLATE_ID ||
      b > MAX_PLATE_ID
    ) continue;

    const start = Math.min(a, b);
    const end   = Math.max(a, b);
    const span  = end - start + 1;

    if (span > MAX_RANGE_SPAN || span < 2 || a === b) continue;

    const symmetry = Math.abs(split - segment.length / 2);
    const score    = span * 1_000_000 + symmetry; // minimise span first

    if (!best || score < best.score) {
      best = { start, end, score };
    }
  }

  if (!best) return null;

  const span = best.end - best.start + 1;

  console.warn(
    `${RECOVER_LOG_PREFIX} Recovered glued range "${segment}" → ${best.start}..${best.end} (${span} cells)`,
  );
  const ids: string[] = [];
  for (let i = best.start; i <= best.end; i++) ids.push(String(i));
  return ids;
}

export function expandRawLotKey(rawKey: string): string[] {
  const result: string[] = [];

  const segments = rawKey.split(',').map((s) => s.trim()).filter(Boolean);

  for (const segment of segments) {
    const dashMatch = segment.match(/^(\d+)\s*[-\u2013\u2014]\s*(\d+)$/);
    if (dashMatch) {
      const a = parseInt(dashMatch[1], 10);
      const b = parseInt(dashMatch[2], 10);
      if (isNaN(a) || isNaN(b)) {
        console.warn(`[expandLots] Non-numeric range: "${segment}" — skipping`);
        continue;
      }
      const start = Math.min(a, b); // RTL-safe: "321-301" → start=301
      const end   = Math.max(a, b);
      if (a > b) {
        console.warn(`[expandLots] RTL-flipped range "${segment}" → expanding ${start}..${end}`);
      }
      for (let i = start; i <= end; i++) result.push(String(i));
      continue;
    }

    const recovered = recoverConcatenatedNumericRange(segment);
    if (recovered?.length) {
      result.push(...recovered);
      continue;
    }

    // Single ID — numeric ("101") or alphanumeric ("101A", "101B").
    // Store as-is if it starts with a digit.
    // ⚠️ Do NOT use parseInt here — it silently drops letter suffixes:
    //   parseInt("101A", 10) === 101  → would lose the "A" and cause collisions.
    if (/^\d/.test(segment)) {
      result.push(segment);
    } else {
      console.warn(`[expandLots] Unrecognised segment: "${segment}" — skipping`);
    }
  }

  return result;
}
