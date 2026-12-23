/**
 * rag-districts.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Maps Israeli planning counties / sub-districts (נפה) and plan-number prefixes
 * to the 6 canonical planning districts (מחוזות).
 *
 * Used by:
 *   - export-insights-for-rag.js  (batch import routing)
 *   - chat.js                     (query-time corpus selection)
 *   - RagImporter.ts              (real-time import routing)
 */

// Israel's 6 planning districts
export const DISTRICTS = ['merkaz', 'tel_aviv', 'yerushalayim', 'haifa', 'tzafon', 'darom'];

export const DISTRICT_LABELS = {
  merkaz:       'מרכז',
  tel_aviv:     'תל אביב',
  yerushalayim: 'ירושלים',
  haifa:        'חיפה',
  tzafon:       'צפון',
  darom:        'דרום',
};

// plan_county_name (from plan_insights.analysis_json) → canonical district.
// Covers all 30+ variations found in the data.
const COUNTY_TO_DISTRICT = {
  // מרכז
  'מרכז':          'merkaz',
  'מחוז המרכז':    'merkaz',
  'מחוז מרכז':     'merkaz',
  'רחובות':        'merkaz',
  'רמלה':          'merkaz',
  'פתח תקווה':     'merkaz',
  'שדות דן':       'merkaz',
  'מצפה אפק':     'merkaz',
  'נתניה':         'merkaz',
  'כפר סבא':       'merkaz',
  'הרצליה':        'merkaz',
  'רעננה':         'merkaz',
  'הוד השרון':     'merkaz',
  'השרון':         'merkaz',
  'נפה':           'merkaz',

  // תל אביב
  'תל אביב':       'tel_aviv',
  'תל-אביב':       'tel_aviv',
  'תל אביב-יפו':   'tel_aviv',
  'מחוז תל אביב':  'tel_aviv',
  'מחוז תל-אביב':  'tel_aviv',
  'ת"א':           'tel_aviv',
  'חולון':         'tel_aviv',
  'בת ים':         'tel_aviv',
  'ראשון לציון':   'tel_aviv',
  'רמת גן':        'tel_aviv',
  'רמות גן':       'tel_aviv',
  'גבעתיים':       'tel_aviv',
  'בני ברק':       'tel_aviv',
  'אור יהודה':     'tel_aviv',
  'אזור':          'tel_aviv',
  'אור יהודה-אזור': 'tel_aviv',
  'תייא - חולון':   'tel_aviv',
  'ת"א - חולון':    'tel_aviv',
  'תל אביב - חולון': 'tel_aviv',
  'תל-אביב - חולון': 'tel_aviv',
  'תייא - רמת גן':  'tel_aviv',
  'ת"א - רמת גן':   'tel_aviv',
  'בית דגן':       'tel_aviv',

  // ירושלים
  'ירושלים':       'yerushalayim',
  'בית שמש':       'yerushalayim',
  'מחוז ירושלים':  'yerushalayim',

  // חיפה
  'חיפה':          'haifa',
  'מחוז חיפה':     'haifa',
  'חדרה':          'haifa',
  'עכו':           'haifa',

  // צפון
  'צפון':          'tzafon',
  'מחוז הצפון':    'tzafon',
  'מחוז צפון':     'tzafon',
  'נצרת':          'tzafon',
  'טבריה':         'tzafon',
  'צפת':           'tzafon',
  'קריית שמונה':   'tzafon',
  'עפולה':         'tzafon',
  'יזרעאל':        'tzafon',
  'גולן':          'tzafon',
  'גליל':          'tzafon',

  // דרום
  'דרום':          'darom',
  'מחוז הדרום':    'darom',
  'מחוז דרום':     'darom',
  'באר שבע':       'darom',
  'אשקלון':        'darom',
  'אשדוד':         'darom',
  'אילת':          'darom',
};

