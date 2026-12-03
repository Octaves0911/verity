/**
 * Undo an older version while keeping later work.
 * Run with: npm run demo:revert --workspace core
 */
import {
  allBranchTips,
  cellKey,
  commit,
  createRepo,
  createSequentialIdGenerator,
  createSheetData,
  emptyWorkbook,
  getCell,
  getWorkingSnapshot,
  init,
  log,
  revertCommit,
  setCell,
  updateWorking,
  verifyIntegrity,
} from '../src/index';

let clock = Date.UTC(2026, 10, 30, 9, 0, 0);
const repo = createRepo({ now: () => (clock += 60_000) });
const author = { name: 'Aman' };

const sheet = createSheetData('Costs', 2, 2, createSequentialIdGenerator('R'));
const [rRent, rTools] = sheet.rows as [string, string];
const [cLabel, cValue] = sheet.cols as [string, string];
sheet.cells[cellKey(rRent, cLabel)] = { value: 'Rent' };
sheet.cells[cellKey(rRent, cValue)] = { value: 4000 };
sheet.cells[cellKey(rTools, cLabel)] = { value: 'Tools' };
sheet.cells[cellKey(rTools, cValue)] = { value: 600 };
init(repo, { ...emptyWorkbook(), sheets: [sheet] }, { author, message: 'Start tracking costs' });

const set = (row: string, value: number) =>
  updateWorking(repo, (store, snap) => setCell(store, snap, sheet.id, row, cValue, { value }));
const read = (row: string) =>
  getCell(repo.store, getWorkingSnapshot(repo), sheet.id, row, cValue)?.value;

set(rRent, 40000); // a typo: one zero too many
const typo = commit(repo, { message: 'Update rent', author });
set(rTools, 750);
commit(repo, { message: 'Tools price rise', author });
console.log(`Before undo: Rent=${read(rRent)}, Tools=${read(rTools)}`);

const outcome = revertCommit(repo, typo, { author });
console.log(`Undo "Update rent": ${outcome.status}`);
console.log(`After undo:  Rent=${read(rRent)}, Tools=${read(rTools)} (later work kept)\n`);

console.log('History (nothing rewritten):');
for (const { hash, commit: c } of log(repo.store, allBranchTips(repo))) {
  console.log(`  ${hash.slice(0, 8)}  ${c.message}`);
}
console.log(`\nIntegrity: ${verifyIntegrity(repo).ok ? 'OK' : 'PROBLEMS'}`);
