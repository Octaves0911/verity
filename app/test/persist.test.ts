import { afterEach, describe, expect, it } from 'vitest';
import {
  cellKey,
  commit,
  createBranch,
  createRepo,
  createSequentialIdGenerator,
  createSheetData,
  discardChanges,
  emptyWorkbook,
  getCell,
  getWorkingSnapshot,
  headCommitHash,
  init,
  log,
  setCell,
  updateWorking,
  verifyIntegrity,
  type Repo,
} from '@verity/core';
import {
  deleteWorkbookRecord,
  listWorkbookRecords,
  PersistentWorkbook,
  PersistError,
  REFLOG_RETENTION_MS,
  type VerityDatabase,
} from '../src/engine/persist';
import { freshDatabaseName, openDatabase } from './helpers';

const author = { name: 'Aman' };
const opened: VerityDatabase[] = [];
afterEach(() => opened.splice(0).forEach((db) => db.close()));

function database(name = freshDatabaseName()) {
  const db = openDatabase(name);
  opened.push(db);
  return db;
}

let clock = 1_800_000_000_000;
const now = () => (clock += 1000);

function newRepo() {
  const newId = createSequentialIdGenerator('P');
  const sheet = createSheetData('Budget', 20, 5, newId);
  sheet.cells[cellKey(sheet.rows[0]!, sheet.cols[0]!)] = { value: 100 };
  const repo = createRepo({ now });
  init(repo, { ...emptyWorkbook(), sheets: [sheet] }, { author });
  return { repo, sheet };
}

function edit(repo: Repo, sheet: ReturnType<typeof newRepo>['sheet'], row: number, value: number) {
  updateWorking(repo, (store, snap) =>
    setCell(store, snap, sheet.id, sheet.rows[row]!, sheet.cols[0]!, { value }),
  );
}

const record = (id = 'WB1') => ({ id, name: 'Runway', createdAt: clock, updatedAt: clock });

