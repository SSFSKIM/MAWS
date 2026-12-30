// The one place MAWS opens the to-human mod's file of fold summaries (the UX wave, U2b: docs/doperpowers/plans/2026-11-15-
// ux-wave-U2b-to-human-view.md, Interfaces §M, "The file: a contract, and its reader"; ./register.ts answers
// `ownerChannel.folds` with it). It takes a session, never a path: the name is the session's engine session id as the
// index records it, under the engine's configuration directory the owner service resolves. It opens that one name and no
// temporary beside it, and reads the whole file in one read through the handle it opened, so a rename over the file
// between the open and the read (the contract's atomic replacement) answers the old file whole. Whatever it cannot read
// answers `runs: null`, which a window reads as "keep what you had"; no file, and no engine session id yet, answer an
// empty list. Never an error a window would show.
// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3): a continued session's summaries are
// filed under each engine session it ran as, so the current id's file is read, then each earlier one's (`continuedFrom`,
// newest first), and the runs are answered oldest first, a run a later file restates once. One file it cannot read
// answers `runs: null` for all.
import { createHash } from 'node:crypto';
import { open as openFile, type FileHandle } from 'node:fs/promises';
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDS_FILE_MAX_BYTES, STORED_RUNS_MAX, foldsFileOf, storedRunsOf, type StoredRun } from '@shared/owner/folds';
import type { SessionStore } from '../index/sessions';

export interface StoredFoldsDeps {
  sessions: Pick<SessionStore, 'get'>;
  configHome: () => Promise<string>; // the engine's configuration directory (the captured login-shell environment's)
  open?: (path: string) => Promise<FileHandle>; // the tests' seam: which names are opened
}

export async function storedFolds(deps: StoredFoldsDeps, appSessionId: AppSessionId, scope: { conversation?: string; known?: string } = {}): Promise<{ runs: StoredRun[] | null; version?: string }> {
  let chain: string[];
  try {
    const record = deps.sessions.get(appSessionId);
    // A remote reader holds view of this conversation. That says nothing about its predecessors.
    if (scope.conversation !== undefined) {
      if (record?.engineSessionId !== scope.conversation) return { runs: [] };
      chain = [scope.conversation];
    } else chain = record?.engineSessionId == null ? [] : [record.engineSessionId, ...[...(record.continuedFrom ?? [])].reverse()];
  } catch {
    return { runs: null }; // the index cannot be read
  }
  if (chain.length === 0) return { runs: [] };
  const configHome = await deps.configHome();
  const files: StoredRun[][] = [];
  for (const engineSessionId of chain) {
    const path = foldsFileOf(configHome, engineSessionId);
    const runs = path === null ? null : await readRuns(deps, path);
    if (runs === null) return { runs: null };
    files.unshift(runs);
  }
  if (scope.conversation !== undefined) {
    const runs = files[0];
    const version = createHash('sha256').update(JSON.stringify(runs)).digest('hex');
    return { runs: scope.known === version ? null : runs, version };
  }
  if (files.length === 1) return { runs: files[0] };
  const all = files.flat();
  const last = new Map(all.map((run, at) => [run.first, at]));
  const runs = all.filter((run, at) => last.get(run.first) === at);
  return { runs: runs.length > STORED_RUNS_MAX ? runs.slice(runs.length - STORED_RUNS_MAX) : runs };
}

// One file's runs: none for no file, null for one that cannot be read.
async function readRuns(deps: StoredFoldsDeps, path: string): Promise<StoredRun[] | null> {
  let handle: FileHandle;
  try {
    handle = await (deps.open ?? ((at: string) => openFile(at, 'r')))(path);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null;
  }
  try {
    if ((await handle.stat()).size > FOLDS_FILE_MAX_BYTES) return null;
    const bytes = await handle.readFile();
    if (bytes.byteLength > FOLDS_FILE_MAX_BYTES) return null;
    return storedRunsOf(bytes.toString('utf8'));
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => {});
  }
}
