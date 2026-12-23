/**
 * Vertex `responseSchema` definitions for Gemini structured JSON output.
 * Mirrors `extraction-output-schema.ts` / PlanSummary + CellProfile.
 *
 * `completion_cells` is modeled as an array of { key, parent_cell_number } because
 * Vertex Schema has no `additionalProperties`; BlobJsonExtractor normalizes to Record.
 */

import type { ResponseSchema } from '@google-cloud/vertexai';
import { SchemaType } from '@google-cloud/vertexai';

const landUseEntrySchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    designation: { type: SchemaType.STRING },
    mavat_code: { type: SchemaType.NUMBER },
    pct: { type: SchemaType.NUMBER },
    area_sqm: { type: SchemaType.NUMBER },
  },
  required: ['designation', 'mavat_code', 'pct', 'area_sqm'],
};

const priorPlanSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    plan_number: { type: SchemaType.STRING },
    relation_type: { type: SchemaType.STRING },
    date: { type: SchemaType.STRING },
  },
  required: ['plan_number', 'relation_type', 'date'],
};

const planFootnoteSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    num: { type: SchemaType.NUMBER },
    text: { type: SchemaType.STRING },
  },
  required: ['num', 'text'],
};

const definitionOtherSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    term: { type: SchemaType.STRING },
    definition: { type: SchemaType.STRING },
  },
  required: ['term', 'definition'],
};

const completionCellEntrySchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    key: { type: SchemaType.STRING, description: 'Completion cell id as string, e.g. "102"' },
    parent_cell_number: { type: SchemaType.NUMBER, description: 'Parent cell number, e.g. 101' },
  },
  required: ['key', 'parent_cell_number'],
};

const cellDesignationEntrySchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    cell_number: { type: SchemaType.NUMBER },
    designation: { type: SchemaType.STRING },
  },
  required: ['cell_number', 'designation'],
};

export const planSummaryResponseSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    pl_number: { type: SchemaType.STRING },
    pl_name: { type: SchemaType.STRING },
    plan_type: { type: SchemaType.STRING },
    authorizing_committee: { type: SchemaType.STRING },
    permits_allowed: { type: SchemaType.BOOLEAN },
    municipality_name: { type: SchemaType.STRING },
    plan_county_name: { type: SchemaType.STRING },
    pl_area_dunam: { type: SchemaType.NUMBER },
    initiator: { type: SchemaType.STRING },
    lead_architect: { type: SchemaType.STRING },
    plan_purpose: { type: SchemaType.STRING },
    key_provisions: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    definitions: {
      type: SchemaType.OBJECT,
      properties: {
        micro_unit_max_sqm: { type: SchemaType.NUMBER },
        small_unit_max_sqm: { type: SchemaType.NUMBER },
        other: { type: SchemaType.ARRAY, items: definitionOtherSchema },
      },
      required: ['micro_unit_max_sqm', 'small_unit_max_sqm', 'other'],
    },
    completion_cells: {
      type: SchemaType.ARRAY,
      items: completionCellEntrySchema,
      description:
        'Completion cell → parent cell mapping; use empty array if none.',
    },
    land_use_before: { type: SchemaType.ARRAY, items: landUseEntrySchema },
    land_use_after: { type: SchemaType.ARRAY, items: landUseEntrySchema },
    prior_plans: { type: SchemaType.ARRAY, items: priorPlanSchema },
    total_units: { type: SchemaType.NUMBER },
    total_building_area_above_sqm: { type: SchemaType.NUMBER },
    total_building_area_below_sqm: { type: SchemaType.NUMBER },
    global_rules: {
      type: SchemaType.OBJECT,
      properties: {
        small_unit_pct: { type: SchemaType.NUMBER },
        micro_unit_pct: { type: SchemaType.NUMBER },
        shared_amenity_sqm_per_unit: { type: SchemaType.NUMBER },
        basement_zero_setback: { type: SchemaType.BOOLEAN },
        colonnade_excluded_from_area: { type: SchemaType.BOOLEAN },
        other: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
      },
      required: [
        'small_unit_pct',
        'micro_unit_pct',
        'shared_amenity_sqm_per_unit',
        'basement_zero_setback',
        'colonnade_excluded_from_area',
        'other',
      ],
    },
    footnotes: { type: SchemaType.ARRAY, items: planFootnoteSchema },
    cell_designation_map: {
      type: SchemaType.ARRAY,
      items: cellDesignationEntrySchema,
      description: 'Every cell number from Table 3.1 paired with its designation. Expand all ranges into individual entries.',
    },
  },
  required: [
    'pl_number',
    'pl_name',
    'plan_type',
    'authorizing_committee',
    'permits_allowed',
    'municipality_name',
    'plan_county_name',
    'pl_area_dunam',
    'initiator',
    'lead_architect',
    'plan_purpose',
    'key_provisions',
    'definitions',
    'completion_cells',
    'land_use_before',
    'land_use_after',
    'prior_plans',
    'total_units',
    'total_building_area_above_sqm',
    'total_building_area_below_sqm',
    'global_rules',
    'footnotes',
    'cell_designation_map',
  ],
};

const permittedUsesSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    ground_floor: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    upper_floors: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    below_ground: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
  },
  required: ['ground_floor', 'upper_floors', 'below_ground'],
};

const buildingRightsRowSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    use: { type: SchemaType.STRING },
    area_sqm: { type: SchemaType.NUMBER },
    footnote_refs: { type: SchemaType.ARRAY, items: { type: SchemaType.NUMBER } },
  },
  required: ['use', 'area_sqm', 'footnote_refs'],
};

const buildingRightsSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    above_ground_sqm: { type: SchemaType.NUMBER, description: 'Total building area above the determining entrance (מעל הכניסה הקובעת) = above_main_sqm + above_service_sqm' },
    below_ground_sqm: { type: SchemaType.NUMBER, description: 'Total building area below the determining entrance (מתחת לכניסה הקובעת) = below_main_sqm + below_service_sqm' },
    total_sqm: { type: SchemaType.NUMBER },
    above_main_sqm: { type: SchemaType.NUMBER, description: 'עיקרי (main) area ABOVE the determining entrance (מעל הכניסה הקובעת — עיקרי)' },
    above_service_sqm: { type: SchemaType.NUMBER, description: 'שרות (service) area ABOVE the determining entrance (מעל הכניסה הקובעת — שרות)' },
    below_main_sqm: { type: SchemaType.NUMBER, description: 'עיקרי (main) area BELOW the determining entrance (מתחת לכניסה הקובעת — עיקרי)' },
    below_service_sqm: { type: SchemaType.NUMBER, description: 'שרות (service) area BELOW the determining entrance (מתחת לכניסה הקובעת — שרות)' },
    coverage_pct: { type: SchemaType.NUMBER },
    num_units: { type: SchemaType.NUMBER },
    avg_unit_size_sqm: { type: SchemaType.NUMBER },
    floors_above: { type: SchemaType.NUMBER },
    floors_below: { type: SchemaType.NUMBER },
    balcony_sqm: { type: SchemaType.NUMBER },
  },
  required: [
    'above_ground_sqm',
    'below_ground_sqm',
    'total_sqm',
    'above_main_sqm',
    'above_service_sqm',
    'below_main_sqm',
    'below_service_sqm',
    'coverage_pct',
    'num_units',
    'avg_unit_size_sqm',
    'floors_above',
    'floors_below',
    'balcony_sqm',
  ],
};

const constructionRulesSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    min_floors_main_street: { type: SchemaType.NUMBER },
    colonnade_required: { type: SchemaType.BOOLEAN },
    colonnade_width_m: { type: SchemaType.NUMBER },
    active_frontage_min_pct: { type: SchemaType.NUMBER },
    no_above_ground_parking: { type: SchemaType.BOOLEAN },
    green_area_min_pct: { type: SchemaType.NUMBER },
  },
  required: [
    'min_floors_main_street',
    'colonnade_required',
    'colonnade_width_m',
    'active_frontage_min_pct',
    'no_above_ground_parking',
    'green_area_min_pct',
  ],
};

export const cellProfileResponseSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    cell_number: { type: SchemaType.NUMBER },
    designation: { type: SchemaType.STRING },
    mavat_code: { type: SchemaType.NUMBER },
    plot_size_sqm: { type: SchemaType.NUMBER },
    completion_for: { type: SchemaType.NUMBER },
    has_completion_cell: { type: SchemaType.NUMBER },
    permitted_uses: permittedUsesSchema,
    building_rights_rows: { type: SchemaType.ARRAY, items: buildingRightsRowSchema },
    building_rights: buildingRightsSchema,
    construction_rules: constructionRulesSchema,
    unit_type: { type: SchemaType.STRING },
    overlays: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    special_conditions: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    footnote_refs: { type: SchemaType.ARRAY, items: { type: SchemaType.NUMBER } },
    has_hotel: { type: SchemaType.BOOLEAN },
    has_commercial_front: { type: SchemaType.BOOLEAN },
    hotel_min_sqm: { type: SchemaType.NUMBER },
  },
  required: [
    'cell_number',
    'designation',
    'mavat_code',
    'plot_size_sqm',
    'completion_for',
    'has_completion_cell',
    'permitted_uses',
    'building_rights_rows',
    'building_rights',
    'construction_rules',
    'unit_type',
    'overlays',
    'special_conditions',
    'footnote_refs',
    'has_hotel',
    'has_commercial_front',
    'hotel_min_sqm',
  ],
};

/** Root for Pass 1: `{ "plan_summary": PlanSummary }` */
export const pass1RootResponseSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    plan_summary: planSummaryResponseSchema,
  },
  required: ['plan_summary'],
};

/**
 * Root for the cell inventory micro-pass: `{ "cells": [{ cell_number, designation }] }`
 * Single-purpose schema — only Table 3.1 cell list, nothing else.
 */
export const cellInventoryResponseSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    cells: {
      type: SchemaType.ARRAY,
      items: cellDesignationEntrySchema,
    },
  },
  required: ['cells'],
};

/** Root for Pass 2: `{ "cells": CellProfile[] }` */
export const pass2RootResponseSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    cells: {
      type: SchemaType.ARRAY,
      items: cellProfileResponseSchema,
    },
  },
  required: ['cells'],
};
