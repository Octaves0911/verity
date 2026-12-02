import {
  cellKey,
  createRepo,
  createSequentialIdGenerator,
  createSheetData,
  emptyWorkbook,
  init,
  type Author,
  type Repo,
  type SheetData,
  type WorkbookData,
} from '../src/index';

export const alice: Author = { name: 'Alice', email: 'alice@example.com' };
export const bob: Author = { name: 'Bob' };

/** A repo whose clock advances one second per call, so commit times are distinct and ordered. */
export function testRepo(): Repo {
  let time = 1_700_000_000_000;
  return createRepo({ now: () => (time += 1000) });
}

export interface Fixture {
  repo: Repo;
  sheet: SheetData;
  rows: string[];
  cols: string[];
  workbook: WorkbookData;
  firstCommit: string;
}

/** A tracked workbook: one sheet "Budget" with 5 rows x 3 columns and a few numbers. */
export function trackedWorkbook(): Fixture {
  const newId = createSequentialIdGenerator('P');
  const sheet = createSheetData('Budget', 5, 3, newId);
  sheet.cells[cellKey(sheet.rows[0]!, sheet.cols[0]!)] = { value: 100 };
  sheet.cells[cellKey(sheet.rows[1]!, sheet.cols[0]!)] = { value: 200 };
  const workbook: WorkbookData = { ...emptyWorkbook(), sheets: [sheet] };
  const repo = testRepo();
  const firstCommit = init(repo, workbook, { author: alice });
  return { repo, sheet, rows: sheet.rows, cols: sheet.cols, workbook, firstCommit };
}
