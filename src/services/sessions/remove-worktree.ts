// A removal is a press on the session's checkout, never an order to delete a supplied path. The
// preview and the last check use the same read. No network: "unpushed" is relative to fetched refs.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readdir, readlink, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import type { AppSessionId } from '@shared/graph/ids';
import type { RemovalPreview } from '@shared/sessions/worktree';
import { everyPty } from '@shared/terminal/every-pty';
import { normalizePath } from '@shared/sessions/trust';
import { UNTRUSTED_DETAIL } from '../scm/validate';
import { canonicalPath, occupancyWithSessions } from './holders';
import { trustedKeyOf } from './trust';
import { recordOf } from './record-actions';
import type { Setup } from './setup-steps';

const CHANGED = 'The worktree changed. Close this dialog and check it again.';
const NOT_LINKED = 'This session no longer has a linked checkout to remove.';

export const REMOVAL_SCAN_MS = 15_000;
export const REMOVAL_GIT_MS = 60_000;
const TERMINALS_UNKNOWN = 'The terminals in this worktree could not be checked.';

// Work in Git's order without queuing one filesystem request for every ignored build product.
// Only metadata is needed: even a same-size write with the mtime restored changes ctime.
async function scan(root: string, rows: string[]) {
  const versions = new Array<string | null>(rows.length);
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const i = next++;
      const name = rows[i].slice(3);
      const path = resolve(root, name);
      if (!path.startsWith(root + '/') || name.includes('\uFFFD')) throw new Error('A changed path could not be checked safely.');
      versions[i] = await identity(path);
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Checking the worktree took too long. Remove it on its machine.')), REMOVAL_SCAN_MS);
      }),
      Promise.all(Array.from({ length: Math.min(rows.length, 16) }, worker)),
    ]);
    return versions;
  } finally {
    clearTimeout(timer);
    next = rows.length; // no new reads after a timeout or error
  }
}

async function identity(path: string) {
  const info = await lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return null;
  if (!info.isFile() && !info.isSymbolicLink()) throw new Error('A folder or special file cannot be checked safely. Remove the worktree on its machine.');
  return [info.dev, info.ino, info.ctimeNs, info.mode, info.size].join(':');
}

// Git will remove a clean checkout in the middle of a rebase or bisect, taking the remaining
// steps and the worktree's own refs with it. Inspect that checkout's private git directory.
async function pendingGit(s: Setup, path: string) {
  const dir = (await s.git(path, ['rev-parse', '--absolute-git-dir'])).replace(/\n$/, '');
  const state = new Set(await readdir(dir));
  if (state.has('rebase-merge')) return 'rebase';
  if (state.has('rebase-apply')) return 'rebase or patch application';
  if (state.has('BISECT_START')) return 'bisect';
  if (state.has('MERGE_HEAD')) return 'merge';
  if (state.has('CHERRY_PICK_HEAD')) return 'cherry-pick';
  if (state.has('REVERT_HEAD')) return 'revert';
  return state.has('sequencer') ? 'Git operation' : null;
}

async function gitFiles(s: Setup, path: string) {
  // Status can run a clean filter. Ask the engine's store afresh, before any such command.
  const trust = await trustedKeyOf(path, { git: s.git, env: s.env });
  if (trust.keyKind !== 'repo' || !trust.trusted) throw new Error(UNTRUSTED_DETAIL);
  const [unreferenced, pending, index, status] = await Promise.all([
    s.git(path, ['rev-list', '--count', 'HEAD', '--not', '--branches', '--tags', '--remotes', '--']),
    pendingGit(s, path),
    s.git(path, ['ls-files', '--stage', '-v', '-z']),
    s.git(path, ['status', '--porcelain=v1', '-z', '--no-renames', '--ignored', '--untracked-files=all', '--ignore-submodules=dirty']),
  ]);
  const count = Number(unreferenced);
  if (!/^\d+$/.test(unreferenced.trim())) throw new Error('Git could not check the commits in this worktree.');
  if (count > 0) throw new Error(count === 1 ? '1 commit here is on no branch. Put it on one first.' : `${count} commits here are on no branch. Put them on one first.`);
  if (pending) throw new Error(`Finish or cancel the ${pending} in this worktree first.`);
  // Never force-remove a nested repository or assume a file skipped by Git is unchanged.
  if (index.split('\0').some((entry) => /^[a-zS] |^. 160000 /.test(entry))) throw new Error('Git cannot check every file in this worktree. Remove it on its machine.');
  return { index, status, unreferenced };
}

async function files(s: Setup, path: string) {
  const { index, status, unreferenced } = await gitFiles(s, path);
  const rows = status.split('\0').filter(Boolean);
  const changes = await scan(path, rows);
  const stamp = createHash('sha256').update(index).update(status).update(unreferenced).update(JSON.stringify(changes));
  const ignored = rows.filter((row) => row.startsWith('!! ')).length;
  // Verify the file list, staging and change times again after checking the occupants.
  const recheck = async () => {
    const last = await gitFiles(s, path);
    if (last.index !== index || last.status !== status || !isDeepStrictEqual(changes, await scan(path, rows))) throw new Error(CHANGED);
  };
  return { dirty: rows.length - ignored, ignored, contents: stamp.digest('hex'), recheck };
}

