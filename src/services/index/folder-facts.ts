// The record's two facts (UX wave U8c-2; docs/doperpowers/plans/2026-11-12-ux-wave-U8c-live-working-folder.md, §B to §D):
// where the session was launched and where its agent is, written by the index beside every column build F's record
// carries. Those columns keep build F's rule (the record is filed at the folder the engine files the session under, its
// home); the facts are two nullable columns, each present only where it differs from what they say, and each stamped
// with the transcript's size and mtime that the same write stores, so a value build F has overtaken (F files a newer
// transcript and moves the size and mtime, never writing these columns) is not believed. Both are functions of one
// summary: nothing is remembered from an earlier one. What is read of git's files for a folder is shared only within one
// batch (`FolderReads`, one per index transaction) and dropped at its end, so a worktree made or removed a moment ago is
// seen at the next pass.
// 2026-12-23 (that plan's Decision Log 26, on the owner's report): a checkout that is gone keeps its name. Where the folder
// the session is filed in, or the worktree its newest row names, is no longer there, `agent_folder` holds that checkout
// with the branch last known for it and an empty `cwd`, which says the folder is gone (`goneFolder`,
// src/shared/sessions/working-folder.ts), and never the filed folder's in its place. For this alone the row as it was is
// read too (`Before`): what named the checkout while it stood.
import { dirname } from 'node:path';
import type { SessionRecord } from '@shared/graph/session';
import { branchName } from '@shared/sessions/branch';
import { managedWorktree } from '@shared/sessions/working-folder';
import type { TranscriptSummary } from '@shared/wire/store';
import { checkoutIn, headBranch, locate, repositoryAt, resolved, type Location, type Repository } from './projects';

export interface FolderColumns {
  launch_folder: string | null; // JSON { folder, size, mtimeMs }
  agent_folder: string | null; // JSON { checkout, cwd, branch, linked, size, mtimeMs }
}

const NONE: FolderColumns = { launch_folder: null, agent_folder: null };

// What the row said before this write: its worktree, and its own `agent_folder` whatever its stamp (it was so once).
export interface Before {
  worktree_path: string | null;
  worktree_branch: string | null;
  agent_folder?: string | null;
}

type Sources = { repositoryAt: typeof repositoryAt; headBranch: typeof headBranch; locate: typeof locate };

// The reads of git's files `folderColumns` makes, each answered once per argument for as long as this object lives: one
// batch's worth (the index keeps one per transaction), never longer. The sources are `projects.ts`'s own, or a test's.
export class FolderReads {
  private readonly answers = new Map<string, unknown>();
  private readonly sources: Sources;

  constructor(sources: Partial<Sources> = {}) {
    this.sources = { repositoryAt, headBranch, locate, ...sources };
  }

  repositoryAt(folder: string): Repository | null {
    return this.once(`repository\0${folder}`, () => this.sources.repositoryAt(folder));
  }

  headBranch(workTree: string): string | null {
    return this.once(`head\0${workTree}`, () => this.sources.headBranch(workTree));
  }

  locate(folder: string | null): Location {
    return this.once(`locate\0${folder ?? ''}`, () => this.sources.locate(folder));
  }

  resolved(folder: string): string | null {
    return this.once(`resolved\0${folder}`, () => resolved(folder));
  }

  checkoutIn(launch: string, folder: string): ReturnType<typeof checkoutIn> {
    return this.once(`checkout\0${launch}\0${folder}`, () => checkoutIn(launch, folder, (f) => this.repositoryAt(f)));
  }

  private once<T>(key: string, read: () => T): T {
    if (this.answers.has(key)) return this.answers.get(key) as T;
    const answer = read();
    this.answers.set(key, answer);
    return answer;
  }
}

