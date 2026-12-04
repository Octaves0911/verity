import { afterEach, describe, expect, it } from 'vitest';
import type { AsyncEngine } from '../src/engine/api';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));

async function setup(
  name = freshDatabaseName(),
): Promise<{ engine: AsyncEngine; sheetId: string; dbName: string; workbookId: string }> {
  const t = openTab(name);
  tabs.push(t);
  await t.engine.setAuthor({ name: 'Aman' });
  const { state } = await t.engine.createWorkbook({ name: 'Plan', rows: 12, cols: 4 });
  const sheetId = state.sheets[0]!.id;
  await t.engine.renameSheet(sheetId, 'Inputs');
  await t.engine.setCells(sheetId, [
    { row: 5, col: 1, input: '4' },
    { row: 0, col: 2, input: '=B6*10' },
  ]);
  await t.engine.commit({ message: 'Start' });
  await t.engine.createBranch('More hiring');
  await t.engine.setCells(sheetId, [{ row: 5, col: 1, input: '7' }]);
  await t.engine.commit({ message: 'Hire three' });
  await t.engine.switchBranch('main');
  return { engine: t.engine, sheetId, dbName: name, workbookId: state.workbookId };
}

describe('change proposals', () => {
  it('proposes a scenario into main, with a review of what merging would do', async () => {
    const { engine } = await setup();
    const p = await engine.createProposal({
      title: 'Hire three more',
      description: 'For Q1',
      source: 'More hiring',
      target: 'main',
    });
    expect(p).toMatchObject({
      number: 1,
      title: 'Hire three more',
      status: 'open',
      author: 'Aman',
      comments: 0,
    });
    expect(p.review).toMatchObject({ status: 'fast-forward', incoming: 1, conflicts: 0 });
    expect(p.review.changes!.sheets[0]!.edited[0]).toMatchObject({
      address: 'B6',
      before: '4',
      after: '7',
    });
    expect(p.review.changes!.sheets[0]!.impacted[0]).toMatchObject({
      address: 'C1',
      before: '40',
      after: '70',
    });
    await expect(
      engine.createProposal({ title: ' ', source: 'More hiring', target: 'main' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      engine.createProposal({ title: 'x', source: 'main', target: 'main' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('shows conflicts when both sides changed the same cell', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [{ row: 5, col: 1, input: '5' }]);
    await engine.commit({ message: 'main moves on' });
    const p = await engine.createProposal({ title: 'Hire', source: 'More hiring', target: 'main' });
    expect(p.review).toMatchObject({ status: 'conflicts', conflicts: 1 });
  });

  it('keeps comments pinned to a cell even when rows move, and resolves them', async () => {
    const { engine, sheetId } = await setup();
    const p = await engine.createProposal({ title: 'Hire', source: 'More hiring', target: 'main' });
    let view = await engine.addProposalComment(p.id, {
      text: 'Is 7 affordable?',
      cell: 'Inputs!B6',
    });
    view = await engine.addProposalComment(p.id, { text: 'Looks good overall' });
    expect(view.commentList).toEqual([
      expect.objectContaining({
        text: 'Is 7 affordable?',
        resolved: false,
        anchor: expect.objectContaining({ address: 'B6', cellText: '7' }),
      }),
      expect.objectContaining({ text: 'Looks good overall', anchor: null }),
    ]);
    await expect(
      engine.addProposalComment(p.id, { text: 'x', cell: 'Inputs!ZZ999' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

    // Insert two rows above on the proposed scenario: the comment follows the cell.
    await engine.switchBranch('More hiring');
    await engine.insertRows(sheetId, 0, 2);
    await engine.commit({ message: 'Two header rows' });
    view = await engine.getProposal(p.id);
    expect(view.commentList[0]!.anchor).toMatchObject({ address: 'B8' });

    view = await engine.setCommentResolved(p.id, view.commentList[0]!.id, true);
    expect(view).toMatchObject({ openComments: 1, comments: 2 });
  });

  it('records the merge on the proposal, and lists open proposals first', async () => {
    const { engine } = await setup();
    const first = await engine.createProposal({
      title: 'Hire',
      source: 'More hiring',
      target: 'main',
    });
    const second = await engine.createProposal({
      title: 'Other idea',
      source: 'More hiring',
      target: 'main',
    });
    await engine.setProposalStatus(second.id, 'closed');
    const { outcome } = await engine.completeMerge('More hiring', { proposalId: first.id });
    expect(outcome.status).toBe('fast-forward');
    const merged = await engine.getProposal(first.id);
    expect(merged).toMatchObject({ status: 'merged', mergedCommit: expect.any(String) });
    await expect(engine.setProposalStatus(first.id, 'open')).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    const reopened = await engine.setProposalStatus(second.id, 'open');
    expect(reopened.review.status).toBe('included');
    expect((await engine.listProposals()).map((p) => [p.number, p.status])).toEqual([
      [2, 'open'],
      [1, 'merged'],
    ]);
  });

  it('keeps proposals after a reload, and deletes them with the workbook', async () => {
    const { engine, dbName, workbookId } = await setup();
    await engine.createProposal({ title: 'Hire', source: 'More hiring', target: 'main' });
    const reloaded = openTab(dbName);
    await reloaded.engine.setAuthor({ name: 'Aman' });
    tabs.push(reloaded);
    await reloaded.engine.openWorkbook(workbookId);
    expect((await reloaded.engine.listProposals()).map((p) => p.title)).toEqual(['Hire']);
    await reloaded.engine.deleteWorkbook(workbookId);
    expect(await reloaded.db.proposals.count()).toBe(0);
  });
});
