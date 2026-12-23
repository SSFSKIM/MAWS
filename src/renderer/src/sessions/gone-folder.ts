// A session whose checkout is no longer there (2026-12-23; the working folder's plan, Decision Log 26): what every surface
// that names the session's folder reads. The checkout stays the session's, marked as gone; another folder of the project
// is an offer, shown only once the person takes it, and never as the session's own. The record says it (`goneFolder`,
// written by the index); between a removal and the session's next row, git's failure at the folder does, where a surface
// has asked git already. Nothing here asks git or the disk.
import { useEffect } from 'react';
import { create } from 'zustand';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { ProjectRecord } from '@shared/ipc/schema';
import { machineOf } from '@shared/machine/address';
import { branchName } from '@shared/sessions/branch';
import { foundGone, goneFolder, managedWorktree, workingBranch, workingFolder, workingWorktree, type GoneFolder } from '@shared/sessions/working-folder';
import { ipc } from '../ipc/client';
import { checkoutKey } from '../ipc/machine';
import { terminalMachine } from '../terminal/machine';
import { entryOf, useGit } from '../stores/git';
import { useSessions } from '../stores/sessions';

export const GONE = {
  title: ({ worktree }: Pick<GoneFolder, 'worktree'>) => (worktree ? 'This worktree was removed' : 'This folder is no longer there'),
  mark: ({ worktree }: Pick<GoneFolder, 'worktree'>) => (worktree ? 'worktree removed' : 'folder gone'), // beside a branch or a name
  rowMark: 'Worktree, removed', // the sidebar row's ⎇
  show: ({ main, path }: Offer) => (main ? 'Show the main checkout' : `Show ${nameOf(path)}`),
  terminal: ({ main, path }: Offer) => (main ? 'Open in the main checkout' : `Open in ${nameOf(path)}`),
  newChat: 'New chat in the main checkout',
  noOffer: 'No other checkout of it is known here',
  showing: ({ main, path }: Offer) => `Showing ${main ? `the main checkout, ${path}` : path}. It is not this session’s own.`,
  back: 'Back',
  runs: ({ runsIn, offer }: Gone) =>
    runsIn === null ? 'This session ran inside it, so a message can’t start it again.' : `A message you send now runs in ${offer?.main ? `the main checkout, ${runsIn}` : runsIn}.`,
};
const nameOf = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path;

/** Another checkout of the session's project that can stand in for the one that is gone. */
export interface Offer {
  path: string;
  main: boolean; // the project's main checkout
  here: boolean; // the session's own tools may show it: it is where the session runs now; else a new chat there is the offer
  projectId: ProjectId | null;
}
export interface Gone extends GoneFolder {
  offer: Offer | null;
}

// The folder a removed worktree was made in, or the session is filed in, as the projects this window lists name it: a
// checkout no project names is not known to be there, so it is not offered.
export function offerOf(gone: GoneFolder, record: Pick<SessionRecord, 'appId' | 'projectId'>, projects: ReadonlyMap<ProjectId, ProjectRecord>): Offer | null {
  const made = managedWorktree(gone.path)?.main;
  const machine = machineAt(record);
  const project =
    (record.projectId === null ? undefined : projects.get(record.projectId)) ??
    (made === undefined ? undefined : [...projects.values()].find((each) => each.directory === made && machineOf(each.id) === machine));
  const main = project === undefined || project.directory === gone.path ? null : project;
  if (gone.runsIn !== null) return { path: gone.runsIn, main: gone.runsIn === (main?.directory ?? made), here: true, projectId: main?.id ?? null };
  return main === null ? null : { path: main.directory, main: true, here: false, projectId: main.id };
}

// Git's failure to enter a folder that is not there (the runner's words for a read, which run under LC_ALL=C).
export const isFolderMissing = (error: string | null | undefined): boolean => error != null && /cannot change to '.*': No such file or directory/.test(error);

// What git's answer for the working folder says of it: gone where git could not enter it, or answered for a checkout around
// it (what is left of a removed worktree lies in the main checkout); null where git has not answered, or says neither.
type GitAnswer = { status: { repoRoot: string; checkedAt: string } | null; error: string | null } | null | undefined;
function gitSays(record: SessionRecord, git: GitAnswer): 'gone' | 'there' | null {
  if (!git) return null;
  if (git.status === null) return isFolderMissing(git.error) ? 'gone' : null;
  const worktree = workingWorktree(record);
  return worktree !== null && worktree.path !== git.status.repoRoot && worktree.path.startsWith(`${git.status.repoRoot}/`) ? 'gone' : 'there';
}

