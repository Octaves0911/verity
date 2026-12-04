import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createRepo,
  emptyRefState,
  MemoryObjectStore,
  type RefState,
  type Repo,
} from '@verity/core';

/** The repository file inside the repository folder. */
export const REPO_FILE = 'repository.json';

interface RepoFile {
  format: 'verity-repo';
  version: 1;
  refs: RefState;
  /** [hash, canonical JSON] pairs. */
  objects: Array<[string, string]>;
}

/** Loads the repository in `dir`, or an empty one when there is none yet. */
export function loadRepo(dir: string, now: () => number = Date.now): Repo {
  const file = join(dir, REPO_FILE);
  if (!existsSync(file)) return createRepo({ now });
  const data = JSON.parse(readFileSync(file, 'utf8')) as RepoFile;
  if (data.format !== 'verity-repo' || data.version !== 1)
    throw new Error(`${file} is not a Verity repository`);
  const repo = createRepo({ now, store: new MemoryObjectStore(data.objects) });
  repo.refs = { ...emptyRefState(), ...data.refs };
  return repo;
}

/** Writes the whole repository; a temporary file and a rename keep it whole if writing fails. */
export function saveRepo(dir: string, repo: Repo): void {
  mkdirSync(dir, { recursive: true });
  const store = repo.store as MemoryObjectStore;
  const data: RepoFile = {
    format: 'verity-repo',
    version: 1,
    refs: repo.refs,
    objects: store.entries(),
  };
  const file = join(dir, REPO_FILE);
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(data));
  renameSync(temp, file);
}
