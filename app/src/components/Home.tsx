'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import type { CreateWorkbookInput, WorkbookSummary } from '@/engine/api';
import { engine } from '@/engine/client';
import { haunt } from '@/lib/haunt';
import { authorName, setAuthorName } from '@/lib/settings';
import { HomeScene, SkinToggle, Tombstone } from './Halloween';
import { Dialog } from './Dialog';
import { CloneDialog } from './AccessDialogs';
import { SheetIcon, WorkbookCard } from './WorkbookCard';

const ACCEPT = '.xlsx,.xlsm,.csv,.tsv';
const MAX_BYTES = 50 * 1024 * 1024;

export function Home() {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [workbooks, setWorkbooks] = useState<WorkbookSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [toDelete, setToDelete] = useState<WorkbookSummary | null>(null);
  const [name, setName] = useState('');
  const [toRename, setToRename] = useState<WorkbookSummary | null>(null);
  const [toClone, setToClone] = useState<WorkbookSummary | null>(null);
  const [renameText, setRenameText] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'changed' | 'name'>('changed');

  const refresh = useCallback(async () => {
    try {
      setWorkbooks(await engine.listWorkbooks());
    } catch (e) {
      setError((e as Error).message);
      setWorkbooks([]);
    }
  }, []);

  useEffect(() => {
    setName(authorName() === 'You' ? '' : authorName());
    // The engine needs to know who is looking, so cards show what that person may do.
    void engine
      .setAuthor({ name: authorName() })
      .catch(() => undefined)
      .then(refresh);
  }, [refresh]);

  /** Saves the typed name and tells the engine, so roles on the cards follow it at once. */
  const saveName = () => {
    setAuthorName(name);
    void engine
      .setAuthor({ name: authorName() })
      .catch(() => undefined)
      .then(refresh);
  };

  const create = async (input: CreateWorkbookInput, label: string) => {
    setError(null);
    setBusy(label);
    try {
      await engine.setAuthor({ name: authorName() });
      const { state, report } = await engine.createWorkbook(input);
      if (report)
        sessionStorage.setItem(`verity:import-report:${state.workbookId}`, JSON.stringify(report));
      router.push(`/w/${state.workbookId}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  const importFile = async (file: File) => {
    if (file.size > MAX_BYTES) {
      setError(
        `"${file.name}" is ${(file.size / 1048576).toFixed(1)} MB. Files up to 50 MB can be imported.`,
      );
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const base = file.name.replace(/\.[^.]+$/, '') || 'Imported workbook';
    await create({ name: base, source: { fileName: file.name, bytes } }, `Importing ${file.name}…`);
  };

  const trySample = async () => {
    setError(null);
    setBusy('Opening the sample model…');
    try {
      const response = await fetch('/samples/startup-runway.xlsx');
      if (!response.ok) throw new Error('The sample model could not be loaded.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      await create(
        { name: 'Startup runway (sample)', source: { fileName: 'startup-runway.xlsx', bytes } },
        'Opening the sample model…',
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  /** The full demo: history, scenarios, a pending conflict, proposals, rules and a clone. */
  const [confirmDemo, setConfirmDemo] = useState(false);
  /** Earlier demo workbooks get replaced (after asking), so a retake starts clean. */
  const hasDemo = (workbooks ?? []).some((w) => w.demo && w.role === 'admin');
  const tryDemo = async (replace = false) => {
    setConfirmDemo(false);
    setError(null);
    setBusy('Building the full demo…');
    try {
      const response = await fetch('/samples/startup-runway.xlsx');
      if (!response.ok) throw new Error('The sample model could not be loaded.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      await engine.setAuthor({ name: authorName() });
      const state = await engine.createShowcase(
        { fileName: 'startup-runway.xlsx', bytes },
        { replace },
      );
      router.push(`/w/${state.workbookId}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void importFile(file);
  };

  const query = search.trim().toLowerCase();
  const shown = (workbooks ?? [])
    .filter((wb) => wb.name.toLowerCase().includes(query))
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : b.updatedAt - a.updatedAt));

  return (
    <>
      <HomeScene />
      <div
        className="app-in relative z-10 min-h-screen"
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragging(false);
        }}
        onDrop={onDrop}
      >
        <nav aria-label="Verity" className="mx-auto flex max-w-6xl items-center gap-2 px-6 pt-5">
          <SheetIcon size={26} />
          <span className="text-lg font-semibold">Verity</span>
          <div className="ml-auto">
            <SkinToggle />
          </div>
        </nav>

        <main className="mx-auto max-w-6xl space-y-10 px-6 pb-16 pt-2">
          <header className="hero space-y-4 pt-4 text-center">
            <h1 className="wordmark">Verity</h1>
            <p className="hero-tagline mx-auto max-w-2xl">
              Version control for spreadsheets.{' '}
              <span className="hero-strong">Know what changed. Prove it.</span>
            </p>
          </header>

          <section aria-labelledby="start-heading" className="start-band space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 id="start-heading" className="text-lg font-semibold">
                Start a new workbook
              </h2>
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                Files stay in this browser; nothing is uploaded.
              </p>
              <form
                className="ml-auto flex flex-wrap items-center gap-2 text-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  saveName();
                }}
              >
                <label htmlFor="author-name">Your name on saved versions</label>
                <input
                  id="author-name"
                  className="field w-44"
                  placeholder="You"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={saveName}
                />
              </form>
            </div>
            <div
              className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
              data-testid="drop-zone"
              data-dragging={dragging || undefined}
            >
              <button
                type="button"
                className="tile"
                disabled={busy !== null}
                onClick={() => void create({ name: 'Untitled workbook' }, 'Creating a workbook…')}
              >
                <span className="tile-art" aria-hidden="true">
                  <span className="tile-plus">+</span>
                </span>
                <span className="tile-label">Blank workbook</span>
                <span className="tile-sub">An empty sheet to start from</span>
              </button>
              <button
                type="button"
                className="tile"
                disabled={busy !== null}
                onClick={() => void trySample()}
              >
                <span className="tile-art tile-art-sample" aria-hidden="true">
                  <SampleArt />
                </span>
                <span className="tile-label">Try the sample model</span>
                <span className="tile-sub">A 12-month cash runway model</span>
              </button>
              <button
                type="button"
                className="tile"
                disabled={busy !== null}
                onClick={() => (hasDemo ? setConfirmDemo(true) : void tryDemo())}
                data-testid="demo-tile"
              >
                <span className="tile-art tile-art-demo" aria-hidden="true">
                  <DemoArt />
                </span>
                <span className="tile-label">Try the full demo</span>
                <span className="tile-sub">Branches, merges, a conflict, proposals and more</span>
              </button>
              <button
                type="button"
                className="tile"
                disabled={busy !== null}
                onClick={() => fileInput.current?.click()}
              >
                <span className="tile-art" aria-hidden="true">
                  <UploadArt />
                </span>
                <span className="tile-label">Import a file</span>
                <span className="tile-sub">Excel or CSV, up to 50 MB</span>
              </button>
            </div>
            <p className="text-center text-sm" style={{ color: 'var(--muted)' }}>
              {dragging
                ? 'Drop the file to start tracking it.'
                : 'Or drop an Excel or CSV file (.xlsx, .xlsm, .csv, .tsv, up to 50 MB) anywhere on this page.'}
            </p>
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPT}
              className="sr-only"
              aria-label="Choose a file to import"
              data-testid="file-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importFile(file);
              }}
            />
            <div role="status" aria-live="polite" className="text-center text-sm">
              {busy}
            </div>
            {error && (
              <p
                role="alert"
                className="rounded border p-3 text-sm"
                style={{ borderColor: 'var(--danger)', background: 'var(--danger-soft)' }}
              >
                {error}
              </p>
            )}
          </section>

          <section aria-labelledby="recent-heading" className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 id="recent-heading" className="text-lg font-semibold">
                Your workbooks
              </h2>
              {workbooks !== null && workbooks.length > 0 && (
                <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
                  <label className="sr-only" htmlFor="workbook-search">
                    Search workbooks
                  </label>
                  <input
                    id="workbook-search"
                    type="search"
                    className="field w-56"
                    placeholder="Search workbooks"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <label className="sr-only" htmlFor="workbook-sort">
                    Sort by
                  </label>
                  <select
                    id="workbook-sort"
                    className="field"
                    value={sort}
                    onChange={(e) => setSort(e.target.value as 'changed' | 'name')}
                  >
                    <option value="changed">Last changed</option>
                    <option value="name">Name</option>
                  </select>
                </div>
              )}
            </div>
            {workbooks === null ? (
              <ul className="wb-grid" aria-busy="true" aria-label="Loading workbooks">
                {[0, 1, 2].map((i) => (
                  <li key={i} className="wb-card wb-card-loading" />
                ))}
              </ul>
            ) : workbooks.length === 0 ? (
              <div className="wb-empty">
                <span className="empty-sheet-icon">
                  <SheetIcon size={40} />
                </span>
                <Tombstone className="empty-tomb" text="Nothing yet" />
                <p>No workbooks yet. Import a file or try the sample model to begin.</p>
              </div>
            ) : shown.length === 0 ? (
              <p style={{ color: 'var(--muted)' }}>No workbooks match “{search.trim()}”.</p>
            ) : (
              <ul className="wb-grid" data-testid="workbook-list" aria-label="Workbooks">
                {shown.map((wb) => (
                  <WorkbookCard
                    key={wb.id}
                    workbook={wb}
                    onRename={(w) => {
                      setRenameText(w.name);
                      setToRename(w);
                    }}
                    onDelete={setToDelete}
                    onClone={setToClone}
                  />
                ))}
              </ul>
            )}
          </section>
        </main>

        <Dialog
          open={toDelete !== null}
          title="Delete this workbook?"
          confirmLabel="Delete workbook"
          danger
          onCancel={() => setToDelete(null)}
          onConfirm={() => {
            const target = toDelete;
            setToDelete(null);
            if (!target) return;
            void engine
              .deleteWorkbook(target.id)
              .then(() => haunt({ kind: 'buried', name: target.name }))
              .then(refresh)
              .catch((e: Error) => setError(e.message));
          }}
        >
          &ldquo;{toDelete?.name}&rdquo; and its whole history will be removed from this browser.
          This cannot be undone. Export it first if you want a copy.
        </Dialog>
        <Dialog
          open={confirmDemo}
          title="Start the full demo again?"
          confirmLabel="Start again"
          onCancel={() => setConfirmDemo(false)}
          onConfirm={() => void tryDemo(true)}
        >
          The demo workbook and its clone from last time will be replaced with fresh copies, so
          everything is back where the demo starts. Your other workbooks are not touched.
        </Dialog>
        <CloneDialog
          open={toClone !== null}
          workbookName={toClone?.name ?? ''}
          onClose={() => setToClone(null)}
          onConfirm={async (cloneName) => {
            const target = toClone;
            if (!target) return;
            await engine.setAuthor({ name: authorName() });
            const state = await engine.cloneWorkbook(target.id, cloneName);
            router.push(`/w/${state.workbookId}`);
          }}
        />
        <Dialog
          open={toRename !== null}
          title="Rename workbook"
          confirmLabel="Rename"
          onCancel={() => setToRename(null)}
          onConfirm={() => {
            const target = toRename;
            if (!target || renameText.trim() === '') return;
            setToRename(null);
            void engine
              .renameStoredWorkbook(target.id, renameText)
              .then(refresh)
              .catch((e: Error) => setError(e.message));
          }}
        >
          <label className="flex flex-col gap-1">
            New name
            <input
              className="field"
              value={renameText}
              maxLength={120}
              autoFocus
              onChange={(e) => setRenameText(e.target.value)}
            />
          </label>
        </Dialog>
      </div>
    </>
  );
}

