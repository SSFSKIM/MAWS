import { heldWords } from '../triage/copy';

// The sidebar's own words (P5 O2 M2: the Keep running action, docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M2
// "Keep"): a kept session is never stopped for being idle, though the memory budget may still release it.
export const KEEP_RUNNING = {
  keep: 'Keep running',
  stopKeeping: 'Stop keeping running',
} as const;

export const READING = { markRead: 'Mark read', markUnread: 'Mark unread' } as const;

// The two views and their lists (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"); the places'
// own words and the acts' are `triage/copy.ts`'s.
export const SIDEBAR = {
  views: 'Sidebar view',
  attention: 'Attention',
  projects: 'Projects',
  nothing: 'Nothing needs you right now.',
  hasNotReported: 'hasn’t reported', // after a machine's name, in `nothing`'s place or under the list
  since: (when: string | null) => (when === null ? '' : ` since ${when}`), // after it, of one that has been silent for long
  haveNotReported: (machines: number) => `${machines} machines haven’t reported`,
  updateToHear: (machines: readonly string[]) => `Update MAWS on ${new Intl.ListFormat('en', { type: 'conjunction' }).format(machines)} to see what ${machines.length === 1 ? 'its' : 'their'} terminals ask`,
  nothingBut: (silent: string, here: boolean) => `Nothing ${here ? 'else needs' : 'needs'} you, but ${silent}.`, // the jump key's, `here` where the session in front waits
  listedSoon: 'Listed when the pointer leaves.', // as long as `nothing`, whose line it takes: no row moves
  reconnecting: 'Reconnecting to this Mac’s sessions…',
  draft: (title: string) => `${title}, not sent yet`, // its row's name
  discardDraft: 'Discard',
  running: (count: number) => `${count} running`,
  next: (when: string) => `next ${when}`,
  unlisted: (count: number) => `${count} new`, // come up while the pointer holds the list still
  archived: 'Archived sessions…',
  nothingOpen: 'Nothing open here.',
  machines: 'Machines',
  machineCount: (count: number) => `${count} ${count === 1 ? 'machine' : 'machines'}`,
  addMachine: 'Add machine…',
  hubExpired: 'This Mac’s hub sign-in has expired.',
  machinePage: (machine: string) => `Open ${machine}’s page`,
  chatOn: (machine: string) => `New chat on ${machine}`,
  folderOn: (machine: string) => `Open folder on ${machine}…`,
  noProjectOn: (machine: string) => `No project on ${machine}`, // its sessions in no project of the person's
  projectCount: (shown: number, all: number) => (shown === all ? `${all} ${all === 1 ? 'project' : 'projects'}` : `${shown} of ${all} projects`),
} as const;

// The hover card's line for a session that needs the person with no request and no words to show
export const CARD = {
  waits: (what: string | null) => {
    const words = heldWords(what);
    return words === null ? 'Waits for you where it runs' : words === what ? `Waits for you where it runs: ${what}` : `${words}, where it runs`; // a job's own words follow
  },
  failed: 'Its last turn stopped on an error',
  reminder: 'Your snooze has run out',
  wrote: 'It wrote to you',
  tooOld: (machine: string) => `State not known. The MAWS on ${machine} is too old to say.`,
} as const;

// The word cut (W41): the row under the search field while it holds a query, which it does not repeat
export const SEARCH_IN_CONVERSATIONS = 'Search inside conversations';