// Plan-number prefix (first 3 digits = planning committee ID) → district.
// Deterministic fallback when county name is missing or unrecognized.
const PREFIX_TO_DISTRICT = {
  '000': 'merkaz',
  '001': 'merkaz',
  '101': 'yerushalayim',
  '102': 'yerushalayim',
  '201': 'tzafon',
  '202': 'tzafon',
  '211': 'tzafon',
  '212': 'tzafon',
  '213': 'tzafon',
  '214': 'tzafon',
  '215': 'tzafon',
  '216': 'tzafon',
  '217': 'tzafon',
  '218': 'tzafon',
  '219': 'tzafon',
  '220': 'tzafon',
  '253': 'haifa',
  '254': 'haifa',
  '255': 'haifa',
  '301': 'haifa',
  '302': 'haifa',
  '303': 'haifa',
  '304': 'haifa',
  '351': 'merkaz',
  '352': 'merkaz',
  '353': 'merkaz',
  '354': 'merkaz',
  '401': 'tel_aviv',
  '402': 'tel_aviv',
  '403': 'tel_aviv',
  '404': 'tel_aviv',
  '405': 'tel_aviv',
  '406': 'tel_aviv',
  '407': 'tel_aviv',
  '408': 'merkaz',
  '409': 'tel_aviv',
  '410': 'tel_aviv',
  '411': 'tel_aviv',
  '412': 'tel_aviv',
  '413': 'merkaz',
  '414': 'merkaz',
  '415': 'merkaz',
  '416': 'merkaz',
  '417': 'merkaz',
  '418': 'merkaz',
  '419': 'merkaz',
  '420': 'merkaz',
  '421': 'merkaz',
  '422': 'merkaz',
  '423': 'merkaz',
  '424': 'merkaz',
  '425': 'merkaz',
  '426': 'merkaz',
  '450': 'merkaz',
  '451': 'merkaz',
  '452': 'merkaz',
  '453': 'merkaz',
  '454': 'merkaz',
  '455': 'merkaz',
  '456': 'merkaz',
  '457': 'merkaz',
  '501': 'tel_aviv',
  '502': 'tel_aviv',
  '503': 'tel_aviv',
  '504': 'tel_aviv',
  '505': 'tel_aviv',
  '506': 'tel_aviv',
  '507': 'tel_aviv',
  '508': 'tel_aviv',
  '551': 'tel_aviv',
  '552': 'tel_aviv',
  '553': 'tel_aviv',
  '554': 'tel_aviv',
  '555': 'tel_aviv',
  '599': 'tel_aviv',
  '601': 'darom',
  '602': 'darom',
  '603': 'darom',
  '604': 'darom',
  '605': 'darom',
  '606': 'darom',
  '607': 'darom',
  '624': 'darom',
  '990': 'merkaz',
};

/**
 * Resolve the canonical district for a plan.
 * @param {string} plNumber  Plan number like "413-0135707"
 * @param {string} [countyName]  Optional plan_county_name from analysis_json
 * @returns {string} District key (e.g. 'merkaz', 'tel_aviv')
 */
export function resolveDistrict(plNumber, countyName) {
  // 1. Try county name first (most accurate when available)
  if (countyName) {
    const normalized = countyName.trim();
    // Direct lookup
    if (COUNTY_TO_DISTRICT[normalized]) return COUNTY_TO_DISTRICT[normalized];
    // Try partial match for compound names like "השרון, פתח תקווה, תל אביב..."
    for (const [key, district] of Object.entries(COUNTY_TO_DISTRICT)) {
      if (normalized.includes(key)) return district;
    }
  }

  // 2. Fallback to plan-number prefix
  const prefix = plNumber?.slice(0, 3);
  if (prefix && PREFIX_TO_DISTRICT[prefix]) return PREFIX_TO_DISTRICT[prefix];

  // 3. Default to merkaz (largest district)
  return 'merkaz';
}

/**
 * Parse RAG_CORPORA env var (JSON map of district → corpus name).
 * Falls back to single RAG_CORPUS_NAME for backward compatibility.
 * @returns {Record<string, string>} Map of district key → corpus resource name
 */
export function parseRagCorpora() {
  const json = process.env.RAG_CORPORA;
  if (json) {
    try {
      return JSON.parse(json);
    } catch {
      console.error('[rag-districts] Failed to parse RAG_CORPORA JSON');
    }
  }
  // Backward compatibility: single corpus mode
  const single = process.env.RAG_CORPUS_NAME;
  if (single) {
    const map = {};
    for (const d of DISTRICTS) map[d] = single;
    return map;
  }
  return {};
}
