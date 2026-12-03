'use client';

import { useCallback, useEffect, useState } from 'react';
import type { LogItem, WorkbookState } from '@/engine/api';
import { getEngine } from '@/engine/client';

/**
 * Engine lab: a bare page for checking the engine and storage end to end.
 * Not the product UI. Edit A1, save a version, reload the page: the history is still there.
 */
export default function LabPage() {
  const [state, setState] = useState<WorkbookState | null>(null);
  const [a1, setA1] = useState('');
  const [value, setValue] = useState<string>('');
  const [history, setHistory] = useState<LogItem[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async (next: WorkbookState) => {
    const engine = getEngine();
    setState(next);
    const sheet = await engine.getSheet(next.sheets[0]!.id, { row0: 0, row1: 0, col0: 0, col1: 0 });
    const cell = sheet.cells[0];
    setA1(cell?.input ?? '');
    setValue(cell ? String(cell.value ?? '') : '');
    setHistory(await engine.log());
  }, []);

  useEffect(() => {
    const engine = getEngine();
    (async () => {
      try {
        await engine.setAuthor({ name: 'Lab' });
        const existing = (await engine.listWorkbooks()).find((w) => w.name === 'Lab workbook');
        const next = existing
          ? await engine.openWorkbook(existing.id)
          : (await engine.createWorkbook({ name: 'Lab workbook', rows: 10, cols: 5 })).state;
        await refresh(next);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setReady(true);
      }
    })();
  }, [refresh]);

  const act = async (work: () => Promise<WorkbookState>) => {
    setError(null);
    try {
      await refresh(await work());
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!ready) return <main className="p-8">Starting the engine…</main>;

  return (
    <main className="mx-auto max-w-2xl space-y-6 p-8">
      <header>
        <h1 className="text-2xl font-semibold">Engine lab</h1>
        <p style={{ color: 'var(--muted)' }}>
          Edit A1, save a version, then reload the page. Everything comes back from this browser&apos;s storage.
        </p>
      </header>

      {state && (
        <section aria-label="Workbook status" className="font-figures text-sm" data-testid="status">
          Scenario (branch): {state.head.kind === 'branch' ? state.head.name : 'viewing an old version'} ·{' '}
          {state.dirty ? 'Unsaved changes' : 'All changes saved as a version'}
        </section>
      )}

      <form
        className="flex items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            const result = await getEngine().setCells(state!.sheets[0]!.id, [{ row: 0, col: 0, input: a1 }]);
            if (result.rejected.length > 0) throw new Error(result.rejected[0]!.message);
            return getEngine().flush().then((s) => s ?? result.state);
          });
        }}
      >
        <label className="flex flex-col text-sm">
          A1
          <input
            data-testid="a1-input"
            className="font-figures rounded border px-2 py-1"
            value={a1}
            onChange={(e) => setA1(e.target.value)}
          />
        </label>
        <button type="submit" className="rounded border px-3 py-1">
          Set A1
        </button>
        <span className="font-figures text-sm" data-testid="a1-value">
          = {value}
        </span>
      </form>

      <form
        className="flex items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            const { state: next } = await getEngine().commit({ message });
            setMessage('');
            return next;
          });
        }}
      >
        <label className="flex flex-1 flex-col text-sm">
          Version message
          <input
            data-testid="message-input"
            className="rounded border px-2 py-1"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>
        <button type="submit" className="rounded border px-3 py-1">
          Save version (commit)
        </button>
      </form>

      {error && (
        <p role="alert" className="text-sm" style={{ color: 'var(--accent)' }}>
          {error}
        </p>
      )}

      <section>
        <h2 className="font-semibold">History</h2>
        <ol data-testid="history" className="mt-2 space-y-1 text-sm">
          {history.map((item) => (
            <li key={item.hash}>
              <span className="font-figures">{item.hash.slice(0, 8)}</span> {item.message}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
