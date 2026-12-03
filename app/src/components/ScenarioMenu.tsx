'use client';

import { useEffect, useRef, useState } from 'react';
import type { Recoverable, WorkbookState } from '@/engine/api';
import { engine } from '@/engine/client';
import { relativeTime } from '@/lib/describe';

export interface ScenarioMenuProps {
  state: WorkbookState;
  onSwitch(name: string): void;
  onCreate(name: string): Promise<boolean>;
  onRename(from: string, to: string): Promise<boolean>;
  onDelete(name: string): void;
  /** Merge that scenario into the current one. */
  onMerge(name: string): void;
  /** Bring back a deleted scenario (under `as` if its name is taken). */
  onRestore(name: string, as?: string): Promise<boolean>;
  /** Bring back discarded unsaved changes. */
  onRecoverDiscarded(id: string): Promise<boolean>;
}

function compared(ahead: number, behind: number, base: string): string {
  if (ahead === 0 && behind === 0) return `same as ${base}`;
  const parts: string[] = [];
  if (ahead) parts.push(`${ahead} ahead`);
  if (behind) parts.push(`${behind} behind`);
  return `${parts.join(', ')} of ${base}`;
}

/**
 * "Scenario (branch)" picker: shows every scenario with how far it is from the main one, and lets
 * you switch, create, rename and delete them.
 */
