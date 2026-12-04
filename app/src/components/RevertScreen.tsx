'use client';

import { useEffect, useRef, useState } from 'react';
import type { MergeChoices, RevertPreview, WorkbookState } from '@/engine/api';
import { engine } from '@/engine/client';
import { plural, relativeTime } from '@/lib/describe';
import { ConflictGhost } from './Haunting';
import { ConflictCard, needsAcknowledgement, OutcomeSection, riskKey } from './ConflictParts';

export interface RevertScreenProps {
  state: WorkbookState;
  /** The version to undo. */
  hash: string;
  onDone(next: WorkbookState, summary: string): void;
  onCancel(): void;
}

/**
 * "Undo a version (revert)": adds a new version that reverses an earlier one. History is not
 * rewritten. Later edits that clash with the undo are decided the same way as merge conflicts.
 */
export function RevertScreen({ state, hash, onDone, onCancel }: RevertScreenProps) {
  const scenario = state.head.kind === 'branch' ? state.head.name : '';
  const [choices, setChoices] = useState<MergeChoices>({});
  const [preview, setPreview] = useState<RevertPreview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const seq = useRef(0);
  const firstLoad = useRef(true);

  useEffect(() => heading.current?.focus(), []);

  useEffect(() => {
    const id = ++seq.current;
    const timer = setTimeout(
      () => {
        engine
          .previewRevert(hash, choices)
          .then((p) => {
            if (id !== seq.current) return;
            setPreview(p);
            setMessage((m) => m ?? `Revert "${p.target.message}"`);
            setError(null);
          })
          .catch((e: Error) => id === seq.current && setError(e.message));
      },
      firstLoad.current ? 0 : 200,
    );
    firstLoad.current = false;
    return () => clearTimeout(timer);
  }, [hash, choices]);

  const warnings = preview?.warnings ?? [];
  const changes = preview?.changes ?? null;
  const needsAck = needsAcknowledgement(changes, warnings);
  const key = riskKey(changes, warnings);
  useEffect(() => setAcknowledged(false), [key]);

  const total = preview?.conflicts.length ?? 0;
  const decided = total - (preview?.unresolved ?? 0);
  const canUndo = preview?.status === 'ready' && (!needsAck || acknowledged) && !busy;

  const undo = async () => {
    if (!canUndo || !preview) return;
    setBusy(true);
    setError(null);
    try {
      const { outcome, state: next } = await engine.completeRevert(hash, {
        choices,
        message: message ?? undefined,
      });
      onDone(
        next,
        outcome.status === 'reverted'
          ? `Undid “${preview.target.message}” with a new version. Nothing was deleted from the history.`
          : 'There was nothing left to undo.',
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="revert-heading"
      className="screen-in flex min-h-0 flex-1 flex-col"
      style={{ background: 'var(--paper)' }}
    >
      <div
        className="flex flex-wrap items-center gap-3 border-b px-4 py-3"
        style={{ borderColor: 'var(--line)' }}
      >
        <h2
          id="revert-heading"
          ref={heading}
          tabIndex={-1}
          className="text-lg font-semibold outline-none"
        >
          Undo a version (revert){preview ? `: “${preview.target.message}”` : ''}
        </h2>
        {total > 0 && (
          <div className="flex items-center gap-2 text-sm">
            <span data-testid="revert-progress">
              {decided} of {plural(total, 'conflict')} decided
            </span>
            <progress max={total} value={decided} aria-label="Conflicts decided" />
          </div>
        )}
        <button type="button" className="btn ml-auto" onClick={onCancel}>
          Cancel
        </button>
      </div>

      <ConflictGhost total={total} unresolved={total - decided} />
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
            <p aria-busy="true">Working out the undo…</p>
          ) : (
            <>
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                Version {hash.slice(0, 8)} by {preview.target.author},{' '}
                {relativeTime(preview.target.timestamp)}
                {preview.target.isMerge
                  ? ' (a merge: undoing it removes what the merge brought in)'
                  : ''}
                .
              </p>
              <p data-testid="revert-status">
                {preview.status === 'not-allowed'
                  ? preview.reason
                  : preview.status === 'no-changes'
                    ? 'Nothing to undo: what this version changed is already gone from ' +
                      scenario +
                      '.'
                    : `This adds a new version to ${scenario} that reverses it. The original stays in the history, so the undo can be undone too.${
                        total === 0
                          ? ''
                          : preview.unresolved === 0
                            ? ' Every conflict has a decision.'
                            : ` ${plural(preview.unresolved, 'cell')} changed again later need${preview.unresolved === 1 ? 's' : ''} a decision.`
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
                      labels={{
                        base: 'That version',
                        ours: 'As it is now',
                        theirs: 'Before that version',
                      }}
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

              {changes && (preview.status === 'ready' || preview.status === 'conflicts') && (
                <OutcomeSection
                  title={`What undoing it changes in ${scenario}`}
                  changes={changes}
                  warnings={warnings}
                  pending={preview.unresolved > 0}
                  acknowledged={acknowledged}
                  onAcknowledge={setAcknowledged}
                />
              )}

              {(preview.status === 'ready' || preview.status === 'conflicts') &&
                message !== null && (
                  <label className="block space-y-1 text-sm">
                    <span className="font-medium">Message for the new version</span>
                    <input
                      className="field w-full"
                      value={message}
                      maxLength={200}
                      onChange={(e) => setMessage(e.target.value)}
                    />
                  </label>
                )}

              <div className="flex flex-wrap items-center gap-3 pb-6">
                {(preview.status === 'ready' || preview.status === 'conflicts') && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!canUndo}
                    onClick={() => void undo()}
                  >
                    Undo this version
                  </button>
                )}
                {preview.status === 'conflicts' && (
                  <span className="text-sm" style={{ color: 'var(--muted)' }}>
                    Decide every conflict to undo.
                  </span>
                )}
                {preview.status === 'ready' && needsAck && !acknowledged && (
                  <span className="text-sm" style={{ color: 'var(--muted)' }}>
                    Tick the box above to confirm you have looked at the warnings.
                  </span>
                )}
                {(preview.status === 'not-allowed' || preview.status === 'no-changes') && (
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
