import {
  ancestors,
  cellInputText,
  createFormulaContext,
  getCommit,
  parseCellInput,
  planMerge,
  snapshotLayouts,
  type CellData,
  type Conflict,
  type Hash,
  type Json,
  type MergeResult,
  type Repo,
  type Resolution,
  type Resolutions,
  type SheetLayout,
} from '@verity/core';
import type { CompareView } from './api';
import { buildCompare } from './compare';

/**
 * A choice made in the conflict editor. Same as the engine's resolutions, except that a typed-in
 * answer arrives as text ("custom-input") and is read here, as if typed into the cell.
 */
export type MergeChoice = Resolution | { choice: 'custom-input'; input: string };
export type MergeChoices = Record<string, MergeChoice>;

export interface ConflictSide {
  /** What it holds, as typed (formula text or value). Empty string for an empty cell. */
  text: string;
  /** True when this side has no cell / deleted the row / does not have the item. */
  missing: boolean;
}

export interface ConflictOption {
  choice: 'ours' | 'theirs' | 'base' | 'keep' | 'delete';
  label: string;
}

export interface ConflictView {
  id: string;
  kind: Conflict['kind'];
  /** One line saying what clashed, e.g. "Both scenarios changed Inputs!B6". */
  title: string;
  /** More detail, in plain words. */
  description: string;
  sheetId: string | null;
  sheetName: string | null;
  /** A1 address, row number or column letter the conflict is about, if any. */
  location: string | null;
  base: ConflictSide | null;
  ours: ConflictSide | null;
  theirs: ConflictSide | null;
  options: ConflictOption[];
  /** Whether the person can type their own answer: a cell's contents, or a name. */
  custom: 'cell' | 'text' | null;
  /** The choice in effect, if any. */
  chosen: MergeChoice | null;
  /** Why a typed-in answer could not be used. */
  inputError: string | null;
  resolved: boolean;
}

