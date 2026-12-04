'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { BisectView, CheckOp, LogItem, WorkbookState } from '@/engine/api';
import { CHECK_OPS } from '@/engine/check-ops';
import { engine } from '@/engine/client';
import { relativeTime } from '@/lib/describe';
import { haunt } from '@/lib/haunt';

export interface BisectScreenProps {
  state: WorkbookState;
  /** The cell to start with, for example "Plan!F16". */
  initialCell: string;
  onClose(): void;
  onOpenVersion(hash: string): void;
  onUndo(hash: string): void;
  /** Show the checked cell on the grid with its history. */
  onShowCell(sheetId: string, row: number, col: number): void;
}

/** Versions the current one is built on, newest first (the current one included). */
function lineage(log: LogItem[], head: string): LogItem[] {
  const byHash = new Map(log.map((item) => [item.hash, item]));
  const keep = new Set<string>();
  const stack = [head];
  while (stack.length) {
    const hash = stack.pop()!;
    if (keep.has(hash)) continue;
    keep.add(hash);
    stack.push(...(byHash.get(hash)?.parents ?? []));
  }
  return log.filter((item) => keep.has(item.hash));
}

function Verdict({ good }: { good: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border px-2 text-xs font-medium"
      style={{
        borderColor: good ? 'var(--diff-added)' : 'var(--diff-removed)',
        color: good ? 'var(--diff-added)' : 'var(--diff-removed)',
        background: good ? 'var(--diff-added-soft)' : 'var(--diff-removed-soft)',
      }}
    >
      <span aria-hidden="true">{good ? '✓' : '✗'}</span>
      {good ? 'passes' : 'fails'}
    </span>
  );
}

/**
 * "Find what broke it" (bisect): pick a version where a cell was right and one where it is wrong,
 * say what "right" means, and the engine finds the first version where it went wrong by checking
 * the versions in between, halving the search each time.
 */
