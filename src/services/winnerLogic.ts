import type { PlanRef } from "../types/AggregatedInsights";
import type { CellProfile } from "../types/PlanInsights";
import type { MiniCellSource, WinnerResult, WinnerReason } from "../types/Compare";

const CANCEL_KEYWORDS = ["מבטלת", "ביטול", "מבוטלת", "cancels", "cancel"];
const REPLACE_KEYWORDS = ["מחליפה", "במקום", "חלף", "replaces", "replace"];
const AMEND_KEYWORDS = ["משנה", "תיקון", "שינוי", "amends", "amend", "amendment"];

function classifyRelation(relationType: string): WinnerReason | null {
  const lower = relationType.toLowerCase();
  if (CANCEL_KEYWORDS.some((k) => lower.includes(k))) return "cancels";
  if (REPLACE_KEYWORDS.some((k) => lower.includes(k))) return "replaces";
  if (AMEND_KEYWORDS.some((k) => lower.includes(k))) return "amends";
  return null;
}

interface PlanPriority {
  planNumber: string;
  approvalDate: string | null;
  /** relation_type-based override reason against other plans. */
  overrides: Map<string, WinnerReason>;
}

function buildPriorities(plans: PlanRef[], insights: Map<string, { prior_plans?: { plan_number: string; relation_type: string }[] }>): PlanPriority[] {
  return plans.map((p) => {
    const overrides = new Map<string, WinnerReason>();
    const data = insights.get(p.pl_number);
    if (data?.prior_plans) {
      for (const prior of data.prior_plans) {
        const reason = classifyRelation(prior.relation_type);
        if (reason) {
          overrides.set(prior.plan_number, reason);
        }
      }
    }
    return {
      planNumber: p.pl_number,
      approvalDate: p.approval_date,
      overrides,
    };
  });
}

function getWinner(
  priorities: PlanPriority[],
  sourcePlans: string[],
): { winnerPlan: string; reason: WinnerReason } {
  // Check for statutory overrides (cancels/replaces/amends)
  for (const p of priorities) {
    if (!sourcePlans.includes(p.planNumber)) continue;
    const otherPlans = sourcePlans.filter((pn) => pn !== p.planNumber);
    const overridesAll = otherPlans.every((other) => p.overrides.has(other));
    if (overridesAll && otherPlans.length > 0) {
      const reasons = otherPlans.map((o) => p.overrides.get(o)!);
      const strongestReason = reasons.includes("cancels") ? "cancels"
        : reasons.includes("replaces") ? "replaces"
        : "amends";
      return { winnerPlan: p.planNumber, reason: strongestReason };
    }
  }

  // Check individual overrides (if plan A overrides plan B but not all)
  for (const p of priorities) {
    if (!sourcePlans.includes(p.planNumber)) continue;
    for (const other of sourcePlans) {
      if (other === p.planNumber) continue;
      if (p.overrides.has(other)) {
        return { winnerPlan: p.planNumber, reason: p.overrides.get(other)! };
      }
    }
  }

  // Fallback: newest approval date wins
  const withDates = sourcePlans
    .map((pn) => {
      const pr = priorities.find((p) => p.planNumber === pn);
      return { planNumber: pn, date: pr?.approvalDate ? Date.parse(pr.approvalDate) : 0 };
    })
    .filter((d) => d.date > 0)
    .sort((a, b) => b.date - a.date);

  if (withDates.length > 0) {
    return { winnerPlan: withDates[0].planNumber, reason: "newer" };
  }

  return { winnerPlan: sourcePlans[0], reason: "undefined" };
}

interface SubjectDef {
  key: string;
  label: string;
  extract: (cell: CellProfile) => unknown;
  isEmpty: (val: unknown) => boolean;
}

const SUBJECTS: SubjectDef[] = [
  {
    key: "designation",
    label: "compare.subject.designation",
    extract: (c) => c.designation,
    isEmpty: (v) => !v || v === "",
  },
  {
    key: "building_rights",
    label: "compare.subject.building_rights",
    extract: (c) => ({
      above_ground_sqm: c.building_rights.above_ground_sqm,
      below_ground_sqm: c.building_rights.below_ground_sqm,
      coverage_pct: c.building_rights.coverage_pct,
      num_units: c.building_rights.num_units,
      floors_above: c.building_rights.floors_above,
      floors_below: c.building_rights.floors_below,
    }),
    isEmpty: (v) => {
      const obj = v as Record<string, number>;
      return Object.values(obj).every((n) => !n);
    },
  },
  {
    key: "construction_rules",
    label: "compare.subject.construction_rules",
    extract: (c) => c.construction_rules,
    isEmpty: (v) => {
      const obj = v as Record<string, unknown>;
      return Object.values(obj).every((n) => !n || n === false || n === 0);
    },
  },
  {
    key: "permitted_uses",
    label: "compare.subject.permitted_uses",
    extract: (c) => c.permitted_uses,
    isEmpty: (v) => {
      const obj = v as { ground_floor: string[]; upper_floors: string[]; below_ground: string[] };
      return (obj.ground_floor?.length ?? 0) === 0
        && (obj.upper_floors?.length ?? 0) === 0
        && (obj.below_ground?.length ?? 0) === 0;
    },
  },
  {
    key: "special_conditions",
    label: "compare.subject.special_conditions",
    extract: (c) => [...(c.special_conditions ?? []), ...(c.overlays ?? [])],
    isEmpty: (v) => (v as string[]).length === 0,
  },
  {
    key: "hotel",
    label: "compare.subject.hotel",
    extract: (c) => ({
      has_hotel: c.has_hotel,
      hotel_min_sqm: c.hotel_min_sqm,
      has_commercial_front: c.has_commercial_front,
    }),
    isEmpty: (v) => {
      const obj = v as { has_hotel: boolean; hotel_min_sqm: number; has_commercial_front: boolean };
      return !obj.has_hotel && !obj.has_commercial_front && !obj.hotel_min_sqm;
    },
  },
];

