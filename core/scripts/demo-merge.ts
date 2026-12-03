/**
 * Merges two scenarios: one change combines automatically, one cell conflicts.
 * Run with: npm run demo:merge --workspace core
 */
import {
  cellKey,
  commit,
  createBranch,
  createRepo,
  createSequentialIdGenerator,
  createSheetData,
  emptyWorkbook,
  getCell,
  getWorkingSnapshot,
  init,
  mergeBranch,
  setCell,
  switchBranch,
  updateWorking,
  type Repo,
} from '../src/index';

let clock = Date.UTC(2026, 10, 30, 9, 0, 0);
const repo: Repo = createRepo({ now: () => (clock += 60_000) });
const author = { name: 'Aman' };

const sheet = createSheetData('Hiring', 3, 2, createSequentialIdGenerator('M'));
const [rEng, rSales, rOps] = sheet.rows as [string, string, string];
const [cRole, cCount] = sheet.cols as [string, string];
const labels = [
  [rEng, 'Engineers', 4],
  [rSales, 'Sales', 2],
  [rOps, 'Ops', 1],
] as const;
for (const [row, label, count] of labels) {
  sheet.cells[cellKey(row, cRole)] = { value: label };
  sheet.cells[cellKey(row, cCount)] = { value: count };
}
init(
  repo,
  { ...emptyWorkbook(), sheets: [sheet] },
  { author, message: 'Start tracking hiring plan' },
);

const setCount = (row: string, value: number) =>
  updateWorking(repo, (store, snap) => setCell(store, snap, sheet.id, row, cCount, { value }));
const countOf = (row: string) =>
  getCell(repo.store, getWorkingSnapshot(repo), sheet.id, row, cCount)?.value;

createBranch(repo, 'Aggressive');
setCount(rEng, 6); // main: more engineers
setCount(rOps, 2); // main: and one more in ops
commit(repo, { message: 'Plan: 6 engineers, 2 in ops', author });

switchBranch(repo, 'Aggressive');
setCount(rEng, 9); // the other scenario also changes engineers
setCount(rSales, 5); // and sales, which main did not touch
commit(repo, { message: 'Plan: 9 engineers, 5 in sales', author });

switchBranch(repo, 'main');
const first = mergeBranch(repo, 'Aggressive', { author });
console.log(`Merge status: ${first.status}`);
if (first.status === 'conflicts') {
  for (const c of first.result.conflicts) {
    if (c.kind !== 'cell') continue;
    console.log(
      `  Conflict on Engineers: base=${c.base?.value}, ours=${c.ours?.value}, theirs=${c.theirs?.value}`,
    );
  }
  const resolutions = Object.fromEntries(
    first.result.conflicts.map((c) => [c.id, { choice: 'theirs' as const }]),
  );
  const done = mergeBranch(repo, 'Aggressive', { author, resolutions });
  console.log(`After choosing "Aggressive": ${done.status}`);
}
console.log(
  `Engineers=${countOf(rEng)}, Sales=${countOf(rSales)} (from Aggressive), Ops=${countOf(rOps)} (from main)`,
);
