import type { SheetChangeSummary } from '@/engine/api';

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One line describing what changed on a sheet, e.g. "2 cells changed, 1 row inserted". */
export function describeSheetChange(s: SheetChangeSummary): string {
  if (s.status === 'added') return 'new sheet';
  if (s.status === 'removed') return 'sheet deleted';
  const parts: string[] = [];
  if (s.renamedFrom) parts.push(`renamed from ${s.renamedFrom}`);
  if (s.cellsChanged) parts.push(plural(s.cellsChanged, 'cell') + ' changed');
  if (s.rowsInserted) parts.push(plural(s.rowsInserted, 'row') + ' inserted');
  if (s.rowsDeleted) parts.push(plural(s.rowsDeleted, 'row') + ' deleted');
  if (s.colsInserted) parts.push(plural(s.colsInserted, 'column') + ' inserted');
  if (s.colsDeleted) parts.push(plural(s.colsDeleted, 'column') + ' deleted');
  if (s.rowsMoved + s.colsMoved) parts.push('rows or columns moved');
  return parts.join(', ') || 'formatting or notes changed';
}

/** "just now", "5 min ago", "3 h ago", "2 days ago", or a date. */
export function relativeTime(time: number, now = Date.now()): string {
  const seconds = Math.round((now - time) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' });
}