export function ScenarioMenu({
  state,
  onSwitch,
  onCreate,
  onRename,
  onDelete,
  onMerge,
  onRestore,
  onRecoverDiscarded,
}: ScenarioMenuProps) {
  const [open, setOpen] = useState(false);
  const [recoverable, setRecoverable] = useState<Recoverable | null>(null);
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const base = state.branches.find((b) => b.isDefault)?.name ?? 'main';
  const current = state.head.kind === 'branch' ? state.head.name : null;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    engine
      .recoverable()
      .then((r) => !cancelled && setRecoverable(r))
      .catch(() => !cancelled && setRecoverable(null));
    return () => {
      cancelled = true;
    };
  }, [open, state]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node))
        setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        className="btn"
        aria-expanded={open}
        aria-controls="scenario-panel"
        data-testid="scenario"
        data-tour="scenario"
        onClick={() => setOpen(!open)}
      >
        {current ? (
          <>
            Scenario (branch): <strong>{current}</strong>
          </>
        ) : (
          'Viewing an old version'
        )}
        <span aria-hidden>▾</span>
      </button>
      {open && (
        <div
          ref={panel}
          id="scenario-panel"
          role="region"
          aria-label="Scenarios"
          className="absolute left-0 z-20 mt-1 w-[26rem] space-y-3 rounded-lg border p-3 shadow-lg"
          style={{ background: 'var(--surface)', borderColor: 'var(--line-strong)' }}
        >
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            A scenario (branch) is a separate line of versions. Try an idea without touching {base},
            then compare or merge it.
          </p>
          <ul className="space-y-1" aria-label="All scenarios">
            {state.branches.map((b) => (
              <li
                key={b.name}
                className="flex items-center gap-2 rounded px-2 py-1"
                style={{ background: b.isCurrent ? 'var(--selection)' : undefined }}
              >
                {renaming?.from === b.name ? (
                  <form
                    className="flex flex-1 items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void onRename(renaming.from, renaming.to).then(
                        (ok) => ok && setRenaming(null),
                      );
                    }}
                  >
                    <label className="sr-only" htmlFor="rename-scenario">
                      New name for {b.name}
                    </label>
                    <input
                      id="rename-scenario"
                      autoFocus
                      className="field flex-1"
                      value={renaming.to}
                      onChange={(e) => setRenaming({ from: b.name, to: e.target.value })}
                    />
                    <button type="submit" className="btn">
                      Rename
                    </button>
                    <button type="button" className="btn" onClick={() => setRenaming(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <div className="flex-1">
                      <div className="font-medium">
                        {b.name}
                        {b.isCurrent && <span className="sr-only"> (current)</span>}
                        {b.isDefault && (
                          <span
                            className="ml-2 text-xs font-normal"
                            style={{ color: 'var(--muted)' }}
                          >
                            main scenario
                          </span>
                        )}
                      </div>
                      {!b.isDefault && (
                        <div className="text-xs" style={{ color: 'var(--muted)' }}>
                          {compared(b.ahead, b.behind, base)}
                        </div>
                      )}
                    </div>
                    {!b.isCurrent && (
                      <button
                        type="button"
                        className="btn"
                        aria-label={`Switch to ${b.name}`}
                        onClick={() => {
                          setOpen(false);
                          onSwitch(b.name);
                        }}
                      >
                        Switch
                      </button>
                    )}
                    {!b.isCurrent && current && (
                      <button
                        type="button"
                        className="btn"
                        aria-label={`Merge ${b.name} into ${current}`}
                        title={`Bring ${b.name}'s changes into ${current}`}
                        onClick={() => {
                          setOpen(false);
                          onMerge(b.name);
                        }}
                      >
                        Merge in
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn"
                      aria-label={`Rename ${b.name}`}
                      onClick={() => setRenaming({ from: b.name, to: b.name })}
                    >
                      Rename
                    </button>
                    {!b.isCurrent && !b.isDefault && (
                      <button
                        type="button"
                        className="btn"
                        aria-label={`Delete ${b.name}`}
                        onClick={() => {
                          setOpen(false);
                          onDelete(b.name);
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
          <form
            className="flex items-end gap-2 border-t pt-3"
            style={{ borderColor: 'var(--line)' }}
            onSubmit={(e) => {
              e.preventDefault();
              void onCreate(newName).then((ok) => {
                if (ok) {
                  setNewName('');
                  setOpen(false);
                }
              });
            }}
          >
            <label className="flex flex-1 flex-col gap-1 text-sm">
              New scenario from the current version
              <input
                className="field"
                placeholder="e.g. More hiring"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={newName.trim() === ''}>
              Create
            </button>
          </form>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            Unsaved changes come along to the new scenario.
          </p>
          {recoverable && recoverable.scenarios.length + recoverable.discarded.length > 0 && (
            <section
              aria-label="Recently deleted"
              className="space-y-1 border-t pt-3"
              style={{ borderColor: 'var(--line)' }}
            >
              <h3 className="text-sm font-semibold">Recently deleted</h3>
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                Kept for 30 days.
              </p>
              <ul className="space-y-1 text-sm" data-testid="recently-deleted">
                {recoverable.scenarios.map((r) => (
                  <li key={`s-${r.name}`} className="flex items-center gap-2">
                    <span className="flex-1">
                      Scenario <strong>{r.name}</strong>
                      <span className="block text-xs" style={{ color: 'var(--muted)' }}>
                        deleted {relativeTime(r.deletedAt)} · last version “{r.lastMessage}”
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn"
                      aria-label={`Bring back ${r.name}`}
                      onClick={() =>
                        void onRestore(
                          r.name,
                          r.nameTaken ? `${r.name} (restored)` : undefined,
                        ).then((ok) => ok && setOpen(false))
                      }
                    >
                      Bring back{r.nameTaken ? ' as a copy' : ''}
                    </button>
                  </li>
                ))}
                {recoverable.discarded.map((d) => (
                  <li key={`d-${d.id}`} className="flex items-center gap-2">
                    <span className="flex-1">
                      Discarded changes
                      <span className="block text-xs" style={{ color: 'var(--muted)' }}>
                        {relativeTime(d.discardedAt)} · {d.summary}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn"
                      aria-label={`Bring back discarded changes: ${d.summary}`}
                      disabled={state.head.kind !== 'branch'}
                      onClick={() =>
                        void onRecoverDiscarded(d.id).then((ok) => ok && setOpen(false))
                      }
                    >
                      Bring back
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
