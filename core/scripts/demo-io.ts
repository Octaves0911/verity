/**
 * Imports the sample runway workbook, starts tracking it, and exports it again.
 * Run with: npm run demo:io --workspace core   (after: npm run samples --workspace core)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createRepo,
  evaluateSnapshot,
  exportXlsx,
  getWorkingSnapshot,
  importFile,
  init,
  log,
  headCommitHash,
} from '../src/index';

const file = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'samples',
  'startup-runway.xlsx',
);
const { workbook, report } = importFile('startup-runway.xlsx', new Uint8Array(readFileSync(file)));

console.log(
  `Imported ${report.sheetCount} sheets, ${report.cellCount} cells, ${report.formulaCount} formulas.`,
);
console.log(
  report.issues.length === 0 ? 'Import report: nothing was dropped or changed.' : 'Import report:',
);
for (const issue of report.issues) {
  console.log(
    `  [${issue.severity}] ${issue.sheet ? `${issue.sheet}!${issue.cell ?? ''} ` : ''}${issue.message}`,
  );
}

const repo = createRepo();
init(repo, workbook, { author: { name: 'Aman' }, message: 'Start tracking startup-runway.xlsx' });
const snapshot = getWorkingSnapshot(repo);
const plan = workbook.sheets[1]!;
const runway = evaluateSnapshot(repo.store, snapshot).getValue(
  plan.id,
  plan.rows[15]!,
  plan.cols[5]!,
);
console.log(`\nRunway calculated by Verity: ${String(runway)} months`);
console.log(`First version: ${log(repo.store, headCommitHash(repo))[0]!.commit.message}`);

const out = join(tmpdir(), 'startup-runway-from-verity.xlsx');
const exported = exportXlsx(repo.store, snapshot);
writeFileSync(out, exported.bytes);
console.log(`\nExported to ${out}`);
const again = importFile('again.xlsx', exported.bytes);
console.log(
  `Re-imported: ${again.report.formulaCount} formulas, ${again.report.issues.length} issues.`,
);
