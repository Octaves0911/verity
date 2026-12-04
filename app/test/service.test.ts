import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { importFile } from '@verity/core';
import { ENGINE_METHODS, type AsyncEngine } from '../src/engine/api';
import { connect, EngineError, serve, type RpcPort } from '../src/engine/rpc';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((tab) => tab.close()));
function tab(dbName: string, options?: Parameters<typeof openTab>[1]): AsyncEngine {
  const t = openTab(dbName, options);
  tabs.push(t);
  return t.engine;
}

async function blankWorkbook(engine: AsyncEngine) {
  await engine.setAuthor({ name: 'Aman' });
  const { state } = await engine.createWorkbook({ name: 'Runway', rows: 20, cols: 5 });
  return { state, sheetId: state.sheets[0]!.id };
}

const valueOf = (
  view: { cells: Array<{ row: number; col: number; value: unknown }> },
  row: number,
  col: number,
) => view.cells.find((c) => c.row === row && c.col === col)?.value;

describe('engine service through the worker boundary', () => {
  it('creates a workbook, takes typed input and calculates', async () => {
    const engine = tab(freshDatabaseName());
    const { state, sheetId } = await blankWorkbook(engine);
    expect(state).toMatchObject({
      name: 'Runway',
      dirty: false,
      head: { kind: 'branch', name: 'main' },
    });

    const result = await engine.setCells(sheetId, [
      { row: 0, col: 0, input: '1,200' },
      { row: 1, col: 0, input: '300' },
      { row: 2, col: 0, input: '=A1-A2' },
      { row: 3, col: 0, input: '=SUM(A1' },
      { row: 4, col: 0, input: "'00123" },
    ]);
    expect(result.applied).toBe(4);
    expect(result.rejected).toEqual([
      { row: 3, col: 0, message: expect.stringContaining(')'), position: expect.any(Number) },
    ]);
    expect(result.state.dirty).toBe(true);

    const view = await engine.getSheet(sheetId);
    expect(valueOf(view, 2, 0)).toBe(900);
    expect(view.cells.find((c) => c.row === 2)?.input).toBe('=A1-A2');
    expect(view.cells.find((c) => c.row === 4)).toMatchObject({ input: "'00123", value: '00123' });
    expect(
      (await engine.getSheet(sheetId, { row0: 1, row1: 2, col0: 0, col1: 0 })).cells.map(
        (c) => c.row,
      ),
    ).toEqual([1, 2]);
  });

  it('saves an edit before answering, so a reload right after it loses nothing', async () => {
    const name = freshDatabaseName();
    const first = tab(name);
    const { state, sheetId } = await blankWorkbook(first);
    await first.setCells(sheetId, [{ row: 0, col: 0, input: '42' }]);

    // A new tab is a fresh worker with nothing in memory, like a page reload.
    const reloaded = tab(name);
    const reopened = await reloaded.openWorkbook(state.workbookId);
    expect(reopened.dirty).toBe(true);
    expect(valueOf(await reloaded.getSheet(sheetId), 0, 0)).toBe(42);
  });

  it('saves a version before answering, so it survives a reload', async () => {
    const name = freshDatabaseName();
    const first = tab(name);
    const { state, sheetId } = await blankWorkbook(first);
    await first.setCells(sheetId, [{ row: 0, col: 0, input: '5' }]);
    const { state: after } = await first.commit({ message: 'Add cash' });
    expect(after.dirty).toBe(false);

    const reloaded = tab(name);
    await reloaded.openWorkbook(state.workbookId);
    expect((await reloaded.log()).map((item) => item.message)).toEqual([
      'Add cash',
      'Start tracking',
    ]);
    expect((await reloaded.verifyIntegrity()).ok).toBe(true);
  });

  it('if saving a version fails, the version is not kept in memory either', async () => {
    const name = freshDatabaseName();
    let failNext = false;
    const first = tab(name, {
      saveHooks: () => ({
        afterObjectsWritten: () => {
          if (failNext) throw new Error('disk full');
        },
      }),
    });
    const { state, sheetId } = await blankWorkbook(first);
    await first.setCells(sheetId, [{ row: 0, col: 0, input: '5' }]);
    const before = await first.getState();

    failNext = true;
    await expect(first.commit({ message: 'Lost' })).rejects.toThrow('disk full');
    failNext = false;
    const now = await first.getState();
    expect(now.headCommit).toBe(before.headCommit);
    expect(now.dirty).toBe(true);
    expect((await first.log()).map((i) => i.message)).toEqual(['Start tracking']);

    // And the next attempt works.
    await first.commit({ message: 'Kept' });
    const reloaded = tab(name);
    await reloaded.openWorkbook(state.workbookId);
    expect((await reloaded.log()).map((i) => i.message)).toEqual(['Kept', 'Start tracking']);
  });

  it('an edit whose save fails is not kept, and the next one works', async () => {
    let fail = false;
    const engine = tab(freshDatabaseName(), {
      saveHooks: () => ({
        afterObjectsWritten: () => {
          if (fail) throw new Error('quota exceeded');
        },
      }),
    });
    const { sheetId } = await blankWorkbook(engine);
    fail = true;
    await expect(engine.setCells(sheetId, [{ row: 0, col: 0, input: '1' }])).rejects.toThrow(
      'quota exceeded',
    );
    const state = await engine.getState();
    expect(state).toMatchObject({
      dirty: false,
      canUndo: false,
      saveError: { message: 'quota exceeded' },
    });
    expect((await engine.getSheet(sheetId)).cells).toEqual([]);
    fail = false;
    const ok = await engine.setCells(sheetId, [{ row: 0, col: 0, input: '2' }]);
    expect(ok.state).toMatchObject({ dirty: true, saveError: null });
  });

  it('runs calls in order, so a version includes edits sent just before it', async () => {
    const engine = tab(freshDatabaseName());
    const { sheetId } = await blankWorkbook(engine);
    const edit = engine.setCells(sheetId, [{ row: 0, col: 0, input: '7' }]);
    const saved = engine.commit({ message: 'Includes the edit' });
    await Promise.all([edit, saved]);
    const diff = await engine.diff(
      { kind: 'commit', hash: (await engine.getState()).headCommit },
      { kind: 'working' },
    );
    expect(diff.sheets).toEqual([]);
  });

  it('sends engine errors across with their codes', async () => {
    const engine = tab(freshDatabaseName());
    await expect(engine.getState()).rejects.toMatchObject({
      name: 'EngineError',
      code: 'NO_WORKBOOK_OPEN',
    });
    await blankWorkbook(engine);
    const error = await engine.commit({ message: 'Nothing' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EngineError);
    expect(error).toMatchObject({ code: 'NOTHING_TO_COMMIT', kind: 'RepoError' });
  });

  it('only answers the methods in the API', async () => {
    const t = openTab(freshDatabaseName());
    tabs.push(t);
    // A client that asks the server for things that are not part of the API.
    const channel = new MessageChannel();
    serve(t.service, channel.port1 as unknown as RpcPort, ENGINE_METHODS);
    const client = connect<Record<string, () => Promise<unknown>>>(
      channel.port2 as unknown as RpcPort,
      ['constructor', 'run', 'durable', 'toString'],
    );
    for (const method of ['constructor', 'run', 'durable', 'toString']) {
      await expect(client[method]!()).rejects.toThrow(`Unknown engine method: ${method}`);
    }
    channel.port1.close();
    channel.port2.close();
  });

  it('notices when another tab changed the workbook, instead of overwriting it', async () => {
    const name = freshDatabaseName();
    const a = tab(name);
    const { state, sheetId } = await blankWorkbook(a);
    const b = tab(name);
    await b.setAuthor({ name: 'Aman' });
    await b.openWorkbook(state.workbookId);

    await a.createBranch('From tab A');
    // Tab B's edit is refused as it is saved, and not kept in memory either.
    await expect(b.setCells(sheetId, [{ row: 0, col: 0, input: '1' }])).rejects.toMatchObject({
      code: 'CHANGED_ELSEWHERE',
    });
    expect((await b.getState()).dirty).toBe(false);

    const fresh = tab(name);
    await fresh.setAuthor({ name: 'Aman' });
    const reopened = await fresh.openWorkbook(state.workbookId);
    expect(reopened.branches.map((br) => br.name)).toEqual(['main', 'From tab A']);
  });

  it('imports a file, branches, merges, undoes and exports through the same API', async () => {
    const engine = tab(freshDatabaseName());
    await engine.setAuthor({ name: 'Aman' });
    const bytes = new Uint8Array(
      readFileSync(join(__dirname, '..', '..', 'samples', 'startup-runway.xlsx')),
    );
    const { state, report } = await engine.createWorkbook({
      name: 'Runway',
      source: { fileName: 'startup-runway.xlsx', bytes },
    });
    expect(report).toMatchObject({ format: 'xlsx', formulaCount: 62, issues: [] });
    const inputs = state.sheets.find((s) => s.name === 'Inputs')!.id;
    const plan = state.sheets.find((s) => s.name === 'Plan')!.id;
    const runway = async () =>
      valueOf(await engine.getSheet(plan, { row0: 15, row1: 15, col0: 5, col1: 5 }), 15, 5);
    expect(await runway()).toBe(14);

    await engine.createBranch('More hiring');
    await engine.switchBranch('More hiring');
    await engine.setCells(inputs, [{ row: 5, col: 1, input: '7' }]);
    await engine.commit({ message: 'Hire three more engineers' });
    const impact = await engine.semanticDiff(
      { kind: 'branch', name: 'main' },
      { kind: 'branch', name: 'More hiring' },
    );
    expect(impact.counts.edited).toBe(1);
    expect(await runway()).toBeLessThan(14);

    await engine.switchBranch('main');
    expect((await engine.planMerge('More hiring')).status).toBe('fast-forward');
    const { outcome } = await engine.mergeBranch('More hiring');
    expect(outcome.status).toBe('fast-forward');
    const hire = (await engine.log()).find((i) => i.message === 'Hire three more engineers')!;
    expect((await engine.planRevert(hire.hash)).status).toBe('ready');
    const undone = await engine.revert(hire.hash);
    expect(undone.outcome.status).toBe('reverted');
    expect(await runway()).toBe(14);

    const file = await engine.exportFile('xlsx');
    expect(file.fileName).toBe('Runway.xlsx');
    expect(importFile(file.fileName, file.bytes).report.formulaCount).toBe(62);
    const csv = await engine.exportFile('csv', { kind: 'commit', hash: hire.hash });
    expect(new TextDecoder().decode(csv.bytes).split('\r\n')[5]).toContain('Engineers,7');
  });

  it('lists, renames and deletes workbooks', async () => {
    const engine = tab(freshDatabaseName());
    const { state } = await blankWorkbook(engine);
    await engine.createWorkbook({ name: 'Second' });
    expect((await engine.listWorkbooks()).map((w) => w.name).sort()).toEqual(['Runway', 'Second']);
    await engine.openWorkbook(state.workbookId);
    expect((await engine.renameWorkbook('Runway 2027')).name).toBe('Runway 2027');
    await engine.deleteWorkbook(state.workbookId);
    expect((await engine.listWorkbooks()).map((w) => w.name)).toEqual(['Second']);
    await expect(engine.getState()).rejects.toMatchObject({ code: 'NO_WORKBOOK_OPEN' });
  });
});
