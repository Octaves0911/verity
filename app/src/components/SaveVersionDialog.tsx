'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { ChangeSummary } from '@/engine/api';
import { engine } from '@/engine/client';
import { describeSheetChange, plural } from '@/lib/describe';
import { aiAvailable, explain, type Explanation } from '@/ai/explain';
import { aiSettings } from '@/lib/settings';
import { ExplanationNotes, SourceBadge } from './Narration';

export interface SaveVersionDialogProps {
  open: boolean;
  scenario: string;
  onSaved(result: { commit: string; message: string }): void;
  onCancel(): void;
}

/** "Save version (commit)": freezes the unsaved changes into a version with a message. */
export function SaveVersionDialog({ open, scenario, onSaved, onCancel }: SaveVersionDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const messageRef = useRef<HTMLInputElement>(null);
  const [summary, setSummary] = useState<ChangeSummary | null>(null);
  const [message, setMessage] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Whether "Draft with AI" is offered, and the draft shown while it is untouched. */
  const [canDraft, setCanDraft] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [draft, setDraft] = useState<Explanation | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      setSummary(null);
      setError(null);
      setBody('');
      setMessage('');
      setDraft(null);
      setCanDraft(false);
      if (aiSettings().enabled) void aiAvailable().then(setCanDraft);
      void engine
        .changeSummary()
        .then((s) => {
          setSummary(s);
          setMessage(s.empty ? '' : s.suggestedMessage);
          requestAnimationFrame(() => messageRef.current?.select());
        })
        .catch((e: Error) => setError(e.message));
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const save = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const { commit } = await engine.commit({ message, body });
      onSaved({ commit, message: message.trim() });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** Asks AI for a message. It only fills the fields; saving still needs the user's click. */
  const draftWithAi = async () => {
    setDrafting(true);
    setError(null);
    try {
      const view = await engine.compare({ kind: 'branch', name: scenario }, { kind: 'working' });
      const result = await explain(view, 'message', aiSettings());
      const [first = '', ...rest] = result.text.split('\n');
      setMessage(first.trim().slice(0, 200));
      setBody(rest.join('\n').trim());
      setDraft(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDrafting(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void save();
    }
  };

  const overwritten = summary?.sheets.reduce((n, s) => n + s.formulasOverwritten, 0) ?? 0;

  return (
    <dialog
      ref={ref}
      aria-labelledby="save-title"
      className="m-auto w-full max-w-lg rounded-lg border p-0 backdrop:bg-black/40"
      style={{
        background: 'var(--surface)',
        color: 'var(--ink)',
        borderColor: 'var(--line-strong)',
      }}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onKeyDown={onKeyDown}
    >
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div>
          <h2 id="save-title" className="text-lg font-semibold">
            Save version (commit)
          </h2>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Saves your changes as a version of the scenario <strong>{scenario}</strong>. Versions
            are never changed afterwards.
          </p>
        </div>

        <section
          aria-label="Changes in this version"
          className="rounded border p-3 text-sm"
          style={{ borderColor: 'var(--line)' }}
        >
          {summary === null && !error ? (
            <p aria-busy="true">Looking at your changes…</p>
          ) : summary?.empty ? (
            <p>There are no changes to save.</p>
          ) : (
            <ul className="space-y-1" data-testid="change-list">
              {summary?.sheets.map((s) => (
                <li key={s.sheetId}>
                  <strong>{s.name}</strong>: {describeSheetChange(s)}
                </li>
              ))}
              {summary && summary.namedRangesChanged > 0 && (
                <li>{plural(summary.namedRangesChanged, 'named range')} changed</li>
              )}
            </ul>
          )}
          {summary?.ruleWarnings && summary.ruleWarnings.length > 0 && (
            <ul
              className="mt-2 space-y-1 rounded border p-2"
              style={{ borderColor: 'var(--diff-removed)', background: 'var(--diff-removed-soft)' }}
              data-testid="save-rule-warnings"
            >
              {summary.ruleWarnings.map((w) => (
                <li key={w}>
                  <span aria-hidden="true">✗ </span>
                  {w}
                </li>
              ))}
            </ul>
          )}
          {overwritten > 0 && (
            <p className="mt-2" style={{ color: 'var(--accent)' }}>
              {plural(overwritten, 'formula')} {overwritten === 1 ? 'was' : 'were'} replaced by a
              typed-in value. Check that this was intended.
            </p>
          )}
        </section>

        <label className="block space-y-1 text-sm">
          <span className="font-medium">Message</span>
          <input
            ref={messageRef}
            className="field w-full"
            value={message}
            maxLength={200}
            required
            onChange={(e) => {
              setMessage(e.target.value);
              setDraft(null);
            }}
            aria-describedby="message-help"
          />
          <span id="message-help" className="block" style={{ color: 'var(--muted)' }}>
            A short line saying what changed and why. A suggestion is filled in; edit it freely.
          </span>
        </label>
        {(canDraft || draft) && (
          <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="ai-draft">
            {canDraft && (
              <button
                type="button"
                className="btn"
                disabled={drafting || !summary || summary.empty}
                onClick={() => void draftWithAi()}
              >
                {drafting ? 'Drafting…' : '✦ Draft with AI'}
              </button>
            )}
            {draft && <SourceBadge explanation={draft} />}
            {draft && <ExplanationNotes explanation={draft} />}
          </div>
        )}
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Details (optional)</span>
          <textarea
            className="field w-full"
            rows={3}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              setDraft(null);
            }}
          />
        </label>

        {error && (
          <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-xs" style={{ color: 'var(--muted)' }}>
            Ctrl/⌘+Enter to save
          </span>
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !summary || summary.empty || message.trim() === ''}
          >
            Save version
          </button>
        </div>
      </form>
    </dialog>
  );
}
