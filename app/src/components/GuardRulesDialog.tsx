'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { NewRuleInput, RuleOriginView, RuleView } from '@/engine/api';
import { CHECK_OPS } from '@/engine/check-ops';
import { engine } from '@/engine/client';
import { relativeTime } from '@/lib/describe';
import { haunt } from '@/lib/haunt';

export interface GuardRulesDialogProps {
  open: boolean;
  /** Changes whenever the sheet changes, so results stay current. */
  version: unknown;
  /** The range to start a new rule with, for example "Plan!F2:F13". */
  suggestedRange: string;
  onClose(): void;
  onGoTo(sheetId: string, row: number, col: number): void;
  onOpenVersion(hash: string): void;
  onUndo(hash: string): void;
}

type Op = NewRuleInput['op'];
const OPS: Op[] = ['>=', '>', '<=', '<', '=', '!='];

function Status({ status }: { status: RuleView['status'] }) {
  const look = {
    pass: { kind: 'added', symbol: '✓', text: 'passes' },
    fail: { kind: 'removed', symbol: '✗', text: 'fails' },
    missing: { kind: 'changed', symbol: '?', text: 'range deleted' },
  }[status];
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border px-2 text-xs font-medium"
      style={{
        borderColor: `var(--diff-${look.kind})`,
        color: `var(--diff-${look.kind})`,
        background: `var(--diff-${look.kind}-soft)`,
      }}
    >
      <span aria-hidden="true">{look.symbol}</span>
      {look.text}
    </span>
  );
}

/**
 * Guard rules (invariants) such as "cash is at least 0 in every month". They are checked on what
 * is on screen, when saving, when merging (a merge that breaks one needs a tick) and in proposals.
 */
