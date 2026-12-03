/**
 * Headless walkthrough of the version-control core.
 * Run with: npm run demo --workspace core
 */
import {
  cellKey,
  commit,
  createBranch,
  createRepo,
  createSequentialIdGenerator,
  createSheetData,
  currentBranch,
  emptyWorkbook,
  getCell,
  getWorkingSnapshot,
  init,
  listBranches,
  log,
  allBranchTips,
  setCell,
  switchBranch,
  updateWorking,
  verifyIntegrity,
  type Repo,
} from '../src/index';

let clock = Date.UTC(2026, 10, 30, 9, 0, 0);
const repo: Repo = createRepo({ now: () => (clock += 60_000) });
const author = { name: 'Aman' };

const newId = createSequentialIdGenerator('D');
const sheet = createSheetData('Runway', 4, 2, newId);
const [rHires, rBurn] = [sheet.rows[0]!, sheet.rows[1]!];
const [cLabel, cValue] = [sheet.cols[0]!, sheet.cols[1]!];
sheet.cells[cellKey(rHires, cLabel)] = { value: 'Planned hires' };
sheet.cells[cellKey(rHires, cValue)] = { value: 2 };
sheet.cells[cellKey(rBurn, cLabel)] = { value: 'Monthly burn' };
sheet.cells[cellKey(rBurn, cValue)] = { value: 80000 };

init(
  repo,
  { ...emptyWorkbook(), sheets: [sheet] },
  { author, message: 'Start tracking runway model' },
);

function setValue(row: string, value: number) {
  updateWorking(repo, (store, snap) => setCell(store, snap, sheet.id, row, cValue, { value }));
}
const read = (row: string) =>
  getCell(repo.store, getWorkingSnapshot(repo), sheet.id, row, cValue)?.value;

createBranch(repo, 'More hiring');
switchBranch(repo, 'More hiring');
setValue(rHires, 5);
setValue(rBurn, 111000);
commit(repo, { message: 'Hire three more people', author });

switchBranch(repo, 'main');
console.log(`On "${currentBranch(repo)}": hires=${read(rHires)}, burn=${read(rBurn)}`);
switchBranch(repo, 'More hiring');
console.log(`On "${currentBranch(repo)}": hires=${read(rHires)}, burn=${read(rBurn)}`);

console.log('\nScenarios:');
for (const b of listBranches(repo)) {
  console.log(`  ${b.isCurrent ? '*' : ' '} ${b.name}  (+${b.ahead} / -${b.behind} vs main)`);
}

console.log('\nHistory:');
for (const { hash, commit: c } of log(repo.store, allBranchTips(repo))) {
  console.log(`  ${hash.slice(0, 8)}  ${new Date(c.timestamp).toISOString()}  ${c.message}`);
}

const report = verifyIntegrity(repo);
console.log(
  `\nIntegrity: ${report.ok ? 'OK' : 'PROBLEMS'} (${report.checkedObjects} objects checked)`,
);
if (!report.ok) process.exitCode = 1;
