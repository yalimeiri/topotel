/**
 * planMerge.js — deterministic newest-wins merge of multiple PlanInsightsData
 * snapshots into a single "current rules" object with per-field provenance.
 *
 * Input shape (per plan):
 *   {
 *     planRef:   { pl_number, pl_name, station_desc, approval_date, ... },
 *     data:      PlanInsightsData,   // { plan_summary, cells }
 *   }
 *
 * Inputs MUST be ordered newest-first (caller's responsibility — usually
 * sorted by approval_date desc).
 *
 * Merge rules (chosen via plan):
 *   - Numeric scalars: newest plan with a truthy / non-zero value wins;
 *     `0` is treated as "not stated" because the extractor emits 0 for
 *     missing values.
 *   - Boolean scalars: newest plan with `true` wins (false = "not stated").
 *   - String scalars:  newest non-empty wins.
 *   - String arrays:   union with item-level provenance (UI tags each
 *     item with its source plan). We don't *replace* old uses with new —
 *     we accumulate; rationale matches the user's "missing field fallback"
 *     description for arrays.
 *   - Cells (cells[]): keyed by cell_number; same scalar rules per cell.
 *     A cell may appear in only some plans.
 *   - Plan summary fields (pl_name, plan_purpose, …): newest unconditionally;
 *     older plan summaries are exposed via `contributingPlans` for the
 *     timeline header.
 *
 * Output:
 *   {
 *     merged:            PlanInsightsData,            // same shape as single-plan
 *     provenance:        Record<JsonPath, FieldProv>, // per-scalar source
 *     contributingPlans: PlanRef[],                   // every input plan
 *   }
 */

/* eslint-disable no-prototype-builtins */

const NUMERIC_NULLISH = (v) => v === null || v === undefined || v === 0 || Number.isNaN(v);
const STRING_NULLISH = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
const BOOL_FALSY = (v) => v !== true; // false / null / undefined are all "not stated"

function makeProvenance() {
  // Keyed by canonical path (e.g. "summary.global_rules.green_area_min_pct"
  // or "cells.42.building_rights.floors_above")
  return {};
}

function recordProv(prov, path, planRef, value) {
  prov[path] = {
    sourcePlanNumber: planRef?.pl_number ?? null,
    sourceDate:       planRef?.approval_date ?? null,
    value,
  };
}

/**
 * Pick the newest non-nullish scalar from the ordered plans for a given
 * field path. `getter(data)` extracts the candidate; `isNullish` decides
 * what counts as "not stated" for that field's type.
 */
function pickScalar(orderedPlans, getter, isNullish, prov, path, defaultVal) {
  for (const p of orderedPlans) {
    if (!p?.data) continue;
    const v = getter(p.data);
    if (!isNullish(v)) {
      recordProv(prov, path, p.planRef, v);
      return v;
    }
  }
  return defaultVal;
}

/**
 * Union of string arrays from all plans, preserving order (newest first)
 * and recording the source plan per item.
 *
 * Returns `{ values: string[], itemProvenance: Record<string, PlanRef> }`.
 * The provenance map is keyed by lowercased trimmed value so the UI can
 * look up a badge for each rendered item.
 */
function unionStringArrays(orderedPlans, getter) {
  const seen = new Map(); // value(lowercased) → first PlanRef that mentioned it
  const values = [];
  for (const p of orderedPlans) {
    if (!p?.data) continue;
    const arr = getter(p.data);
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.set(key, p.planRef ?? null);
      values.push(trimmed);
    }
  }
  const itemProvenance = {};
  for (const [k, ref] of seen.entries()) {
    itemProvenance[k] = {
      sourcePlanNumber: ref?.pl_number ?? null,
      sourceDate:       ref?.approval_date ?? null,
    };
  }
  return { values, itemProvenance };
}

