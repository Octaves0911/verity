import Dexie, { type DexieOptions, type Table } from 'dexie';
import {
  createRepo,
  MemoryObjectStore,
  objectChildren,
  type Hash,
  type RefState,
  type Repo,
  type GuardRule,
} from '@verity/core';

/**
 * Browser storage for workbooks, in IndexedDB.
 *
 * Every workbook has its objects (content-addressed, immutable) and one record with its refs
 * (scenarios, HEAD, working tree, ref log). Objects and refs are always written in the same
 * transaction, so a save either happens completely or not at all.
 */

export interface WorkbookRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** Guard rules. Settings of the workbook, not part of its versions. */
  rules?: GuardRule[];
  /** A small picture of the workbook for the home screen, worked out after it last changed. */
  preview?: WorkbookPreview;
  /** Who created it: the first admin. Missing on workbooks made before roles existed. */
  owner?: string;
  /** More admins, besides the owner. */
  admins?: string[];
  /** Set on a clone: the workbook it was cloned from. */
  upstream?: UpstreamLink;
  /** The full demo workbook: the guided tour explains its history. */
  demo?: boolean;
  /** The clone made with the full demo. */
  demoClone?: boolean;
}

export interface UpstreamLink {
  workbookId: string;
  /** The upstream's name when it was cloned (shown if it has since gone). */
  name: string;
  /** The scenario of the upstream that is followed, normally "main". */
  branch: string;
}

/** What a workbook card shows: the top-left corner of the first sheet, and a few counts. */
export interface WorkbookPreview {
  /** `updatedAt` of the record when this was made; older than that means out of date. */
  at: number;
  sheetName: string;
  sheetCount: number;
  /** Shown values, row by row (the first rows and columns only). */
  rows: string[][];
  scenarios: number;
  versions: number;
  /** The scenario open last, or null when an old version was open. */
  scenario: string | null;
}

export interface ObjectRecord {
  workbookId: string;
  hash: Hash;
  /** Canonical JSON of the object. */
  data: string;
}

export interface RefsRecord {
  workbookId: string;
  refs: RefState;
  /** Increases on every save. Used to notice saves from another tab. */
  version: number;
  savedAt: number;
}

/** A comment on a change proposal, optionally pinned to a cell by its row and column IDs. */
export interface ProposalComment {
  id: string;
  author: string;
  at: number;
  text: string;
  anchor: { sheetId: string; rowId: string; colId: string } | null;
  resolved: boolean;
}

/** A change proposal (pull request). Stored beside the history, never inside it. */
export interface ProposalRecord {
  id: string;
  workbookId: string;
  /** Shown as #1, #2, ... per workbook. */
  number: number;
  title: string;
  description: string;
  source: string;
  target: string;
  author: string;
  createdAt: number;
  updatedAt: number;
  status: 'open' | 'merged' | 'closed';
  mergedCommit: string | null;
  comments: ProposalComment[];
  /** Set when the proposal comes from a clone: where it was pushed from. */
  origin?: { workbookId: string; workbookName: string; branch: string };
}

export class VerityDatabase extends Dexie {
  workbooks!: Table<WorkbookRecord, string>;
  objects!: Table<ObjectRecord, [string, string]>;
  refs!: Table<RefsRecord, string>;
  proposals!: Table<ProposalRecord, string>;

  constructor(name = 'verity', options?: DexieOptions) {
    super(name, options);
    this.version(1).stores({
      workbooks: 'id, updatedAt',
      objects: '[workbookId+hash], workbookId',
      refs: 'workbookId',
    });
    // Version 2 adds change proposals. Existing data is kept as it is.
    this.version(2).stores({
      workbooks: 'id, updatedAt',
      objects: '[workbookId+hash], workbookId',
      refs: 'workbookId',
      proposals: 'id, workbookId',
    });
  }
}

export type PersistErrorCode = 'WORKBOOK_NOT_FOUND' | 'CHANGED_ELSEWHERE';

export class PersistError extends Error {
  constructor(
    public readonly code: PersistErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PersistError';
  }
}

