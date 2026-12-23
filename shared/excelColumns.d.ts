export interface ExcelColumnDef {
  key: string;
  header: string;
  headerEn: string;
  defaultWidth: number;
}

export declare const EXCEL_COLUMNS: ExcelColumnDef[];
export declare const DEFAULT_COLUMN_KEYS: string[];
export declare const COLUMN_BY_KEY: Map<string, ExcelColumnDef>;
export declare const ROW_FIELD_ORDER: readonly string[];