describe('PersistentWorkbook', () => {
  it('saves a new workbook and opens it again with identical history', async () => {
    const db = database();
    const { repo, sheet } = newRepo();
    edit(repo, sheet, 1, 200);
    commit(repo, { message: 'Second version', author });
    await PersistentWorkbook.create(db, record(), repo);

    const reopened = await PersistentWorkbook.open(db, 'WB1', now);
    expect(reopened.repo.refs).toEqual(repo.refs);
    expect(
      log(reopened.repo.store, headCommitHash(reopened.repo)).map((e) => e.commit.message),
    ).toEqual(['Second version', 'Initial version']);
    expect(verifyIntegrity(reopened.repo).ok).toBe(true);
    expect((await listWorkbookRecords(db)).map((r) => r.name)).toEqual(['Runway']);
  });

  it('writes only new objects, and never intermediate edits', async () => {
    const db = database();
    const { repo, sheet } = newRepo();
    const workbook = await PersistentWorkbook.create(db, record(), repo);
    const before = await db.objects.count();

    // Three edits to the same cell between saves: only the last one is reachable.
    edit(repo, sheet, 2, 1);
    edit(repo, sheet, 2, 2);
    edit(repo, sheet, 2, 3);
    const { objectsWritten } = await workbook.save();
    // cell, row, bucket, sheet, snapshot
    expect(objectsWritten).toBe(5);
    expect(await db.objects.count()).toBe(before + 5);
    expect((await workbook.save()).objectsWritten).toBe(0);
  });

  it('restores unsaved edits (the working tree) after a reload', async () => {
    const db = database();
    const { repo, sheet } = newRepo();
    const workbook = await PersistentWorkbook.create(db, record(), repo);
    edit(repo, sheet, 3, 42);
    await workbook.save();

    const reopened = await PersistentWorkbook.open(db, 'WB1', now);
    const value = getCell(
      reopened.repo.store,
      getWorkingSnapshot(reopened.repo),
      sheet.id,
      sheet.rows[3]!,
      sheet.cols[0]!,
    );
    expect(value).toEqual({ value: 42 });
  });

  it('a save that fails part way writes nothing: the ref does not move and no objects are added', async () => {
    const db = database();
    const { repo, sheet } = newRepo();
    const workbook = await PersistentWorkbook.create(db, record(), repo);
    const savedTip = headCommitHash(repo);
    const objectsBefore = await db.objects.count();

    edit(repo, sheet, 4, 9);
    commit(repo, { message: 'Will not survive', author });
    await expect(
      workbook.save({
        afterObjectsWritten: () => {
          throw new Error('power cut');
        },
      }),
    ).rejects.toThrow('power cut');

    expect(await db.objects.count()).toBe(objectsBefore);
    const reopened = await PersistentWorkbook.open(db, 'WB1', now);
    expect(headCommitHash(reopened.repo)).toBe(savedTip);
    expect(verifyIntegrity(reopened.repo).ok).toBe(true);
  });

  it('refuses to overwrite a save made by another tab', async () => {
    const name = freshDatabaseName();
    const db = database(name);
    const { repo } = newRepo();
    await PersistentWorkbook.create(db, record(), repo);

    const tabA = await PersistentWorkbook.open(db, 'WB1', now);
    const tabB = await PersistentWorkbook.open(database(name), 'WB1', now);
    createBranch(tabA.repo, 'From tab A');
    await tabA.save();

    const refsBefore = await db.refs.get('WB1');
    await expect(tabB.save()).rejects.toMatchObject({ code: 'CHANGED_ELSEWHERE' });
    expect(await db.refs.get('WB1')).toEqual(refsBefore);
  });

  it('keeps discarded work recoverable after a reload, and forgets ref log entries after 30 days', async () => {
    const db = database();
    const { repo, sheet } = newRepo();
    const workbook = await PersistentWorkbook.create(db, record(), repo);
    edit(repo, sheet, 5, 77);
    const discarded = getWorkingSnapshot(repo);
    discardChanges(repo);
    await workbook.save();

    const reopened = await PersistentWorkbook.open(db, 'WB1', now);
    expect(reopened.repo.store.has(discarded)).toBe(true);
    expect(reopened.repo.refs.reflog.some((e) => e.from === discarded)).toBe(true);

    const later = await PersistentWorkbook.open(
      db,
      'WB1',
      () => clock + REFLOG_RETENTION_MS + 60_000,
    );
    expect(later.repo.refs.reflog).toEqual([]);
  });

  it('removes stored objects that nothing points at any more when a workbook is opened', async () => {
    const db = database();
    const { repo, sheet } = newRepo();
    const workbook = await PersistentWorkbook.create(db, record(), repo);
    // Saving after every edit (as the app does) stores each in-between working tree.
    for (const value of [1, 2, 3, 4]) {
      edit(repo, sheet, 6, value);
      await workbook.save();
    }
    const stored = await db.objects.count();
    const reopened = await PersistentWorkbook.open(db, 'WB1', now);
    const after = await db.objects.count();
    expect(after).toBeLessThan(stored);
    expect(verifyIntegrity(reopened.repo).ok).toBe(true);
    expect(
      getCell(
        reopened.repo.store,
        getWorkingSnapshot(reopened.repo),
        sheet.id,
        sheet.rows[6]!,
        sheet.cols[0]!,
      ),
    ).toEqual({ value: 4 });
    // Opening again finds nothing more to remove.
    await PersistentWorkbook.open(db, 'WB1', now);
    expect(await db.objects.count()).toBe(after);
  });

  it('a tab that was open during a cleanup cannot save pointers to removed objects', async () => {
    const name = freshDatabaseName();
    const db = database(name);
    const { repo, sheet } = newRepo();
    // Tab A edits twice. Its undo history still points at the first edit's working tree.
    const tabA = await PersistentWorkbook.create(db, record(), repo);
    const firstEdit = (() => {
      edit(repo, sheet, 6, 1);
      return getWorkingSnapshot(repo);
    })();
    await tabA.save();
    edit(repo, sheet, 6, 2);
    await tabA.save();

    // Tab B opens and removes the first edit's objects, which nothing points at now.
    await PersistentWorkbook.open(database(name), 'WB1', now);
    expect(await db.objects.where('[workbookId+hash]').equals(['WB1', firstEdit]).count()).toBe(0);

    // Tab A undoes back to the removed state. Saving that would point at missing objects; it is refused.
    repo.refs.working = firstEdit;
    await expect(tabA.save()).rejects.toMatchObject({ code: 'CHANGED_ELSEWHERE' });
  });

  it('deletes a workbook with everything it stored', async () => {
    const db = database();
    await PersistentWorkbook.create(db, record('A'), newRepo().repo);
    await PersistentWorkbook.create(db, record('B'), newRepo().repo);
    await deleteWorkbookRecord(db, 'A');
    expect((await listWorkbookRecords(db)).map((r) => r.id)).toEqual(['B']);
    expect(await db.objects.where('workbookId').equals('A').count()).toBe(0);
    await expect(PersistentWorkbook.open(db, 'A')).rejects.toBeInstanceOf(PersistError);
  });
});
