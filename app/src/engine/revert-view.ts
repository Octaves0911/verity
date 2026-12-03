import {
  getCommit,
  headCommitHash,
  planRevert,
  RepoError,
  snapshotLayouts,
  type Repo,
  type Resolutions,
} from '@verity/core';
import type { CompareView } from './api';
import { buildCompare } from './compare';
import {
  describeConflicts,
  describeWarnings,
  readTypedAnswers,
  splitChoices,
  type ConflictView,
  type MergeChoices,
  type Sides,
} from './merge-view';

export interface RevertPreview {
  /**
   * not-allowed: this version cannot be undone here (see `reason`).
   * no-changes: undoing it changes nothing (it was already undone, or later work undid it).
   */
  status: 'not-allowed' | 'no-changes' | 'ready' | 'conflicts';
  reason: string | null;
  target: { hash: string; message: string; author: string; timestamp: number; isMerge: boolean };
  scenario: string;
  conflicts: ConflictView[];
  unresolved: number;
  /** What undoing it would change in the current scenario (with the decisions so far). */
  changes: CompareView | null;
  warnings: string[];
}

/** Undoing is a merge between "as it is now" (ours) and "before that version" (theirs). */
const NOW = 'a later version';
const UNDO = 'the undo';

function reword(conflict: ConflictView): ConflictView {
  if (conflict.kind !== 'cell') return conflict;
  const where =
    conflict.sheetName && conflict.location
      ? `${conflict.sheetName}!${conflict.location}`
      : 'This cell';
  return {
    ...conflict,
    title: `${where} was changed again after that version`,
    description:
      'Undoing would overwrite the later change. Keep it as it is now, undo it anyway, or type what it should be.',
    options: [
      { choice: 'ours', label: 'Keep it as it is now' },
      { choice: 'theirs', label: 'Undo it (back to before that version)' },
    ],
  };
}

/** The undo screen's view of reverting `hash` with the decisions so far. Nothing is written. */
export function previewRevert(
  repo: Repo,
  hash: string,
  choices: MergeChoices,
): { preview: RevertPreview; resolutions: Resolutions } {
  const commit = getCommit(repo.store, hash);
  const head = repo.refs.head;
  const base: RevertPreview = {
    status: 'not-allowed',
    reason: null,
    target: {
      hash,
      message: commit.message,
      author: commit.author.name,
      timestamp: commit.timestamp,
      isMerge: commit.parents.length > 1,
    },
    scenario: head?.kind === 'branch' ? head.name : '',
    conflicts: [],
    unresolved: 0,
    changes: null,
    warnings: [],
  };

  const engineChoices = splitChoices(choices);
  const tryPlan = (resolutions: Resolutions) => {
    try {
      return planRevert(repo, hash, { resolutions });
    } catch (error) {
      if (error instanceof RepoError) return error;
      throw error;
    }
  };
  const first = tryPlan(engineChoices);
  if (first instanceof RepoError) {
    const reason =
      first.code === 'CANNOT_REVERT_ROOT'
        ? 'This is the first version. There is nothing before it to go back to.'
        : first.code === 'NOT_IN_HISTORY'
          ? `This version is not part of ${base.scenario || 'this scenario'}'s history, so there is nothing to undo here.`
          : first.code === 'DETACHED_HEAD'
            ? 'Go back to a scenario first: an old version is read-only.'
            : first.message;
    return { preview: { ...base, reason }, resolutions: {} };
  }
  if (first.type === 'no-changes')
    return { preview: { ...base, status: 'no-changes' }, resolutions: {} };

  const { resolutions, inputErrors } = readTypedAnswers(
    first.result.conflicts,
    choices,
    engineChoices,
    snapshotLayouts(repo.store, first.result.snapshot),
  );
  const plan =
    Object.keys(resolutions).length === Object.keys(engineChoices).length
      ? first
      : tryPlan(resolutions);
  if (plan instanceof RepoError)
    return { preview: { ...base, reason: plan.message }, resolutions: {} };
  if (plan.type === 'no-changes')
    return { preview: { ...base, status: 'no-changes' }, resolutions };

  const now = getCommit(repo.store, headCommitHash(repo)).snapshot;
  const sides: Sides = {
    base: snapshotLayouts(repo.store, commit.snapshot),
    ours: snapshotLayouts(repo.store, now),
    theirs: snapshotLayouts(repo.store, getCommit(repo.store, plan.restoresTo).snapshot),
    merged: snapshotLayouts(repo.store, plan.result.snapshot),
  };
  const conflicts = describeConflicts(
    plan.result.conflicts,
    sides,
    NOW,
    UNDO,
    choices,
    inputErrors,
  ).map(reword);
  const unresolved = conflicts.filter((c) => !c.resolved).length;
  return {
    preview: {
      ...base,
      status: unresolved > 0 ? 'conflicts' : 'ready',
      conflicts,
      unresolved,
      changes: buildCompare(repo.store, now, plan.result.snapshot),
      warnings: describeWarnings(plan.result.warnings, sides, 'the undo'),
    },
    resolutions,
  };
}