function mergePlanSummary(orderedPlans, prov) {
  const out = {
    pl_number:                       '',
    pl_name:                         '',
    plan_type:                       '',
    authorizing_committee:           '',
    permits_allowed:                 false,
    municipality_name:               '',
    plan_county_name:                '',
    pl_area_dunam:                   0,
    initiator:                       '',
    lead_architect:                  '',
    plan_purpose:                    '',
    key_provisions:                  [],
    definitions: { micro_unit_max_sqm: 0, small_unit_max_sqm: 0, other: [] },
    completion_cells:                {},
    land_use_before:                 [],
    land_use_after:                  [],
    prior_plans:                     [],
    total_units:                     0,
    total_building_area_above_sqm:   0,
    total_building_area_below_sqm:   0,
    global_rules: {
      small_unit_pct: 0, micro_unit_pct: 0, shared_amenity_sqm_per_unit: 0,
      basement_zero_setback: false, colonnade_excluded_from_area: false, other: [],
    },
    footnotes:                       [],
  };

  // Newest plan provides identity fields unconditionally.
  const newest = orderedPlans[0];
  if (newest?.data?.plan_summary) {
    const s = newest.data.plan_summary;
    out.pl_number = s.pl_number ?? '';
    out.pl_name = s.pl_name ?? '';
    out.plan_type = s.plan_type ?? '';
    out.authorizing_committee = s.authorizing_committee ?? '';
    out.municipality_name = s.municipality_name ?? '';
    out.plan_county_name = s.plan_county_name ?? '';
    out.initiator = s.initiator ?? '';
    out.lead_architect = s.lead_architect ?? '';
    out.plan_purpose = s.plan_purpose ?? '';
    recordProv(prov, 'summary.identity', newest.planRef, {
      pl_number: out.pl_number,
      pl_name: out.pl_name,
    });
  }

  // Numeric scalars across plans — newest non-zero wins.
  out.pl_area_dunam = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.pl_area_dunam, NUMERIC_NULLISH, prov, 'summary.pl_area_dunam', 0,
  );
  out.total_units = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.total_units, NUMERIC_NULLISH, prov, 'summary.total_units', 0,
  );
  out.total_building_area_above_sqm = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.total_building_area_above_sqm, NUMERIC_NULLISH, prov, 'summary.total_building_area_above_sqm', 0,
  );
  out.total_building_area_below_sqm = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.total_building_area_below_sqm, NUMERIC_NULLISH, prov, 'summary.total_building_area_below_sqm', 0,
  );

  // Boolean
  out.permits_allowed = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.permits_allowed, BOOL_FALSY, prov, 'summary.permits_allowed', false,
  );

  // Definitions — newest non-zero per scalar; `other` is a unioned array of
  // {term, definition} entries deduped by term.
  out.definitions.micro_unit_max_sqm = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.definitions?.micro_unit_max_sqm, NUMERIC_NULLISH, prov, 'summary.definitions.micro_unit_max_sqm', 0,
  );
  out.definitions.small_unit_max_sqm = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.definitions?.small_unit_max_sqm, NUMERIC_NULLISH, prov, 'summary.definitions.small_unit_max_sqm', 0,
  );
  {
    const seenTerms = new Map();
    for (const p of orderedPlans) {
      const arr = p?.data?.plan_summary?.definitions?.other ?? [];
      for (const def of arr) {
        const t = (def?.term ?? '').trim();
        if (!t || seenTerms.has(t)) continue;
        seenTerms.set(t, { term: t, definition: def?.definition ?? '', _source: p.planRef?.pl_number ?? null });
      }
    }
    out.definitions.other = [...seenTerms.values()];
  }

  // Global rules — same scalar treatment.
  const gr = out.global_rules;
  gr.small_unit_pct = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.global_rules?.small_unit_pct, NUMERIC_NULLISH, prov, 'summary.global_rules.small_unit_pct', 0,
  );
  gr.micro_unit_pct = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.global_rules?.micro_unit_pct, NUMERIC_NULLISH, prov, 'summary.global_rules.micro_unit_pct', 0,
  );
  gr.shared_amenity_sqm_per_unit = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.global_rules?.shared_amenity_sqm_per_unit, NUMERIC_NULLISH, prov, 'summary.global_rules.shared_amenity_sqm_per_unit', 0,
  );
  gr.basement_zero_setback = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.global_rules?.basement_zero_setback, BOOL_FALSY, prov, 'summary.global_rules.basement_zero_setback', false,
  );
  gr.colonnade_excluded_from_area = pickScalar(
    orderedPlans, (d) => d?.plan_summary?.global_rules?.colonnade_excluded_from_area, BOOL_FALSY, prov, 'summary.global_rules.colonnade_excluded_from_area', false,
  );
  gr.other = unionStringArrays(orderedPlans, (d) => d?.plan_summary?.global_rules?.other ?? []).values;

  // Key provisions — union, newest first.
  out.key_provisions = unionStringArrays(orderedPlans, (d) => d?.plan_summary?.key_provisions ?? []).values;

  // Land use — keep "after" from newest plan (the newest legal status); keep
  // "before" from oldest plan (the original baseline). This is the only
  // sensible reading: "current state" comes from the most recent approved
  // plan, not from a union which would mix different snapshots.
  if (newest?.data?.plan_summary) {
    out.land_use_after = newest.data.plan_summary.land_use_after ?? [];
    recordProv(prov, 'summary.land_use_after', newest.planRef, out.land_use_after);
  }
  const oldest = orderedPlans[orderedPlans.length - 1];
  if (oldest?.data?.plan_summary) {
    out.land_use_before = oldest.data.plan_summary.land_use_before ?? [];
    recordProv(prov, 'summary.land_use_before', oldest.planRef, out.land_use_before);
  }

  // Prior plans — union, dedup by plan_number.
  {
    const seenPlans = new Map();
    for (const p of orderedPlans) {
      const arr = p?.data?.plan_summary?.prior_plans ?? [];
      for (const pp of arr) {
        const k = (pp?.plan_number ?? '').trim();
        if (!k || seenPlans.has(k)) continue;
        seenPlans.set(k, { ...pp, _source: p.planRef?.pl_number ?? null });
      }
    }
    out.prior_plans = [...seenPlans.values()];
  }

  // Footnotes — union dedup by `text` content (already done in PlanInsightsPanel).
  {
    const seenTexts = new Set();
    const merged = [];
    for (const p of orderedPlans) {
      const arr = p?.data?.plan_summary?.footnotes ?? [];
      for (const fn of arr) {
        const txt = (fn?.text ?? '').trim();
        if (!txt || seenTexts.has(txt)) continue;
        seenTexts.add(txt);
        merged.push({ ...fn, _source: p.planRef?.pl_number ?? null });
      }
    }
    out.footnotes = merged;
  }

  // Completion cells — newest plan's mapping wins.
  if (newest?.data?.plan_summary?.completion_cells) {
    out.completion_cells = newest.data.plan_summary.completion_cells;
  }

  return out;
}

