'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import type { CreateWorkbookInput, WorkbookSummary } from '@/engine/api';
import { engine } from '@/engine/client';
import { authorName, setAuthorName } from '@/lib/settings';
import { HomeScene, SkinToggle, useSkin } from './Halloween';
import { Dialog } from './Dialog';

const ACCEPT = '.xlsx,.xlsm,.csv,.tsv';
const MAX_BYTES = 50 * 1024 * 1024;

function when(time: number): string {
  return new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function Home() {
  const router = useRouter();
  const skin = useSkin();
  const fileInput = useRef<HTMLInputElement>(null);
  const [workbooks, setWorkbooks] = useState<WorkbookSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [toDelete, setToDelete] = useState<WorkbookSummary | null>(null);
  const [name, setName] = useState('');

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
    void refresh();
  }, [refresh]);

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

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void importFile(file);
  };

  return (
    <>
      <HomeScene />
      <main className="relative z-10 mx-auto max-w-4xl space-y-10 px-6 py-10">
        <header className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="spook-title text-3xl font-semibold">Verity</h1>
            <div className="ml-auto">
              <SkinToggle />
            </div>
          </div>
          <p className="text-lg" style={{ color: 'var(--muted)' }}>
            Version control for spreadsheets. Know what changed. Prove it.
          </p>
          {skin === 'halloween' && (
            <p className="text-sm font-medium" style={{ color: 'var(--accent)' }}>
              Something is haunting your numbers. Find out which version did it.
            </p>
          )}
        </header>

        <section aria-labelledby="start-heading" className="space-y-4">
          <h2 id="start-heading" className="text-xl font-semibold">
            Start
          </h2>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className="flex flex-col items-center gap-3 rounded-lg border-2 border-dashed p-8 text-center"
            style={{
              borderColor: dragging ? 'var(--focus)' : 'var(--line-strong)',
              background: dragging ? 'var(--selection)' : 'var(--surface)',
            }}
            data-testid="drop-zone"
          >
            <p>Drop an Excel or CSV file here to start tracking it.</p>
            <p className="text-sm" style={{ color: 'var(--muted)' }}>
              .xlsx, .xlsm, .csv or .tsv, up to 50 MB. Files stay in this browser; nothing is
              uploaded.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== null}
                onClick={() => fileInput.current?.click()}
              >
                Import a file
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy !== null}
                onClick={() => void trySample()}
              >
                Try the sample model
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy !== null}
                onClick={() => void create({ name: 'Untitled workbook' }, 'Creating a workbook…')}
              >
                Blank workbook
              </button>
            </div>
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
          </div>
          <div role="status" aria-live="polite" className="text-sm">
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
          <form
            className="flex flex-wrap items-center gap-2 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              setAuthorName(name);
            }}
          >
            <label htmlFor="author-name">Your name on saved versions</label>
            <input
              id="author-name"
              className="field"
              placeholder="You"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => setAuthorName(name)}
            />
          </form>
        </section>

        <section aria-labelledby="recent-heading" className="space-y-3">
          <h2 id="recent-heading" className="text-xl font-semibold">
            Your workbooks
          </h2>
          {workbooks === null ? (
            <p aria-busy="true">Loading…</p>
          ) : workbooks.length === 0 ? (
            <p style={{ color: 'var(--muted)' }}>
              No workbooks yet. Import a file or try the sample model to begin.
            </p>
          ) : (
            <ul
              className="divide-y rounded-lg border"
              style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}
              data-testid="workbook-list"
            >
              {workbooks.map((wb) => (
                <li
                  key={wb.id}
                  className="flex items-center gap-3 px-4 py-3"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <Link
                    href={`/w/${wb.id}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {wb.name}
                  </Link>
                  <span className="text-sm" style={{ color: 'var(--muted)' }}>
                    Last changed {when(wb.updatedAt)}
                  </span>
                  <button
                    type="button"
                    className="btn ml-auto"
                    aria-label={`Delete ${wb.name}`}
                    onClick={() => setToDelete(wb)}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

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
              .then(refresh)
              .catch((e: Error) => setError(e.message));
          }}
        >
          &ldquo;{toDelete?.name}&rdquo; and its whole history will be removed from this browser.
          This cannot be undone. Export it first if you want a copy.
        </Dialog>
      </main>
    </>
  );
}
