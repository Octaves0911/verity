'use client';

import { useEffect, useRef, useState } from 'react';
import type { MergeChoices, MergePreview, WorkbookState } from '@/engine/api';
import { engine } from '@/engine/client';
import { plural } from '@/lib/describe';
import { ConflictGhost } from './Haunting';
import { ConflictCard, needsAcknowledgement, OutcomeSection, riskKey } from './ConflictParts';

export interface MergeScreenProps {
  state: WorkbookState;
  /** The scenario being merged into the current one. */
  theirs: string;
  /** The change proposal being merged, if any; it is marked as merged. */
  proposal?: { id: string; number: number; title: string } | null;
  onMerged(next: WorkbookState, summary: string): void;
  onCancel(): void;
}

/**
 * Merge a scenario into the current one. Lists every conflict with the original, yours and theirs,
 * and only merges once each has a decision and any warnings the merge brings have been looked at.
 */
export function MergeScreen({ state, theirs, proposal, onMerged, onCancel }: MergeScreenProps) {
  const ours = state.head.kind === 'branch' ? state.head.name : '';
  const [choices, setChoices] = useState<MergeChoices>({});
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState(
    proposal
      ? `Merge proposal #${proposal.number} "${proposal.title}" (${theirs} into ${ours})`
      : `Merge "${theirs}" into "${ours}"`,
  );
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const seq = useRef(0);
  const firstLoad = useRef(true);

  useEffect(() => heading.current?.focus(), []);

  // Re-ask the engine after every decision (typing is debounced a little).
  useEffect(() => {
    const id = ++seq.current;
    const timer = setTimeout(
      () => {
        engine
          .previewMerge(theirs, choices)
          .then((p) => {
            if (id !== seq.current) return;
            setPreview(p);
            setError(null);
          })
          .catch((e: Error) => id === seq.current && setError(e.message));
      },
      firstLoad.current ? 0 : 200,
    );
    firstLoad.current = false;
    return () => clearTimeout(timer);
  }, [theirs, choices]);

  const warnings = preview?.warnings ?? [];
  const changes = preview?.changes ?? null;
  const needsAck = needsAcknowledgement(changes, warnings);
  const key = riskKey(changes, warnings);
  useEffect(() => setAcknowledged(false), [key]);

  const total = preview?.conflicts.length ?? 0;
  const decided = total - (preview?.unresolved ?? 0);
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
      const { outcome, state: next } = await engine.completeMerge(theirs, {
        choices,
        message,
        ...(proposal ? { proposalId: proposal.id } : {}),
      });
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
      className="screen-in flex min-h-0 flex-1 flex-col"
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
                      labels={{
                        base: 'Original',
                        ours: `${ours} (yours)`,
                        theirs: `${theirs} (theirs)`,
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

              {changes && preview.status !== 'up-to-date' && (
                <OutcomeSection
                  title={`What this changes in ${ours}`}
                  changes={changes}
                  warnings={warnings}
                  pending={preview.unresolved > 0}
                  acknowledged={acknowledged}
                  onAcknowledge={setAcknowledged}
                />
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
                    Tick the box above to confirm you have looked at the warnings.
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