interface GoneStore {
  found: ReadonlySet<string>; // by checkoutKey: folders git found gone, kept while no surface asks git about them any more
  taken: ReadonlySet<AppSessionId>; // the sessions whose tools show the offer, by the person's choice
  setFound(key: string, gone: boolean): void;
  take(session: AppSessionId, taken: boolean): void;
}
const withMember = <T>(set: ReadonlySet<T>, member: T, held: boolean): ReadonlySet<T> => {
  if (set.has(member) === held) return set;
  const next = new Set(set);
  if (held) next.add(member);
  else next.delete(member);
  return next;
};
export const useGoneFolders = create<GoneStore>()((set) => ({
  found: new Set(),
  taken: new Set(),
  setFound: (key, gone) => set((s) => ({ found: withMember(s.found, key, gone) })),
  take: (session, taken) => set((s) => ({ taken: withMember(s.taken, session, taken) })),
}));

const machineAt = (record: Pick<SessionRecord, 'appId'>) => terminalMachine(record.appId, ipc.localMachine);
// '' for a session with no folder, which is no checkout
const keyOf = (record: SessionRecord): string => {
  const { path } = workingFolder(record);
  return path === '' ? '' : checkoutKey(machineAt(record), path);
};

/** The session's checkout where it is gone, and what may be offered for it; null while it is there, or is not known not to be. */
// `asked`: an answer of git's at the working folder itself, never at a folder inside it, that the caller holds (the composer's
// own watch).
export function useGone(record: SessionRecord | null | undefined, asked?: GitAnswer): Gone | null {
  const projects = useSessions((s) => s.projects);
  const key = record ? keyOf(record) : '';
  const held = useGit((s) => (record ? entryOf(s, machineAt(record), workingFolder(record).path) : undefined));
  const says = record ? (gitSays(record, held) ?? gitSays(record, asked)) : null;
  const found = useGoneFolders((s) => s.found.has(key));
  useEffect(() => {
    if (says !== null && key !== '') useGoneFolders.getState().setFound(key, says === 'gone');
  }, [says, key]);
  if (!record) return null;
  const gone = goneBy(record, says, held?.status ?? asked?.status ?? null, found);
  return gone === null ? null : { ...gone, offer: offerOf(gone, record, projects) };
}

// The record's word, git's answer there and what git was found to say before, as one. A folder that came back since the
// record was written (made again, its disk mounted) has git answering there now; an answer from before the record is one
// kept from while the folder stood.
function goneBy(record: SessionRecord, says: ReturnType<typeof gitSays>, status: { checkedAt: string } | null, found: boolean): GoneFolder | null {
  if (says === 'there' && status !== null && status.checkedAt > record.updatedAt) return null;
  return goneFolder(record) ?? (says === 'gone' || (says === null && found) ? foundGone(record) : null);
}

/** The same as it stands now, for a caller outside a component. */
export function goneNow(record: SessionRecord): Gone | null {
  const held = entryOf(useGit.getState(), machineAt(record), workingFolder(record).path);
  const gone = goneBy(record, gitSays(record, held), held?.status ?? null, useGoneFolders.getState().found.has(keyOf(record)));
  return gone === null ? null : { ...gone, offer: offerOf(gone, record, useSessions.getState().projects) };
}

export interface ShownFolder {
  directory: string | null; // the checkout to show; null: there is none to show (`gone` says why, else the session has no folder)
  gone: Gone | null;
  offered: Offer | null; // `directory` is this one, not the session's own
}

/** The checkout a tool of the session shows: its working folder; once that is gone, nothing, until the person takes the offer. */
export function useShownFolder(record: SessionRecord | null | undefined): ShownFolder {
  const gone = useGone(record);
  const taken = useGoneFolders((s) => (record ? s.taken.has(record.appId) : false));
  if (gone === null) return { directory: (record && workingFolder(record).path) || null, gone, offered: null }; // '' is a session with no folder: no checkout
  const offered = taken && gone.offer?.here === true ? gone.offer : null;
  return { directory: offered?.path ?? null, gone, offered };
}

/** The branch recorded for the session, with the mark of a checkout that is gone, for a surface that has one line for it. */
export function placeWords(record: SessionRecord): string | null {
  const branch = branchName(workingBranch(record));
  const gone = goneFolder(record);
  return gone === null ? branch : [branch, GONE.mark(gone)].filter(Boolean).join(' · ');
}
