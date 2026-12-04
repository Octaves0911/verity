'use client';

import { useState } from 'react';
import type { CompareView, ConflictSide, ConflictView, MergeChoice } from '@/engine/api';
import { plural } from '@/lib/describe';

function Side({
  side,
  label,
  emphasis,
}: {
  side: ConflictSide | null;
  label: string;
  emphasis?: boolean;
}) {
  return (
    <div
      className="min-w-0 flex-1 rounded border p-2"
      style={{
        borderColor: emphasis ? 'var(--line-strong)' : 'var(--line)',
        background: 'var(--surface)',
      }}
    >
      <div className="text-xs" style={{ color: 'var(--muted)' }}>
        {label}
      </div>
      <div className="font-figures break-all text-sm" data-testid="side-text">
        {side === null ? (
          <em style={{ color: 'var(--muted)' }}>—</em>
        ) : side.missing && side.text === '' ? (
          <em style={{ color: 'var(--muted)' }}>empty</em>
        ) : (
          side.text
        )}
      </div>
    </div>
  );
}

export function ConflictCard({
  conflict,
  chosen,
  index,
  labels,
  onChoose,
}: {
  conflict: ConflictView;
  /** What to call each side, e.g. "Original", "main (yours)", "Lean (theirs)". */
  labels: { base: string; ours: string; theirs: string };
  /** The decision as made on this screen, which may be newer than the engine's last answer. */
  chosen: MergeChoice | null;
  index: number;
  onChoose(choice: MergeChoice | null): void;
}) {
  const [typed, setTyped] = useState(
    chosen?.choice === 'custom-input' ? chosen.input : (conflict.ours?.text ?? ''),
  );
  const titleId = `conflict-${index}-title`;
  const name = `conflict-${index}`;
  const selected = chosen?.choice ?? '';

  return (
    <section
      aria-labelledby={titleId}
      className={`space-y-3 rounded-lg border p-4${conflict.resolved ? '' : ' possessed'}`}
      style={{
        borderColor: conflict.resolved ? 'var(--line)' : 'var(--diff-changed)',
        background: conflict.resolved ? 'var(--paper)' : 'var(--diff-changed-soft)',
      }}
      data-testid="conflict-card"
    >
      <div className="flex items-start gap-2">
        <span aria-hidden className="font-figures pt-0.5 text-sm">
          {conflict.resolved ? '✓' : '!'}
        </span>
        <div className="flex-1">
          <h3 id={titleId} className="font-semibold">
            {index + 1}. {conflict.title}
          </h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            {conflict.description}{' '}
            <span className="sr-only">{conflict.resolved ? 'Decided.' : 'Needs a decision.'}</span>
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="The versions">
        {conflict.base !== null && <Side side={conflict.base} label={labels.base} />}
        <Side side={conflict.ours} label={labels.ours} emphasis />
        <Side side={conflict.theirs} label={labels.theirs} emphasis />
      </div>

      <fieldset className="space-y-1.5 text-sm">
        <legend className="mb-1 font-medium">Decision</legend>
        {conflict.options.map((option) => (
          <label key={option.choice} className="flex items-center gap-2">
            <input
              type="radio"
              name={name}
              value={option.choice}
              checked={selected === option.choice}
              onChange={() => onChoose({ choice: option.choice } as MergeChoice)}
            />
            {option.label}
          </label>
        ))}
        {conflict.custom && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name={name}
                value="custom-input"
                checked={selected === 'custom-input'}
                onChange={() => onChoose({ choice: 'custom-input', input: typed })}
              />
              {conflict.custom === 'cell' ? 'Type what the cell should be:' : 'Type a name:'}
            </label>
            <input
              className="field font-figures min-w-0 flex-1"
              aria-label={`Your answer for conflict ${index + 1}`}
              value={typed}
              onFocus={() =>
                selected !== 'custom-input' && onChoose({ choice: 'custom-input', input: typed })
              }
              onChange={(e) => {
                setTyped(e.target.value);
                onChoose({ choice: 'custom-input', input: e.target.value });
              }}
              aria-invalid={conflict.inputError ? true : undefined}
              aria-describedby={conflict.inputError ? `${name}-error` : undefined}
            />
          </div>
        )}
        {conflict.inputError && (
          <p id={`${name}-error`} role="alert" style={{ color: 'var(--danger)' }}>
            {conflict.inputError}
          </p>
        )}
      </fieldset>
    </section>
  );
}

/**
 * What a merge or undo would change, the key numbers that move, and things to check.
 * Warnings must be acknowledged (the parent decides what that unlocks); notes are only shown.
 */
export function OutcomeSection({
  title,
  changes,
  warnings,
  pending,
  acknowledged,
  onAcknowledge,
  showAcknowledge = true,
}: {
  title: string;
  changes: CompareView;
  warnings: string[];
  /** Some conflicts are not decided yet, so the numbers can still change. */
  pending: boolean;
  acknowledged: boolean;
  onAcknowledge(on: boolean): void;
  /** Offer the "I have looked at these" tick (not needed when reviewing only). */
  showAcknowledge?: boolean;
}) {
  const risks = changes.risks;
  const needsAck = showAcknowledge && needsAcknowledgement(changes, warnings);
  const top = changes.sheets
    .flatMap((s) => s.impacted.map((c) => ({ ...c, sheet: s.name })))
    .sort(
      (a, b) =>
        Number(Boolean(b.isOutput)) - Number(Boolean(a.isOutput)) ||
        Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0),
    )
    .slice(0, 8);
  return (
    <section
      aria-label={title}
      className="space-y-2 rounded-lg border p-4 text-sm"
      style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}
    >
      <h3 className="font-semibold">{title}</h3>
      <p data-testid="outcome-summary">
        {plural(changes.counts.edited, 'cell')} edited,{' '}
        {plural(changes.counts.impacted, 'calculated cell')} moved
        {pending ? ' (so far; conflicts not decided yet keep the current value)' : ''}.
      </p>
      {top.length > 0 && (
        <ul className="font-figures space-y-0.5" data-testid="outcome-impact">
          {top.map((c) => (
            <li key={`${c.sheet}!${c.address}`}>
              {c.sheet}!{c.address}: {c.before} → {c.after}
              {c.isOutput ? <span style={{ color: 'var(--muted)' }}> (result)</span> : null}
            </li>
          ))}
        </ul>
      )}
      {risks.length + warnings.length > 0 && (
        <div
          className="risk-drip space-y-2 rounded border p-3"
          style={{ borderColor: 'var(--diff-changed)', background: 'var(--diff-changed-soft)' }}
        >
          <h4 className="font-medium">Things to check</h4>
          <ul className="list-disc space-y-1 pl-5" data-testid="outcome-risks">
            {risks.map((r) => (
              <li key={r.id}>
                <strong>{r.severity === 'warning' ? 'Check: ' : 'Note: '}</strong>
                <span className="font-figures">
                  {r.sheetName}!{r.address}
                </span>{' '}
                — {r.message}
              </li>
            ))}
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          {needsAck && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => onAcknowledge(e.target.checked)}
              />
              I have looked at these and want to go ahead
            </label>
          )}
        </div>
      )}
    </section>
  );
}

/** Warnings need a tick before going ahead; notes do not. */
export function needsAcknowledgement(changes: CompareView | null, warnings: string[]): boolean {
  return (changes?.risks ?? []).some((r) => r.severity === 'warning') || warnings.length > 0;
}

/** Stable key of the warnings shown, so a new set needs looking at again. */
export function riskKey(changes: CompareView | null, warnings: string[]): string {
  return [...(changes?.risks ?? []).map((r) => r.id), ...warnings].join('|');
}