export interface MergePreview {
  status: 'up-to-date' | 'fast-forward' | 'ready' | 'conflicts';
  ours: string;
  theirs: string;
  /** Versions on the other scenario that this one does not have yet. */
  incoming: number;
  conflicts: ConflictView[];
  unresolved: number;
  /** What merging would change in the current scenario (with the choices made so far). */
  changes: CompareView | null;
  /** Formulas the merge leaves pointing at deleted rows or columns, as plain sentences. */
  warnings: string[];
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

function sheetName(sides: Sides, sheetId: string): string {
  for (const layouts of [sides.merged, sides.ours, sides.theirs, sides.base]) {
    const found = layouts.find((l) => l.id === sheetId);
    if (found) return found.name;
  }
  return 'a sheet';
}

/** A1 address of a cell, looked up in the first layout that still has it. */
function addressIn(order: SheetLayout[][], sheetId: string, rowId: string, colId: string): string {
  for (const layouts of order) {
    const sheet = layouts.find((l) => l.id === sheetId);
    const r = sheet?.rows.indexOf(rowId) ?? -1;
    const c = sheet?.cols.indexOf(colId) ?? -1;
    if (r >= 0 && c >= 0) return `${colLetters(c)}${r + 1}`;
  }
  return '?';
}

function cellText(cell: CellData | null, layouts: SheetLayout[], sheetId: string): ConflictSide {
  if (cell === null) return { text: '', missing: true };
  return { text: cellInputText(cell, createFormulaContext(layouts, sheetId)), missing: false };
}

const jsonText = (value: { value: Json } | null): ConflictSide =>
  value === null
    ? { text: '', missing: true }
    : {
        text: typeof value.value === 'string' ? value.value : JSON.stringify(value.value),
        missing: false,
      };

function describe(
  conflict: Conflict,
  sides: Sides,
  ours: string,
  theirs: string,
): Omit<ConflictView, 'id' | 'kind' | 'chosen' | 'inputError' | 'resolved'> {
  const other = (side: 'ours' | 'theirs') => (side === 'ours' ? theirs : ours);
  const name = (side: 'ours' | 'theirs') => (side === 'ours' ? ours : theirs);
  switch (conflict.kind) {
    case 'cell': {
      const sheet = sheetName(sides, conflict.sheetId);
      const address = addressIn(
        [sides.merged, sides.ours, sides.theirs, sides.base],
        conflict.sheetId,
        conflict.rowId,
        conflict.colId,
      );
      const cleared = conflict.ours === null ? ours : conflict.theirs === null ? theirs : null;
      return {
        title: cleared
          ? `${cleared} cleared ${sheet}!${address}, the other scenario changed it`
          : `Both scenarios changed ${sheet}!${address}`,
        description: 'Pick which version of this cell to keep, or type what it should be.',
        sheetId: conflict.sheetId,
        sheetName: sheet,
        location: address,
        base: cellText(conflict.base, sides.base, conflict.sheetId),
        ours: cellText(conflict.ours, sides.ours, conflict.sheetId),
        theirs: cellText(conflict.theirs, sides.theirs, conflict.sheetId),
        options: [
          { choice: 'ours', label: `Keep ${ours}'s` },
          { choice: 'theirs', label: `Take ${theirs}'s` },
          { choice: 'base', label: 'Use the original' },
        ],
        custom: 'cell',
      };
    }
    case 'axis-edit-delete': {
      const sheet = sheetName(sides, conflict.sheetId);
      const editor = conflict.deletedBy === 'ours' ? sides.theirs : sides.ours;
      const layout = editor.find((l) => l.id === conflict.sheetId);
      const index =
        (conflict.axis === 'row' ? layout?.rows : layout?.cols)?.indexOf(conflict.axisId) ?? -1;
      const label =
        index < 0
          ? '?'
          : conflict.axis === 'row'
            ? `row ${index + 1}`
            : `column ${colLetters(index)}`;
      const n = conflict.editedCells.length;
      return {
        title: `${name(conflict.deletedBy)} deleted ${label} of ${sheet}; ${other(conflict.deletedBy)} edited it`,
        description: `${other(conflict.deletedBy)} changed ${n} cell${n === 1 ? '' : 's'} in that ${conflict.axis === 'row' ? 'row' : 'column'}. Keep it with those edits, or delete it.`,
        sheetId: conflict.sheetId,
        sheetName: sheet,
        location: label,
        base: null,
        ours: {
          text: conflict.deletedBy === 'ours' ? 'deleted' : `edited ${n} cell${n === 1 ? '' : 's'}`,
          missing: conflict.deletedBy === 'ours',
        },
        theirs: {
          text:
            conflict.deletedBy === 'theirs' ? 'deleted' : `edited ${n} cell${n === 1 ? '' : 's'}`,
          missing: conflict.deletedBy === 'theirs',
        },
        options: [
          {
            choice: 'keep',
            label: `Keep the ${conflict.axis === 'row' ? 'row' : 'column'} with the edits`,
          },
          { choice: 'delete', label: `Delete the ${conflict.axis === 'row' ? 'row' : 'column'}` },
        ],
        custom: null,
      };
    }
    case 'axis-move': {
      const what = conflict.axis === 'sheet' ? 'sheet' : conflict.axis === 'row' ? 'row' : 'column';
      const sheet = conflict.sheetId ? sheetName(sides, conflict.sheetId) : null;
      const where = (layouts: SheetLayout[]) => {
        if (conflict.axis === 'sheet')
          return `position ${layouts.findIndex((l) => l.id === conflict.axisId) + 1}`;
        const l = layouts.find((x) => x.id === conflict.sheetId);
        const i = (conflict.axis === 'row' ? l?.rows : l?.cols)?.indexOf(conflict.axisId) ?? -1;
        return conflict.axis === 'row' ? `row ${i + 1}` : `column ${colLetters(i)}`;
      };
      return {
        title: `Both scenarios moved the same ${what}${sheet ? ` in ${sheet}` : ''} to different places`,
        description: `Choose where the ${what} should end up.`,
        sheetId: conflict.sheetId,
        sheetName: sheet,
        location: where(sides.base),
        base: { text: where(sides.base), missing: false },
        ours: { text: where(sides.ours), missing: false },
        theirs: { text: where(sides.theirs), missing: false },
        options: [
          { choice: 'ours', label: `Where ${ours} put it` },
          { choice: 'theirs', label: `Where ${theirs} put it` },
        ],
        custom: null,
      };
    }
    case 'sheet-edit-delete': {
      const sheet = sheetName(sides, conflict.sheetId);
      return {
        title: `${name(conflict.deletedBy)} deleted the sheet ${sheet}; ${other(conflict.deletedBy)} changed it`,
        description: 'Keep the sheet with those changes, or delete it.',
        sheetId: conflict.sheetId,
        sheetName: sheet,
        location: null,
        base: null,
        ours: {
          text: conflict.deletedBy === 'ours' ? 'deleted' : 'changed',
          missing: conflict.deletedBy === 'ours',
        },
        theirs: {
          text: conflict.deletedBy === 'theirs' ? 'deleted' : 'changed',
          missing: conflict.deletedBy === 'theirs',
        },
        options: [
          { choice: 'keep', label: 'Keep the sheet' },
          { choice: 'delete', label: 'Delete the sheet' },
        ],
        custom: null,
      };
    }
    case 'sheet-add-add': {
      const sheet = sheetName(sides, conflict.sheetId);
      return {
        title: `Both scenarios added the sheet ${sheet} with different contents`,
        description: 'Choose which one to keep.',
        sheetId: conflict.sheetId,
        sheetName: sheet,
        location: null,
        base: null,
        ours: { text: `${ours}'s version`, missing: false },
        theirs: { text: `${theirs}'s version`, missing: false },
        options: [
          { choice: 'ours', label: `Keep ${ours}'s` },
          { choice: 'theirs', label: `Take ${theirs}'s` },
        ],
        custom: null,
      };
    }
    case 'value': {
      const what =
        conflict.scope === 'sheet-name'
          ? 'a sheet'
          : conflict.scope === 'named-range'
            ? `the named range ${conflict.key}`
            : `the setting ${conflict.key}`;
      return {
        title:
          conflict.scope === 'sheet-name'
            ? 'Both scenarios renamed the same sheet'
            : `Both scenarios changed ${what}`,
        description:
          conflict.scope === 'sheet-name'
            ? 'Pick a name, or type a new one.'
            : 'Pick which version to keep.',
        sheetId: conflict.sheetId,
        sheetName: conflict.sheetId ? sheetName(sides, conflict.sheetId) : null,
        location: null,
        base: jsonText(conflict.base),
        ours: jsonText(conflict.ours),
        theirs: jsonText(conflict.theirs),
        options: [
          { choice: 'ours', label: `Keep ${ours}'s` },
          { choice: 'theirs', label: `Take ${theirs}'s` },
          { choice: 'base', label: 'Use the original' },
        ],
        custom: conflict.scope === 'sheet-name' ? 'text' : null,
      };
    }
    case 'dangling-reference': {
      const sheet = sheetName(sides, conflict.sheetId);
      const address = addressIn(
        [sides.merged, sides.ours, sides.theirs],
        conflict.sheetId,
        conflict.rowId,
        conflict.colId,
      );
      const author = name(conflict.authoredBy);
      const authorLayouts = conflict.authoredBy === 'ours' ? sides.ours : sides.theirs;
      return {
        title: `${author}'s formula in ${sheet}!${address} uses something ${other(conflict.authoredBy)} deleted`,
        description:
          'After the merge it would show #REF!. Keep it anyway, or type what the cell should be.',
        sheetId: conflict.sheetId,
        sheetName: sheet,
        location: address,
        base: null,
        ours:
          conflict.authoredBy === 'ours'
            ? cellText(conflict.cell, authorLayouts, conflict.sheetId)
            : { text: 'deleted what it uses', missing: false },
        theirs:
          conflict.authoredBy === 'theirs'
            ? cellText(conflict.cell, authorLayouts, conflict.sheetId)
            : { text: 'deleted what it uses', missing: false },
        options: [{ choice: 'keep', label: 'Keep it (shows #REF!)' }],
        custom: 'cell',
      };
    }
  }
}

/** Choices the engine understands directly (everything but typed-in answers). */
export function splitChoices(choices: MergeChoices): Resolutions {
  const out: Resolutions = {};
  for (const [id, choice] of Object.entries(choices))
    if (choice.choice !== 'custom-input') out[id] = choice;
  return out;
}

/** Reads typed-in answers as cell input against `layouts` (the merged layout). */
export function readTypedAnswers(
  conflicts: Conflict[],
  choices: MergeChoices,
  engineChoices: Resolutions,
  layouts: SheetLayout[],
): { resolutions: Resolutions; inputErrors: Map<string, string> } {
  const inputErrors = new Map<string, string>();
  const resolutions: Resolutions = { ...engineChoices };
  for (const [id, choice] of Object.entries(choices)) {
    if (choice.choice !== 'custom-input') continue;
    const conflict = conflicts.find((c) => c.id === id);
    if (!conflict) continue;
    if (conflict.kind === 'value') {
      if (choice.input.trim() === '') inputErrors.set(id, 'Type a name');
      else resolutions[id] = { choice: 'custom', value: choice.input.trim() };
    } else if (conflict.kind === 'cell' || conflict.kind === 'dangling-reference') {
      const parsed = parseCellInput(choice.input, createFormulaContext(layouts, conflict.sheetId));
      if (parsed.ok) resolutions[id] = { choice: 'custom', cell: parsed.cell };
      else inputErrors.set(id, parsed.error);
    }
  }
  return { resolutions, inputErrors };
}

export interface Sides {
  base: SheetLayout[];
  ours: SheetLayout[];
  theirs: SheetLayout[];
  merged: SheetLayout[];
}

export function describeConflicts(
  conflicts: Conflict[],
  sides: Sides,
  ours: string,
  theirs: string,
  choices: MergeChoices,
  inputErrors: Map<string, string>,
): ConflictView[] {
  return conflicts.map((c) => {
    const inputError = inputErrors.get(c.id) ?? null;
    return {
      id: c.id,
      kind: c.kind,
      ...describe(c, sides, ours, theirs),
      chosen: choices[c.id] ?? null,
      inputError,
      resolved: c.resolved && inputError === null,
    };
  });
}

export function describeWarnings(
  warnings: MergeResult['warnings'],
  sides: Sides,
  what: string,
): string[] {
  return warnings.map(
    (w) =>
      `The formula in ${sheetName(sides, w.sheetId)}!${addressIn([sides.merged], w.sheetId, w.rowId, w.colId)} will show #REF!: it uses a row or column that ${what} removes.`,
  );
}

/**
 * Works out a merge of `theirs` into the current scenario with the choices made so far, and
 * describes it for the conflict editor. Nothing is written.
 */
export function previewMerge(
  repo: Repo,
  theirs: string,
  choices: MergeChoices,
): {
  preview: MergePreview;
  resolutions: Resolutions;
  /** The current scenario's snapshot and the merged result, when there is something to merge. */
  snapshots?: { ours: Hash; merged: Hash };
} {
  const head = repo.refs.head;
  const ours = head?.kind === 'branch' ? head.name : '';
  const engineChoices = splitChoices(choices);

  // First pass without typed-in answers, to learn the layout they will be read against.
  const first = planMerge(repo, theirs, engineChoices);
  const empty = (
    status: MergePreview['status'],
    incoming: number,
    changes: CompareView | null,
  ): MergePreview => ({
    status,
    ours,
    theirs,
    incoming,
    conflicts: [],
    unresolved: 0,
    changes,
    warnings: [],
  });
  // Versions reachable from their tip that ours does not have.
  const count = (from: string, to: string) => {
    const mine = ancestors(repo.store, [from]);
    let n = 0;
    for (const hash of ancestors(repo.store, [to])) if (!mine.has(hash)) n++;
    return n;
  };
  if (first.type === 'up-to-date')
    return { preview: empty('up-to-date', 0, null), resolutions: {} };
  if (first.type === 'fast-forward') {
    const changes = buildCompare(
      repo.store,
      getCommit(repo.store, first.oursCommit).snapshot,
      getCommit(repo.store, first.theirsCommit).snapshot,
    );
    return {
      preview: empty('fast-forward', count(first.oursCommit, first.theirsCommit), changes),
      resolutions: {},
      snapshots: {
        ours: getCommit(repo.store, first.oursCommit).snapshot,
        merged: getCommit(repo.store, first.theirsCommit).snapshot,
      },
    };
  }

  const { resolutions, inputErrors } = readTypedAnswers(
    first.result.conflicts,
    choices,
    engineChoices,
    snapshotLayouts(repo.store, first.result.snapshot),
  );
  const plan =
    Object.keys(resolutions).length === Object.keys(engineChoices).length
      ? first
      : planMerge(repo, theirs, resolutions);
  if (plan.type !== 'three-way')
    return {
      preview: empty(plan.type === 'up-to-date' ? 'up-to-date' : 'fast-forward', 0, null),
      resolutions: {},
    };

  const oursSnapshot = getCommit(repo.store, plan.oursCommit).snapshot;
  const sides: Sides = {
    base: snapshotLayouts(repo.store, plan.baseSnapshot),
    ours: snapshotLayouts(repo.store, oursSnapshot),
    theirs: snapshotLayouts(repo.store, getCommit(repo.store, plan.theirsCommit).snapshot),
    merged: snapshotLayouts(repo.store, plan.result.snapshot),
  };
  const conflicts = describeConflicts(
    plan.result.conflicts,
    sides,
    ours,
    theirs,
    choices,
    inputErrors,
  );
  const warnings = describeWarnings(plan.result.warnings, sides, 'the merge');
  const unresolved = conflicts.filter((c) => !c.resolved).length;
  return {
    preview: {
      status: unresolved > 0 ? 'conflicts' : 'ready',
      ours,
      theirs,
      incoming: count(plan.oursCommit, plan.theirsCommit),
      conflicts,
      unresolved,
      changes: buildCompare(repo.store, oursSnapshot, plan.result.snapshot),
      warnings,
    },
    resolutions,
    snapshots: { ours: oursSnapshot, merged: plan.result.snapshot },
  };
}