function mergeBuildingRights(orderedPlans, getter, prov, basePath) {
  const out = {
    above_ground_sqm: 0, below_ground_sqm: 0, total_sqm: 0,
    coverage_pct: 0, num_units: 0, avg_unit_size_sqm: 0,
    floors_above: 0, floors_below: 0, balcony_sqm: 0,
  };
  const fields = [
    'above_ground_sqm', 'below_ground_sqm', 'total_sqm',
    'coverage_pct', 'num_units', 'avg_unit_size_sqm',
    'floors_above', 'floors_below', 'balcony_sqm',
  ];
  for (const f of fields) {
    out[f] = pickScalar(
      orderedPlans,
      (d) => getter(d)?.[f],
      NUMERIC_NULLISH,
      prov,
      `${basePath}.${f}`,
      0,
    );
  }
  return out;
}

function mergeConstructionRules(orderedPlans, getter, prov, basePath) {
  const out = {
    min_floors_main_street: 0, colonnade_required: false, colonnade_width_m: 0,
    active_frontage_min_pct: 0, no_above_ground_parking: false, green_area_min_pct: 0,
  };
  const numerics = [
    'min_floors_main_street', 'colonnade_width_m',
    'active_frontage_min_pct', 'green_area_min_pct',
  ];
  const booleans = ['colonnade_required', 'no_above_ground_parking'];
  for (const f of numerics) {
    out[f] = pickScalar(
      orderedPlans,
      (d) => getter(d)?.[f],
      NUMERIC_NULLISH,
      prov,
      `${basePath}.${f}`,
      0,
    );
  }
  for (const f of booleans) {
    out[f] = pickScalar(
      orderedPlans,
      (d) => getter(d)?.[f],
      BOOL_FALSY,
      prov,
      `${basePath}.${f}`,
      false,
    );
  }
  return out;
}

