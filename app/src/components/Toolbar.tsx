'use client';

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

const mod = () =>
  typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';

function Arrow({ flip }: { flip?: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      style={flip ? { transform: 'scaleX(-1)' } : undefined}
    >
      <path
        d="M9 7H4v5M4.5 11.5A8 8 0 1 1 7 17"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The two things done all the time, as small icon buttons next to the menus. */
export function UndoRedo(props: {
  canUndo: boolean;
  canRedo: boolean;
  readOnly: boolean;
  onAction(action: 'undo' | 'redo'): void;
}) {
  return (
    <div role="group" aria-label="Undo and redo" className="flex items-center gap-1">
      <button
        type="button"
        className="icon-btn"
        aria-label="Undo"
        title={`Undo (${mod()}Z)`}
        disabled={!props.canUndo || props.readOnly}
        onClick={() => props.onAction('undo')}
      >
        <Arrow />
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label="Redo"
        title={`Redo (${mod()}Shift+Z)`}
        disabled={!props.canRedo || props.readOnly}
        onClick={() => props.onAction('redo')}
      >
        <Arrow flip />
      </button>
    </div>
  );
}
