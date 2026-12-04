'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProposalSummary, ProposalView, WorkbookState } from '@/engine/api';
import { engine } from '@/engine/client';
import { plural, relativeTime } from '@/lib/describe';
import { OutcomeSection } from './ConflictParts';
import { Narration } from './Narration';

export interface ProposalsScreenProps {
  state: WorkbookState;
  onClose(): void;
  /** Merge the proposal (switches to its target scenario first if needed). */
  onMerge(proposal: ProposalView): void;
  /** Show a commented cell on the grid. */
  onGoTo(sheetId: string, row: number, col: number): void;
}

const STATUS: Record<ProposalSummary['status'], string> = {
  open: 'Open',
  merged: 'Merged',
  closed: 'Closed',
};

function StatusBadge({ status }: { status: ProposalSummary['status'] }) {
  const kind = status === 'open' ? 'added' : status === 'merged' ? 'impacted' : 'removed';
  return (
    <span
      className="rounded-full border px-2 text-xs font-medium"
      style={{
        borderColor: `var(--diff-${kind})`,
        color: `var(--diff-${kind})`,
        background: `var(--diff-${kind}-soft)`,
      }}
    >
      {STATUS[status]}
    </span>
  );
}

/** Change proposals (pull requests): propose merging a scenario, review it, discuss it, merge it. */
export function ProposalsScreen({ state, onClose, onMerge, onGoTo }: ProposalsScreenProps) {
  const [list, setList] = useState<ProposalSummary[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<ProposalView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const current = state.head.kind === 'branch' ? state.head.name : null;
  const main = state.branches.find((b) => b.isDefault)?.name ?? 'main';

  const [form, setForm] = useState({
    title: '',
    description: '',
    source:
      current && current !== main
        ? current
        : (state.branches.find((b) => !b.isDefault)?.name ?? ''),
    target: main,
  });
  const [comment, setComment] = useState({ text: '', cell: '' });

  const refreshList = useCallback(async () => {
    try {
      setList(await engine.listProposals());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    void refreshList();
  }, [refreshList, state]);
  useEffect(() => {
    if (!openId) {
      setView(null);
      return;
    }
    let cancelled = false;
    engine
      .getProposal(openId)
      .then((v) => !cancelled && setView(v))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [openId, state]);

  const act = async (work: () => Promise<ProposalView>) => {
    setError(null);
    try {
      const next = await work();
      setView(next);
      setOpenId(next.id);
      await refreshList();
      return next;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  };

  const isAdmin = state.access.role === 'admin';
  const canPropose = isAdmin && state.branches.length >= 2;

  return (
    <section
      aria-labelledby="proposals-heading"
      className="screen-in flex min-h-0 flex-1 flex-col"
      style={{ background: 'var(--paper)' }}
    >
      <div
        className="flex flex-wrap items-center gap-3 border-b px-4 py-3"
        style={{ borderColor: 'var(--line)' }}
      >
        <h2
          id="proposals-heading"
          ref={heading}
          tabIndex={-1}
          className="text-lg font-semibold outline-none"
        >
          Change proposals (pull requests)
        </h2>
        {view && (
          <button type="button" className="btn" onClick={() => setOpenId(null)}>
            ← All proposals
          </button>
        )}
        <button type="button" className="btn ml-auto" onClick={onClose}>
          Back to the sheet
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-4xl space-y-5 px-4 py-4 text-sm">
          {error && (
            <p
              role="alert"
              className="rounded border p-3"
              style={{ borderColor: 'var(--danger)', background: 'var(--danger-soft)' }}
            >
              {error}
            </p>
          )}

          {!view ? (
            <>
              <p style={{ color: 'var(--muted)' }}>
                A change proposal asks for a scenario to be merged into another, usually {main}.
                Others can review what it changes, comment on cells, and merge it when it is ready.
              </p>
              {!creating ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!canPropose}
                  onClick={() => setCreating(true)}
                >
                  New proposal
                </button>
              ) : (
                <form
                  className="space-y-3 rounded-lg border p-4"
                  style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(() => engine.createProposal(form)).then((v) => {
                      if (v) {
                        setCreating(false);
                        setForm((f) => ({ ...f, title: '', description: '' }));
                      }
                    });
                  }}
                >
                  <h3 className="font-semibold">New proposal</h3>
                  <div className="flex flex-wrap gap-3">
                    <label className="flex flex-col gap-1">
                      Merge the scenario
                      <select
                        className="field"
                        value={form.source}
                        onChange={(e) => setForm({ ...form, source: e.target.value })}
                      >
                        {state.branches.map((b) => (
                          <option key={b.name} value={b.name}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      into
                      <select
                        className="field"
                        value={form.target}
                        onChange={(e) => setForm({ ...form, target: e.target.value })}
                      >
                        {state.branches.map((b) => (
                          <option key={b.name} value={b.name}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label className="flex flex-col gap-1">
                    Title
                    <input
                      className="field"
                      required
                      maxLength={120}
                      value={form.title}
                      onChange={(e) => setForm({ ...form, title: e.target.value })}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    What and why (optional)
                    <textarea
                      className="field"
                      rows={3}
                      value={form.description}
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                    />
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={form.title.trim() === '' || form.source === form.target}
                    >
                      Create proposal
                    </button>
                    <button type="button" className="btn" onClick={() => setCreating(false)}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}
              {!canPropose && (
                <p style={{ color: 'var(--muted)' }}>
                  {isAdmin
                    ? 'Create a second scenario first; a proposal merges one scenario into another.'
                    : 'Only admins can open proposals here. To suggest a change, clone this workbook, make the change in your copy and raise a pull request from there.'}
                </p>
              )}

              {list === null ? (
                <p aria-busy="true">Loading proposals…</p>
              ) : list.length === 0 ? (
                <p data-testid="proposals-empty" style={{ color: 'var(--muted)' }}>
                  No proposals yet.
                </p>
              ) : (
                <ul
                  className="divide-y rounded-lg border"
                  style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}
                  data-testid="proposal-list"
                >
                  {list.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-left"
                        onClick={() => setOpenId(p.id)}
                      >
                        <span className="font-figures" style={{ color: 'var(--muted)' }}>
                          #{p.number}
                        </span>
                        <span className="font-medium">{p.title}</span>
                        <StatusBadge status={p.status} />
                        <span className="w-full text-xs" style={{ color: 'var(--muted)' }}>
                          {p.origin
                            ? `from ${p.origin.workbookName} (${p.origin.branch})`
                            : p.source}{' '}
                          → {p.target} · by {p.author} · {relativeTime(p.createdAt)}
                          {p.comments
                            ? ` · ${plural(p.comments, 'comment')}${p.openComments ? ` (${p.openComments} open)` : ''}`
                            : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <article
              aria-labelledby="proposal-title"
              className="space-y-5"
              data-testid="proposal-detail"
            >
              <header className="space-y-1">
                <h3 id="proposal-title" className="text-xl font-semibold">
                  <span className="font-figures" style={{ color: 'var(--muted)' }}>
                    #{view.number}
                  </span>{' '}
                  {view.title} <StatusBadge status={view.status} />
                </h3>
                <p style={{ color: 'var(--muted)' }}>
                  Merge{' '}
                  <strong>
                    {view.origin
                      ? `${view.origin.workbookName} (${view.origin.branch})`
                      : view.source}
                  </strong>{' '}
                  into <strong>{view.target}</strong> · proposed by {view.author},{' '}
                  {relativeTime(view.createdAt)}
                </p>
                {view.description && <p className="whitespace-pre-wrap pt-2">{view.description}</p>}
              </header>

              {view.status === 'open' && (
                <section aria-label="Review" className="space-y-3">
                  <p data-testid="proposal-review">
                    {view.review.status === 'missing'
                      ? 'One of the scenarios no longer exists, so this cannot be merged.'
                      : view.review.status === 'included'
                        ? `${view.target} already has everything from ${view.source}.`
                        : `${plural(view.review.incoming, 'version')} to bring in. ${
                            view.review.status === 'conflicts'
                              ? `${plural(view.review.conflicts, 'conflict')} will need a decision when merging.`
                              : 'It combines without conflicts.'
                          }`}
                  </p>
                  {view.review.changes && (
                    <Narration view={view.review.changes} title="Summary for reviewers" />
                  )}
                  {view.review.changes && (
                    <OutcomeSection
                      title={`What merging changes in ${view.target}`}
                      changes={view.review.changes}
                      warnings={view.review.ruleWarnings ?? []}
                      pending={view.review.status === 'conflicts'}
                      acknowledged={false}
                      onAcknowledge={() => undefined}
                      showAcknowledge={false}
                    />
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={
                        view.review.status === 'missing' ||
                        view.review.status === 'included' ||
                        !isAdmin ||
                        state.dirty
                      }
                      onClick={() => onMerge(view)}
                    >
                      Merge…
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={!isAdmin && view.author !== state.access.user}
                      onClick={() => void act(() => engine.setProposalStatus(view.id, 'closed'))}
                    >
                      Close without merging
                    </button>
                    {!isAdmin && (
                      <span style={{ color: 'var(--muted)' }}>Only an admin can merge.</span>
                    )}
                    {state.dirty && (
                      <span style={{ color: 'var(--muted)' }}>
                        Save or discard your unsaved changes to merge.
                      </span>
                    )}
                    {current !== view.target && !state.dirty && (
                      <span style={{ color: 'var(--muted)' }}>
                        Merging switches to {view.target} first.
                      </span>
                    )}
                  </div>
                </section>
              )}
              {view.status === 'closed' && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void act(() => engine.setProposalStatus(view.id, 'open'))}
                >
                  Reopen
                </button>
              )}
              {view.status === 'merged' && view.mergedCommit && (
                <p>
                  Merged as version{' '}
                  <span className="font-figures">{view.mergedCommit.slice(0, 8)}</span>.
                </p>
              )}

              <section aria-labelledby="comments-heading" className="space-y-3">
                <h4 id="comments-heading" className="font-semibold">
                  Discussion
                </h4>
                {view.commentList.length === 0 && (
                  <p style={{ color: 'var(--muted)' }}>No comments yet.</p>
                )}
                <ol className="space-y-2" data-testid="comment-list">
                  {view.commentList.map((c) => (
                    <li
                      key={c.id}
                      className="space-y-1 rounded border p-3"
                      style={{
                        borderColor: 'var(--line)',
                        background: c.resolved ? 'var(--paper)' : 'var(--surface)',
                        opacity: c.resolved ? 0.75 : 1,
                      }}
                    >
                      <div
                        className="flex flex-wrap items-center gap-2 text-xs"
                        style={{ color: 'var(--muted)' }}
                      >
                        <strong style={{ color: 'var(--ink)' }}>{c.author}</strong>{' '}
                        {relativeTime(c.at)}
                        {c.anchor && (
                          <button
                            type="button"
                            className="font-figures rounded border px-1.5"
                            style={{ borderColor: 'var(--line-strong)' }}
                            onClick={() => onGoTo(c.anchor!.sheetId, c.anchor!.row, c.anchor!.col)}
                            aria-label={`Show ${c.anchor.sheetName}!${c.anchor.address} on the grid`}
                          >
                            {c.anchor.sheetName}!{c.anchor.address}
                            {c.anchor.cellText ? ` = ${c.anchor.cellText}` : ''}
                          </button>
                        )}
                        {c.anchorGone && <span>(the cell it was about has been deleted)</span>}
                        {c.resolved && <span>· resolved</span>}
                      </div>
                      <p className="whitespace-pre-wrap">{c.text}</p>
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          void act(() => engine.setCommentResolved(view.id, c.id, !c.resolved))
                        }
                      >
                        {c.resolved ? 'Reopen' : 'Resolve'}
                      </button>
                    </li>
                  ))}
                </ol>
                <form
                  className="space-y-2 rounded-lg border p-3"
                  style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(() => engine.addProposalComment(view.id, comment)).then(
                      (v) => v && setComment({ text: '', cell: '' }),
                    );
                  }}
                >
                  <label className="flex flex-col gap-1">
                    Add a comment
                    <textarea
                      className="field"
                      rows={2}
                      value={comment.text}
                      onChange={(e) => setComment({ ...comment, text: e.target.value })}
                    />
                  </label>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-col gap-1">
                      About a cell (optional)
                      <input
                        className="field font-figures w-44"
                        placeholder="e.g. Inputs!B6"
                        value={comment.cell}
                        onChange={(e) => setComment({ ...comment, cell: e.target.value })}
                      />
                    </label>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={comment.text.trim() === ''}
                    >
                      Comment
                    </button>
                  </div>
                </form>
              </section>
            </article>
          )}
        </div>
      </div>
    </section>
  );
}
