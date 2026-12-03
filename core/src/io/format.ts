import * as XLSX from 'xlsx';
import { isCalcError, type CalcValue } from '../calc/evaluate';

/**
 * Display text for a value with an Excel number format such as "#,##0", "0%" or "yyyy-mm-dd".
 * Uses SheetJS's implementation of Excel's formatting rules, so numbers look as they do in Excel.
 */
export function formatValue(value: CalcValue, format?: string): string {
  if (value === null) return '';
  if (isCalcError(value)) return value.error;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'string') return value;
  try {
    return XLSX.SSF.format(format ?? 'General', value);
  } catch {
    return String(value);
  }
}
