import intersect from "@turf/intersect";
import difference from "@turf/difference";
import area from "@turf/area";
import { featureCollection, polygon, multiPolygon } from "@turf/helpers";
import type { Feature, Polygon, MultiPolygon } from "geojson";
import type { PlanRef } from "../types/AggregatedInsights";
import type { PlanInsightsData, CellProfile } from "../types/PlanInsights";
import type { MiniCell, MiniCellSource, SelectedCell } from "../types/Compare";

interface TaggedPolygon {
  planNumber: string;
  cellNumber: number;
  geometry: Polygon | MultiPolygon;
  cellProfile: CellProfile | null;
}

function toFeature(geom: Polygon | MultiPolygon): Feature<Polygon | MultiPolygon> {
  if (geom.type === "Polygon") return polygon(geom.coordinates) as Feature<Polygon | MultiPolygon>;
  return multiPolygon(geom.coordinates) as Feature<Polygon | MultiPolygon>;
}

function tryIntersect(
  a: Feature<Polygon | MultiPolygon>,
  b: Feature<Polygon | MultiPolygon>,
): Feature<Polygon | MultiPolygon> | null {
  try {
    const result = intersect(featureCollection([a, b]));
    if (!result || !result.geometry) return null;
    if (result.geometry.type !== "Polygon" && result.geometry.type !== "MultiPolygon") return null;
    return result as Feature<Polygon | MultiPolygon>;
  } catch {
    return null;
  }
}

function tryDifference(
  a: Feature<Polygon | MultiPolygon>,
  b: Feature<Polygon | MultiPolygon>,
): Feature<Polygon | MultiPolygon> | null {
  try {
    const result = difference(featureCollection([a, b]));
    if (!result || !result.geometry) return null;
    if (result.geometry.type !== "Polygon" && result.geometry.type !== "MultiPolygon") return null;
    return result as Feature<Polygon | MultiPolygon>;
  } catch {
    return null;
  }
}

/**
 * Compute mini-cells from the polygon overlay of selected cells across plans.
 *
 * For 2 plans: each combination of cells produces intersection + remainder polygons.
 * For 3+ plans: iteratively overlay, producing mini-cells for each unique combination.
 */
export function computeMiniCells(
  plans: PlanRef[],
  cellSelections: Record<string, SelectedCell[]>,
  insightsMap: Record<string, PlanInsightsData>,
): MiniCell[] {
  const tagged: TaggedPolygon[] = [];

  for (const plan of plans) {
    const pn = plan.pl_number;
    const cells = cellSelections[pn] ?? [];
    const insights = insightsMap[pn];

    for (const cell of cells) {
      const profile = insights?.cells?.find((c) => c.cell_number === cell.cellNumber) ?? null;
      tagged.push({
        planNumber: pn,
        cellNumber: cell.cellNumber,
        geometry: cell.geometry,
        cellProfile: profile,
      });
    }
  }

  if (tagged.length === 0) return [];

  const planNumbers = [...new Set(tagged.map((t) => t.planNumber))];

  if (planNumbers.length === 1) {
    return tagged.map((t, i) => ({
      id: `mc-${i}`,
      geometry: t.geometry,
      sources: [{ planNumber: t.planNumber, cellNumber: t.cellNumber, cellProfile: t.cellProfile }],
      winners: [],
      areaSqm: safeArea(t.geometry),
    }));
  }

  const cellsByPlan = new Map<string, TaggedPolygon[]>();
  for (const t of tagged) {
    const existing = cellsByPlan.get(t.planNumber) ?? [];
    existing.push(t);
    cellsByPlan.set(t.planNumber, existing);
  }

  // For simplicity and robustness, handle the common 2-plan case directly,
  // then generalize via iterative overlay for 3+ plans.
  if (planNumbers.length === 2) {
    return computeTwoPlans(
      cellsByPlan.get(planNumbers[0])!,
      cellsByPlan.get(planNumbers[1])!,
    );
  }

  return computeMultiPlans(planNumbers, cellsByPlan);
}

