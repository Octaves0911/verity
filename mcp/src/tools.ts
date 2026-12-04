/**
 * What an agent can do with a Verity repository. Plain functions over a repository folder, so they
 * can be tested without the MCP transport.
 *
 * Guardrail (PRD §9): agents never change what people own. Every write goes to a scenario whose
 * name starts with "agent/" (a scratch scenario); main and other people's scenarios are read-only
 * here. Bringing an agent's work into main is a person's decision, made in the app.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import {
  cellHistory,
  cellInputText,
  createBranch,
  createFormulaContext,
  evaluateSnapshot,
  exportCsv,
  exportXlsx,
  formatValue,
  getCellHash,
  getCommit,
  getSnapshot,
  getTyped,
  importFile,
  init,
  isDirty,
  listBranches,
  loadSheet,
  log,
  mergeBranch,
  parseCellInput,
  setCells,
  snapshotLayouts,
  switchBranch,
  commit as commitVersion,
  toCellData,
  updateWorking,
  validateBranchName,
  type Author,
  type Hash,
  type Repo,
  type SheetLayout,
} from '@verity/core';
// Shared with the app (pure engine-side code, no browser APIs), so agents see the same answers.
import { factsFromCompare } from '../../app/src/ai/facts';
import { templateNarration } from '../../app/src/ai/template';
import type { CheckOp } from '../../app/src/engine/check-ops';
import { buildCompare } from '../../app/src/engine/compare';
import { runBisect } from '../../app/src/engine/investigate';
import { loadRepo, saveRepo } from './storage';

export const AGENT_PREFIX = 'agent/';
export const AGENT: Author = { name: 'Agent (MCP)' };
/** Most cells one read returns. */
const READ_LIMIT = 500;
/** Most edits in one call. */
const EDIT_LIMIT = 200;

export class ToolError extends Error {}

export interface ToolContext {
  /** Files may only be read and written inside this folder. */
  root: string;
  /** Where the repository is kept. */
  repoDir: string;
  now?: () => number;
}

/* Helpers ------------------------------------------------------------------- */

function insideRoot(ctx: ToolContext, path: string): string {
  const full = resolve(ctx.root, path);
  const rel = relative(ctx.root, full);
  if (rel.startsWith('..') || isAbsolute(rel))
    throw new ToolError(`Files must be inside ${ctx.root}`);
  return full;
}

function withRepo<T>(ctx: ToolContext, work: (repo: Repo) => T, write = false): T {
  const repo = loadRepo(ctx.repoDir, ctx.now);
  const result = work(repo);
  if (write) saveRepo(ctx.repoDir, repo);
  return result;
}

function initialized(repo: Repo): void {
  if (repo.refs.head === null) throw new ToolError('No workbook yet: use import_file first');
}

function tipOf(repo: Repo, scenario: string): Hash {
  const tip = repo.refs.branches[scenario];
  if (tip === undefined) throw new ToolError(`No scenario called ${scenario}`);
  return tip;
}

function scratch(name: string): string {
  return name.startsWith(AGENT_PREFIX) ? name : `${AGENT_PREFIX}${name}`;
}

function requireScratch(scenario: string): void {
  if (!scenario.startsWith(AGENT_PREFIX))
    throw new ToolError(
      `Agents may only change scenarios starting with "${AGENT_PREFIX}". Create one with create_scenario; a person merges it in the app.`,
    );
}

function colLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

interface Located {
  layout: SheetLayout;
  row: number;
  col: number;
}

function parseAddress(text: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?([0-9]{1,7})$/.exec(text.trim());
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]!.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]) - 1, col: col - 1 };
}

