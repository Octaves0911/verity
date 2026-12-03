'use client';

import { Narration } from './Narration';
import { useEffect, useMemo, useState } from 'react';
import type {
  CompareView,
  DiffCellView,
  DiffKind,
  DiffSheetView,
  VersionRef,
  WorkbookState,
} from '@/engine/api';
import { engine } from '@/engine/client';
import { plural } from '@/lib/describe';

export const DIFF_LEGEND: Record<DiffKind, { symbol: string; label: string; help: string }> = {
  changed: { symbol: '~', label: 'Changed', help: 'edited value or formula' },
  added: { symbol: '+', label: 'Added', help: 'was empty' },
  removed: { symbol: '−', label: 'Removed', help: 'was cleared' },
  impacted: { symbol: '→', label: 'Impacted', help: 'not edited, but its result moved' },
};

/** The version on the other side of the comparison ("what's on screen" is always the newer side). */
export type CompareBase =
  { kind: 'saved' } | { kind: 'branch'; name: string } | { kind: 'commit'; hash: string };

export interface ComparePanelProps {
  state: WorkbookState;
  base: CompareBase;
  highlight: boolean;
  onBaseChange(base: CompareBase): void;
  onHighlightChange(on: boolean): void;
  onResult(view: CompareView | null): void;
  onGoTo(sheetId: string, row: number, col: number): void;
  onClose(): void;
}

