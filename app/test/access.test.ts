import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AsyncEngine } from '../src/engine/api';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));

const SAMPLE = new Uint8Array(
  readFileSync(join(__dirname, '..', '..', 'samples', 'startup-runway.xlsx')),
);

/** A person using the browser: their own engine, signed in under their name. */
async function person(db: string, name: string): Promise<AsyncEngine> {
  const t = openTab(db);
  tabs.push(t);
  await t.engine.setAuthor({ name });
  return t.engine;
}

async function ownerWithSample(db: string) {
  const aman = await person(db, 'Aman');
  const { state } = await aman.createWorkbook({
    name: 'Runway',
    source: { fileName: 'startup-runway.xlsx', bytes: SAMPLE },
  });
  return {
    aman,
    id: state.workbookId,
    inputs: state.sheets.find((s) => s.name === 'Inputs')!.id,
  };
}

const forbidden = /Only an admin can change this workbook/;

describe('roles', () => {
  it('the owner is an admin; anyone else can read but not change the workbook', async () => {
    const db = freshDatabaseName();
    const { aman, id, inputs } = await ownerWithSample(db);
    expect((await aman.getState()).access).toMatchObject({
      controlled: true,
      role: 'admin',
      owner: 'Aman',
      admins: ['Aman'],
      user: 'Aman',
    });
    await aman.setCells(inputs, [{ row: 5, col: 1, input: '5' }]);
    await aman.commit({ message: 'Five engineers' });

    const priya = await person(db, 'Priya');
    const state = await priya.openWorkbook(id);
    expect(state.access).toMatchObject({ controlled: true, role: 'member', user: 'Priya' });
    // Reading, comparing and moving around are fine ...
    expect((await priya.log()).length).toBe(2);
    await priya.compare({ kind: 'commit', hash: state.headCommit }, { kind: 'working' });
    // ... changing anything is not.
    await expect(priya.setCells(inputs, [{ row: 5, col: 1, input: '9' }])).rejects.toThrow(
      forbidden,
    );
    await expect(priya.insertRows(inputs, 0, 1)).rejects.toThrow(forbidden);
    await expect(priya.commit({ message: 'x' })).rejects.toThrow(forbidden);
    await expect(priya.createBranch('mine')).rejects.toThrow(forbidden);
    await expect(priya.renameWorkbook('Mine')).rejects.toThrow(forbidden);
    await expect(
      priya.addRule({ name: 'r', range: 'Plan!F2:F13', measure: 'each', op: '>=', value: 0 }),
    ).rejects.toThrow(forbidden);
    await expect(priya.setAdmins(['Priya'])).rejects.toThrow(forbidden);
    // The same checks cover the home screen's actions.
    await expect(priya.renameStoredWorkbook(id, 'Mine')).rejects.toThrow(/Only an admin/);
    await expect(priya.deleteWorkbook(id)).rejects.toThrow(/Only an admin/);
    expect((await priya.listWorkbooks())[0]).toMatchObject({ role: 'member', owner: 'Aman' });
    expect((await aman.listWorkbooks())[0]).toMatchObject({ role: 'admin' });
  });

  it('the owner can make others admins, and cannot remove themselves', async () => {
    const db = freshDatabaseName();
    const { aman, id, inputs } = await ownerWithSample(db);
    const after = await aman.setAdmins([' Priya ', 'priya', 'AMAN', '']);
    expect(after.access.admins).toEqual(['Aman', 'Priya']);
    const priya = await person(db, 'priya');
    expect((await priya.openWorkbook(id)).access.role).toBe('admin');
    await priya.setCells(inputs, [{ row: 5, col: 1, input: '6' }]);
    expect((await aman.setAdmins([])).access.admins).toEqual(['Aman']);
  });

  it('a workbook whose owner never set a name has no roles', async () => {
    const db = freshDatabaseName();
    const anon = openTab(db);
    tabs.push(anon);
    const { state } = await anon.engine.createWorkbook({ name: 'Mine' });
    expect(state.access).toMatchObject({ controlled: false, role: 'admin' });
    const other = await person(db, 'Someone');
    await other.openWorkbook(state.workbookId);
    await other.setCells(state.sheets[0]!.id, [{ row: 0, col: 0, input: 'hi' }]);
    await expect(other.setAdmins(['x'])).rejects.toThrow(/Set your name/);
  });
});

