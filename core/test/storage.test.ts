import { describe, expect, it } from 'vitest';
import {
  cellKey,
  commit,
  countCells,
  createRepo,
  createSequentialIdGenerator,
  createSheetData,
  emptyWorkbook,
  getSheet,
  getWorkingSnapshot,
  init,
  MemoryObjectStore,
  setCell,
  updateWorking,
  verifyIntegrity,
} from '../src/index';

describe('storage size', () => {
  it('a 500-commit history of a 50,000-cell workbook stays under 50 MB', () => {
    const rows = 1000;
    const cols = 50;
    const newId = createSequentialIdGenerator('G');
    const sheet = createSheetData('Model', rows, cols, newId);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        sheet.cells[cellKey(sheet.rows[r]!, sheet.cols[c]!)] = { value: r * cols + c };
      }
    }

    let clock = 0;
    const store = new MemoryObjectStore();
    const repo = createRepo({ store, now: () => ++clock });
    init(repo, { ...emptyWorkbook(), sheets: [sheet] }, { author: { name: 'T' } });
    const baseBytes = store.entries().reduce((n, [, s]) => n + s.length, 0);

    for (let i = 0; i < 500; i++) {
      // Each commit edits three cells in different places.
      updateWorking(repo, (st, snap) => {
        let next = snap;
        for (let k = 0; k < 3; k++) {
          const r = (i * 37 + k * 311) % rows;
          const c = (i * 7 + k * 13) % cols;
          next = setCell(st, next, sheet.id, sheet.rows[r]!, sheet.cols[c]!, { value: `edit ${i}.${k}` });
        }
        return next;
      });
      commit(repo, { message: `commit ${i}`, author: { name: 'T' } });
    }

    // Edits made between commits leave intermediate objects in memory. Persistence writes only what a
    // commit can reach, so that is the size that counts against the budget.
    const sizeOf = new Map(store.entries().map(([hash, text]) => [hash, text.length]));
    const report = verifyIntegrity(repo);
    const persistedBytes = report.reachable.reduce((n, hash) => n + sizeOf.get(hash)!, 0);
    const inMemoryBytes = [...sizeOf.values()].reduce((n, size) => n + size, 0);
    console.log(
      `base ${(baseBytes / 1e6).toFixed(1)} MB; after 500 commits: persisted ${(persistedBytes / 1e6).toFixed(1)} MB, in memory incl. unsaved edits ${(inMemoryBytes / 1e6).toFixed(1)} MB`,
    );

    expect(persistedBytes).toBeLessThan(50 * 1024 * 1024);
    const final = getSheet(store, getWorkingSnapshot(repo), sheet.id);
    expect(countCells(store, final.buckets)).toBe(rows * cols);
    expect(report.ok).toBe(true);
  }, 120_000);
});
