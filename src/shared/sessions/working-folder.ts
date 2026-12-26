// The session's working folder (UX wave U8, contract UC-4): the checkout the agent is working in now, the one answer that
// Review, Source control, the terminal, the card, the composer, uploads and the endpoint read, so that they follow the
// agent together. No file reads the session's folder except through this selector, and no file outside this module
// reads the record's two facts it answers from (test/one-working-folder.test.ts, both rules).
//
// Second landing (U8c-2; docs/doperpowers/plans/2026-11-12-ux-wave-U8c-live-working-folder.md, §D): the record's own
// fields keep build F's meaning, the folder the engine files the session under (`filed` below), which a move by the
// engine's worktree tool changes and a shell `cd` does not. Beside them the index writes two optional facts from the
// transcript's newest rows: the folder the session was launched in, while the engine files it elsewhere in the same
// repository, and where the agent is, while that is not where the session is filed. Each overrides only where it is
// present, so a record without them (build F's, or one from a machine on build F) answers the filed folder. Imports
// nothing but the record's type and `branchName`: the renderer, main, the daemon, the services and the endpoint all
// bundle it.
import type { SessionRecord } from '../graph/session';
import { branchName } from './branch';

export interface WorkingFolder {
  path: string; // the checkout the agent is working in now
  cwd: string; // the agent's folder inside it
  launch: string; // the folder the session was launched in, which does not move while the agent moves in its repository
  moved: boolean; // path !== launch
}

// A field read later must stay optional in this Pick, as the files allowlist's record (src/services/files/allowlist.ts)
// passes here.
type Folders = Pick<SessionRecord, 'directory' | 'worktree'> & Partial<Pick<SessionRecord, 'launchFolder' | 'agentFolder'>>;

// Validates nothing: a record whose directory is '' answers '' (the index writes that when it knows none). A checkout that is
// gone is still the session's (`goneFolder`): its name is the answer, never another folder's.
export function workingFolder(record: Folders): WorkingFolder {
  const filed = record.worktree?.path ?? record.directory; // where the engine files the session: build F's folder
  const launch = record.launchFolder ?? filed;
  const path = record.agentFolder?.checkout ?? filed;
  return { path, cwd: record.agentFolder === undefined ? record.directory : record.agentFolder.cwd || path, launch, moved: path !== launch };
}

// The linked worktree the agent is working in now, or worked in last where that is gone; null in the repository's main
// checkout and in a folder that is no worktree.
export function workingWorktree(record: Folders): { path: string; branch: string | null } | null {
  const at = record.agentFolder;
  return at === undefined ? record.worktree : at.linked ? { path: at.checkout, branch: at.branch } : null;
}

// The branch recorded for the working folder; `HEAD` and empty are none. A reader that has git's answer shows that instead (branchLabel).
export function workingBranch(record: Folders & Pick<SessionRecord, 'branch'>): string | null {
  const at = record.agentFolder;
  return at === undefined ? (branchName(record.worktree?.branch) ?? branchName(record.branch)) : branchName(at.branch);
}

// The session's last checkout, once it is no longer there (2026-12-23; the plan's Decision Log 26).
export interface GoneFolder {
  path: string; // the last checkout known
  branch: string | null; // the branch last known there; null: not known, and never another checkout's
  worktree: boolean; // a linked worktree of a repository; false: a folder of any other kind
  runsIn: string | null; // where a message sent now runs: the folder the engine files the session under; null: that is gone with it
}

// What the record itself says: the index writes an empty `cwd` for a checkout that is gone (src/services/index/folder-facts.ts),
// a value every build's reader takes, so the wire is as it was.
export function goneFolder(record: Folders): GoneFolder | null {
  const at = record.agentFolder;
  return at === undefined || at.cwd !== '' ? null : { path: at.checkout, branch: branchName(at.branch), worktree: at.linked, runsIn: runsIn(record, at.checkout) };
}

// The working folder as gone, for a reader that has just found it so: git's answer, or the disk's (the index writes at the
// session's next row or the next start). null: the record names no folder at all.
export function foundGone(record: Folders & Pick<SessionRecord, 'branch'>): GoneFolder | null {
  const { path } = workingFolder(record);
  if (path === '') return null;
  return goneFolder(record) ?? { path, branch: workingBranch(record), worktree: workingWorktree(record) !== null || managedWorktree(path) !== null, runsIn: runsIn(record, path) };
}

const runsIn = ({ directory }: Folders, gone: string) => (directory === '' || directory === gone || directory.startsWith(`${gone}/`) ? null : directory);

// Where a message sent now runs, and so where its files are found and saved: the working folder, or the folder that is
// left once that is gone.
export function runFolder(record: Folders): Pick<WorkingFolder, 'path' | 'cwd'> {
  const left = goneFolder(record)?.runsIn ?? null;
  return left === null ? workingFolder(record) : { path: left, cwd: left };
}

// A worktree in the engine's own place for them, and the checkout it was made in; null for any other path.
export function managedWorktree(path: string): { path: string; main: string } | null {
  const at = /^(.+)\/\.claude\/worktrees\/([^/]+)(?:\/.*)?$/.exec(path);
  return at === null ? null : { path: `${at[1]}/.claude/worktrees/${at[2]}`, main: at[1] };
}