/** "Inputs!B6" or "Inputs!B2:C9" (sheet optional: the first sheet). */
function locateRange(layouts: SheetLayout[], text: string): { from: Located; to: Located } {
  const bang = text.lastIndexOf('!');
  const sheetName = bang >= 0 ? text.slice(0, bang).trim().replace(/^'|'$/g, '') : null;
  const layout = sheetName
    ? layouts.find((l) => l.name.toLowerCase() === sheetName.toLowerCase())
    : layouts[0];
  if (!layout) throw new ToolError(`No sheet called ${sheetName}`);
  const [a, b = a] = (bang >= 0 ? text.slice(bang + 1) : text).split(':');
  const from = parseAddress(a ?? '');
  const to = parseAddress(b ?? '');
  if (!from || !to) throw new ToolError(`Not a cell or range: ${text}`);
  const r0 = Math.min(from.row, to.row);
  const r1 = Math.max(from.row, to.row);
  const c0 = Math.min(from.col, to.col);
  const c1 = Math.max(from.col, to.col);
  if (r1 >= layout.rows.length || c1 >= layout.cols.length)
    throw new ToolError(`${text} is outside the sheet ${layout.name}`);
  return { from: { layout, row: r0, col: c0 }, to: { layout, row: r1, col: c1 } };
}

const ref = (layout: SheetLayout, row: number, col: number) =>
  `${layout.name}!${colLetters(col)}${row + 1}`;

/** The plain-English result of comparing two versions, plus the cells behind it. */
function describeChange(repo: Repo, before: Hash, after: Hash) {
  const view = buildCompare(repo.store, before, after);
  const facts = factsFromCompare(view);
  return {
    summary: templateNarration(facts),
    edited: facts.edited,
    results: facts.impacted,
    warnings: facts.risks,
    counts: facts.counts,
  };
}

/* Tools --------------------------------------------------------------------- */

export function status(ctx: ToolContext) {
  return withRepo(ctx, (repo) => {
    if (repo.refs.head === null) return { initialized: false, scenarios: [] };
    return {
      initialized: true,
      defaultScenario: repo.refs.defaultBranch,
      scenarios: listBranches(repo).map((b) => ({
        name: b.name,
        version: b.tip,
        writableByAgent: b.name.startsWith(AGENT_PREFIX),
        message: getCommit(repo.store, b.tip).message,
      })),
      sheets: snapshotLayouts(
        repo.store,
        getCommit(repo.store, tipOf(repo, repo.refs.defaultBranch)).snapshot,
      ).map((l) => ({ name: l.name, rows: l.rows.length, columns: l.cols.length })),
    };
  });
}

export function importWorkbook(ctx: ToolContext, input: { path: string }) {
  const file = insideRoot(ctx, input.path);
  return withRepo(
    ctx,
    (repo) => {
      if (repo.refs.head !== null) throw new ToolError('This repository already has a workbook');
      const { workbook, report } = importFile(file, new Uint8Array(readFileSync(file)));
      const name = file.split(/[\\/]/).pop()!;
      const first = init(repo, workbook, { author: AGENT, message: `Start tracking ${name}` });
      return {
        version: first,
        sheets: workbook.sheets.map((s) => s.name),
        notes: report.issues.map((i) => i.message).slice(0, 20),
      };
    },
    true,
  );
}

export function readCells(ctx: ToolContext, input: { range: string; scenario?: string }) {
  return withRepo(ctx, (repo) => {
    initialized(repo);
    const scenario = input.scenario ?? repo.refs.defaultBranch;
    const snapshot = getCommit(repo.store, tipOf(repo, scenario)).snapshot;
    const layouts = snapshotLayouts(repo.store, snapshot);
    const { from, to } = locateRange(layouts, input.range);
    const cells = (to.row - from.row + 1) * (to.col - from.col + 1);
    if (cells > READ_LIMIT) throw new ToolError(`At most ${READ_LIMIT} cells per read`);
    const layout = from.layout;
    const sheet = loadSheet(repo.store, getSnapshot(repo.store, snapshot).sheets[layout.id]!);
    const evaluation = evaluateSnapshot(repo.store, snapshot);
    const ctxFormula = createFormulaContext(layouts, layout.id);
    const out: Array<{ cell: string; input: string; value: string }> = [];
    for (let r = from.row; r <= to.row; r++)
      for (let c = from.col; c <= to.col; c++) {
        const rowId = layout.rows[r]!;
        const colId = layout.cols[c]!;
        const hash = getCellHash(repo.store, sheet.buckets, rowId, colId);
        const data = hash === undefined ? null : toCellData(getTyped(repo.store, hash, 'cell'));
        out.push({
          cell: ref(layout, r, c),
          input: data ? cellInputText(data, ctxFormula) : '',
          value: formatValue(evaluation.getValue(layout.id, rowId, colId), data?.format),
        });
      }
    return { scenario, cells: out };
  });
}

