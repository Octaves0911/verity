'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

/** One row of a menu. */
export type MenuEntry =
  | {
      kind: 'item';
      id: string;
      label: string;
      run(): void;
      /** Shown on the right, for example "⌘Z". Also announced as the item's shortcut. */
      shortcut?: string;
      disabled?: boolean;
      /** A toggle (shows a tick) or one of a group of choices (shows a dot). */
      checked?: boolean;
      role?: 'item' | 'checkbox' | 'radio';
      /** Extra words the command palette also searches. */
      keywords?: string;
    }
  | { kind: 'separator' }
  | { kind: 'heading'; label: string };

export interface MenuDef {
  id: string;
  label: string;
  entries: MenuEntry[];
  /** Marks the menu button for the guided tour. */
  tour?: string;
}

export const item = (
  id: string,
  label: string,
  run: () => void,
  options: Partial<
    Omit<Extract<MenuEntry, { kind: 'item' }>, 'kind' | 'id' | 'label' | 'run'>
  > = {},
): MenuEntry => ({ kind: 'item', id, label, run, ...options });

export const separator: MenuEntry = { kind: 'separator' };
export const heading = (label: string): MenuEntry => ({ kind: 'heading', label });

const ROLE = { item: 'menuitem', checkbox: 'menuitemcheckbox', radio: 'menuitemradio' } as const;

type ItemEntry = Extract<MenuEntry, { kind: 'item' }>;

/**
 * A menu bar like a desktop app's: File, Edit, Insert and so on, each opening a list of commands.
 * Keyboard: Left and Right move between menus, Up and Down between commands, Home and End jump,
 * Enter or Space chooses, Escape closes.
 */
export function MenuBar({
  menus,
  label = 'Workbook menus',
  onClosed,
}: {
  menus: MenuDef[];
  label?: string;
  /** Called when a menu closes, so focus can go back to the sheet. */
  onClosed?(): void;
}) {
  const baseId = useId();
  const [open, setOpen] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);

  const triggers = () => [
    ...(bar.current?.querySelectorAll<HTMLButtonElement>('[data-menu-trigger]') ?? []),
  ];

  // Close on a click anywhere else.
  useEffect(() => {
    if (open === null) return;
    const away = (e: MouseEvent) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  // When a menu opens from the keyboard, the first command takes focus.
  useEffect(() => {
    if (open === null) return;
    if (focusFirst.current) {
      focusFirst.current = false;
      bar.current
        ?.querySelector<HTMLElement>('[role="menu"] [data-enabled="true"]')
        ?.focus({ preventScroll: true });
    }
  }, [open]);

  const close = (restoreFocus: boolean) => {
    setOpen(null);
    if (restoreFocus) onClosed?.();
  };

  const moveTrigger = (from: string, step: number, openIt: boolean) => {
    const list = triggers();
    const at = list.findIndex((t) => t.dataset.menuTrigger === from);
    const next = list[(at + step + list.length) % list.length];
    next?.focus({ preventScroll: true });
    if (openIt && next) {
      focusFirst.current = true;
      setOpen(next.dataset.menuTrigger ?? null);
    }
  };

  const onTriggerKey = (e: KeyboardEvent, id: string) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      moveTrigger(id, e.key === 'ArrowRight' ? 1 : -1, open !== null);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      focusFirst.current = true;
      if (open === id) {
        bar.current
          ?.querySelector<HTMLElement>('[role="menu"] [data-enabled="true"]')
          ?.focus({ preventScroll: true });
        focusFirst.current = false;
      } else setOpen(id);
    } else if (e.key === 'Escape' && open !== null) {
      e.preventDefault();
      close(true);
    }
  };

  const onMenuKey = (e: KeyboardEvent, id: string) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-enabled="true"]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus({ preventScroll: true });
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      (e.key === 'Home' ? items[0] : items[items.length - 1])?.focus({ preventScroll: true });
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      moveTrigger(id, e.key === 'ArrowRight' ? 1 : -1, true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      triggers()
        .find((t) => t.dataset.menuTrigger === id)
        ?.focus({ preventScroll: true });
      close(true);
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  const choose = (entry: ItemEntry) => {
    if (entry.disabled) return;
    close(true);
    entry.run();
  };

  return (
    <div ref={bar} role="menubar" aria-label={label} className="menubar">
      {menus.map((menu) => {
        const triggerId = `${baseId}-${menu.id}`;
        const isOpen = open === menu.id;
        return (
          <div key={menu.id} className="relative">
            <button
              type="button"
              id={triggerId}
              role="menuitem"
              className="menubar-trigger"
              data-menu-trigger={menu.id}
              data-tour={menu.tour}
              aria-haspopup="menu"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : menu.id)}
              onMouseEnter={() => open !== null && setOpen(menu.id)}
              onKeyDown={(e) => onTriggerKey(e, menu.id)}
            >
              {menu.label}
            </button>
            {isOpen && (
              <div
                role="menu"
                aria-labelledby={triggerId}
                className="menu-popup"
                onKeyDown={(e) => onMenuKey(e, menu.id)}
              >
                {menu.entries.map((entry, i) => {
                  if (entry.kind === 'separator')
                    return <div key={`s${i}`} role="separator" className="menu-sep" />;
                  if (entry.kind === 'heading')
                    return (
                      <div key={`h${i}`} role="presentation" className="menu-heading">
                        {entry.label}
                      </div>
                    );
                  const role = ROLE[entry.role ?? 'item'];
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      role={role}
                      className="menu-item"
                      tabIndex={-1}
                      data-enabled={!entry.disabled}
                      aria-disabled={entry.disabled || undefined}
                      aria-checked={entry.role ? Boolean(entry.checked) : undefined}
                      aria-keyshortcuts={entry.shortcut}
                      onClick={() => choose(entry)}
                    >
                      <span className="menu-mark" aria-hidden="true">
                        {entry.checked ? (entry.role === 'radio' ? '●' : '✓') : ''}
                      </span>
                      <span className="menu-label">{entry.label}</span>
                      {entry.shortcut && (
                        <span className="menu-shortcut" aria-hidden="true">
                          {entry.shortcut}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