/** Ref log entries older than this are dropped when a workbook is opened (PRD: 30 days). */
export const REFLOG_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Everything that must survive a reload: scenario tips, HEAD, working tree and ref log targets. */
export function persistRoots(refs: RefState): Hash[] {
  const roots = new Set<Hash>(Object.values(refs.branches));
  if (refs.head?.kind === 'detached') roots.add(refs.head.commit);
  if (refs.working !== null) roots.add(refs.working);
  for (const entry of refs.reflog) {
    if (entry.from !== null) roots.add(entry.from);
    if (entry.to !== null) roots.add(entry.to);
  }
  return [...roots];
}

/** Every object reachable from the given roots. */
export function reachableFrom(store: MemoryObjectStore, roots: Hash[]): Set<Hash> {
  const seen = new Set<Hash>();
  const stack = [...roots];
  while (stack.length > 0) {
    const hash = stack.pop()!;
    if (seen.has(hash)) continue;
    const object = store.get(hash);
    if (!object) continue;
    seen.add(hash);
    stack.push(...objectChildren(object));
  }
  return seen;
}

export interface SaveHooks {
  /** Test hook: runs inside the save transaction after the objects are written, before the refs. */
  afterObjectsWritten?: () => void;
}

/**
 * One open workbook: the engine's in-memory repo plus what has been saved of it.
 * Objects are immutable, so anything saved once never needs saving again; a save writes only
 * objects that are new and reachable from the refs.
 */
export class PersistentWorkbook {
  private readonly saved: Set<Hash>;
  /** Not in the database yet: the first save adds the workbook record too. */
  private isNew = false;

  private constructor(
    private readonly db: VerityDatabase,
    readonly record: WorkbookRecord,
    readonly repo: Repo,
    savedHashes: Iterable<Hash>,
    private version: number,
  ) {
    this.saved = new Set(savedHashes);
  }

  /** Stores a new workbook (record, objects and refs) in a single transaction. */
  static async create(
    db: VerityDatabase,
    record: WorkbookRecord,
    repo: Repo,
    hooks: SaveHooks = {},
  ): Promise<PersistentWorkbook> {
    const workbook = new PersistentWorkbook(db, record, repo, [], 0);
    workbook.isNew = true;
    await workbook.save(hooks);
    return workbook;
  }

  static async open(
    db: VerityDatabase,
    id: string,
    now: () => number = Date.now,
  ): Promise<PersistentWorkbook> {
    const [record, refs, objects] = await db.transaction(
      'r',
      db.workbooks,
      db.refs,
      db.objects,
      () =>
        Promise.all([
          db.workbooks.get(id),
          db.refs.get(id),
          db.objects.where('workbookId').equals(id).toArray(),
        ]),
    );
    if (!record || !refs)
      throw new PersistError('WORKBOOK_NOT_FOUND', 'This workbook no longer exists');
    const state = structuredClone(refs.refs);
    const cutoff = now() - REFLOG_RETENTION_MS;
    state.reflog = state.reflog.filter((entry) => entry.timestamp >= cutoff);
    const all = new MemoryObjectStore(objects.map((o) => [o.hash, o.data] as const));

    // Edits are saved as they happen, so working-tree states that were later replaced are stored
    // but no longer reachable. Remove them, unless another tab saved in the meantime.
    const keep = reachableFrom(all, persistRoots(state));
    let version = refs.version;
    let store = all;
    const orphans = objects.filter((o) => !keep.has(o.hash));
    if (orphans.length > 0) {
      const cleaned = await db.transaction('rw', db.objects, db.refs, async () => {
        const current = await db.refs.get(id);
        if (!current || current.version !== refs.version) return false;
        await db.objects.bulkDelete(orphans.map((o) => [id, o.hash] as [string, string]));
        // A new version number, so another open tab cannot later save pointers to removed objects.
        await db.refs.put({ ...current, refs: state, version: current.version + 1 });
        return true;
      });
      if (cleaned) {
        version = refs.version + 1;
        store = new MemoryObjectStore(
          objects.filter((o) => keep.has(o.hash)).map((o) => [o.hash, o.data] as const),
        );
      }
    }
    const repo = createRepo({ store, refs: state, now });
    return new PersistentWorkbook(db, record, repo, store.hashes(), version);
  }

  /** Objects reachable from the refs that have not been saved yet, as (hash, JSON) pairs. */
  private unsaved(): Array<[Hash, string]> {
    const store = this.repo.store as MemoryObjectStore;
    const found: Array<[Hash, string]> = [];
    const seen = new Set<Hash>();
    const stack = persistRoots(this.repo.refs);
    while (stack.length > 0) {
      const hash = stack.pop()!;
      if (seen.has(hash) || this.saved.has(hash)) continue;
      seen.add(hash);
      const raw = store.getRaw(hash);
      if (raw === undefined) continue; // a ref log entry for something never stored
      found.push([hash, raw]);
      const object = store.get(hash)!;
      stack.push(...objectChildren(object));
    }
    return found;
  }

