// Holder authority (C10 execution document, Interfaces "Holder authority"; residue *Holder authority*): who holds a
// session, or who is in a directory, decided at the moment an exclusive or destructive boundary needs it (resume,
// archive, delete, worktree cleanup), never read from `SessionRecord.holder`, which C4 projects asynchronously. Two
// fresh reads: C3's process table (`engine.sessions`; an entry is MAWS's own until the OS reports its exit, and each
// status carries its launch spec's `cwd`, so a record-less trust bootstrap counts) and C4's registry read (`fs.holders`,
// which refreshes under C4's liveness rule and fails closed). A reservation wins over a registry holder. A registry
// that cannot be read, or a process table that cannot be answered, rejects the guarded operation with that message:
// it is never read as "no holders". Every path is compared as an NFC realpath.
import { realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { normalizePath } from '@shared/sessions/trust';
import { workingFolder } from '@shared/sessions/working-folder';
import type { WorktreeOccupancy } from '@shared/sessions/worktree';
import type { HostDispatch } from '@shared/host/host-supervisor';
import { hostCall } from './context';

export interface HolderDeps {
  dispatch: HostDispatch; // the engine host's `engine.sessions` and `fs.holders`
  sessions: { list(opts?: { includeArchived?: boolean }): SessionRecord[] }; // the index's records (occupancy only)
}

type SessionHolder = SessionRecord['holder'];
export type HolderVerdict = { holder: SessionHolder; live: 'self' | 'foreign' | 'none'; source: 'reservation' | 'registry' | 'none' };

const SELF: HolderVerdict = { holder: { kind: 'self' }, live: 'self', source: 'reservation' };
const NONE: HolderVerdict = { holder: { kind: 'none' }, live: 'none', source: 'none' };

// One session. A reservation under the app id, or under another app id for the same engine session, is MAWS's own
// (`already_live`); else the first live registry holder of the engine session (`held`); else none.
export interface PausedHolder {
  engineSessionId: SessionId;
  appSessionId: AppSessionId;
  pid: number;
  isPaused(): Promise<boolean>;
}

export async function holderAuthority(deps: HolderDeps, q: { engineSessionId: SessionId | null; appSessionId: AppSessionId }, paused?: PausedHolder): Promise<HolderVerdict> {
  const reserved = (await reservations(deps)).some(
    (s) => s.appSessionId === q.appSessionId || (q.engineSessionId !== null && s.engineSessionId === q.engineSessionId),
  );
  if (reserved) return SELF;
  if (q.engineSessionId === null) return NONE; // no engine id: nothing the registry could name
  const { holders } = await hostCall(deps.dispatch, 'fs.holders', { sessionIds: [q.engineSessionId], directories: null });
  const allowed = paused && paused.engineSessionId === q.engineSessionId && paused.appSessionId === q.appSessionId && await paused.isPaused();
  const first = holders.find((row) => !(allowed && row.sessionId === paused.engineSessionId && row.holder.kind === 'terminal' && row.holder.pid === paused.pid && (row.entrypoint === undefined || row.entrypoint === 'cli')));
  return first ? { holder: first.holder, live: 'foreign', source: 'registry' } : NONE;
}

// One directory (the worktree cleanup's `occupancy`). "Here" is the directory or anything under it (a terminal's
// `cd src && claude` runs inside the checkout a removal would delete), except under a `nested` directory the caller
// names (another worktree inside this one: the main checkout holds `.claude/worktrees/*`), which answers for itself.
// Records count when their `directory` or `worktree.path` is here; C4 stores both as realpaths, so only the directories
// asked about and the processes' cwds are resolved. UX wave U8c-2 (M3 decision 9): and when the selector's working
// folder or launch folder is (an agent that moved into a worktree by `cd` occupies it; a session occupies its launch
// folder while its agent is away), the record's word, nothing read there. The registry is read whole (a handful of live
// processes), because C4's directory filter is an exact match.
export async function occupancyOf(deps: HolderDeps, directory: string, opts: { nested?: readonly string[] } = {}): Promise<WorktreeOccupancy> {
  return (await occupancyWithSessions(deps, directory, opts)).occupancy;
}

// A removal also compares the identities of all sessions here, including the archived ones
// that the cleanup ladder only counts. Take both answers from the same read of the index.
export async function occupancyWithSessions(deps: HolderDeps, directory: string, opts: { nested?: readonly string[] } = {}) {
  const dir = await canonicalPath(directory);
  const nested = await Promise.all((opts.nested ?? []).map(canonicalPath));
  const isHere = (path: string) => within(path, dir) && !nested.some((n) => within(path, n));
  const all = deps.sessions.list({ includeArchived: true });
  const folders = (r: SessionRecord) => {
    const { path, launch } = workingFolder(r);
    return [r.directory, ...(r.worktree !== null ? [r.worktree.path] : []), path, launch];
  };
  const here = all.filter((r) => folders(r).some((folder) => isHere(normalizePath(folder))));
  const hereIds = new Set<string>(here.map((r) => r.appId));
  const known = new Set<string>(all.flatMap((r) => (r.engineSessionId === null ? [] : [r.engineSessionId])));
  const hereEngineIds = new Set<string>(here.flatMap((r) => (r.engineSessionId === null ? [] : [r.engineSessionId])));

  const [live, registry] = await Promise.all([reservations(deps), hostCall(deps.dispatch, 'fs.holders', { sessionIds: null, directories: null })]);
  const cwds = await Promise.all(live.map((s) => canonicalPath(s.cwd)));
  const reserved = live.filter((s, i) => isHere(cwds[i]) || hereIds.has(s.appSessionId));
  const reservedIds = new Set<string>(live.flatMap((s) => (s.engineSessionId === null ? [s.appSessionId] : [s.appSessionId, s.engineSessionId])));

  let foreign = 0;
  let unbound = 0;
  const heldEngineIds = new Set<string>();
  for (const row of registry.holders) {
    // The engine registers MAWS's own `-p` processes too (2.1.283: `kind: 'interactive'`, `entrypoint: 'sdk-ts'`); such
    // a record is a reservation already counted as self, never a second holder.
    if (reservedIds.has(row.sessionId)) continue;
    const inDirectory = row.cwd !== null && isHere(normalizePath(row.cwd));
    if (!inDirectory && !hereEngineIds.has(row.sessionId)) continue;
    heldEngineIds.add(row.sessionId);
    if (row.appSessionId !== null || known.has(row.sessionId)) foreign += 1;
    else unbound += 1;
  }

  const isLive = (r: SessionRecord) => reservedIds.has(r.appId) || (r.engineSessionId !== null && (reservedIds.has(r.engineSessionId) || heldEngineIds.has(r.engineSessionId)));
  const idleAppSessionIds = here.filter((r) => !r.archived && !isLive(r)).map((r) => r.appId);
  const liveAppSessionIds = here.filter((r) => !r.archived && isLive(r)).map((r) => r.appId);
  const archived = here.filter((r) => r.archived && !isLive(r)).length;
  const occupancy = { self: reserved.length, foreign, unbound, idle: idleAppSessionIds.length, archived, idleAppSessionIds, liveAppSessionIds };
  return { occupancy, hereIds };
}

// The path as the engine and the registry compare it: the realpath, NFC, no trailing separator. A path that does not
// exist (a worktree removed by hand) resolves through its nearest existing ancestor, so `/tmp/x` and `/private/tmp/x`
// still name one directory after `x` is gone.
export async function canonicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  try {
    return normalizePath(await realpath(absolute));
  } catch {
    const parent = dirname(absolute);
    if (parent === absolute) return normalizePath(absolute);
    return normalizePath(join(await canonicalPath(parent), basename(absolute)));
  }
}

// `path` is `dir` or lies under it; both canonical.
function within(path: string, dir: string): boolean {
  return path === dir || path.startsWith(dir === '/' ? dir : `${dir}/`);
}

// The live reservations: every process-table entry whose process the OS has not yet reported exited.
async function reservations(deps: HolderDeps) {
  return (await hostCall(deps.dispatch, 'engine.sessions', undefined)).filter((s) => s.process !== 'exited');
}