// §B, from the summary's three folders: H, its first row's (`directory`); R, the home its tail names (`relocatedCwd`);
// C, its newest row's (`newestCwd`). `home` is where `upsertFromSummary` filed the record (`locate(R ?? H)`), and `stamp`
// the size and mtime the same write stores; `reads` the batch's shared reads (a fresh set, outside one); `before` the row
// this write replaces, null for a session first seen.
export function folderColumns(summary: TranscriptSummary, home: Pick<Location, 'realpath' | 'worktreePath'>, stamp: { size: number; mtimeMs: number }, reads = new FolderReads(), before: Before | null = null): FolderColumns {
  const { directory: first, relocatedCwd: relocated, newestCwd: newest } = summary;
  if (newest === undefined) return NONE; // an older producer's summary
  const gone = (at: Checkout): FolderColumns['agent_folder'] => JSON.stringify({ checkout: at.checkout, cwd: '', branch: at.branch, linked: at.linked, ...stamp });
  const folder = home.realpath ?? relocated ?? first;
  if (folder === null || folder === '') return NONE;
  if (home.realpath === null || (home.worktreePath !== null && standingAt(home.worktreePath, folder, reads) === null)) {
    // the folder the engine files the session under is gone: its rows' branch is that checkout's
    const known = checkoutNamed(folder, before) ?? { checkout: folder, branch: null, linked: false };
    const branch = branchName(summary.gitBranch) ?? known.branch;
    const root = known.linked ? standingAt(known.checkout, folder, reads) : null;
    if (root === null) return { launch_folder: null, agent_folder: gone({ ...known, branch }) };
    // a folder deleted inside a worktree that stands: the agent is in that worktree
    const cwd = (newest === null ? null : reads.checkoutIn(root, newest))?.cwd ?? root;
    return { launch_folder: JSON.stringify({ folder: root, ...stamp }), agent_folder: JSON.stringify({ checkout: root, cwd: within(root, cwd) ? cwd : root, branch, linked: true, ...stamp }) };
  }
  if (first === (relocated ?? first) && first === newest) return NONE; // one folder: nothing more is read
  const filed = home.worktreePath ?? home.realpath;
  const directory = home.realpath;
  const launch = relocated !== null && relocated !== first ? launchOf(first, directory, reads) ?? filed : filed;
  const launch_folder = launch === filed ? null : JSON.stringify({ folder: launch, ...stamp });
  const known = newest === null ? null : worktreeNamed(newest, launch, before, reads);
  const root = known === null || newest === null ? null : standingAt(known.checkout, newest, reads);
  if (known !== null && root === null) {
    return { launch_folder, agent_folder: gone({ ...known, branch: known.branch ?? branchLeft(summary, launch, reads) }) };
  }
  // Where the newest row names no checkout of the launch folder's repository (null, elsewhere, a deleted sub-folder), the
  // agent is taken to be in the filed folder's checkout (Decision Log 12): the filed folder itself, but for a home the
  // engine's `/cd` moved into a plain sub-folder of a checkout, whose checkout is that checkout's root, never the
  // sub-folder. A deleted folder inside a worktree that stands leaves the agent in that worktree.
  const at = (newest === null ? null : reads.checkoutIn(launch, newest)) ?? (root === null ? null : reads.checkoutIn(launch, root)) ?? reads.checkoutIn(launch, directory);
  const agent =
    at === null || (at.checkout === filed && at.cwd === directory)
      ? null
      : {
          checkout: at.checkout,
          cwd: at.cwd,
          // the engine's rows describe the home's work tree; another checkout's branch is the one its HEAD names
          branch: at.workTree === null || at.workTree === reads.repositoryAt(directory)?.workTree ? branchName(summary.gitBranch) : reads.headBranch(at.workTree),
          linked: at.linked,
        };
  return { launch_folder, agent_folder: agent === null ? null : JSON.stringify({ ...agent, ...stamp }) };
}

interface Checkout {
  checkout: string;
  branch: string | null;
  linked: boolean;
}

// The linked worktree a folder belongs to by name alone, nothing read there: the one the row had for it, else the one its
// path says (the engine's own place for them, `<repository>/.claude/worktrees/<name>`); null for any other folder.
function checkoutNamed(folder: string, before: Before | null): Checkout | null {
  const agent = parsed(before?.agent_folder);
  if (typeof agent?.checkout === 'string' && agent.linked === true && within(agent.checkout, folder)) {
    return { checkout: agent.checkout, branch: typeof agent.branch === 'string' ? branchName(agent.branch) : null, linked: true };
  }
  if (typeof before?.worktree_path === 'string' && within(before.worktree_path, folder)) return { checkout: before.worktree_path, branch: branchName(before.worktree_branch), linked: true };
  const managed = managedWorktree(folder);
  return managed === null ? null : { checkout: managed.path, branch: null, linked: true };
}

