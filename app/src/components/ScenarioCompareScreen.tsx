'use client';

import { useEffect, useRef, useState } from 'react';
import type { OutputPick, ScenarioComparison, WorkbookState } from '@/engine/api';
import { engine } from '@/engine/client';
import { parseAddress } from '@/lib/grid/geometry';

export interface ScenarioCompareScreenProps {
  state: WorkbookState;
  /** The sheet on screen, for addresses typed without a sheet name. */
  sheetId: string;
  onClose(): void;
}

/** Bar colours per scenario column. Decorative: the table next to the chart has every number. */
const BAR = [
  'var(--diff-impacted)',
  'var(--diff-changed)',
  'var(--diff-added)',
  'var(--header-ink)',
];

const fmtDelta = (n: number) =>
  `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/** Scenarios side by side: the key results (or chosen cells) in 2 to 4 scenarios, as a table and a chart. */
export function ScenarioCompareScreen({ state, sheetId, onClose }: ScenarioCompareScreenProps) {
  const current = state.head.kind === 'branch' ? state.head.name : null;
  const initial = [
    current ?? state.branches[0]!.name,
    ...state.branches.map((b) => b.name).filter((n) => n !== current),
  ].slice(0, 4);
  const [selected, setSelected] = useState<string[]>(initial);
  const [picks, setPicks] = useState<OutputPick[] | null>(null);
  const [result, setResult] = useState<ScenarioComparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const tooFew = selected.length < 2;

  useEffect(() => heading.current?.focus(), []);

  useEffect(() => {
    if (tooFew) {
      setResult(null);
      return;
    }
    let cancelled = false;
    engine
      .compareScenarios(selected, picks ?? undefined)
      .then((r) => {
        if (cancelled) return;
        setResult(r);
        setError(null);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [selected, picks, tooFew]);

  const toggle = (name: string, on: boolean) =>
    setSelected((list) => (on ? [...list, name].slice(0, 4) : list.filter((n) => n !== name)));

  const addCell = () => {
    setAddError(null);
    const text = address.trim();
    const bang = text.lastIndexOf('!');
    const sheetName = bang >= 0 ? text.slice(0, bang).replace(/^'|'$/g, '') : null;
    const sheet = sheetName
      ? state.sheets.find((s) => s.name.toLowerCase() === sheetName.toLowerCase())
      : state.sheets.find((s) => s.id === sheetId);
    const pos = parseAddress(bang >= 0 ? text.slice(bang + 1) : text);
    if (!sheet || !pos || pos.row >= sheet.rowCount || pos.col >= sheet.colCount) {
      setAddError('Type a cell such as F16 or Plan!F16.');
      return;
    }
    const base: OutputPick[] =
      picks ??
      (result?.outputs ?? []).map((o) => {
        const s = state.sheets.find((x) => x.id === o.sheetId)!;
        const p = parseAddress(o.address)!;
        return { sheetId: s.id, row: p.row, col: p.col };
      });
    if (!base.some((p) => p.sheetId === sheet.id && p.row === pos.row && p.col === pos.col))
      setPicks([...base, { sheetId: sheet.id, ...pos }]);
    setAddress('');
  };

  const removeCell = (index: number) => {
    const base: OutputPick[] =
      picks ??
      (result?.outputs ?? []).map((o) => ({ sheetId: o.sheetId, ...parseAddress(o.address)! }));
    setPicks(base.filter((_, i) => i !== index));
  };

  return (
    <section
      aria-labelledby="scenarios-heading"
      className="screen-in flex min-h-0 flex-1 flex-col"
      style={{ background: 'var(--paper)' }}
    >
      <div
        className="flex flex-wrap items-center gap-3 border-b px-4 py-3"
        style={{ borderColor: 'var(--line)' }}
      >
        <h2
          id="scenarios-heading"
          ref={heading}
          tabIndex={-1}
          className="text-lg font-semibold outline-none"
        >
          Compare scenarios
        </h2>
        <button type="button" className="btn ml-auto" onClick={onClose}>
          Back to the sheet
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-5xl space-y-5 px-4 py-4 text-sm">
          <fieldset className="space-y-2">
            <legend className="font-medium">Scenarios to compare (2 to 4)</legend>
            <div className="flex flex-wrap gap-3">
              {state.branches.map((b) => {
                const checked = selected.includes(b.name);
                return (
                  <label key={b.name} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!checked && selected.length >= 4}
                      onChange={(e) => toggle(b.name, e.target.checked)}
                    />
                    {b.name}
                    {b.isCurrent && <span style={{ color: 'var(--muted)' }}>(on screen)</span>}
                  </label>
                );
              })}
            </div>
            {state.branches.length < 2 && (
              <p style={{ color: 'var(--muted)' }}>
                There is only one scenario. Create another from the scenario menu to try a different
                set of numbers, then compare them here.
              </p>
            )}
            {tooFew && state.branches.length >= 2 && (
              <p style={{ color: 'var(--muted)' }}>Choose at least two scenarios.</p>
            )}
          </fieldset>

          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              addCell();
            }}
          >
            <label className="flex flex-col gap-1">
              Add a cell to compare
              <input
                className="field font-figures w-48"
                placeholder="e.g. Plan!F16"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </label>
            <button type="submit" className="btn" disabled={address.trim() === ''}>
              Add
            </button>
            {picks !== null && (
              <button type="button" className="btn" onClick={() => setPicks(null)}>
                Back to the key results
              </button>
            )}
            {addError && (
              <p role="alert" className="w-full" style={{ color: 'var(--danger)' }}>
                {addError}
              </p>
            )}
          </form>

          {error && (
            <p role="alert" style={{ color: 'var(--danger)' }}>
              {error}
            </p>
          )}

          {result && (
            <>
              <p style={{ color: 'var(--muted)' }}>
                {result.suggested
                  ? 'Showing the key results: calculated cells that nothing else uses. Add any cell above.'
                  : 'Showing the cells you chose.'}{' '}
                Differences are against {result.scenarios[0]!.name}.
              </p>
              {result.outputs.length === 0 ? (
                <p data-testid="scenario-empty">
                  There are no calculated results to compare yet. Add a cell above.
                </p>
              ) : (
                <>
                  <table className="w-full text-left" data-testid="scenario-table">
                    <thead style={{ color: 'var(--muted)' }}>
                      <tr>
                        <th className="py-1 font-normal">Result</th>
                        {result.scenarios.map((s) => (
                          <th key={s.name} className="py-1 text-right font-normal">
                            {s.name}
                            {s.unsaved ? ' (unsaved)' : ''}
                          </th>
                        ))}
                        <th className="py-1">
                          <span className="sr-only">Remove</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.outputs.map((o, i) => {
                        const first = o.values[0]!.number;
                        return (
                          <tr
                            key={`${o.sheetId}!${o.address}`}
                            className="border-t align-top"
                            style={{ borderColor: 'var(--line)' }}
                          >
                            <th scope="row" className="py-1.5 pr-3 text-left font-medium">
                              {o.label}
                              <span
                                className="font-figures block text-xs font-normal"
                                style={{ color: 'var(--muted)' }}
                              >
                                {o.sheetName}!{o.address}
                              </span>
                            </th>
                            {o.values.map((v, j) => (
                              <td key={j} className="font-figures py-1.5 text-right">
                                {v.display}
                                {j > 0 && first !== null && v.number !== null && (
                                  <span className="block text-xs" style={{ color: 'var(--muted)' }}>
                                    {fmtDelta(v.number - first)}
                                  </span>
                                )}
                              </td>
                            ))}
                            <td className="py-1.5 pl-2 text-right">
                              <button
                                type="button"
                                className="btn"
                                aria-label={`Stop comparing ${o.label}`}
                                onClick={() => removeCell(i)}
                              >
                                ×
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  <div aria-hidden className="space-y-4" data-testid="scenario-chart">
                    <div className="flex flex-wrap gap-3 text-xs">
                      {result.scenarios.map((s, j) => (
                        <span key={s.name} className="flex items-center gap-1">
                          <span
                            className="inline-block h-3 w-3 rounded-sm"
                            style={{ background: BAR[j] }}
                          />
                          {s.name}
                        </span>
                      ))}
                    </div>
                    {result.outputs.map((o) => {
                      const max = Math.max(...o.values.map((v) => Math.abs(v.number ?? 0)), 1e-9);
                      if (o.values.every((v) => v.number === null)) return null;
                      return (
                        <div key={`chart-${o.sheetId}!${o.address}`}>
                          <div className="mb-1 font-medium">{o.label}</div>
                          {o.values.map((v, j) => {
                            const width = v.number === null ? 0 : (Math.abs(v.number) / max) * 100;
                            return (
                              <div key={j} className="flex items-center gap-2">
                                <div
                                  className="h-4 flex-1 rounded-sm"
                                  style={{ background: 'var(--line)' }}
                                >
                                  <div
                                    className="h-4 rounded-sm"
                                    style={{
                                      width: `${width}%`,
                                      background:
                                        (v.number ?? 0) < 0 ? 'var(--diff-removed)' : BAR[j],
                                    }}
                                  />
                                </div>
                                <span className="font-figures w-28 text-right text-xs">
                                  {v.display}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
