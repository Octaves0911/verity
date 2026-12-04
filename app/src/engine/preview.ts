import {
  allBranchTips,
  ancestors,
  evaluateSnapshot,
  formatValue,
  getCellHash,
  getSnapshot,
  getTyped,
  loadSheet,
  type Repo,
} from '@verity/core';
import type { WorkbookPreview } from './persist';

/** How much of the first sheet a card shows. */
export const PREVIEW_ROWS = 12;
export const PREVIEW_COLS = 5;
/** Longest text kept per cell. */
const CELL_TEXT = 24;

/** The home-screen picture of a workbook: the working tree's first sheet, top-left corner. */
export function buildPreview(repo: Repo, at: number): WorkbookPreview | null {
  const working = repo.refs.working;
  if (working === null) return null;
  const snapshot = getSnapshot(repo.store, working);
  const firstId = snapshot.sheetOrder[0];
  const tips = allBranchTips(repo);
  const counts = {
    sheetCount: snapshot.sheetOrder.length,
    scenarios: tips.length,
    versions: tips.length ? ancestors(repo.store, tips).size : 0,
    scenario: repo.refs.head?.kind === 'branch' ? repo.refs.head.name : null,
  };
  if (firstId === undefined) return { at, sheetName: '', rows: [], ...counts };
  const sheet = loadSheet(repo.store, snapshot.sheets[firstId]!);
  const evaluation = evaluateSnapshot(repo.store, working);
  const rows: string[][] = [];
  for (const rowId of sheet.rows.slice(0, PREVIEW_ROWS)) {
    const row: string[] = [];
    for (const colId of sheet.cols.slice(0, PREVIEW_COLS)) {
      const hash = getCellHash(repo.store, sheet.buckets, rowId, colId);
      const format = hash === undefined ? undefined : getTyped(repo.store, hash, 'cell').format;
      const text = formatValue(evaluation.getValue(firstId, rowId, colId), format);
      row.push(text.length > CELL_TEXT ? `${text.slice(0, CELL_TEXT - 1)}…` : text);
    }
    rows.push(row);
  }
  return { at, sheetName: sheet.name, rows, ...counts };
}