/** A tiny chart-and-grid drawing for the sample tile. */
function SampleArt() {
  return (
    <svg viewBox="0 0 120 80" width="120" height="80" focusable="false">
      <rect
        x="1"
        y="1"
        width="118"
        height="78"
        rx="4"
        fill="var(--surface)"
        stroke="var(--line-strong)"
      />
      {[16, 30, 44, 58].map((y) => (
        <line key={y} x1="1" x2="119" y1={y} y2={y} stroke="var(--line)" />
      ))}
      <line x1="40" x2="40" y1="1" y2="79" stroke="var(--line)" />
      <rect x="50" y="48" width="9" height="24" rx="1" fill="var(--brand)" opacity="0.55" />
      <rect x="64" y="40" width="9" height="32" rx="1" fill="var(--brand)" opacity="0.7" />
      <rect x="78" y="30" width="9" height="42" rx="1" fill="var(--brand)" opacity="0.85" />
      <rect x="92" y="20" width="9" height="52" rx="1" fill="var(--accent)" />
      <rect x="8" y="22" width="24" height="3" rx="1" fill="var(--muted)" opacity="0.5" />
      <rect x="8" y="36" width="20" height="3" rx="1" fill="var(--muted)" opacity="0.5" />
      <rect x="8" y="50" width="26" height="3" rx="1" fill="var(--muted)" opacity="0.5" />
    </svg>
  );
}

