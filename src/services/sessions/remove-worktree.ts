// A removal is a press on the session's checkout, never an order to delete a supplied path. The
// preview and the last check use the same read. No network: "unpushed" is relative to fetched refs.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { AppSessionId } from '@shared/graph/ids';
import type { RemovalPreview } from '@shared/sessions/worktree';
import { everyPty } from '@shared/terminal/every-pty';
import { canonicalPath, occupancyOf } from './holders';
import { recordOf } from './record-actions';
import type { Setup } from './setup-steps';

const CHANGED = 'The worktree changed. Close this dialog and check it again.';
const NOT_LINKED = 'This session no longer has a linked checkout to remove.';

// A status code and a name do not identify an edit. Include its bytes (a link's own target, never
// what it points at), the file identity and the index entries, so another edit or staging is noticed.
async function changeAt(root: string, name: string) {
  const path = resolve(root, name);
  if (!path.startsWith(root + '/') || name.includes('\uFFFD') || (await canonicalPath(dirname(path))) !== dirname(path)) throw new Error('A changed path could not be checked safely.');
  const info = await lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return null;
  const identity = [info.dev, info.ino, info.ctimeNs, info.mode, info.size].join(':');
  if (info.isSymbolicLink()) return [identity, await readlink(path)];
  if (!info.isFile()) throw new Error('A folder or special file cannot be checked safely. Remove the worktree on its machine.');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const hash = createHash('sha256');
    for await (const bytes of file.createReadStream({ autoClose: false })) hash.update(bytes);
    const end = await file.stat({ bigint: true });
    if (info.ino !== end.ino || info.dev !== end.dev || info.ctimeNs !== end.ctimeNs) throw new Error(CHANGED);
    return [identity, hash.digest('hex')];
  } finally {
    await file.close();
  }
}

async function files(s: Setup, path: string) {
  const [index, status] = await Promise.all([
    s.git(path, ['ls-files', '--stage', '-v', '-z']),
    s.git(path, ['status', '--porcelain=v1', '-z', '--no-renames', '--ignored', '--untracked-files=all', '--ignore-submodules=none']),
  ]);
  // Never force-remove a nested repository or assume a file skipped by Git is unchanged.
  if (index.split('\0').some((entry) => /^[a-zS] |^. 160000 /.test(entry))) throw new Error('Git cannot check every file in this worktree. Remove it on its machine.');
  const rows = status.split('\0').filter(Boolean);
  const stamp = createHash('sha256').update(index).update(status);
  let ignored = 0;
  for (const row of rows) {
    if (row.startsWith('!! ')) ignored++;
    stamp.update(JSON.stringify(await changeAt(path, row.slice(3))));
  }
  return { dirty: rows.length - ignored, ignored, contents: stamp.digest('hex') };
}

async function users(s: Setup, path: string, app: AppSessionId) {
  const [occupancy, held] = await Promise.all([
    occupancyOf(s, path),
    everyPty((name) => s.dispatch('pty-host', name, undefined)),
  ]);
  if (!held.ok) throw new Error('The terminals in this worktree could not be checked.');
  const within = (dir: string) => dir === path || dir.startsWith(path + '/');
  const terminals: string[] = [];
  for (const pty of held.ptys) {
    if (!pty.alive) continue;
    const cwd = await canonicalPath(pty.cwd);
    if (within(cwd)) terminals.push(pty.ptyId);
  }
  const others = s.sessions.list({ includeArchived: true }).filter((r) => r.appId !== app && (within(r.directory) || (r.worktree && within(r.worktree.path)))).map((r) => r.appId).sort();
  return { terminals: terminals.sort(), others, occupancy };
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
  const { dirty, ignored, contents } = await files(s, path);
  const [dir, pointer, commits, use, last] = await Promise.all([
    lstat(path), lstat(join(path, '.git')),
    s.git(path, ['rev-list', 'HEAD', '--not', '--remotes', '--']),
    users(s, path, app),
    s.worktrees.list(path),
  ]);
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
  await s.git(root, ['worktree', 'remove', ...(dirty ? ['--force'] : []), '--', preview.path]);
  return { removed: true as const };
}
