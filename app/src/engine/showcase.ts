import {
  commit,
  createBranch,
  createFormulaContext,
  createRepo,
  deleteBranch,
  getCellHash,
  getCommit,
  getSnapshot,
  getTyped,
  init,
  loadSheet,
  mergeBranch,
  moveBranch,
  parseCellInput,
  revertCommit,
  setCells,
  snapshotLayouts,
  switchBranch,
  toCellData,
  updateWorking,
  newId,
  type Author,
  type CellData,
  type GuardRule,
  type Hash,
  type Repo,
  type WorkbookData,
  type MemoryObjectStore,
} from '@verity/core';
import type { ProposalComment, ProposalRecord } from './persist';
import { anchorFor } from './proposals';
import { rangeToIds } from './rules-view';
import { copyReachable, transfer } from './sharing';

const DAY = 86_400_000;

/** The other people in the story. */
export const PRIYA = 'Priya';
export const SAM = 'Sam';

export type ProposalDraft = Omit<ProposalRecord, 'id' | 'workbookId' | 'origin'> & {
  /** Raised from the clone: its scenario name there. */
  fromClone?: string;
};

export interface Showcase {
  original: { repo: Repo; rules: GuardRule[]; proposals: ProposalDraft[] };
  clone: { repo: Repo };
}

function parseAddress(address: string): { row: number; col: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(address);
  if (!m) throw new Error(`Bad address ${address}`);
  let col = 0;
  for (const ch of m[1]!) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]) - 1, col: col - 1 };
}

/** Edits the working tree by A1 address, typing values the way a person would. */
function editor(repo: Repo) {
  const edit = (sheetName: string, cells: Record<string, string | { format: string }>) =>
    updateWorking(repo, (store, snapshot) => {
      const layouts = snapshotLayouts(store, snapshot);
      const layout = layouts.find((l) => l.name === sheetName);
      if (!layout) throw new Error(`No sheet ${sheetName}`);
      const ctx = createFormulaContext(layouts, layout.id);
      let next = snapshot;
      for (const [address, input] of Object.entries(cells)) {
        const { row, col } = parseAddress(address);
        const rowId = layout.rows[row]!;
        const colId = layout.cols[col]!;
        const sheet = loadSheet(store, getSnapshot(store, next).sheets[layout.id]!);
        const hash = getCellHash(store, sheet.buckets, rowId, colId);
        const existing: CellData | null =
          hash === undefined ? null : toCellData(getTyped(store, hash, 'cell'));
        let cell: CellData | null;
        if (typeof input === 'string') {
          const parsed = parseCellInput(input, ctx, existing);
          if (!parsed.ok) throw new Error(`${address}: ${parsed.error}`);
          cell = parsed.cell;
        } else {
          cell = { ...(existing ?? { value: null }), format: input.format };
        }
        next = setCells(store, next, layout.id, [{ rowId, colId, cell }]);
      }
      return next;
    });
  return { edit };
}

/**
 * Builds the demo: a workbook with two weeks of history by three people, that shows every part of
 * Verity at once. Nothing is stored here; the caller saves the repositories and proposals.
 *
 *   main          saved versions, a merge, an undone version, a version that breaks two rules
 *   lean-q1       merged into main (a clean merge)
 *   hiring-push   waiting to merge, with a conflict (both sides changed Inputs!B7)
 *   growth-plan   ready to merge: it fixes the broken rules
 *   office-sublease  deleted, and recoverable
 *   a clone       4 versions behind its original, with a pull request open in it
 */
