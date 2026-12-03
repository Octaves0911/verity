import { importCsv, type CsvImportOptions } from './csv';
import { ImportError } from './report';
import { importXlsx, type ImportOptions, type ImportResult } from './xlsx-import';
import { looksLikeZip } from './zip';

export * from './report';
export { formatValue } from './format';
export { looksLikeZip, readZipDirectory, type ZipEntryInfo } from './zip';
export { importXlsx, type ImportOptions, type ImportResult } from './xlsx-import';
export {
  escapeOoxmlText,
  excelSheetNames,
  exportXlsx,
  type ExportReport,
  type XlsxExport,
} from './xlsx-export';
export {
  detectDelimiter,
  exportCsv,
  importCsv,
  inferCsvValue,
  parseCsv,
  type CsvExport,
  type CsvExportOptions,
  type CsvImportOptions,
} from './csv';

/**
 * Imports a file chosen by the user, deciding the format from its name and contents.
 * Supports .xlsx, .xlsm, .csv, .tsv and .txt.
 */
export function importFile(
  fileName: string,
  bytes: Uint8Array,
  options: ImportOptions & Pick<CsvImportOptions, 'delimiter'> = {},
): ImportResult {
  const lower = fileName.toLowerCase();
  if (/\.(xlsx|xlsm)$/.test(lower) || looksLikeZip(bytes)) {
    if (!looksLikeZip(bytes)) {
      throw new ImportError('CORRUPT_FILE', 'This does not look like an .xlsx file');
    }
    return importXlsx(bytes, options);
  }
  if (/\.(xls|xlsb|ods|numbers)$/.test(lower)) {
    throw new ImportError(
      'UNSUPPORTED_FILE',
      'This file format is not supported. Save it as .xlsx or .csv and import that.',
    );
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  const base = fileName.replace(/\.[^.]+$/, '').trim() || 'Sheet1';
  return importCsv(text, {
    ...options,
    sheetName: base.slice(0, 100),
    delimiter: options.delimiter ?? (lower.endsWith('.tsv') ? '\t' : undefined),
  });
}