export function createScenario(ctx: ToolContext, input: { name: string; from?: string }) {
  return withRepo(
    ctx,
    (repo) => {
      initialized(repo);
      const name = scratch(input.name.trim());
      const problem = validateBranchName(name);
      if (problem) throw new ToolError(problem);
      if (repo.refs.branches[name] !== undefined)
        throw new ToolError(`A scenario called ${name} already exists`);
      const from = tipOf(repo, input.from ?? repo.refs.defaultBranch);
      createBranch(repo, name, { from });
      return { scenario: name, from: input.from ?? repo.refs.defaultBranch, version: from };
    },
    true,
  );
}

export function setCellsTool(
  ctx: ToolContext,
  input: { scenario: string; edits: Array<{ cell: string; input: string }>; message: string },
) {
  requireScratch(input.scenario);
  if (input.edits.length === 0) throw new ToolError('Nothing to change');
  if (input.edits.length > EDIT_LIMIT) throw new ToolError(`At most ${EDIT_LIMIT} edits per call`);
  if (input.message.trim() === '') throw new ToolError('Say what the change is for');
  return withRepo(
    ctx,
    (repo) => {
      initialized(repo);
      const before = tipOf(repo, input.scenario);
      if (isDirty(repo)) throw new ToolError('The repository has unsaved changes');
      switchBranch(repo, input.scenario);
      try {
        updateWorking(repo, (store, snapshot) => {
          const layouts = snapshotLayouts(store, snapshot);
          let next = snapshot;
          for (const edit of input.edits) {
            const { from } = locateRange(layouts, edit.cell);
            const { layout, row, col } = from;
            const rowId = layout.rows[row]!;
            const colId = layout.cols[col]!;
            const sheet = loadSheet(store, getSnapshot(store, next).sheets[layout.id]!);
            const hash = getCellHash(store, sheet.buckets, rowId, colId);
            const existing = hash === undefined ? null : toCellData(getTyped(store, hash, 'cell'));
            const parsed = parseCellInput(
              edit.input,
              createFormulaContext(layouts, layout.id),
              existing,
            );
            if (!parsed.ok) throw new ToolError(`${edit.cell}: ${parsed.error}`);
            next = setCells(store, next, layout.id, [{ rowId, colId, cell: parsed.cell }]);
          }
          return next;
        });
        const version = commitVersion(repo, { message: input.message.trim(), author: AGENT });
        return {
          scenario: input.scenario,
          version,
          ...describeChange(
            repo,
            getCommit(repo.store, before).snapshot,
            getCommit(repo.store, version).snapshot,
          ),
        };
      } finally {
        if (isDirty(repo)) {
          // A failed edit leaves nothing behind.
          repo.refs.working = getCommit(repo.store, repo.refs.branches[input.scenario]!).snapshot;
        }
        switchBranch(repo, repo.refs.defaultBranch);
      }
    },
    true,
  );
}

export function compare(ctx: ToolContext, input: { from: string; to: string }) {
  return withRepo(ctx, (repo) => {
    initialized(repo);
    const a = getCommit(repo.store, tipOf(repo, input.from)).snapshot;
    const b = getCommit(repo.store, tipOf(repo, input.to)).snapshot;
    return { from: input.from, to: input.to, ...describeChange(repo, a, b) };
  });
}

export function mergeTool(ctx: ToolContext, input: { from: string; into: string }) {
  requireScratch(input.into);
  return withRepo(
    ctx,
    (repo) => {
      initialized(repo);
      tipOf(repo, input.from);
      const before = tipOf(repo, input.into);
      switchBranch(repo, input.into);
      try {
        const outcome = mergeBranch(repo, input.from, {
          author: AGENT,
          message: `Merge ${input.from} into ${input.into}`,
        });
        if (outcome.status === 'conflicts')
          return {
            status: 'conflicts',
            conflicts: outcome.result.conflicts.length,
            note: 'Nothing was merged. Resolve the conflicts in the app.',
          };
        if (outcome.status === 'up-to-date') return { status: 'up-to-date' };
        return {
          status: outcome.status,
          version: outcome.commit,
          ...describeChange(
            repo,
            getCommit(repo.store, before).snapshot,
            getCommit(repo.store, outcome.commit).snapshot,
          ),
        };
      } finally {
        switchBranch(repo, repo.refs.defaultBranch);
      }
    },
    true,
  );
}

