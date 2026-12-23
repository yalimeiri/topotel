/**
 * @typedef {{ key: string; header: string; headerEn: string; defaultWidth: number }} ExcelColumnDef
 */

/** @type {ExcelColumnDef[]} */
export const EXCEL_COLUMNS = [
  { key: "planNumber",      header: "מספר תכנית",                                            headerEn: "Plan Number",                                    defaultWidth: 14 },
  { key: "planName",         header: "שם תכנית",                                              headerEn: "Plan Name",                                      defaultWidth: 28 },
  { key: "planStatus",       header: "סטטוס התכנית",                                          headerEn: "Plan Status",                                    defaultWidth: 16 },
  { key: "statusDate",       header: "תאריך סטטוס אחרון של התכנית",                           headerEn: "Last Status Date",                               defaultWidth: 16 },
  { key: "lotsWithRights",   header: "מס' מגרשים עם זכויות בנייה בתוכנית",                    headerEn: "Lots with Building Rights",                      defaultWidth: 12 },
  { key: "tourismLots",      header: "מס' מגרשים עם זכויות בנייה לתיירות בתוכנית",            headerEn: "Tourism Lots",                                   defaultWidth: 14 },
  { key: "cellNumber",       header: "מספר מגרש/תא שטח",                                     headerEn: "Cell / Lot Number",                              defaultWidth: 14 },
  { key: "plotSizeSqm",      header: "גודל תא השטח/מגרש (מ\"ר)",                              headerEn: "Plot Size (sqm)",                                defaultWidth: 12 },
  { key: "tourismUseType",   header: "סוג השימוש התיירותי",                                   headerEn: "Tourism Use Type",                               defaultWidth: 18 },
  { key: "exclusivity",      header: "בלעדי / מעורב",                                        headerEn: "Exclusive / Mixed",                              defaultWidth: 14 },
  { key: "hotelOverRetail",  header: "מלון מעל קומת מסחר / עירוב שימושים",                    headerEn: "Hotel Over Retail / Mixed Use",                  defaultWidth: 22 },
  { key: "mainAreaSqm",      header: "היקף זכויות בנייה לתיירות (שטח עיקרי)",                 headerEn: "Tourism Building Rights (Main Area)",            defaultWidth: 18 },
  { key: "serviceAreaSqm",   header: "היקף זכויות בנייה לתיירות (שטח שרות)",                  headerEn: "Tourism Building Rights (Service Area)",         defaultWidth: 18 },
  { key: "totalMinSqm",      header: "היקף זכויות בנייה כוללות (עיקרי ושרות) מינימום",        headerEn: "Total Building Rights (Min)",                    defaultWidth: 20 },
  { key: "totalMaxSqm",      header: "היקף זכויות בנייה כוללות (עיקרי ושרות) מקסימום",        headerEn: "Total Building Rights (Max)",                    defaultWidth: 20 },
  { key: "unitsMin",         header: "יח\"א (יחידות אירוח/חדרים) מינימום",                    headerEn: "Accommodation Units (Min)",                      defaultWidth: 14 },
  { key: "unitsMax",         header: "יח\"א (יחידות אירוח/חדרים) מקסימום",                    headerEn: "Accommodation Units (Max)",                      defaultWidth: 14 },
  { key: "heightM",          header: "גובה המבנה במטרים",                                    headerEn: "Building Height (m)",                            defaultWidth: 14 },
  { key: "floors",           header: "מס' קומות",                                            headerEn: "Number of Floors",                               defaultWidth: 10 },
  { key: "coordX",           header: "נצ X מרכזי (רשת ישראל החדשה)",                          headerEn: "Coord X (ITM)",                                  defaultWidth: 16 },
  { key: "coordY",           header: "נצ Y מרכזי (רשת ישראל החדשה)",                          headerEn: "Coord Y (ITM)",                                  defaultWidth: 16 },
  { key: "designation",      header: "יעוד המגרש בתכנית",                                    headerEn: "Plot Designation",                               defaultWidth: 18 },
  { key: "landOwnership",    header: "בעלות על הקרקע",                                       headerEn: "Land Ownership",                                 defaultWidth: 16 },
];

export const DEFAULT_COLUMN_KEYS = EXCEL_COLUMNS.map((c) => c.key);

export const COLUMN_BY_KEY = new Map(EXCEL_COLUMNS.map((c) => [c.key, c]));

export const ROW_FIELD_ORDER = DEFAULT_COLUMN_KEYS;
