'use client';

import { useState, type KeyboardEvent } from 'react';
import type { SheetSummary } from '@/engine/api';

export interface SheetTabsProps {
  sheets: SheetSummary[];
  activeId: string;
  readOnly: boolean;
  onSelect(id: string): void;
  onAdd(): void;
  onRename(id: string, name: string): void;
  onDelete(id: string): void;
}

export function SheetTabs({
  sheets,
  activeId,
  readOnly,
  onSelect,
  onAdd,
  onRename,
  onDelete,
}: SheetTabsProps) {
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const onTabKey = (event: KeyboardEvent, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = sheets[(index + step + sheets.length) % sheets.length]!;
    onSelect(next.id);
    document.getElementById(`sheet-tab-${next.id}`)?.focus();
  };

  return (
    <div
      className="flex items-center gap-1 border-t px-2 py-1"
      style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}
    >
      <div
        role="tablist"
        aria-label="Sheets"
        data-tour="sheets"
        className="flex flex-wrap items-center gap-1"
      >
        {sheets.map((sheet, index) => {
          const active = sheet.id === activeId;
          if (renaming?.id === sheet.id) {
            return (
              <form
                key={sheet.id}
                onSubmit={(e) => {
                  e.preventDefault();
                  onRename(sheet.id, renaming.name);
                  setRenaming(null);
                }}
              >
                <label className="sr-only" htmlFor={`rename-${sheet.id}`}>
                  New name for sheet {sheet.name}
                </label>
                <input
                  id={`rename-${sheet.id}`}
                  autoFocus
                  className="field w-32"
                  value={renaming.name}
                  onChange={(e) => setRenaming({ id: sheet.id, name: e.target.value })}
                  onBlur={() => setRenaming(null)}
                  onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                />
              </form>
            );
          }
          return (
            <button
              key={sheet.id}
              id={`sheet-tab-${sheet.id}`}
              role="tab"
              type="button"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              className="rounded px-3 py-1 text-sm"
              style={{
                background: active ? 'var(--surface)' : 'transparent',
                border: `1px solid ${active ? 'var(--line-strong)' : 'transparent'}`,
                fontWeight: active ? 600 : 400,
              }}
              onClick={() => onSelect(sheet.id)}
              onDoubleClick={() => !readOnly && setRenaming({ id: sheet.id, name: sheet.name })}
              onKeyDown={(e) => onTabKey(e, index)}
            >
              {sheet.name}
            </button>
          );
        })}
      </div>
      {!readOnly && (
        <div className="ml-2 flex items-center gap-1">
          <button
            type="button"
            className="btn"
            onClick={onAdd}
            aria-label="Add sheet"
            title="Add sheet"
          >
            +
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const sheet = sheets.find((s) => s.id === activeId);
              if (sheet) setRenaming({ id: sheet.id, name: sheet.name });
            }}
          >
            Rename sheet
          </button>
          <button
            type="button"
            className="btn"
            disabled={sheets.length <= 1}
            onClick={() => onDelete(activeId)}
          >
            Delete sheet
          </button>
        </div>
      )}
    </div>
  );
}
