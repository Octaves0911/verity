'use client';

import { useEffect, useState } from 'react';
import type { CellHistoryView, WorkbookState } from '@/engine/api';
import { engine } from '@/engine/client';
import { relativeTime } from '@/lib/describe';

export interface CellHistoryPanelProps {
  state: WorkbookState;
  sheetId: string;
  row: number;
  col: number;
  onOpenVersion(hash: string): void;
  onUndo(hash: string): void;
  onClose(): void;
}

const KIND = {
  added: { symbol: '+', label: 'Filled in', color: 'added' },
  removed: { symbol: '−', label: 'Cleared', color: 'removed' },
  changed: { symbol: '~', label: 'Changed', color: 'changed' },
} as const;

const show = (text: string) => (text === '' ? '(empty)' : text);

/** "Who changed this?" (blame): every saved version that changed the selected cell. */
export function CellHistoryPanel(props: CellHistoryPanelProps) {
  const { state, sheetId, row, col } = props;
  const [view, setView] = useState<CellHistoryView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    const timer = setTimeout(() => {
      engine
        .cellHistory(sheetId, row, col)
        .then((v) => !cancelled && setView(v))
        .catch((e: Error) => {
          if (cancelled) return;
          setView(null);
          setError(e.message);
        });
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sheetId, row, col, state]);

  return (
    <aside
      id="cell-history-panel"
      aria-label="Cell history"
      className="flex h-full min-h-0 w-[380px] flex-none flex-col overflow-hidden border-l"
      style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}
    >
      <div
        className="flex items-center gap-2 border-b px-3 py-2"
        style={{ borderColor: 'var(--line)' }}
      >
        <h2 className="font-semibold">
          Cell history (blame)
          {view && (
            <span className="font-figures ml-2 font-normal" data-testid="cell-history-address">
              {view.sheetName}!{view.address}
            </span>
          )}
        </h2>
        <button
          type="button"
          className="btn ml-auto"
          onClick={props.onClose}
          aria-label="Close cell history"
        >
          Close
        </button>
      </div>

      <div
        className="min-h-0 flex-1 space-y-3 overflow-auto px-3 py-3 text-sm"
        aria-live="polite"
        aria-busy={view === null && !error}
      >
        <p style={{ color: 'var(--muted)' }}>
          Who changed this cell, when and why. Select another cell to see its history.
        </p>
        {error ? (
          <p role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        ) : view === null ? (
          <p>Looking through the versions…</p>
        ) : (
          <>
            <p>
              Now: <span className="font-figures">{show(view.current)}</span>
            </p>
            {view.unsaved && (
              <p
                className="rounded border p-2"
                style={{
                  borderColor: 'var(--diff-changed)',
                  background: 'var(--diff-changed-soft)',
                }}
                data-testid="cell-history-unsaved"
              >
                <strong>Unsaved change:</strong>{' '}
                <span className="font-figures">
                  {show(view.unsaved.before)} → {show(view.unsaved.after)}
                </span>
              </p>
            )}
            {view.items.length === 0 ? (
              <p data-testid="cell-history-empty" style={{ color: 'var(--muted)' }}>
                No saved version has changed this cell; it has been empty all along.
              </p>
            ) : (
              <ol
                className="space-y-2"
                data-testid="cell-history-list"
                aria-label="Changes, newest first"
              >
                {view.items.map((item) => {
                  const kind = KIND[item.kind];
                  return (
                    <li
                      key={item.commit}
                      className="space-y-1 rounded border p-2"
                      style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="font-figures inline-flex h-5 w-5 items-center justify-center rounded border"
                          style={{
                            borderColor: `var(--diff-${kind.color})`,
                            background: `var(--diff-${kind.color}-soft)`,
                          }}
                        >
                          {kind.symbol}
                        </span>
                        <span className="font-medium">{item.message}</span>
                      </div>
                      <p className="font-figures">
                        <span className="sr-only">{kind.label}: </span>
                        {item.formatOnly
                          ? `${show(item.after)} (number format changed)`
                          : `${show(item.before)} → ${show(item.after)}`}
                      </p>
                      <p className="text-xs" style={{ color: 'var(--muted)' }}>
                        {item.author.name} · {relativeTime(item.timestamp)} ·{' '}
                        <span className="font-figures">{item.commit.slice(0, 8)}</span>
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className="btn"
                          onClick={() => props.onOpenVersion(item.commit)}
                        >
                          Open this version
                        </button>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => props.onUndo(item.commit)}
                          disabled={state.head.kind !== 'branch'}
                        >
                          Undo this version
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
            {view.truncated && (
              <p style={{ color: 'var(--muted)' }}>Older changes are not listed.</p>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