  /**
   * Saves new objects and the current refs in one transaction. Throws `CHANGED_ELSEWHERE` if
   * another tab saved this workbook since it was opened here; nothing is written then.
   */
  async save(hooks: SaveHooks = {}): Promise<{ objectsWritten: number }> {
    const objects = this.unsaved();
    const refs = structuredClone(this.repo.refs);
    const nextVersion = this.version + 1;
    const now = this.repo.now();
    await this.db.transaction('rw', this.db.objects, this.db.refs, this.db.workbooks, async () => {
      const current = await this.db.refs.get(this.record.id);
      if (this.isNew) {
        if (current)
          throw new PersistError('CHANGED_ELSEWHERE', 'A workbook with this ID already exists');
        await this.db.workbooks.add({ ...this.record });
      } else if (!current) {
        throw new PersistError('WORKBOOK_NOT_FOUND', 'This workbook no longer exists');
      } else if (current.version !== this.version) {
        throw new PersistError(
          'CHANGED_ELSEWHERE',
          'This workbook was changed in another tab or window. Reload to see the latest version.',
        );
      }
      await this.db.objects.bulkPut(
        objects.map(([hash, data]) => ({ workbookId: this.record.id, hash, data })),
      );
      hooks.afterObjectsWritten?.();
      await this.db.refs.put({
        workbookId: this.record.id,
        refs,
        version: nextVersion,
        savedAt: now,
      });
      await this.db.workbooks.update(this.record.id, { updatedAt: now });
    });
    for (const [hash] of objects) this.saved.add(hash);
    this.isNew = false;
    this.version = nextVersion;
    this.record.updatedAt = now;
    return { objectsWritten: objects.length };
  }

  /** Changes settings of the workbook record (not part of its versions). */
  async patchRecord(patch: Partial<Pick<WorkbookRecord, 'admins' | 'owner' | 'upstream'>>) {
    await this.db.workbooks.update(this.record.id, patch);
    Object.assign(this.record, patch);
  }

  async setRules(rules: GuardRule[]): Promise<void> {
    await this.db.workbooks.update(this.record.id, { rules });
    this.record.rules = rules;
  }

  async rename(name: string): Promise<void> {
    await this.db.workbooks.update(this.record.id, { name });
    this.record.name = name;
  }
}

/**
 * A workbook's repository as stored, for reading only: no clean-up is done and nothing is
 * written, so a tab that has it open is never disturbed.
 */
export async function readStoredRepo(db: VerityDatabase, id: string): Promise<Repo | null> {
  const [refs, objects] = await db.transaction('r', db.refs, db.objects, () =>
    Promise.all([db.refs.get(id), db.objects.where('workbookId').equals(id).toArray()]),
  );
  if (!refs) return null;
  const store = new MemoryObjectStore(objects.map((o) => [o.hash, o.data] as const));
  return createRepo({ store, refs: structuredClone(refs.refs) });
}

/** Stores a preview without touching `updatedAt` (so the workbook does not look changed). */
export async function savePreview(
  db: VerityDatabase,
  id: string,
  preview: WorkbookPreview,
): Promise<void> {
  await db.workbooks.update(id, { preview });
}

export async function renameWorkbookRecord(
  db: VerityDatabase,
  id: string,
  name: string,
): Promise<void> {
  const updated = await db.workbooks.update(id, { name });
  if (updated === 0) throw new PersistError('WORKBOOK_NOT_FOUND', 'This workbook no longer exists');
}

export async function listWorkbookRecords(db: VerityDatabase): Promise<WorkbookRecord[]> {
  return db.workbooks.orderBy('updatedAt').reverse().toArray();
}

export async function deleteWorkbookRecord(db: VerityDatabase, id: string): Promise<void> {
  await db.transaction('rw', db.workbooks, db.refs, db.objects, db.proposals, async () => {
    await db.objects.where('workbookId').equals(id).delete();
    await db.proposals.where('workbookId').equals(id).delete();
    await db.refs.delete(id);
    await db.workbooks.delete(id);
  });
}