// The same for the newest row's folder, of the launch folder's repository only: a worktree the row had was admitted as
// one of its own; one known by its path is judged by the checkout it stood in.
function worktreeNamed(newest: string, launch: string, before: Before | null, reads: FolderReads): Checkout | null {
  const known = checkoutNamed(newest, before);
  if (known === null) return null;
  const main = managedWorktree(known.checkout)?.main;
  if (main === undefined) return known;
  const [there, here] = [reads.repositoryAt(main), reads.repositoryAt(launch)];
  return there !== null && here !== null && there.commonDir === here.commonDir ? known : null;
}

// The root of the worktree that still stands around `folder`, at or below `checkout`; null when it is gone. The nearest of
// the two's folders that is there is asked which work tree git finds: one at or below `checkout` stands (a worktree may lie
// deeper than the place its path is known by), and one around it is the main checkout's, which would answer for what is left
// of a removed worktree. A folder that is there in no repository stands as it is.
function standingAt(checkout: string, folder: string, reads: FolderReads): string | null {
  for (let at = folder; within(checkout, at); at = dirname(at)) {
    const real = reads.resolved(at);
    if (real === null) continue;
    const top = reads.resolved(checkout) ?? checkout;
    const workTree = reads.repositoryAt(real)?.workTree ?? top;
    return within(top, workTree) ? workTree : null;
  }
  return null;
}

/** Whether a folder a row names is there, and the worktree its path names stands. */
export function isThere(folder: string, reads: FolderReads): boolean {
  const managed = managedWorktree(folder);
  return reads.resolved(folder) !== null && (managed === null || standingAt(managed.path, folder, reads) !== null);
}

// The branch the rows name, for a removed worktree the index never read while it stood. The engine's worktree tool writes
// the worktree's branch into the rows and a shell `cd` leaves the launch checkout's there, so a branch that may be the
// launch checkout's (its HEAD's, or a repository's main one) is not claimed for the worktree.
function branchLeft(summary: TranscriptSummary, launch: string, reads: FolderReads): string | null {
  const branch = branchName(summary.gitBranch);
  const workTree = reads.repositoryAt(launch)?.workTree;
  return branch === 'main' || branch === 'master' || (workTree !== undefined && branch === reads.headBranch(workTree)) ? null : branch;
}

const within = (root: string, path: string) => path === root || path.startsWith(`${root}/`);

// The first row's folder, located as the index locates a record's folder, when the engine has re-homed the session
// inside that folder's repository; null when it is gone, in no repository, or in another than the home's (a session the
// person moved with `/cd` to another repository is launched there, as far as the window is concerned).
function launchOf(first: string | null, directory: string, reads: FolderReads): string | null {
  const located = reads.locate(first);
  if (located.realpath === null) return null;
  const [launched, filed] = [reads.repositoryAt(located.realpath), reads.repositoryAt(directory)];
  return launched !== null && filed !== null && launched.commonDir === filed.commonDir ? (located.worktreePath ?? located.realpath) : null;
}

// The facts a row's two columns give its record, each only while its stamp is the row's stored size and mtime. A value
// this build cannot read (another build's shape) gives none.
export function factsOf(row: { launch_folder?: string | null; agent_folder?: string | null; transcript_size: number | null; transcript_mtime_ms: number | null }): Partial<Pick<SessionRecord, 'launchFolder' | 'agentFolder'>> {
  const current = (value: Record<string, unknown> | null) => value !== null && value.size === row.transcript_size && value.mtimeMs === row.transcript_mtime_ms;
  const launch = parsed(row.launch_folder);
  const folder = launch?.folder;
  const launchFolder = current(launch) && typeof folder === 'string' ? folder : undefined;
  const agent = parsed(row.agent_folder);
  const [checkout, cwd, branch, linked] = [agent?.checkout, agent?.cwd, agent?.branch, agent?.linked];
  const agentFolder =
    current(agent) && typeof checkout === 'string' && typeof cwd === 'string' && (branch === null || typeof branch === 'string') && typeof linked === 'boolean'
      ? { checkout, cwd, branch, linked }
      : undefined;
  return { ...(launchFolder !== undefined && { launchFolder }), ...(agentFolder !== undefined && { agentFolder }) };
}

function parsed(text: string | null | undefined): Record<string, unknown> | null {
  if (typeof text !== 'string') return null;
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