function computeTwoPlans(planACells: TaggedPolygon[], planBCells: TaggedPolygon[]): MiniCell[] {
  const result: MiniCell[] = [];
  let idCounter = 0;

  // Track remainders for Plan A cells after subtracting all B intersections
  const planARemainders = new Map<number, Feature<Polygon | MultiPolygon>>();
  for (const a of planACells) {
    planARemainders.set(a.cellNumber, toFeature(a.geometry));
  }

  // Track remainders for Plan B cells after subtracting all A intersections
  const planBRemainders = new Map<number, Feature<Polygon | MultiPolygon>>();
  for (const b of planBCells) {
    planBRemainders.set(b.cellNumber, toFeature(b.geometry));
  }

  for (const a of planACells) {
    const aFeat = toFeature(a.geometry);

    for (const b of planBCells) {
      const bFeat = toFeature(b.geometry);
      const inter = tryIntersect(aFeat, bFeat);

      if (inter && area(inter) > 1) {
        result.push({
          id: `mc-${idCounter++}`,
          geometry: inter.geometry as Polygon | MultiPolygon,
          sources: [
            { planNumber: a.planNumber, cellNumber: a.cellNumber, cellProfile: a.cellProfile },
            { planNumber: b.planNumber, cellNumber: b.cellNumber, cellProfile: b.cellProfile },
          ],
          winners: [],
          areaSqm: area(inter),
        });

        // Subtract intersection from remainders
        const aRem = planARemainders.get(a.cellNumber);
        if (aRem) {
          const newRem = tryDifference(aRem, inter);
          if (newRem && area(newRem) > 1) {
            planARemainders.set(a.cellNumber, newRem);
          } else {
            planARemainders.delete(a.cellNumber);
          }
        }

        const bRem = planBRemainders.get(b.cellNumber);
        if (bRem) {
          const newRem = tryDifference(bRem, inter);
          if (newRem && area(newRem) > 1) {
            planBRemainders.set(b.cellNumber, newRem);
          } else {
            planBRemainders.delete(b.cellNumber);
          }
        }
      }
    }
  }

  // Add remainders as single-source mini-cells
  for (const a of planACells) {
    const rem = planARemainders.get(a.cellNumber);
    if (rem && area(rem) > 1) {
      result.push({
        id: `mc-${idCounter++}`,
        geometry: rem.geometry as Polygon | MultiPolygon,
        sources: [{ planNumber: a.planNumber, cellNumber: a.cellNumber, cellProfile: a.cellProfile }],
        winners: [],
        areaSqm: area(rem),
      });
    }
  }

  for (const b of planBCells) {
    const rem = planBRemainders.get(b.cellNumber);
    if (rem && area(rem) > 1) {
      result.push({
        id: `mc-${idCounter++}`,
        geometry: rem.geometry as Polygon | MultiPolygon,
        sources: [{ planNumber: b.planNumber, cellNumber: b.cellNumber, cellProfile: b.cellProfile }],
        winners: [],
        areaSqm: area(rem),
      });
    }
  }

  return result;
}

function computeMultiPlans(
  planNumbers: string[],
  cellsByPlan: Map<string, TaggedPolygon[]>,
): MiniCell[] {
  // Start with the first plan's cells as initial fragments
  let fragments: { geometry: Feature<Polygon | MultiPolygon>; sources: MiniCellSource[] }[] = [];
  const firstPlan = cellsByPlan.get(planNumbers[0])!;

  for (const cell of firstPlan) {
    fragments.push({
      geometry: toFeature(cell.geometry),
      sources: [{ planNumber: cell.planNumber, cellNumber: cell.cellNumber, cellProfile: cell.cellProfile }],
    });
  }

  // Iteratively overlay each subsequent plan
  for (let pi = 1; pi < planNumbers.length; pi++) {
    const nextCells = cellsByPlan.get(planNumbers[pi])!;
    const newFragments: typeof fragments = [];

    // Track remainders from the new plan's cells
    const newCellRemainders = new Map<number, Feature<Polygon | MultiPolygon>>();
    for (const c of nextCells) {
      newCellRemainders.set(c.cellNumber, toFeature(c.geometry));
    }

    for (const frag of fragments) {
      let remainder = frag.geometry;

      for (const cell of nextCells) {
        const cellFeat = toFeature(cell.geometry);
        const inter = tryIntersect(remainder, cellFeat);

        if (inter && area(inter) > 1) {
          newFragments.push({
            geometry: inter,
            sources: [
              ...frag.sources,
              { planNumber: cell.planNumber, cellNumber: cell.cellNumber, cellProfile: cell.cellProfile },
            ],
          });

          const newRem = tryDifference(remainder, inter);
          if (newRem && area(newRem) > 1) {
            remainder = newRem;
          } else {
            remainder = null as any;
            break;
          }

          const cellRem = newCellRemainders.get(cell.cellNumber);
          if (cellRem) {
            const updatedRem = tryDifference(cellRem, inter);
            if (updatedRem && area(updatedRem) > 1) {
              newCellRemainders.set(cell.cellNumber, updatedRem);
            } else {
              newCellRemainders.delete(cell.cellNumber);
            }
          }
        }
      }

      if (remainder && area(remainder) > 1) {
        newFragments.push({ geometry: remainder, sources: frag.sources });
      }
    }

    // Add uncovered parts of the new plan as single-source fragments
    for (const cell of nextCells) {
      const rem = newCellRemainders.get(cell.cellNumber);
      if (rem && area(rem) > 1) {
        newFragments.push({
          geometry: rem,
          sources: [{ planNumber: cell.planNumber, cellNumber: cell.cellNumber, cellProfile: cell.cellProfile }],
        });
      }
    }

    fragments = newFragments;
  }

  return fragments.map((f, i) => ({
    id: `mc-${i}`,
    geometry: f.geometry.geometry as Polygon | MultiPolygon,
    sources: f.sources,
    winners: [],
    areaSqm: area(f.geometry),
  }));
}

function safeArea(geom: Polygon | MultiPolygon): number {
  try {
    return area(toFeature(geom));
  } catch {
    return 0;
  }
}