export function BisectScreen(props: BisectScreenProps) {
  const { state } = props;
  const heading = useRef<HTMLHeadingElement>(null);
  const [log, setLog] = useState<LogItem[] | null>(null);
  const [cell, setCell] = useState(props.initialCell);
  const [op, setOp] = useState<CheckOp>('>=');
  const [value, setValue] = useState('');
  const [good, setGood] = useState('');
  const [bad, setBad] = useState(state.headCommit);
  const [result, setResult] = useState<BisectView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    engine
      .log()
      .then(setLog)
      .catch((e: Error) => setError(e.message));
  }, [state.headCommit]);

  const versions = useMemo(
    () => (log ? lineage(log, state.headCommit) : []),
    [log, state.headCommit],
  );
  // Start with the oldest version as "good" and the one open now as "bad".
  useEffect(() => {
    if (versions.length && !versions.some((v) => v.hash === good))
      setGood(versions[versions.length - 1]!.hash);
  }, [versions, good]);

  const run = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const found = await engine.bisect({ good, bad, cell, op, value });
      setResult(found);
      if (found.status === 'found') haunt({ kind: 'found' });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const label = (v: LogItem) =>
    `${v.message} · ${v.author.name} · ${relativeTime(v.timestamp)} (${v.hash.slice(0, 8)})`;
  const tooFew = log !== null && versions.length < 2;

  return (
    <section
      aria-labelledby="bisect-heading"
      className="screen-in flex min-h-0 flex-1 flex-col"
      style={{ background: 'var(--paper)' }}
    >
      <div
        className="flex flex-wrap items-center gap-3 border-b px-4 py-3"
        style={{ borderColor: 'var(--line)' }}
      >
        <h2
          id="bisect-heading"
          ref={heading}
          tabIndex={-1}
          className="text-lg font-semibold outline-none"
        >
          Find what broke it (bisect)
        </h2>
        <button type="button" className="btn ml-auto" onClick={props.onClose}>
          Back to the sheet
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-4xl space-y-5 px-4 py-4 text-sm">
          <p style={{ color: 'var(--muted)' }}>
            A number looks wrong? Say which cell, what it should be, and a version where it was
            still right. Verity checks the versions in between, halving the search each time, and
            shows the first one where it went wrong.
          </p>

          {log === null && !error ? (
            <p aria-busy="true">Loading versions…</p>
          ) : tooFew ? (
            <p data-testid="bisect-too-few" style={{ color: 'var(--muted)' }}>
              There is only one saved version so far, so there is nothing to search. Save a few
              versions first.
            </p>
          ) : (
            <form
              className="space-y-3 rounded-lg border p-4"
              style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}
              onSubmit={(e) => {
                e.preventDefault();
                void run();
              }}
            >
              <fieldset className="flex flex-wrap items-end gap-3">
                <legend className="mb-1 font-medium">The check</legend>
                <label className="flex flex-col gap-1">
                  Cell
                  <input
                    className="field font-figures w-36"
                    value={cell}
                    onChange={(e) => setCell(e.target.value)}
                    placeholder="Plan!F16"
                    required
                  />
                </label>
                <label className="flex flex-col gap-1">
                  should be
                  <select
                    className="field"
                    value={op}
                    onChange={(e) => setOp(e.target.value as CheckOp)}
                  >
                    {(Object.keys(CHECK_OPS) as CheckOp[]).map((k) => (
                      <option key={k} value={k}>
                        {CHECK_OPS[k]}
                      </option>
                    ))}
                  </select>
                </label>
                {op !== 'no-error' && (
                  <label className="flex flex-col gap-1">
                    Value
                    <input
                      className="field font-figures w-32"
                      value={value}
                      onChange={(e) => setValue(e.target.value)}
                      required
                    />
                  </label>
                )}
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  Still right in (good)
                  <select className="field" value={good} onChange={(e) => setGood(e.target.value)}>
                    {versions.map((v) => (
                      <option key={v.hash} value={v.hash}>
                        {label(v)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  Wrong in (bad)
                  <select className="field" value={bad} onChange={(e) => setBad(e.target.value)}>
                    {versions.map((v) => (
                      <option key={v.hash} value={v.hash}>
                        {v.hash === state.headCommit ? 'The version open now: ' : ''}
                        {label(v)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {state.dirty && (
                <p style={{ color: 'var(--muted)' }}>
                  Unsaved changes are not searched; only saved versions are.
                </p>
              )}
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busy || good === bad || cell.trim() === ''}
              >
                {busy ? 'Searching…' : 'Find the version'}
              </button>
            </form>
          )}

          {error && (
            <p
              role="alert"
              className="rounded border p-3"
              style={{ borderColor: 'var(--danger)', background: 'var(--danger-soft)' }}
            >
              {error}
            </p>
          )}

          {result && (
            <div className="space-y-4" aria-live="polite" data-testid="bisect-result">
              {result.status === 'invalid' ? (
                <p role="alert" style={{ color: 'var(--danger)' }}>
                  {result.error}
                </p>
              ) : result.status === 'not-ancestor' ? (
                <p>
                  The “still right” version must be older than the “wrong” one, in the same line of
                  versions.
                </p>
              ) : result.status === 'bad-passes' ? (
                <p>
                  {result.check} already in the version marked wrong, so nothing broke it. Check the
                  cell and the value.
                </p>
              ) : result.status === 'good-fails' ? (
                <p>
                  {result.check} is not true in the version marked right either. Pick an older
                  version as “still right”.
                </p>
              ) : (
                result.firstBad && (
                  <article
                    aria-labelledby="bisect-found"
                    className="space-y-2 rounded-lg border p-4"
                    style={{
                      borderColor: 'var(--diff-removed)',
                      background: 'var(--diff-removed-soft)',
                    }}
                    data-testid="bisect-found"
                  >
                    <h3 id="bisect-found" className="font-semibold">
                      It broke in “{result.firstBad.message}”
                    </h3>
                    <p>
                      {result.firstBad.author.name}, {relativeTime(result.firstBad.timestamp)},
                      version{' '}
                      <span className="font-figures">{result.firstBad.commit.slice(0, 8)}</span>.
                    </p>
                    <p>
                      Check: {result.check}. It was{' '}
                      <span className="font-figures">{result.lastGood?.value}</span> in the version
                      before and <span className="font-figures">{result.firstBad.value}</span> here.
                    </p>
                    <p style={{ color: 'var(--muted)' }}>
                      Found among {result.searched} versions with {result.steps.length} checks.
                    </p>
                    {result.changes && result.changes.length > 0 && (
                      <div className="space-y-1">
                        <h4 className="font-medium">What that version edited</h4>
                        <ul className="space-y-1" data-testid="bisect-changes">
                          {result.changes.map((c) => (
                            <li key={c.ref} className="flex flex-wrap items-center gap-2">
                              <span className="font-figures">
                                {c.label ? `${c.label} (${c.ref})` : c.ref}: {c.before || '(empty)'}{' '}
                                → {c.after || '(empty)'}
                              </span>
                              {c.row !== null && c.col !== null && (
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() => props.onShowCell(c.sheetId, c.row!, c.col!)}
                                >
                                  Who changed it?<span className="sr-only"> ({c.ref})</span>
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => props.onOpenVersion(result.firstBad!.commit)}
                      >
                        Open this version
                      </button>
                      {result.sheetId !== undefined && (
                        <button
                          type="button"
                          className="btn"
                          onClick={() =>
                            props.onShowCell(result.sheetId!, result.row!, result.col!)
                          }
                        >
                          Show the cell and its history
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={state.head.kind !== 'branch'}
                        onClick={() => props.onUndo(result.firstBad!.commit)}
                      >
                        Undo this version…
                      </button>
                    </div>
                  </article>
                )
              )}

              {result.status !== 'invalid' && result.steps.length > 0 && (
                <section aria-labelledby="bisect-steps" className="space-y-2">
                  <h3 id="bisect-steps" className="font-semibold">
                    Versions checked, in order
                  </h3>
                  <table className="w-full border-collapse text-left" data-testid="bisect-steps">
                    <thead>
                      <tr style={{ color: 'var(--muted)' }}>
                        <th className="py-1 pr-3 font-medium">Version</th>
                        <th className="py-1 pr-3 font-medium">Value</th>
                        <th className="py-1 font-medium">Check</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.steps.map((s, i) => (
                        <tr
                          key={`${s.commit}-${i}`}
                          className="border-t"
                          style={{ borderColor: 'var(--line)' }}
                        >
                          <td className="py-1 pr-3">
                            {s.message}{' '}
                            <span
                              className="font-figures text-xs"
                              style={{ color: 'var(--muted)' }}
                            >
                              {s.commit.slice(0, 8)}
                            </span>
                          </td>
                          <td className="font-figures py-1 pr-3">{s.value}</td>
                          <td className="py-1">
                            <Verdict good={s.good} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
