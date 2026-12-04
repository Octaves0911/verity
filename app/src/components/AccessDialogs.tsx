'use client';

import { useEffect, useState } from 'react';
import type { PullRequestResult, UpstreamStatus, WorkbookState } from '@/engine/api';
import { engine } from '@/engine/client';
import { plural } from '@/lib/describe';
import { Dialog } from './Dialog';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "Clone this workbook": a copy of the main scenario that is yours to change. */
export function CloneDialog({
  open,
  workbookName,
  onClose,
  onConfirm,
}: {
  open: boolean;
  workbookName: string;
  onClose(): void;
  /** Creates the clone and opens it. Throws a readable error if it fails. */
  onConfirm(name: string): Promise<void>;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(`${workbookName} (clone)`);
      setError(null);
      setBusy(false);
    }
  }, [open, workbookName]);

  return (
    <Dialog
      open={open}
      title="Clone this workbook"
      confirmLabel="Clone"
      busy={busy}
      onCancel={onClose}
      onConfirm={() => {
        setBusy(true);
        setError(null);
        onConfirm(name).catch((e: unknown) => {
          setError(message(e));
          setBusy(false);
        });
      }}
    >
      <div className="space-y-3">
        <p>
          You get your own copy of the main scenario to change as you like. The original stays as it
          is. When you want something changed there, raise a pull request; to bring in what others
          have added since, pull upstream changes.
        </p>
        <label className="flex flex-col gap-1">
          <span className="font-medium" style={{ color: 'var(--ink)' }}>
            Name of your copy
          </span>
          <input
            className="field"
            value={name}
            maxLength={120}
            required
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** "Raise pull request": offer a scenario of this clone to the original's admins. */
export function PullRequestDialog({
  open,
  state,
  onClose,
  onRaised,
}: {
  open: boolean;
  state: WorkbookState;
  onClose(): void;
  onRaised(result: PullRequestResult): void;
}) {
  const current = state.head.kind === 'branch' ? state.head.name : state.branches[0]?.name;
  const [branch, setBranch] = useState(current ?? '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<UpstreamStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setBranch(current ?? '');
    setTitle('');
    setDescription('');
    setError(null);
    setBusy(false);
  }, [open, current]);

  useEffect(() => {
    if (!open || !branch) return;
    let cancelled = false;
    setStatus(null);
    engine
      .upstreamStatus(branch)
      .then((s) => !cancelled && setStatus(s))
      .catch((e: unknown) => !cancelled && setError(message(e)));
    return () => {
      cancelled = true;
    };
  }, [open, branch, state.headCommit]);

  const existing = status?.pullRequests.find((p) => p.status === 'open' && p.branch === branch);
  useEffect(() => {
    // Raising again for the same scenario updates the open request: start from its title.
    if (existing) setTitle((t) => (t === '' ? existing.title : t));
  }, [existing]);

  const blocked = state.dirty
    ? 'You have unsaved changes. Save a version first: a pull request carries saved versions only.'
    : status && !status.exists
      ? 'The original workbook no longer exists.'
      : status && status.ahead === 0
        ? 'There is nothing to propose: the original already has every version of this scenario.'
        : null;

  return (
    <Dialog
      open={open}
      title={existing ? 'Update pull request' : 'Raise pull request'}
      confirmLabel={existing ? 'Update pull request' : 'Raise pull request'}
      busy={busy || blocked !== null || title.trim() === ''}
      onCancel={onClose}
      onConfirm={() => {
        setBusy(true);
        setError(null);
        engine
          .raisePullRequest({ title, description, branch })
          .then(onRaised)
          .catch((e: unknown) => {
            setError(message(e));
            setBusy(false);
          });
      }}
    >
      <div className="space-y-3">
        <p>
          Ask the admins of <strong>{status?.name ?? state.upstream?.name}</strong> to bring a
          scenario of your copy into their main. They review what it changes, can comment, and merge
          it.
        </p>
        <label className="flex flex-col gap-1">
          <span className="font-medium" style={{ color: 'var(--ink)' }}>
            Scenario to propose
          </span>
          <select className="field" value={branch} onChange={(e) => setBranch(e.target.value)}>
            {state.branches.map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        {status?.exists && (
          <p data-testid="pr-ahead">
            {plural(status.ahead, 'version')} {status.ahead === 1 ? 'is' : 'are'} not in the
            original yet.
            {status.behind > 0 &&
              ` The original also has ${plural(status.behind, 'version')} you have not pulled; pulling first avoids conflicts.`}
          </p>
        )}
        {existing && (
          <p>
            Pull request #{existing.number} is already open for this scenario. Raising it again
            sends your latest versions to it.
          </p>
        )}
        <label className="flex flex-col gap-1">
          <span className="font-medium" style={{ color: 'var(--ink)' }}>
            Title
          </span>
          <input
            className="field"
            value={title}
            maxLength={120}
            required
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium" style={{ color: 'var(--ink)' }}>
            What and why (optional)
          </span>
          <textarea
            className="field"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        {(blocked || error) && (
          <p role="alert" style={{ color: 'var(--danger)' }}>
            {error ?? blocked}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** Who can change this workbook. Admins edit the list; everyone else reads it. */
export function PeopleDialog({
  open,
  state,
  onClose,
  onSaved,
}: {
  open: boolean;
  state: WorkbookState;
  onClose(): void;
  onSaved(next: WorkbookState): void;
}) {
  const { access } = state;
  const isAdmin = access.role === 'admin';
  const [admins, setAdmins] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setAdmins(access.admins.slice(1));
      setDraft('');
      setError(null);
      setBusy(false);
    }
  }, [open, access.admins]);

  const add = () => {
    const name = draft.trim();
    if (name === '') return;
    if (![access.owner ?? '', ...admins].some((a) => a.toLowerCase() === name.toLowerCase()))
      setAdmins([...admins, name]);
    setDraft('');
  };

  const save = () => {
    const names = draft.trim() === '' ? admins : [...admins, draft.trim()];
    setBusy(true);
    setError(null);
    engine
      .setAdmins(names)
      .then(onSaved)
      .catch((e: unknown) => {
        setError(message(e));
        setBusy(false);
      });
  };

  return (
    <Dialog
      open={open}
      title="People and access"
      confirmLabel={isAdmin && access.controlled ? 'Save' : 'Close'}
      cancelLabel={isAdmin && access.controlled ? 'Cancel' : 'Close'}
      busy={busy}
      onCancel={onClose}
      onConfirm={isAdmin && access.controlled ? save : onClose}
    >
      <div className="space-y-3">
        <p>
          You are signed in as <strong>{access.user}</strong> ({access.role}).
          {!access.controlled
            ? ' Nobody has set a name as the owner of this workbook, so anyone using this browser can change it. Set your name on the home page before creating a workbook to turn on roles.'
            : access.role === 'admin'
              ? ' Admins can do everything. Everyone else can read, compare, comment, clone and raise pull requests.'
              : ' You can read, compare, comment, clone and raise pull requests, but not change this workbook.'}
        </p>
        {access.controlled && (
          <>
            <div>
              <h3 className="font-medium" style={{ color: 'var(--ink)' }}>
                Admins
              </h3>
              <ul className="mt-1 space-y-1" data-testid="admin-list">
                <li>
                  {access.owner} <span style={{ color: 'var(--muted)' }}>(owner)</span>
                </li>
                {(isAdmin ? admins : access.admins.slice(1)).map((name) => (
                  <li key={name} className="flex items-center gap-2">
                    {name}
                    {isAdmin && (
                      <button
                        type="button"
                        className="btn"
                        aria-label={`Remove ${name} as admin`}
                        onClick={() => setAdmins(admins.filter((n) => n !== name))}
                      >
                        Remove
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            {isAdmin && (
              <div className="flex items-end gap-2">
                <label className="flex flex-1 flex-col gap-1">
                  <span className="font-medium" style={{ color: 'var(--ink)' }}>
                    Make someone an admin
                  </span>
                  <input
                    className="field"
                    placeholder="Their name, as they type it on the home page"
                    value={draft}
                    maxLength={60}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && draft.trim() !== '') {
                        e.preventDefault();
                        add();
                      }
                    }}
                  />
                </label>
                <button type="button" className="btn" onClick={add} disabled={draft.trim() === ''}>
                  Add
                </button>
              </div>
            )}
          </>
        )}
        <p style={{ color: 'var(--muted)' }}>
          Roles follow the name set on the home page. In this browser-only version that is a working
          model of access, not a security lock: real enforcement needs sign-in and a server.
        </p>
        {error && (
          <p role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