const fmtDelta = (n: number) =>
  `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const fmtPct = (p: number | null) =>
  p === null ? '' : ` (${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.round(Math.abs(p) * 1000) / 10}%)`;

function baseRef(base: CompareBase, state: WorkbookState): VersionRef {
  if (base.kind === 'branch') return { kind: 'branch', name: base.name };
  if (base.kind === 'commit') return { kind: 'commit', hash: base.hash };
  return { kind: 'commit', hash: state.headCommit };
}

function baseLabel(base: CompareBase, state: WorkbookState): string {
  if (base.kind === 'branch') return `the scenario ${base.name}`;
  if (base.kind === 'commit') return `version ${base.hash.slice(0, 8)}`;
  return state.head.kind === 'branch' ? 'the last saved version' : 'this version';
}

function structureLine(s: DiffSheetView): string | null {
  const parts: string[] = [];
  if (s.status === 'added') return 'New sheet';
  if (s.status === 'removed') return 'Sheet deleted';
  if (s.renamedFrom) parts.push(`renamed from ${s.renamedFrom}`);
  if (s.rowsInserted) parts.push(`${plural(s.rowsInserted, 'row')} inserted`);
  if (s.rowsDeleted) parts.push(`${plural(s.rowsDeleted, 'row')} deleted`);
  if (s.colsInserted) parts.push(`${plural(s.colsInserted, 'column')} inserted`);
  if (s.colsDeleted) parts.push(`${plural(s.colsDeleted, 'column')} deleted`);
  if (s.rowsMoved + s.colsMoved) parts.push('rows or columns moved');
  return parts.length ? parts.join(', ') : null;
}

function Swatch({ kind }: { kind: DiffKind }) {
  return (
    <span
      aria-hidden
      className="diff-swatch"
      style={{
        background: `var(--diff-${kind}-soft)`,
        color: `var(--diff-${kind})`,
        border: `1px solid var(--diff-${kind})`,
      }}
    >
      {DIFF_LEGEND[kind].symbol}
    </span>
  );
}

export function ComparePanel(props: ComparePanelProps) {
  const { state, base, highlight, onResult } = props;
  const [view, setView] = useState<CompareView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = baseRef(base, state);
  const refKey = JSON.stringify(ref);

  // Recompute after every change on screen (the state object changes with each edit).
  useEffect(() => {
    let cancelled = false;
    setError(null);
    const timer = setTimeout(() => {
      engine
        .compare(JSON.parse(refKey) as VersionRef, { kind: 'working' })
        .then((v) => {
          if (cancelled) return;
          setView(v);
          onResult(v);
        })
        .catch((e: Error) => {
          if (cancelled) return;
          setError(e.message);
          setView(null);
          onResult(null);
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [refKey, state, onResult]);

  const counts = useMemo(() => {
    const c: Record<DiffKind, number> = { changed: 0, added: 0, removed: 0, impacted: 0 };
    for (const s of view?.sheets ?? []) {
      for (const cell of s.edited) c[cell.kind]++;
      c.impacted += s.impacted.length;
    }
    return c;
  }, [view]);

  const topImpacted = useMemo(() => {
    const all: Array<DiffCellView & { sheetId: string; sheetName: string }> = [];
    for (const s of view?.sheets ?? [])
      for (const c of s.impacted) all.push({ ...c, sheetId: s.sheetId, sheetName: s.name });
    // Key results first (what the model is for, such as runway), then everything else by size.
    return all
      .sort(
        (a, b) =>
          Number(Boolean(b.isOutput)) - Number(Boolean(a.isOutput)) ||
          Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0),
      )
      .slice(0, 25);
  }, [view]);

  const others = state.branches.filter((b) => !b.isCurrent);
  const selectValue =
    base.kind === 'branch'
      ? `branch:${base.name}`
      : base.kind === 'commit'
        ? `commit:${base.hash}`
        : 'saved';
  const empty =
    view !== null &&
    view.counts.edited === 0 &&
    view.counts.impacted === 0 &&
    view.sheets.length === 0;
  const multiSheet = (view?.sheets.length ?? 0) > 1;

  const goTo = (sheetId: string, cell: { row: number | null; col: number | null }) => {
    if (cell.row !== null && cell.col !== null) props.onGoTo(sheetId, cell.row, cell.col);
  };

  return (
    <aside
      id="compare-panel"
      aria-label="Compare"
      className="flex h-full min-h-0 w-[420px] flex-none flex-col overflow-hidden border-l"
      style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}
    >
      <div
        className="flex items-center gap-2 border-b px-3 py-2"
        style={{ borderColor: 'var(--line)' }}
      >
        <h2 className="font-semibold">Compare (diff)</h2>
        <button
          type="button"
          className="btn ml-auto"
          onClick={props.onClose}
          aria-label="Close compare"
        >
          Close
        </button>
      </div>

      <div className="space-y-2 border-b px-3 py-2 text-sm" style={{ borderColor: 'var(--line)' }}>
        <label className="flex flex-col gap-1">
          What&apos;s on screen, compared with
          <select
            className="field"
            value={selectValue}
            onChange={(e) => {
              const v = e.target.value;
              props.onBaseChange(
                v === 'saved'
                  ? { kind: 'saved' }
                  : v.startsWith('branch:')
                    ? { kind: 'branch', name: v.slice(7) }
                    : { kind: 'commit', hash: v.slice(7) },
              );
            }}
          >
            <option value="saved">
              {state.head.kind === 'branch'
                ? 'The last saved version (my unsaved changes)'
                : 'This version'}
            </option>
            {others.map((b) => (
              <option key={b.name} value={`branch:${b.name}`}>
                The scenario {b.name}
              </option>
            ))}
            {base.kind === 'commit' && (
              <option value={selectValue}>Version {base.hash.slice(0, 8)}</option>
            )}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={highlight}
            onChange={(e) => props.onHighlightChange(e.target.checked)}
          />
          Highlight changes on the grid
        </label>
        <ul aria-label="Legend" className="grid grid-cols-2 gap-1" data-testid="diff-legend">
          {(Object.keys(DIFF_LEGEND) as DiffKind[]).map((kind) => (
            <li key={kind} className="flex items-center gap-1.5" title={DIFF_LEGEND[kind].help}>
              <Swatch kind={kind} />
              <span>
                {DIFF_LEGEND[kind].label} <span className="font-figures">({counts[kind]})</span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div
        className="min-h-0 flex-1 space-y-4 overflow-auto px-3 py-3 text-sm"
        aria-live="polite"
        aria-busy={view === null && !error}
      >
        {error ? (
          <p role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        ) : view === null ? (
          <p>Comparing…</p>
        ) : empty ? (
          <p data-testid="compare-empty" style={{ color: 'var(--muted)' }}>
            No differences from {baseLabel(base, state)}.
          </p>
        ) : (
          <>
            <p data-testid="compare-summary">
              Compared with {baseLabel(base, state)}: {plural(view.counts.edited, 'cell')} edited,{' '}
              {plural(view.counts.impacted, 'calculated cell')} moved
              {view.risks.length ? `, ${plural(view.risks.length, 'thing')} to check` : ''}.
            </p>

            <Narration view={view} />

            {view.risks.length > 0 && (
              <section aria-labelledby="risks-heading" className="space-y-1">
                <h3 id="risks-heading" className="font-semibold">
                  Things to check
                </h3>
                <ul className="space-y-1" data-testid="risk-list">
                  {view.risks.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        className="w-full rounded border px-2 py-1.5 text-left"
                        style={{
                          borderColor:
                            r.severity === 'warning' ? 'var(--diff-changed)' : 'var(--line-strong)',
                          background:
                            r.severity === 'warning'
                              ? 'var(--diff-changed-soft)'
                              : 'var(--surface)',
                        }}
                        onClick={() => goTo(r.sheetId, r)}
                      >
                        <span className="font-medium">
                          {r.severity === 'warning' ? '⚠ Check' : 'ⓘ Note'}:{' '}
                        </span>
                        <span className="font-figures">
                          {r.sheetName}!{r.address}
                        </span>{' '}
                        — {r.message}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {topImpacted.length > 0 && (
              <section aria-labelledby="impact-heading" className="space-y-1">
                <h3 id="impact-heading" className="font-semibold">
                  Numbers that moved
                </h3>
                <table className="w-full text-left" data-testid="impact-table">
                  <thead style={{ color: 'var(--muted)' }}>
                    <tr>
                      <th className="py-1 font-normal">Cell</th>
                      <th className="py-1 text-right font-normal">Before</th>
                      <th className="py-1 text-right font-normal">After</th>
                      <th className="py-1 text-right font-normal">Change</th>
                      <th className="py-1 font-normal">
                        <span className="sr-only">Key result</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="font-figures">
                    {topImpacted.map((c) => (
                      <tr
                        key={`${c.sheetId}:${c.address}`}
                        className="border-t"
                        style={{ borderColor: 'var(--line)' }}
                      >
                        <td className="py-1">
                          <button
                            type="button"
                            className="underline-offset-2 hover:underline"
                            onClick={() => goTo(c.sheetId, c)}
                          >
                            <Swatch kind="impacted" /> {multiSheet ? `${c.sheetName}!` : ''}
                            {c.address}
                          </button>
                        </td>
                        <td className="py-1 text-right">{c.before}</td>
                        <td className="py-1 text-right">{c.after}</td>
                        <td className="py-1 text-right">
                          {c.delta === null ? '' : `${fmtDelta(c.delta)}${fmtPct(c.percent)}`}
                        </td>
                        <td className="py-1 pl-1 text-xs" style={{ color: 'var(--muted)' }}>
                          {c.isOutput ? 'result' : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {view.counts.impacted > topImpacted.length && (
                  <p style={{ color: 'var(--muted)' }}>
                    Showing the {topImpacted.length} biggest of {view.counts.impacted} changes.
                  </p>
                )}
              </section>
            )}

            {view.sheets.map((s) => {
              const structure = structureLine(s);
              if (!structure && s.edited.length === 0) return null;
              return (
                <section key={s.sheetId} aria-label={`Edits on ${s.name}`} className="space-y-1">
                  <h3 className="font-semibold">Edits on {s.name}</h3>
                  {structure && <p data-testid="structure-line">{structure}.</p>}
                  {s.edited.length > 0 && (
                    <table className="w-full text-left" data-testid="edit-table">
                      <thead style={{ color: 'var(--muted)' }}>
                        <tr>
                          <th className="py-1 font-normal">Cell</th>
                          <th className="py-1 font-normal">Before</th>
                          <th className="py-1 font-normal">After</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.edited.map((c) => (
                          <tr
                            key={c.address}
                            className="border-t align-top"
                            style={{ borderColor: 'var(--line)' }}
                          >
                            <td className="py-1 pr-2">
                              <button
                                type="button"
                                className="font-figures whitespace-nowrap underline-offset-2 hover:underline"
                                onClick={() => goTo(s.sheetId, c)}
                              >
                                <Swatch kind={c.kind} /> {c.address}
                              </button>
                            </td>
                            <td className="font-figures break-all py-1 pr-2">
                              {c.beforeInput || <em style={{ color: 'var(--muted)' }}>empty</em>}
                            </td>
                            <td className="font-figures break-all py-1">
                              {c.afterInput || <em style={{ color: 'var(--muted)' }}>empty</em>}
                              {c.formula === 'removed' && (
                                <div className="text-xs" style={{ color: 'var(--diff-changed)' }}>
                                  formula replaced by a value
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              );
            })}
            {view.truncated && (
              <p style={{ color: 'var(--muted)' }}>
                Long lists were shortened; the counts above are complete.
              </p>
            )}
            {view.volatileSkipped > 0 && (
              <p style={{ color: 'var(--muted)' }}>
                {plural(view.volatileSkipped, 'cell')} that depend on NOW(), TODAY() or RAND() are
                left out, as they change every time.
              </p>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