// A terminal's cwd in pty.all is where its shell started. Ask the OS for the live shell's
// directory. On macOS read all shells in one lsof call, with NUL-delimited fields for paths.
async function shellFolders(pids: number[]) {
  if (!pids.length) return [];
  if (pids.some((pid) => !Number.isSafeInteger(pid) || pid <= 0)) throw new Error(TERMINALS_UNKNOWN);
  const found = new Map<number, string>();
  if (process.platform === 'darwin') {
    const { stdout } = await promisify(execFile)('/usr/sbin/lsof', ['-nP', '-a', '-p', pids.join(','), '-d', 'cwd', '-Fn0'], { timeout: 5_000 });
    let pid = 0;
    for (const record of stdout.split('\0\n')) {
      if (record.startsWith('p')) pid = Number(record.slice(1));
      if (record.startsWith('fcwd\0n/')) found.set(pid, record.slice('fcwd\0n'.length));
    }
  } else if (process.platform === 'linux') {
    await Promise.all(pids.map(async (pid) => found.set(pid, await readlink(`/proc/${pid}/cwd`))));
  }
  return Promise.all(pids.map(async (pid) => {
    const folder = found.get(pid);
    if (!folder?.startsWith('/') || folder.includes('\uFFFD')) throw new Error(TERMINALS_UNKNOWN);
    return normalizePath(await realpath(folder));
  }));
}

async function users(s: Setup, path: string, app: AppSessionId) {
  const [{ occupancy, hereIds }, held] = await Promise.all([
    occupancyWithSessions(s, path),
    everyPty((name) => s.dispatch('pty-host', name, undefined)),
  ]);
  if (!held.ok) throw new Error(TERMINALS_UNKNOWN);
  const live = held.ptys.filter((pty) => pty.alive);
  const folders = await shellFolders(live.map((pty) => pty.pid)).catch(() => { throw new Error(TERMINALS_UNKNOWN); });
  const terminals = live.filter((_, i) => folders[i] === path || folders[i].startsWith(path + '/')).map((pty) => pty.ptyId).sort();
  const others = [...hereIds].filter((id) => id !== app).sort();
  return { terminals, others, occupancy };
}

async function inspect(s: Setup, app: AppSessionId): Promise<{ preview: RemovalPreview; root: string }> {
  const record = recordOf(s, app);
  const path = record.worktree?.path;
  const conversation = record.engineSessionId;
  if (!path || !conversation || (await canonicalPath(path)) !== path) throw new Error(NOT_LINKED);
  const listed = await s.worktrees.list(record.directory);
  const entry = listed.worktrees.find((w) => w.path === path);
  if (!entry || entry.isMain || entry.prunable || listed.toplevel !== path || listed.repoRoot === path ||
    listed.worktrees.some((w) => w.path.startsWith(path + '/'))) throw new Error(NOT_LINKED);
  const { dirty, ignored, contents, recheck } = await files(s, path);
  const [dir, pointer, commits, use, last] = await Promise.all([
    lstat(path), lstat(join(path, '.git')),
    s.git(path, ['rev-list', 'HEAD', '--not', '--remotes', '--']),
    users(s, path, app),
    s.worktrees.list(path),
  ]);
  await recheck();
  const current = recordOf(s, app);
  if (!dir.isDirectory() || !pointer.isFile() || current.engineSessionId !== conversation || current.worktree?.path !== path ||
    last.commonDir !== listed.commonDir || last.toplevel !== path || !isDeepStrictEqual(last.worktrees.find((w) => w.path === path), entry)) throw new Error(CHANGED);
  const { occupancy, terminals, others } = use;
  const stamp = createHash('sha256').update(JSON.stringify([entry, listed.commonDir, dir.dev, dir.ino, pointer.ino, contents, commits, use])).digest('hex');
  return { root: listed.repoRoot, preview: {
    path, conversation, branch: entry.branch, head: entry.head, locked: entry.locked, dirty, ignored,
    unpushed: commits.split('\n').filter(Boolean).length, other: others.length, running: occupancy.self + occupancy.foreign + occupancy.unbound,
    terminals: terminals.length, stamp,
  } };
}

export async function readRemoval(s: Setup, app: AppSessionId): Promise<RemovalPreview> {
  return (await inspect(s, app)).preview;
}

// Called under the session's launch lock. Nothing is awaited between the comparison and git. Keep
// Git's own late dirty check unless the person explicitly accepted losing the edits in this snapshot.
export async function removeChecked(s: Setup, app: AppSessionId, shown: RemovalPreview, discard: boolean) {
  const { root, preview } = await inspect(s, app);
  if (!isDeepStrictEqual(preview, shown)) throw new Error(CHANGED);
  if (preview.locked || preview.running || preview.terminals) throw new Error('A session, terminal or lock is using this worktree.');
  const dirty = preview.dirty + preview.ignored > 0;
  if (dirty && !discard) throw new Error('Confirm that the changes can be discarded first.');
  await s.git(root, ['worktree', 'remove', ...(dirty ? ['--force'] : []), '--', preview.path], { timeoutMs: REMOVAL_GIT_MS });
  return { removed: true as const };
}