describe('clone, pull request and pull upstream', () => {
  it('a member clones, works, raises a pull request; the admin merges it; the member pulls on', async () => {
    const db = freshDatabaseName();
    const { aman, id, inputs } = await ownerWithSample(db);
    const priya = await person(db, 'Priya');

    // 1. Clone: a workbook of her own, remembering where it came from.
    const clone = await priya.cloneWorkbook(id);
    expect(clone).toMatchObject({
      name: 'Runway (clone)',
      access: { role: 'admin', owner: 'Priya' },
      upstream: { workbookId: id, name: 'Runway', branch: 'main' },
    });
    expect(clone.workbookId).not.toBe(id);
    expect(await priya.upstreamStatus()).toMatchObject({ exists: true, behind: 0, ahead: 0 });
    const mine = clone.sheets.find((s) => s.name === 'Inputs')!.id;
    await expect(priya.raisePullRequest({ title: 'Nothing yet' })).rejects.toThrow(
      /Nothing to propose/,
    );

    // 2. She edits her copy freely; the original is untouched.
    await priya.setCells(mine, [{ row: 5, col: 1, input: '7' }]);
    await expect(priya.raisePullRequest({ title: 'x' })).rejects.toThrow(/Save a version first/);
    await priya.commit({ message: 'Hire three more' });
    expect(await priya.upstreamStatus()).toMatchObject({ behind: 0, ahead: 1 });
    const original = await aman.openWorkbook(id);
    expect((await aman.getSheet(inputs)).cells.find((c) => c.row === 5 && c.col === 1)?.value).toBe(
      4,
    );
    expect(original.branches.map((b) => b.name)).toEqual(['main']);

    // 3. Pull request into the original: it opens there for the admins.
    const pr = await priya.raisePullRequest({
      title: 'Hire three more engineers',
      description: 'Q1',
    });
    expect(pr).toEqual({ number: 1, updated: false, upstreamName: 'Runway' });
    const again = await priya.raisePullRequest({ title: 'Hire three more engineers (v2)' });
    expect(again).toMatchObject({ number: 1, updated: true });
    expect((await priya.upstreamStatus())!.pullRequests).toEqual([
      { number: 1, title: 'Hire three more engineers (v2)', status: 'open', branch: 'main' },
    ]);

    // 4. The admin (after reloading, as another tab changed the workbook) reviews and merges.
    await aman.openWorkbook(id);
    const [proposal] = await aman.listProposals();
    expect(proposal).toMatchObject({
      number: 1,
      status: 'open',
      author: 'Priya',
      source: 'pr/1',
      target: 'main',
      origin: { workbookId: clone.workbookId, workbookName: 'Runway (clone)', branch: 'main' },
    });
    const view = await aman.getProposal(proposal!.id);
    expect(view.review).toMatchObject({ status: 'fast-forward', incoming: 1 });
    expect(
      view.review.changes!.sheets.flatMap((s) => s.impacted).some((c) => c.after === '10'),
    ).toBe(true);
    // Her pull request branch is Verity's business, not a scenario in the list.
    expect((await aman.getState()).branches.map((b) => b.name)).toEqual(['main']);
    const reviewer = await person(db, 'Priya');
    await reviewer.openWorkbook(id);
    await expect(reviewer.completeMerge('pr/1', { proposalId: proposal!.id })).rejects.toThrow(
      forbidden,
    );
    await aman.completeMerge('pr/1', { proposalId: proposal!.id });
    expect((await aman.getProposal(proposal!.id)).status).toBe('merged');
    expect((await aman.getSheet(inputs)).cells.find((c) => c.row === 5 && c.col === 1)?.value).toBe(
      7,
    );
    expect((await priya.upstreamStatus())!.pullRequests[0]!.status).toBe('merged');

    // 5. The admin carries on; the clone pulls the new work whenever she likes.
    await aman.setCells(inputs, [{ row: 6, col: 1, input: '12000' }]);
    await aman.commit({ message: 'Raise engineer cost' });
    expect(await priya.upstreamStatus()).toMatchObject({ behind: 1, ahead: 0 });
    const fetched = await priya.fetchUpstream();
    expect(fetched).toEqual({ branch: 'upstream/main', incoming: 1 });
    expect((await priya.getState()).branches.map((b) => b.name)).toEqual(['main']);
    const merged = await priya.completeMerge('upstream/main', {});
    expect(merged.outcome.status).toBe('fast-forward');
    expect((await priya.getSheet(mine)).cells.find((c) => c.row === 6 && c.col === 1)?.value).toBe(
      12000,
    );
    expect(await priya.upstreamStatus()).toMatchObject({ behind: 0, ahead: 0 });
  });

  it('pulling upstream while the clone has its own work is a real merge, with conflicts to decide', async () => {
    const db = freshDatabaseName();
    const { aman, id, inputs } = await ownerWithSample(db);
    const priya = await person(db, 'Priya');
    const clone = await priya.cloneWorkbook(id);
    const mine = clone.sheets.find((s) => s.name === 'Inputs')!.id;
    await priya.setCells(mine, [{ row: 5, col: 1, input: '9' }]);
    await priya.commit({ message: 'Nine engineers' });
    await aman.setCells(inputs, [{ row: 5, col: 1, input: '6' }]);
    await aman.commit({ message: 'Six engineers' });

    await priya.fetchUpstream();
    const preview = await priya.previewMerge('upstream/main');
    expect(preview.status).toBe('conflicts');
    expect(preview.conflicts).toHaveLength(1);
    expect(preview.theirs).toBe('upstream/main');
  });

  it('copes with a deleted original', async () => {
    const db = freshDatabaseName();
    const { aman, id } = await ownerWithSample(db);
    const priya = await person(db, 'Priya');
    await priya.cloneWorkbook(id);
    await aman.deleteWorkbook(id);
    expect(await priya.upstreamStatus()).toMatchObject({ exists: false, name: 'Runway' });
    await expect(priya.fetchUpstream()).rejects.toThrow(/no longer exists/);
  });

  it('only a clone can raise a pull request or pull', async () => {
    const db = freshDatabaseName();
    const { aman } = await ownerWithSample(db);
    expect(await aman.upstreamStatus()).toBeNull();
    await expect(aman.raisePullRequest({ title: 'x' })).rejects.toThrow(/Only a clone/);
    await expect(aman.fetchUpstream()).rejects.toThrow(/not a clone/);
  });
});
