'use client';

import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { SheetSummary } from '@/engine/api';
import { ContextMenu } from './ContextMenu';

export interface SheetTabsProps {
  sheets: SheetSummary[];
  activeId: string;
  readOnly: boolean;
  onSelect(id: string): void;
  onAdd(): void;
  onRename(id: string, name: string): void;
  onDelete(id: string): void;
}

/**
 * The sheets of a workbook as tabs. Rename and delete are in each tab's right-click menu (also
 * Shift+F10 or the Menu key; F2 renames, and a double-click does too), not buttons of their own.
 */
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
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  const tabElement = (id: string) => document.getElementById(`sheet-tab-${id}`);

  /** Opens the menu of a tab at the pointer, or under the tab when the keyboard asked for it. */
  const openMenu = (sheet: SheetSummary, at: { x: number; y: number } | null) => {
    const box = tabElement(sheet.id)?.getBoundingClientRect();
    const fallback = { x: box?.left ?? 0, y: (box?.bottom ?? 0) + 2 };
    onSelect(sheet.id);
    setMenu({ id: sheet.id, ...(at ?? fallback) });
  };

  const onContextMenu = (event: MouseEvent, sheet: SheetSummary) => {
    if (readOnly) return;
    event.preventDefault();
    // A keyboard-triggered context menu reports no pointer position.
    const fromKeyboard = event.clientX === 0 && event.clientY === 0;
    openMenu(sheet, fromKeyboard ? null : { x: event.clientX, y: event.clientY });
  };

  const onTabKey = (event: KeyboardEvent, index: number) => {
    const sheet = sheets[index]!;
    if (!readOnly && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
      event.preventDefault();
      openMenu(sheet, null);
      return;
    }
    if (!readOnly && event.key === 'F2') {
      event.preventDefault();
      setRenaming({ id: sheet.id, name: sheet.name });
      return;
    }
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = sheets[(index + step + sheets.length) % sheets.length]!;
    onSelect(next.id);
    tabElement(next.id)?.focus();
  };

  const menuSheet = menu ? sheets.find((s) => s.id === menu.id) : undefined;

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
                  onFocus={(e) => e.currentTarget.select()}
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
              aria-haspopup={readOnly ? undefined : 'menu'}
              tabIndex={active ? 0 : -1}
              title={readOnly ? undefined : 'Right-click to rename or delete'}
              className="rounded px-3 py-1 text-sm"
              style={{
                background: active ? 'var(--surface)' : 'transparent',
                border: `1px solid ${active ? 'var(--line-strong)' : 'transparent'}`,
                fontWeight: active ? 600 : 400,
              }}
              onClick={() => onSelect(sheet.id)}
              onDoubleClick={() => !readOnly && setRenaming({ id: sheet.id, name: sheet.name })}
              onContextMenu={(e) => onContextMenu(e, sheet)}
              onKeyDown={(e) => onTabKey(e, index)}
            >
              {sheet.name}
            </button>
          );
        })}
      </div>
      {!readOnly && (
        <button
          type="button"
          className="btn ml-2"
          onClick={onAdd}
          aria-label="Add sheet"
          title="Add sheet"
        >
          +
        </button>
      )}
      {menu && menuSheet && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={`Actions for sheet ${menuSheet.name}`}
          items={[
            {
              id: 'rename',
              label: 'Rename sheet',
              run: () => setRenaming({ id: menuSheet.id, name: menuSheet.name }),
            },
            {
              id: 'delete',
              label: 'Delete sheet',
              danger: true,
              disabled: sheets.length <= 1,
              run: () => onDelete(menuSheet.id),
            },
          ]}
          onClose={(restoreFocus) => {
            const id = menu.id;
            setMenu(null);
            if (restoreFocus) requestAnimationFrame(() => tabElement(id)?.focus());
          }}
        />
      )}
    </div>
  );
}