export function history(ctx: ToolContext, input: { scenario?: string; limit?: number }) {
  return withRepo(ctx, (repo) => {
    initialized(repo);
    const scenario = input.scenario ?? repo.refs.defaultBranch;
    return {
      scenario,
      versions: log(repo.store, tipOf(repo, scenario), Math.min(input.limit ?? 20, 200)).map(
        ({ hash, commit }) => ({
          version: hash,
          message: commit.message,
          author: commit.author.name,
          time: new Date(commit.timestamp).toISOString(),
          merge: commit.parents.length > 1,
        }),
      ),
    };
  });
}

export function cellHistoryTool(ctx: ToolContext, input: { cell: string; scenario?: string }) {
  return withRepo(ctx, (repo) => {
    initialized(repo);
    const scenario = input.scenario ?? repo.refs.defaultBranch;
    const tip = tipOf(repo, scenario);
    const layouts = snapshotLayouts(repo.store, getCommit(repo.store, tip).snapshot);
    const { layout, row, col } = locateRange(layouts, input.cell).from;
    const text = (hash: Hash | undefined, commit: Hash | null) => {
      if (hash === undefined || commit === null) return '';
      const at = snapshotLayouts(repo.store, getCommit(repo.store, commit).snapshot);
      return cellInputText(
        toCellData(getTyped(repo.store, hash, 'cell')),
        createFormulaContext(at, layout.id),
      );
    };
    return {
      cell: ref(layout, row, col),
      changes: cellHistory(
        repo.store,
        tip,
        layout.id,
        layout.rows[row]!,
        layout.cols[col]!,
        50,
      ).map((h) => {
        const c = getCommit(repo.store, h.commit);
        return {
          version: h.commit,
          message: c.message,
          author: c.author.name,
          time: new Date(c.timestamp).toISOString(),
          before: text(h.before, h.parent),
          after: text(h.after, h.commit),
        };
      }),
    };
  });
}

export function bisectTool(
  ctx: ToolContext,
  input: {
    cell: string;
    op: CheckOp;
    value?: string;
    good: string;
    bad?: string;
    scenario?: string;
  },
) {
  return withRepo(ctx, (repo) => {
    initialized(repo);
    const bad = input.bad ?? tipOf(repo, input.scenario ?? repo.refs.defaultBranch);
    const result = runBisect(repo, {
      good: input.good,
      bad,
      cell: input.cell,
      op: input.op,
      ...(input.value !== undefined ? { value: input.value } : {}),
    });
    if (result.status === 'invalid') throw new ToolError(result.error);
    return {
      status: result.status,
      check: result.check,
      firstBad: result.firstBad && {
        version: result.firstBad.commit,
        message: result.firstBad.message,
        author: result.firstBad.author.name,
        value: result.firstBad.value,
      },
      valueBefore: result.lastGood?.value,
      edited: result.changes?.map((c) => ({
        cell: c.ref,
        label: c.label,
        before: c.before,
        after: c.after,
      })),
      checks: result.steps.length,
    };
  });
}

export function exportWorkbook(ctx: ToolContext, input: { path: string; scenario?: string }) {
  const file = insideRoot(ctx, input.path);
  if (!/\.(xlsx|csv)$/i.test(file)) throw new ToolError('Export to a .xlsx or .csv file');
  return withRepo(ctx, (repo) => {
    initialized(repo);
    const scenario = input.scenario ?? repo.refs.defaultBranch;
    const snapshot = getCommit(repo.store, tipOf(repo, scenario)).snapshot;
    if (/\.csv$/i.test(file)) {
      writeFileSync(file, exportCsv(repo.store, snapshot).text);
    } else {
      writeFileSync(file, exportXlsx(repo.store, snapshot).bytes);
    }
    return { scenario, path: file };
  });
}
