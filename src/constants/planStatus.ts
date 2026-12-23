// Canonical iplan/Xplan `station_desc` values that we expose as filter chips.
// Each maps to a styling bucket used by PlanMap's `boundaries-line` layer.
//
// These are the stable values returned by ags.iplan.gov.il for plan-boundary
// features. We omit a "no station_desc" bucket because the iplan API always
// fills this field for plans coming through `/api/get-plans-in-bounds`.

export type PlanStatusBucket = 'approved' | 'deposited' | 'inReview';

export interface PlanStatusOption {
  /** `station_desc` value sent verbatim to the backend whitelist. */
  value: string;
  /** Bucket used for styling and the legend. */
  bucket: PlanStatusBucket;
  /** i18n key for the human label. */
  i18nKey: string;
}

export const PLAN_STATUS_OPTIONS: PlanStatusOption[] = [
  { value: 'אישור',                bucket: 'approved', i18nKey: 'status.approved' },
  { value: 'הפקדה להתנגדויות',     bucket: 'deposited', i18nKey: 'status.depositedObjections' },
  { value: 'החלטה להפקיד',         bucket: 'deposited', i18nKey: 'status.decisionToDeposit' },
  { value: 'בבדיקה תכנונית',       bucket: 'inReview', i18nKey: 'status.planningReview' },
  { value: 'החלטה בתכנית',         bucket: 'inReview', i18nKey: 'status.decisionInPlan' },
];

export interface PlanStatusVisual {
  strokeColor: string;
  strokeOpacity: number;
  dashArray: readonly number[];
  legendDescriptionKey: string;
  legendGroupKey: string;
}

export const PLAN_STATUS_BUCKET_ORDER: readonly PlanStatusBucket[] = [
  'approved',
  'deposited',
  'inReview',
] as const;

export const PLAN_STATUS_BUCKET_VISUALS: Record<PlanStatusBucket, PlanStatusVisual> = {
  approved: {
    strokeColor: '#16a34a',
    strokeOpacity: 0.85,
    dashArray: [1, 0],
    legendDescriptionKey: 'map.legend.boundaryDescription.approved',
    legendGroupKey: 'map.legend.boundaryGroup.approved',
  },
  deposited: {
    strokeColor: '#d97706',
    strokeOpacity: 0.8,
    dashArray: [2, 1.5],
    legendDescriptionKey: 'map.legend.boundaryDescription.deposited',
    legendGroupKey: 'map.legend.boundaryGroup.deposited',
  },
  inReview: {
    strokeColor: '#6b7280',
    strokeOpacity: 0.55,
    dashArray: [0.4, 1.5],
    legendDescriptionKey: 'map.legend.boundaryDescription.inReview',
    legendGroupKey: 'map.legend.boundaryGroup.inReview',
  },
};

export const DEFAULT_PLAN_STATUS_VISUAL: PlanStatusVisual = {
  strokeColor: '#9CA3AF',
  strokeOpacity: 0.85,
  dashArray: [1, 0],
  legendDescriptionKey: 'map.legend.boundaryDescription.default',
  legendGroupKey: 'map.legend.boundaryGroup.other',
};

const PLAN_STATUS_BY_VALUE: Readonly<Record<string, PlanStatusOption>> = Object.freeze(
  Object.fromEntries(PLAN_STATUS_OPTIONS.map((opt) => [opt.value, opt])),
);

export function getPlanStatusVisual(status: string | null | undefined): PlanStatusVisual {
  if (!status) return DEFAULT_PLAN_STATUS_VISUAL;
  const bucket = PLAN_STATUS_BY_VALUE[status]?.bucket;
  return bucket ? PLAN_STATUS_BUCKET_VISUALS[bucket] : DEFAULT_PLAN_STATUS_VISUAL;
}

/** Default selection: show every recognised status, mirroring legacy where=1=1. */
export const DEFAULT_PLAN_STATUSES: string[] = PLAN_STATUS_OPTIONS.map((o) => o.value);
