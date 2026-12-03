'use client';

import type { Frozen } from '@/lib/grid/layout';

export const NUMBER_FORMATS: Array<{ label: string; format: string | null }> = [
  { label: 'Automatic', format: null },
  { label: 'Number (1,234.56)', format: '#,##0.00' },
  { label: 'Whole number (1,235)', format: '#,##0' },
  { label: 'Currency ($1,234.56)', format: '$#,##0.00' },
  { label: 'Percent (12%)', format: '0%' },
  { label: 'Percent (12.34%)', format: '0.00%' },
  { label: 'Date (2026-12-31)', format: 'yyyy-mm-dd' },
];

export type ToolbarAction =
  | 'undo'
  | 'redo'
  | 'insert-row-above'
  | 'insert-row-below'
  | 'delete-rows'
  | 'insert-col-left'
  | 'insert-col-right'
  | 'delete-cols';

export interface ToolbarProps {
  canUndo: boolean;
  canRedo: boolean;
  readOnly: boolean;
  rowsLabel: string;
  colsLabel: string;
  frozen: Frozen;
  onAction(action: ToolbarAction): void;
  onFormat(format: string | null): void;
  onFreeze(frozen: Frozen): void;
  freezeAtCursor: Frozen;
}

const mod = () =>
  typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';

export function Toolbar(props: ToolbarProps) {
  const { canUndo, canRedo, readOnly, frozen } = props;
  const freezeValue =
    frozen.rows === 0 && frozen.cols === 0
      ? 'none'
      : frozen.rows === 1 && frozen.cols === 0
        ? 'row'
        : frozen.rows === 0 && frozen.cols === 1
          ? 'col'
          : 'custom';

  return (
    <div
      role="toolbar"
      aria-label="Editing tools"
      className="flex flex-wrap items-center gap-2 border-b px-3 py-2"
      style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}
    >
      <button
        type="button"
        className="btn"
        disabled={!canUndo || readOnly}
        onClick={() => props.onAction('undo')}
        title={`Undo (${mod()}Z)`}
      >
        Undo
      </button>
      <button
        type="button"
        className="btn"
        disabled={!canRedo || readOnly}
        onClick={() => props.onAction('redo')}
        title={`Redo (${mod()}Shift+Z)`}
      >
        Redo
      </button>
      <span aria-hidden className="mx-1 h-5 w-px" style={{ background: 'var(--line-strong)' }} />
      <button
        type="button"
        className="btn"
        disabled={readOnly}
        onClick={() => props.onAction('insert-row-above')}
      >
        Insert row above
      </button>
      <button
        type="button"
        className="btn"
        disabled={readOnly}
        onClick={() => props.onAction('insert-row-below')}
      >
        Insert row below
      </button>
      <button
        type="button"
        className="btn"
        disabled={readOnly}
        onClick={() => props.onAction('delete-rows')}
      >
        Delete {props.rowsLabel}
      </button>
      <span aria-hidden className="mx-1 h-5 w-px" style={{ background: 'var(--line-strong)' }} />
      <button
        type="button"
        className="btn"
        disabled={readOnly}
        onClick={() => props.onAction('insert-col-left')}
      >
        Insert column left
      </button>
      <button
        type="button"
        className="btn"
        disabled={readOnly}
        onClick={() => props.onAction('insert-col-right')}
      >
        Insert column right
      </button>
      <button
        type="button"
        className="btn"
        disabled={readOnly}
        onClick={() => props.onAction('delete-cols')}
      >
        Delete {props.colsLabel}
      </button>
      <span aria-hidden className="mx-1 h-5 w-px" style={{ background: 'var(--line-strong)' }} />
      <label className="flex items-center gap-1 text-sm">
        Format
        <select
          className="field"
          disabled={readOnly}
          value=""
          onChange={(e) => {
            const choice = NUMBER_FORMATS[Number(e.target.value)];
            if (choice) props.onFormat(choice.format);
          }}
        >
          <option value="" disabled>
            Choose…
          </option>
          {NUMBER_FORMATS.map((f, i) => (
            <option key={f.label} value={i}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1 text-sm">
        Freeze
        <select
          className="field"
          value={freezeValue}
          onChange={(e) => {
            const v = e.target.value;
            props.onFreeze(
              v === 'row'
                ? { rows: 1, cols: 0 }
                : v === 'col'
                  ? { rows: 0, cols: 1 }
                  : v === 'cursor'
                    ? props.freezeAtCursor
                    : { rows: 0, cols: 0 },
            );
          }}
        >
          <option value="none">Nothing</option>
          <option value="row">Top row</option>
          <option value="col">First column</option>
          <option value="cursor">Up to the selected cell</option>
          {freezeValue === 'custom' && (
            <option value="custom">
              {frozen.rows} row(s), {frozen.cols} column(s)
            </option>
          )}
        </select>
      </label>
    </div>
  );
}