function mergeCells(orderedPlans, prov) {
  // Build the union of cell_numbers across all plans, preserving newest-first
  // discovery order so the UI lists newest cells at the top.
  const cellOrder = [];
  const cellMap = new Map(); // cell_number → { plansOrdered: [...] }

  for (const p of orderedPlans) {
    const cells = p?.data?.cells ?? [];
    for (const c of cells) {
      const n = c?.cell_number;
      if (n === null || n === undefined) continue;
      if (!cellMap.has(n)) {
        cellMap.set(n, { plansOrdered: [] });
        cellOrder.push(n);
      }
      cellMap.get(n).plansOrdered.push({ planRef: p.planRef, cell: c });
    }
  }

  const out = [];
  for (const n of cellOrder) {
    const entries = cellMap.get(n).plansOrdered; // already newest-first
    // Wrap each cell as an "ordered plan" so we can reuse pickScalar.
    const wrapped = entries.map((e) => ({
      planRef: e.planRef,
      data: { cell: e.cell },
    }));

    const basePath = `cells.${n}`;
    const newestCell = entries[0].cell;
    const merged = {
      cell_number:        n,
      designation:        '',
      mavat_code:         0,
      plot_size_sqm:      0,
      completion_for:     0,
      has_completion_cell: 0,
      permitted_uses:     { ground_floor: [], upper_floors: [], below_ground: [] },
      building_rights_rows: newestCell.building_rights_rows ?? [],
      building_rights:    {},
      construction_rules: {},
      unit_type:          '',
      overlays:           [],
      special_conditions: [],
      footnote_refs:      newestCell.footnote_refs ?? [],
      has_hotel:          false,
      has_commercial_front: false,
      hotel_min_sqm:      0,
    };

    merged.designation = pickScalar(
      wrapped, (d) => d?.cell?.designation, STRING_NULLISH, prov, `${basePath}.designation`, '',
    );
    merged.mavat_code = pickScalar(
      wrapped, (d) => d?.cell?.mavat_code, NUMERIC_NULLISH, prov, `${basePath}.mavat_code`, 0,
    );
    merged.plot_size_sqm = pickScalar(
      wrapped, (d) => d?.cell?.plot_size_sqm, NUMERIC_NULLISH, prov, `${basePath}.plot_size_sqm`, 0,
    );
    merged.completion_for = pickScalar(
      wrapped, (d) => d?.cell?.completion_for, NUMERIC_NULLISH, prov, `${basePath}.completion_for`, 0,
    );
    merged.has_completion_cell = pickScalar(
      wrapped, (d) => d?.cell?.has_completion_cell, NUMERIC_NULLISH, prov, `${basePath}.has_completion_cell`, 0,
    );
    merged.unit_type = pickScalar(
      wrapped, (d) => d?.cell?.unit_type, STRING_NULLISH, prov, `${basePath}.unit_type`, '',
    );
    merged.has_hotel = pickScalar(
      wrapped, (d) => d?.cell?.has_hotel, BOOL_FALSY, prov, `${basePath}.has_hotel`, false,
    );
    merged.has_commercial_front = pickScalar(
      wrapped, (d) => d?.cell?.has_commercial_front, BOOL_FALSY, prov, `${basePath}.has_commercial_front`, false,
    );
    merged.hotel_min_sqm = pickScalar(
      wrapped, (d) => d?.cell?.hotel_min_sqm, NUMERIC_NULLISH, prov, `${basePath}.hotel_min_sqm`, 0,
    );

    merged.permitted_uses.ground_floor = unionStringArrays(
      wrapped, (d) => d?.cell?.permitted_uses?.ground_floor ?? [],
    ).values;
    merged.permitted_uses.upper_floors = unionStringArrays(
      wrapped, (d) => d?.cell?.permitted_uses?.upper_floors ?? [],
    ).values;
    merged.permitted_uses.below_ground = unionStringArrays(
      wrapped, (d) => d?.cell?.permitted_uses?.below_ground ?? [],
    ).values;
    merged.overlays = unionStringArrays(
      wrapped, (d) => d?.cell?.overlays ?? [],
    ).values;
    merged.special_conditions = unionStringArrays(
      wrapped, (d) => d?.cell?.special_conditions ?? [],
    ).values;

    merged.building_rights = mergeBuildingRights(
      wrapped, (d) => d?.cell?.building_rights, prov, `${basePath}.building_rights`,
    );
    merged.construction_rules = mergeConstructionRules(
      wrapped, (d) => d?.cell?.construction_rules, prov, `${basePath}.construction_rules`,
    );

    out.push(merged);
  }

  return out.sort((a, b) => a.cell_number - b.cell_number);
}

/**
 * Public entry point. `orderedPlans` MUST be newest-first.
 *
 * @param {Array<{planRef:object, data:object|null}>} orderedPlans
 * @returns {{ merged:object, provenance:object, contributingPlans:object[] }}
 */
export function mergePlanInsights(orderedPlans) {
  if (!Array.isArray(orderedPlans) || orderedPlans.length === 0) {
    return {
      merged: { plan_summary: null, cells: [] },
      provenance: {},
      contributingPlans: [],
    };
  }

  // Drop entries with no extracted data; they still contribute to
  // contributingPlans for the timeline but cannot supply field values.
  const withData = orderedPlans.filter((p) => p?.data);
  const provenance = makeProvenance();

  const plan_summary = withData.length > 0
    ? mergePlanSummary(withData, provenance)
    : null;
  const cells = withData.length > 0
    ? mergeCells(withData, provenance)
    : [];

  return {
    merged: { plan_summary, cells },
    provenance,
    contributingPlans: orderedPlans.map((p) => ({
      ...p.planRef,
      has_insights: Boolean(p?.data),
    })),
  };
}