function UploadArt() {
  return (
    <svg viewBox="0 0 48 48" width="56" height="56" focusable="false">
      <path
        d="M24 32V10M15 19l9-9 9 9M10 32v6h28v-6"
        fill="none"
        stroke="var(--brand)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A little version graph for the demo tile: main, a merged scenario and a waiting one. */
function DemoArt() {
  return (
    <svg viewBox="0 0 140 80" width="140" height="80" focusable="false">
      <g fill="none" strokeWidth="2.5" strokeLinecap="round">
        <path d="M14 22H126" stroke="var(--brand)" />
        <path d="M34 22C44 22 44 56 58 56H86C98 56 98 22 108 22" stroke="var(--diff-added)" />
        <path d="M58 22C66 22 66 10 76 10H100" stroke="var(--diff-changed)" strokeDasharray="4 4" />
      </g>
      {[14, 34, 58, 108, 126].map((x) => (
        <circle
          key={x}
          cx={x}
          cy="22"
          r="5"
          fill="var(--surface)"
          stroke="var(--brand)"
          strokeWidth="2.5"
        />
      ))}
      <circle cx="58" cy="56" r="4.5" fill="var(--diff-added)" />
      <circle cx="86" cy="56" r="4.5" fill="var(--diff-added)" />
      <circle cx="76" cy="10" r="4.5" fill="var(--diff-changed)" />
      <circle cx="100" cy="10" r="4.5" fill="var(--diff-changed)" />
      <text x="108" y="47" fontSize="9" fill="var(--muted)" fontFamily="ui-monospace, monospace">
        merge
      </text>
      <text
        x="104"
        y="14"
        fontSize="9"
        fill="var(--diff-changed)"
        fontFamily="ui-monospace, monospace"
      >
        conflict
      </text>
    </svg>
  );
}