/**
 * For a mini-cell with 2+ source plans/cells, determine per-subject winners.
 */
export function determineWinners(
  sources: MiniCellSource[],
  plans: PlanRef[],
): WinnerResult[] {
  if (sources.length < 2) return [];

  const sourcePlans = sources.map((s) => s.planNumber);
  const uniquePlans = [...new Set(sourcePlans)];
  if (uniquePlans.length < 2) return [];

  const insightsMap = new Map<string, { prior_plans?: { plan_number: string; relation_type: string }[] }>();
  for (const s of sources) {
    if (s.cellProfile && !insightsMap.has(s.planNumber)) {
      insightsMap.set(s.planNumber, {});
    }
  }

  const priorities = buildPriorities(
    plans.filter((p) => uniquePlans.includes(p.pl_number)),
    insightsMap,
  );

  const results: WinnerResult[] = [];

  for (const subject of SUBJECTS) {
    const entries: { plan: string; value: unknown; empty: boolean }[] = [];

    for (const s of sources) {
      if (!s.cellProfile) {
        entries.push({ plan: s.planNumber, value: null, empty: true });
        continue;
      }
      const val = subject.extract(s.cellProfile);
      entries.push({ plan: s.planNumber, value: val, empty: subject.isEmpty(val) });
    }

    const nonEmpty = entries.filter((e) => !e.empty);
    if (nonEmpty.length === 0) continue;

    if (nonEmpty.length === 1) {
      results.push({
        subject: subject.key,
        subjectLabel: subject.label,
        winnerPlan: nonEmpty[0].plan,
        winnerValue: nonEmpty[0].value,
        otherEntries: entries.filter((e) => e.plan !== nonEmpty[0].plan).map((e) => ({ plan: e.plan, value: e.value })),
        reason: "only_source",
      });
      continue;
    }

    const { winnerPlan, reason } = getWinner(priorities, uniquePlans);
    const winnerEntry = entries.find((e) => e.plan === winnerPlan);

    results.push({
      subject: subject.key,
      subjectLabel: subject.label,
      winnerPlan,
      winnerValue: winnerEntry?.value ?? nonEmpty[0].value,
      otherEntries: entries.filter((e) => e.plan !== winnerPlan).map((e) => ({ plan: e.plan, value: e.value })),
      reason,
    });
  }

  return results;
}

/**
 * Enhanced version that also accepts plan-level prior_plans data
 * for more accurate statutory relationship detection.
 */
export function determineWinnersWithPriorPlans(
  sources: MiniCellSource[],
  plans: PlanRef[],
  planPriorPlans: Record<string, { plan_number: string; relation_type: string }[]>,
): WinnerResult[] {
  if (sources.length < 2) return [];

  const sourcePlans = sources.map((s) => s.planNumber);
  const uniquePlans = [...new Set(sourcePlans)];
  if (uniquePlans.length < 2) return [];

  const insightsMap = new Map<string, { prior_plans?: { plan_number: string; relation_type: string }[] }>();
  for (const pn of uniquePlans) {
    insightsMap.set(pn, { prior_plans: planPriorPlans[pn] ?? [] });
  }

  const priorities = buildPriorities(
    plans.filter((p) => uniquePlans.includes(p.pl_number)),
    insightsMap,
  );

  const results: WinnerResult[] = [];

  for (const subject of SUBJECTS) {
    const entries: { plan: string; value: unknown; empty: boolean }[] = [];

    for (const s of sources) {
      if (!s.cellProfile) {
        entries.push({ plan: s.planNumber, value: null, empty: true });
        continue;
      }
      const val = subject.extract(s.cellProfile);
      entries.push({ plan: s.planNumber, value: val, empty: subject.isEmpty(val) });
    }

    const nonEmpty = entries.filter((e) => !e.empty);
    if (nonEmpty.length === 0) continue;

    if (nonEmpty.length === 1) {
      results.push({
        subject: subject.key,
        subjectLabel: subject.label,
        winnerPlan: nonEmpty[0].plan,
        winnerValue: nonEmpty[0].value,
        otherEntries: entries.filter((e) => e.plan !== nonEmpty[0].plan).map((e) => ({ plan: e.plan, value: e.value })),
        reason: "only_source",
      });
      continue;
    }

    const { winnerPlan, reason } = getWinner(priorities, uniquePlans);
    const winnerEntry = entries.find((e) => e.plan === winnerPlan);

    results.push({
      subject: subject.key,
      subjectLabel: subject.label,
      winnerPlan,
      winnerValue: winnerEntry?.value ?? nonEmpty[0].value,
      otherEntries: entries.filter((e) => e.plan !== winnerPlan).map((e) => ({ plan: e.plan, value: e.value })),
      reason,
    });
  }

  return results;
}
