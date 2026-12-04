'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { MenuDef } from './MenuBar';

export interface Command {
  id: string;
  label: string;
  /** The menu it lives in, shown as a hint. */
  group: string;
  shortcut?: string;
  keywords?: string;
  run(): void;
}

/** Every enabled command of the menus, flattened. */
export function commandsOf(menus: MenuDef[]): Command[] {
  const out: Command[] = [];
  for (const menu of menus)
    for (const entry of menu.entries)
      if (entry.kind === 'item' && !entry.disabled)
        out.push({
          id: `${menu.id}:${entry.id}`,
          label: entry.label,
          group: menu.label,
          ...(entry.shortcut ? { shortcut: entry.shortcut } : {}),
          ...(entry.keywords ? { keywords: entry.keywords } : {}),
          run: entry.run,
        });
  return out;
}

/** Ranks a command for a query: 0 = not a match; higher is better. Every word must match. */
export function score(command: Command, query: string): number {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1;
  const label = command.label.toLowerCase();
  const extra = `${command.group} ${command.keywords ?? ''}`.toLowerCase();
  let total = 0;
  for (const word of words) {
    if (label.startsWith(word)) total += 4;
    else if (label.split(/[\s(]+/).some((w) => w.startsWith(word))) total += 3;
    else if (label.includes(word)) total += 2;
    else if (extra.includes(word)) total += 1;
    else return 0;
  }
  return total;
}

/**
 * Search and run any command by typing (Ctrl or ⌘ + K). The quick way to reach everything in the
 * menus without hunting through them.
 */
export function CommandPalette({
  open,
  commands,
  onClose,
}: {
  open: boolean;
  commands: Command[];
  onClose(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery('');
      setActive(0);
      dialog.showModal();
      input.current?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const results = useMemo(
    () =>
      commands
        .map((command) => ({ command, rank: score(command, query) }))
        .filter((r) => r.rank > 0)
        .sort((a, b) => b.rank - a.rank)
        .map((r) => r.command)
        .slice(0, 12),
    [commands, query],
  );

  const run = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    command.run();
  };

  const activeId = results[active] ? `${listId}-${active}` : undefined;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="palette"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="palette-body">
        <h2 id={titleId} className="sr-only">
          Search commands
        </h2>
        <input
          ref={input}
          className="palette-input"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={activeId}
          aria-label="Search commands"
          placeholder="Type a command, for example “history” or “insert row”"
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (results.length)
                setActive(
                  (a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length,
                );
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(results[active]);
            }
          }}
        />
        <ul id={listId} role="listbox" aria-label="Commands" className="palette-list">
          {results.length === 0 ? (
            <li className="palette-empty" role="presentation">
              No command matches “{query}”.
            </li>
          ) : (
            results.map((command, i) => (
              <li
                key={command.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className="palette-option"
                data-active={i === active || undefined}
                onMouseMove={() => setActive(i)}
                onClick={() => run(command)}
              >
                <span>{command.label}</span>
                <span className="palette-group">{command.group}</span>
                {command.shortcut && (
                  <kbd className="palette-kbd" aria-hidden="true">
                    {command.shortcut}
                  </kbd>
                )}
              </li>
            ))
          )}
        </ul>
        <p className="palette-hint">↑ ↓ to choose · Enter to run · Esc to close</p>
      </div>
    </dialog>
  );
}
