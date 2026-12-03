import { collectFunctionNames } from './refs';
import type { FormulaNode } from './types';

/**
 * Functions Verity supports in v1. Formulas that call anything else are kept as written and
 * reported to the user instead of being dropped. The recalculation adapter (Task 6) checks this
 * list against the functions the formula engine actually implements.
 */
export const SUPPORTED_FUNCTIONS: ReadonlySet<string> = new Set([
  // Math
  'SUM',
  'SUMIF',
  'SUMIFS',
  'SUMPRODUCT',
  'PRODUCT',
  'ABS',
  'ROUND',
  'ROUNDUP',
  'ROUNDDOWN',
  'INT',
  'MOD',
  'POWER',
  'SQRT',
  'CEILING',
  'FLOOR',
  'MIN',
  'MAX',
  'EXP',
  'LN',
  'LOG',
  'LOG10',
  // Statistics
  'AVERAGE',
  'AVERAGEIF',
  'COUNT',
  'COUNTA',
  'COUNTBLANK',
  'COUNTIF',
  'COUNTIFS',
  'MEDIAN',
  // Logic
  'IF',
  'IFS',
  'IFERROR',
  'AND',
  'OR',
  'NOT',
  'TRUE',
  'FALSE',
  'SWITCH',
  // Lookup
  'VLOOKUP',
  'HLOOKUP',
  'XLOOKUP',
  'INDEX',
  'MATCH',
  'CHOOSE',
  'OFFSET',
  'ROW',
  'COLUMN',
  // Text
  'CONCATENATE',
  'LEFT',
  'RIGHT',
  'MID',
  'LEN',
  'UPPER',
  'LOWER',
  'TRIM',
  'TEXT',
  'VALUE',
  'FIND',
  'SUBSTITUTE',
  // Date
  'DATE',
  'YEAR',
  'MONTH',
  'DAY',
  'TODAY',
  'NOW',
  'EDATE',
  'EOMONTH',
  'DATEDIF',
  // Financial
  'PMT',
  'FV',
  'PV',
  'NPV',
  'IRR',
  'RATE',
  'NPER',
  // Information
  'ISBLANK',
  'ISNUMBER',
  'ISTEXT',
  'ISERROR',
  'ISNA',
]);

/** Function names used by the formula that are not in the supported set. */
export function unsupportedFunctions(ast: FormulaNode): string[] {
  return collectFunctionNames(ast).filter((name) => !SUPPORTED_FUNCTIONS.has(name));
}
