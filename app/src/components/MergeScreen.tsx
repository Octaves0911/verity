'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ConflictSide,
  ConflictView,
  MergeChoice,
  MergeChoices,
  MergePreview,
  WorkbookState,
} from '@/engine/api';
import { engine } from '@/engine/client';
import { plural } from '@/lib/describe';

export interface MergeScreenProps {
  state: WorkbookState;
  /** The scenario being merged into the current one. */
  theirs: string;
  onMerged(next: WorkbookState, summary: string): void;
  onCancel(): void;
}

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

function ConflictCard({
  conflict,
  chosen,
  index,
  ours,
  theirs,
  onChoose,
}: {
  conflict: ConflictView;
  /** The decision as made on this screen, which may be newer than the engine's last answer. */
  chosen: MergeChoice | null;
  index: number;
  ours: string;
  theirs: string;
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
      className="space-y-3 rounded-lg border p-4"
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
        {conflict.base !== null && <Side side={conflict.base} label="Original" />}
        <Side side={conflict.ours} label={`${ours} (yours)`} emphasis />
        <Side side={conflict.theirs} label={`${theirs} (theirs)`} emphasis />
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
 * Merge a scenario into the current one. Lists every conflict with the original, yours and theirs,
 * and only merges once each has a decision and any risks the merge brings have been looked at.
 */
export function MergeScreen({ state, theirs, onMerged, onCancel }: MergeScreenProps) {
  const ours = state.head.kind === 'branch' ? state.head.name : '';
  const [choices, setChoices] = useState<MergeChoices>({});
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState(`Merge "${theirs}" into "${ours}"`);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const seq = useRef(0);

  useEffect(() => heading.current?.focus(), []);

  // Re-ask the engine after every decision (typing is debounced a little).
  useEffect(() => {
    const id = ++seq.current;
    const timer = setTimeout(
      () => {
        engine
          .previewMerge(theirs, choices)
          .then((p) => {
            if (id === seq.current) {
              setPreview(p);
              setError(null);
            }
          })
          .catch((e: Error) => id === seq.current && setError(e.message));
      },
      preview === null ? 0 : 200,
    );
    return () => clearTimeout(timer);
    // `preview` only decides the delay of the first request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theirs, choices]);

  const risks = preview?.changes?.risks ?? [];
  const warnings = preview?.warnings ?? [];
  // Warnings must be looked at before merging; notes are only shown.
  const needsAck = risks.some((r) => r.severity === 'warning') || warnings.length > 0;
  const hasRisks = risks.length + warnings.length > 0;
  // A new set of risks needs looking at again.
  const riskKey = [...risks.map((r) => r.id), ...warnings].join('|');
  useEffect(() => setAcknowledged(false), [riskKey]);

  const total = preview?.conflicts.length ?? 0;
  const decided = total - (preview?.unresolved ?? 0);
  const topImpacted = useMemo(() => {
    const all = (preview?.changes?.sheets ?? []).flatMap((s) =>
      s.impacted.map((c) => ({ ...c, sheet: s.name })),
    );
    return all
      .sort(
        (a, b) =>
          Number(Boolean(b.isOutput)) - Number(Boolean(a.isOutput)) ||
          Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0),
      )
      .slice(0, 8);
  }, [preview]);

  const canMerge =
    preview !== null &&
    (preview.status === 'ready' || preview.status === 'fast-forward') &&
    (!needsAck || acknowledged) &&
    !busy;

  const merge = async () => {
    if (!canMerge || !preview) return;
    setBusy(true);
    setError(null);
    try {
      const { outcome, state: next } = await engine.completeMerge(theirs, { choices, message });
      const summary =
        outcome.status === 'fast-forward'
          ? `${ours} moved forward to include ${plural(preview.incoming, 'version')} from ${theirs}.`
          : `Merged ${theirs} into ${ours}${total ? `, with ${plural(total, 'decision')}` : ''}.`;
      onMerged(next, summary);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="merge-heading"
      className="flex min-h-0 flex-1 flex-col"
      style={{ background: 'var(--paper)' }}
    >
      <div
        className="flex flex-wrap items-center gap-3 border-b px-4 py-3"
        style={{ borderColor: 'var(--line)' }}
      >
        <h2
          id="merge-heading"
          ref={heading}
          tabIndex={-1}
          className="text-lg font-semibold outline-none"
        >
          Merge <strong>{theirs}</strong> into <strong>{ours}</strong>
        </h2>
        {total > 0 && (
          <div className="flex items-center gap-2 text-sm">
            <span data-testid="merge-progress">
              {decided} of {plural(total, 'conflict')} decided
            </span>
            <progress max={total} value={decided} aria-label="Conflicts decided" />
          </div>
        )}
        <button type="button" className="btn ml-auto" onClick={onCancel}>
          Cancel merge
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-4xl space-y-5 px-4 py-4">
          {error && (
            <p
              role="alert"
              className="rounded border p-3 text-sm"
              style={{ borderColor: 'var(--danger)', background: 'var(--danger-soft)' }}
            >
              {error}
            </p>
          )}
          {preview === null ? (
            <p aria-busy="true">Working out the merge…</p>
          ) : (
            <>
              <p data-testid="merge-status">
                {preview.status === 'up-to-date'
                  ? `Nothing to merge: ${ours} already has everything from ${theirs}.`
                  : preview.status === 'fast-forward'
                    ? `${ours} has no versions of its own since ${theirs} started, so merging simply moves ${ours} forward to include ${plural(preview.incoming, 'version')}.`
                    : `${plural(preview.incoming, 'version')} come${preview.incoming === 1 ? 's' : ''} in from ${theirs}. ${
                        total === 0
                          ? 'Everything combines without conflicts.'
                          : preview.unresolved === 0
                            ? 'Every conflict has a decision.'
                            : `${plural(preview.unresolved, 'conflict')} still need${preview.unresolved === 1 ? 's' : ''} a decision.`
                      }`}
              </p>

              {total > 0 && (
                <div className="space-y-3" aria-label="Conflicts">
                  {preview.conflicts.map((conflict, index) => (
                    <ConflictCard
                      key={conflict.id}
                      conflict={conflict}
                      chosen={choices[conflict.id] ?? null}
                      index={index}
                      ours={ours}
                      theirs={theirs}
                      onChoose={(choice) =>
                        setChoices((current) => {
                          const next = { ...current };
                          if (choice) next[conflict.id] = choice;
                          else delete next[conflict.id];
                          return next;
                        })
                      }
                    />
                  ))}
                </div>
              )}

              {preview.changes && preview.status !== 'up-to-date' && (
                <section
                  aria-labelledby="merge-changes-heading"
                  className="space-y-2 rounded-lg border p-4 text-sm"
                  style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}
                >
                  <h3 id="merge-changes-heading" className="font-semibold">
                    What this changes in {ours}
                  </h3>
                  <p data-testid="merge-change-summary">
                    {plural(preview.changes.counts.edited, 'cell')} edited,{' '}
                    {plural(preview.changes.counts.impacted, 'calculated cell')} moved
                    {total > preview.unresolved || total === 0
                      ? ''
                      : ' (so far; conflicts not decided yet keep your version)'}
                    .
                  </p>
                  {topImpacted.length > 0 && (
                    <ul className="font-figures space-y-0.5" data-testid="merge-impact">
                      {topImpacted.map((c) => (
                        <li key={`${c.sheet}!${c.address}`}>
                          {c.sheet}!{c.address}: {c.before} → {c.after}
                          {c.isOutput ? (
                            <span style={{ color: 'var(--muted)' }}> (result)</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                  {hasRisks && (
                    <div
                      className="space-y-2 rounded border p-3"
                      style={{
                        borderColor: 'var(--diff-changed)',
                        background: 'var(--diff-changed-soft)',
                      }}
                    >
                      <h4 className="font-medium">Things to check after merging</h4>
                      <ul className="list-disc space-y-1 pl-5" data-testid="merge-risks">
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
                            onChange={(e) => setAcknowledged(e.target.checked)}
                          />
                          I have looked at these and want to merge anyway
                        </label>
                      )}
                    </div>
                  )}
                </section>
              )}

              {(preview.status === 'ready' || preview.status === 'conflicts') && (
                <label className="block space-y-1 text-sm">
                  <span className="font-medium">Message for the merge version</span>
                  <input
                    className="field w-full"
                    value={message}
                    maxLength={200}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </label>
              )}

              <div className="flex flex-wrap items-center gap-3 pb-6">
                {preview.status !== 'up-to-date' && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!canMerge}
                    onClick={() => void merge()}
                  >
                    {preview.status === 'fast-forward'
                      ? `Move ${ours} forward`
                      : 'Merge (creates a merge version)'}
                  </button>
                )}
                {preview.status === 'conflicts' && (
                  <span className="text-sm" style={{ color: 'var(--muted)' }}>
                    Decide every conflict to merge.
                  </span>
                )}
                {preview.status !== 'conflicts' && needsAck && !acknowledged && (
                  <span className="text-sm" style={{ color: 'var(--muted)' }}>
                    Tick the box above to confirm you have looked at the things to check.
                  </span>
                )}
                {preview.status === 'up-to-date' && (
                  <button type="button" className="btn" onClick={onCancel}>
                    Back to the sheet
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