export function GuardRulesDialog(props: GuardRulesDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [rules, setRules] = useState<RuleView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [origins, setOrigins] = useState<Record<string, RuleOriginView | 'busy'>>({});
  const [form, setForm] = useState({
    name: '',
    range: props.suggestedRange,
    measure: 'each' as NewRuleInput['measure'],
    op: '>=' as Op,
    value: '0',
  });

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (props.open && !dialog.open) {
      dialog.showModal();
      setForm((f) => ({ ...f, range: props.suggestedRange }));
      setOrigins({});
    }
    if (!props.open && dialog.open) dialog.close();
  }, [props.open, props.suggestedRange]);

  useEffect(() => {
    if (!props.open) return;
    engine
      .listRules()
      .then(setRules)
      .catch((e: Error) => setError(e.message));
  }, [props.open, props.version]);

  const add = async () => {
    setError(null);
    const value = Number(form.value.replace(/,/g, ''));
    try {
      setRules(
        await engine.addRule({
          name: form.name,
          range: form.range,
          measure: form.measure,
          op: form.op,
          value,
        }),
      );
      setForm((f) => ({ ...f, name: '' }));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const findOrigin = async (id: string) => {
    setOrigins((o) => ({ ...o, [id]: 'busy' }));
    try {
      const origin = await engine.ruleOrigin(id);
      setOrigins((o) => ({ ...o, [id]: origin }));
      if (origin.status === 'found') haunt({ kind: 'found' });
    } catch (e) {
      setError((e as Error).message);
      setOrigins((o) => {
        const next = { ...o };
        delete next[id];
        return next;
      });
    }
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="m-auto w-full max-w-2xl rounded-lg border p-0 backdrop:bg-black/40"
      style={{
        background: 'var(--surface)',
        color: 'var(--ink)',
        borderColor: 'var(--line-strong)',
      }}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
    >
      <div className="max-h-[85vh] space-y-4 overflow-auto p-5 text-sm">
        <div className="flex items-center gap-2">
          <h2 id={titleId} className="text-lg font-semibold">
            Guard rules
          </h2>
          <button type="button" className="btn ml-auto" onClick={props.onClose}>
            Done
          </button>
        </div>
        <p style={{ color: 'var(--muted)' }}>
          Rules the numbers must always follow, for example “cash is at least 0 in every month”.
          They are checked on what is on screen, when you save a version, in change proposals, and
          when merging: a merge that breaks a rule needs your tick.
        </p>

        {error && (
          <p role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        )}

        {rules === null ? (
          <p aria-busy="true">Checking the rules…</p>
        ) : rules.length === 0 ? (
          <p data-testid="rules-empty" style={{ color: 'var(--muted)' }}>
            No rules yet. Add one below.
          </p>
        ) : (
          <ul className="space-y-2" data-testid="rule-list">
            {rules.map((rule) => {
              const origin = origins[rule.id];
              return (
                <li
                  key={rule.id}
                  className="space-y-2 rounded border p-3"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{rule.name}</strong>
                    <Status status={rule.status} />
                    <button
                      type="button"
                      className="btn ml-auto"
                      aria-label={`Delete the rule ${rule.name}`}
                      onClick={() => void engine.deleteRule(rule.id).then(setRules)}
                    >
                      Delete
                    </button>
                  </div>
                  <p style={{ color: 'var(--muted)' }}>
                    {rule.description.charAt(0).toUpperCase() + rule.description.slice(1)}.
                    {rule.total !== undefined && (
                      <>
                        {' '}
                        Now: <span className="font-figures">{rule.total}</span>.
                      </>
                    )}
                  </p>
                  {rule.status === 'fail' && rule.failing.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span>Breaking it:</span>
                      {rule.failing.map((f) => (
                        <button
                          key={f.ref}
                          type="button"
                          className="font-figures rounded border px-1.5"
                          style={{ borderColor: 'var(--diff-removed)' }}
                          onClick={() => {
                            props.onGoTo(f.sheetId, f.row, f.col);
                            props.onClose();
                          }}
                        >
                          {f.ref} = {f.value}
                        </button>
                      ))}
                      {rule.failingCount > rule.failing.length && (
                        <span>and {rule.failingCount - rule.failing.length} more</span>
                      )}
                    </div>
                  )}
                  {rule.status === 'fail' && (
                    <div className="space-y-1" aria-live="polite">
                      {origin === undefined ? (
                        <button
                          type="button"
                          className="btn"
                          onClick={() => void findOrigin(rule.id)}
                        >
                          Find the version that broke it
                        </button>
                      ) : origin === 'busy' ? (
                        <p aria-busy="true">Searching the versions…</p>
                      ) : origin.status === 'passing' ? (
                        <p>It holds in every saved version; only the unsaved changes break it.</p>
                      ) : (
                        <div
                          className="flex flex-wrap items-center gap-2"
                          data-testid="rule-origin"
                        >
                          <span>
                            {origin.status === 'since-start'
                              ? 'It has failed since the first version'
                              : 'It broke in'}{' '}
                            “{origin.message}” ({origin.author}, {relativeTime(origin.timestamp)}).
                          </span>
                          <button
                            type="button"
                            className="btn"
                            onClick={() => {
                              props.onOpenVersion(origin.commit);
                              props.onClose();
                            }}
                          >
                            Open this version
                          </button>
                          {origin.status === 'found' && (
                            <button
                              type="button"
                              className="btn"
                              onClick={() => {
                                props.onUndo(origin.commit);
                                props.onClose();
                              }}
                            >
                              Undo this version…
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <form
          className="space-y-3 rounded-lg border p-4"
          style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <h3 className="font-semibold">Add a rule</h3>
          <label className="flex flex-col gap-1">
            Name
            <input
              className="field"
              value={form.name}
              maxLength={80}
              placeholder="Cash never negative"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              Check
              <select
                className="field"
                value={form.measure}
                onChange={(e) =>
                  setForm({ ...form, measure: e.target.value as NewRuleInput['measure'] })
                }
              >
                <option value="each">every number in</option>
                <option value="sum">the sum of</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              Cells
              <input
                className="field font-figures w-40"
                value={form.range}
                placeholder="Plan!F2:F13"
                onChange={(e) => setForm({ ...form, range: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1">
              must be
              <select
                className="field"
                value={form.op}
                onChange={(e) => setForm({ ...form, op: e.target.value as Op })}
              >
                {OPS.map((op) => (
                  <option key={op} value={op}>
                    {CHECK_OPS[op]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              Limit
              <input
                className="field font-figures w-28"
                inputMode="decimal"
                value={form.value}
                onChange={(e) => setForm({ ...form, value: e.target.value })}
              />
            </label>
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={
              form.name.trim() === '' || form.range.trim() === '' || form.value.trim() === ''
            }
          >
            Add rule
          </button>
        </form>
      </div>
    </dialog>
  );
}