export function buildShowcase(base: WorkbookData, owner: string, now: number): Showcase {
  const ME: Author = { name: owner };
  const priya: Author = { name: PRIYA };
  const sam: Author = { name: SAM };

  const clock = { t: now };
  const at = (daysAgo: number) => {
    clock.t = now - Math.round(daysAgo * DAY);
  };
  const repo = createRepo({ now: () => clock.t });
  const { edit } = editor(repo);
  const save = (author: Author, message: string, body?: string): Hash =>
    commit(repo, { message, author, ...(body ? { body } : {}) });

  // Main: two weeks of work.
  at(14);
  init(repo, base, { author: ME, message: 'Start tracking startup-runway.xlsx' });
  at(13);
  edit('Inputs', { B5: '53000' });
  save(priya, 'Lease renewal: base costs up to 53,000');
  at(12);
  edit('Inputs', { B2: '1250000' });
  save(sam, 'Starting cash 1,250,000 after the bridge loan');
  at(11);
  edit('Inputs', { B6: '5' });
  save(ME, 'Hire a fifth engineer', 'Approved by the board on Monday.');

  // Two scenarios start from here.
  createBranch(repo, 'lean-q1');
  createBranch(repo, 'hiring-push');

  at(10.5);
  switchBranch(repo, 'lean-q1');
  edit('Inputs', { B5: '49000' });
  save(priya, 'Trim base costs to 49,000');
  at(10.2);
  edit('Inputs', { B9: '7000' });
  save(priya, 'Lower the contractor rate to 7,000');

  at(10);
  switchBranch(repo, 'hiring-push');
  edit('Inputs', { B6: '7', B7: '12000' });
  save(sam, 'Hire two senior engineers', 'Senior engineers cost 12,000 a month each.');
  at(9.6);
  edit('Inputs', { B8: '3' });
  save(sam, 'Add a third contractor');

  // Back on main: more work, and the first scenario comes in.
  at(9);
  switchBranch(repo, 'main');
  edit('Inputs', { B3: '19000' });
  save(priya, 'Marketing lifts month-1 revenue to 19,000');
  at(8);
  edit('Inputs', { B7: '11500' });
  save(sam, 'Cost per engineer 11,500 with the new benefits');
  at(7);
  const merged = mergeBranch(repo, 'lean-q1', { author: ME, message: 'Merge lean-q1 into main' });
  if (merged.status !== 'merged')
    throw new Error(`lean-q1 should merge cleanly (${merged.status})`);
  at(6);
  edit('Inputs', { B4: '0.05' });
  save(sam, 'Be more careful: revenue growth 5%');

  // The version that breaks the cash and runway rules.
  at(5);
  edit('Inputs', { B5: '63000' });
  const office = save(ME, 'New office: base costs 63,000');

  // A scenario that was tried and dropped.
  at(4.6);
  createBranch(repo, 'office-sublease');
  switchBranch(repo, 'office-sublease');
  edit('Inputs', { B5: '55000' });
  save(sam, 'Sublease half of the new office');
  at(4.3);
  switchBranch(repo, 'main');
  at(4.2);
  deleteBranch(repo, 'office-sublease', { force: true });

  // A slip, and the undo of it.
  at(4);
  edit('Inputs', { B8: '9' });
  const slip = save(sam, 'Other hires to 9');
  at(3.5);
  const undone = revertCommit(repo, slip, { author: ME });
  if (undone.status !== 'reverted') throw new Error('the slip should be undoable');
  at(3);
  edit('Inputs', { A9: 'Cost per contractor per month' });
  save(priya, 'Clearer label for the contractor rate');
  at(2);
  edit('Inputs', { B2: { format: '$#,##0' } });
  save(sam, 'Show starting cash as dollars');

  // A scenario ready to merge: it fixes the rules the office version broke.
  at(1.5);
  createBranch(repo, 'growth-plan');
  switchBranch(repo, 'growth-plan');
  edit('Inputs', { B3: '22000', B4: '0.07' });
  save(
    sam,
    'Growth plan: 22,000 a month growing 7%',
    'Covers the office lease and keeps 12 months of runway.',
  );
  switchBranch(repo, 'main');
  const mainTip = repo.refs.branches['main']!;

  // A clone made when the office version had just landed: one version of its own, and a pull
  // request for it. The original has moved on by four versions since.
  at(4.8);
  const cloneRepo = createRepo({ store: copyReachable(repo.store, [office]), now: () => clock.t });
  cloneRepo.refs.defaultBranch = 'main';
  moveBranch(cloneRepo, 'main', office, 'clone');
  cloneRepo.refs.head = { kind: 'branch', name: 'main' };
  cloneRepo.refs.working = getCommit(cloneRepo.store, office).snapshot;
  at(2.5);
  editor(cloneRepo).edit('Inputs', { B4: '0.06' });
  const cloneTip = commit(cloneRepo, { message: 'Back to 6% revenue growth', author: ME });
  transfer(cloneRepo.store, repo.store as MemoryObjectStore, [cloneTip]);
  moveBranch(repo, 'pr/4', cloneTip, 'pull request');

  // Rules: two fail on main, one holds.
  const layouts = snapshotLayouts(repo.store, getCommit(repo.store, mainTip).snapshot);
  const rule = (name: string, range: string, op: GuardRule['op'], value: number): GuardRule => {
    const ids = rangeToIds(layouts, range);
    if ('error' in ids) throw new Error(ids.error);
    return { id: newId(), name, measure: 'each', op, value, ...ids };
  };
  const rules = [
    rule('Cash never negative', 'Plan!F2:F13', '>=', 0),
    rule('Runway at least 12 months', 'Plan!F16', '>=', 12),
    rule('Revenue growth stays under 10%', 'Inputs!B4', '<=', 0.1),
  ];

  // Proposals: one merged, two waiting (one with a conflict), one from the clone.
  const anchor = (source: string, cell: string) => {
    const found = anchorFor(repo, source, cell);
    if ('error' in found) throw new Error(found.error);
    return found;
  };
  const comment = (
    author: string,
    daysAgo: number,
    text: string,
    options: { cell?: [string, string]; resolved?: boolean } = {},
  ): ProposalComment => ({
    id: newId(),
    author,
    at: now - Math.round(daysAgo * DAY),
    text,
    anchor: options.cell ? anchor(options.cell[0], options.cell[1]) : null,
    resolved: options.resolved ?? false,
  });
  const base_ = {
    target: 'main',
    status: 'open' as const,
    mergedCommit: null,
  };
  const proposals: ProposalDraft[] = [
    {
      ...base_,
      number: 1,
      title: 'Trim base costs and the contractor rate',
      description: 'Two small savings from the Q1 review.',
      source: 'lean-q1',
      author: PRIYA,
      createdAt: now - Math.round(10.1 * DAY),
      updatedAt: now - 7 * DAY,
      status: 'merged',
      mergedCommit: merged.commit,
      comments: [comment(owner, 7.2, 'Looks good, merging.', { resolved: true })],
    },
    {
      ...base_,
      number: 2,
      title: 'Hire two senior engineers',
      description: 'Takes the team to seven engineers. Waiting on the pay question.',
      source: 'hiring-push',
      author: SAM,
      createdAt: now - Math.round(9.5 * DAY),
      updatedAt: now - Math.round(1 * DAY),
      comments: [
        comment(owner, 8.5, 'Is 12,000 a month realistic for seniors?', {
          cell: ['hiring-push', 'Inputs!B7'],
        }),
        comment(
          SAM,
          8.1,
          'The offer letters say yes. This clashes with the benefits change on main.',
          {
            cell: ['hiring-push', 'Inputs!B7'],
          },
        ),
        comment(PRIYA, 7.9, 'Seven engineers fits the plan.', {
          cell: ['hiring-push', 'Inputs!B6'],
          resolved: true,
        }),
      ],
    },
    {
      ...base_,
      number: 3,
      title: 'Fix the cash shortfall with a growth plan',
      description: 'After the new office, cash goes negative in month 12. This brings it back.',
      source: 'growth-plan',
      author: SAM,
      createdAt: now - Math.round(1.4 * DAY),
      updatedAt: now - Math.round(1.4 * DAY),
      comments: [comment(owner, 1, 'Does this bring the runway back to 12 months too?')],
    },
    {
      ...base_,
      number: 4,
      title: 'Back to 6% revenue growth',
      description: 'Raised from a clone.',
      source: 'pr/4',
      author: owner,
      createdAt: now - Math.round(2.4 * DAY),
      updatedAt: now - Math.round(2.4 * DAY),
      comments: [],
      fromClone: 'main',
    },
  ];

  return { original: { repo, rules, proposals }, clone: { repo: cloneRepo } };
}
