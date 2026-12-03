export type ImportIssueKind =
  /** A formula our parser cannot read (structured references, R1C1, implicit intersection, ...). */
  | 'formula-not-supported'
  /** A formula that points into another workbook. */
  | 'external-link'
  /** A formula that refers to a table column, such as Table1[Amount]. */
  | 'structured-reference'
  /** A formula that calls a function the calculation engine does not provide. */
  | 'unsupported-function'
  /** An array (Ctrl+Shift+Enter) formula, imported as an ordinary formula. */
  | 'array-formula'
  /** A recalculated value that differs from the value Excel saved in the file. */
  | 'value-differs'
  /** A cell that holds an error such as #N/A as a typed-in value. */
  | 'error-value'
  | 'merged-cells'
  | 'hidden-rows'
  | 'hidden-columns'
  | 'hidden-sheet'
  | 'named-range-skipped'
  | 'macros-removed'
  | 'charts-dropped'
  | 'pivot-tables-dropped'
  | 'images-dropped'
  | 'tables-converted'
  | 'data-connections-removed'
  | 'data-validation-dropped'
  | 'conditional-formatting-dropped'
  | 'rows-beyond-limit'
  /** CSV text starting with "=", kept as text rather than run as a formula. */
  | 'csv-formula-as-text';

export interface ImportIssue {
  kind: ImportIssueKind;
  severity: 'info' | 'warning';
  message: string;
  sheet?: string;
  /** A1 address, when the issue is about one cell. */
  cell?: string;
  /** Extra detail, for example the original formula text. */
  detail?: string;
}

export interface ImportReport {
  format: 'xlsx' | 'csv';
  sheetCount: number;
  cellCount: number;
  formulaCount: number;
  /** At most `MAX_ISSUES_PER_KIND` entries per kind; `issueCounts` has the full numbers. */
  issues: ImportIssue[];
  issueCounts: Partial<Record<ImportIssueKind, number>>;
}

export const MAX_ISSUES_PER_KIND = 200;

export class ReportBuilder {
  private readonly issues: ImportIssue[] = [];
  private readonly counts: Partial<Record<ImportIssueKind, number>> = {};

  add(issue: ImportIssue, times = 1): void {
    const count = this.counts[issue.kind] ?? 0;
    this.counts[issue.kind] = count + times;
    if (count < MAX_ISSUES_PER_KIND) this.issues.push(issue);
  }

  build(fields: Omit<ImportReport, 'issues' | 'issueCounts'>): ImportReport {
    return { ...fields, issues: this.issues, issueCounts: { ...this.counts } };
  }
}

export type ImportErrorCode =
  | 'FILE_TOO_LARGE'
  | 'TOO_MANY_CELLS'
  | 'SUSPICIOUS_COMPRESSION'
  | 'UNSUPPORTED_FILE'
  | 'CORRUPT_FILE';

export class ImportError extends Error {
  constructor(
    public readonly code: ImportErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ImportError';
  }
}

export interface ImportLimits {
  /** Largest file accepted. Default 50 MB. */
  maxFileBytes: number;
  /** Largest total size of the unpacked .xlsx parts. Default 512 MB. */
  maxUnpackedBytes: number;
  /** Most non-empty cells across all sheets. Default 5,000,000. */
  maxCells: number;
  /** Most rows per sheet. Default 200,000. */
  maxRows: number;
  /** Most columns per sheet. Default 16,384 (Excel's limit, XFD). */
  maxCols: number;
}

export const DEFAULT_LIMITS: ImportLimits = {
  maxFileBytes: 50 * 1024 * 1024,
  maxUnpackedBytes: 512 * 1024 * 1024,
  maxCells: 5_000_000,
  maxRows: 200_000,
  maxCols: 16_384,
};

/** Imported sheets get at least this much room, so there is space to type. */
export const MIN_GRID_ROWS = 100;
export const MIN_GRID_COLS = 26;
