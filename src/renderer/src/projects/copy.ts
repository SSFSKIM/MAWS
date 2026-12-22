// The words of the Projects page and one project's list (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md).
import type { Counts } from '../triage/groups';

const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;

export const PROJECTS = {
  search: 'Search projects',
  select: 'Select',
  selected: (n: number) => `${n} selected`,
  selectAll: 'Select all',
  cancel: 'Cancel',
  remove: 'Remove from MAWS',
  add: 'Add',
  addProject: 'Add project',
  unavailable: 'Not available here',
  loading: 'Loading projects',
  none: 'No projects yet. Add a folder to start.',
  noMatch: 'No matching projects',
  active: 'Active',
  rest: 'Nothing open',
  more: (name: string) => `More: ${name}`,
  empty: 'No sessions yet',
  lastActive: (ago: string) => `Last active ${ago}`,
  show: 'Show',
  hide: 'Hide',
  leftOut: 'Scratch projects',
  removed: 'Removed projects',
  removedLine: (n: number) => (n === 1 ? '1 project was removed from MAWS.' : `${n} projects were removed from MAWS.`),
  folderGone: 'Its folder no longer exists',
  temporary: 'Temporary folder',
} as const;

/** What a card's counts say, in words: for its name, and drawn at its foot. Quiet is told where nothing is open. */
export const needWords = (n: number): string => (n === 1 ? 'needs you' : 'need you');
export const countWords = ({ attention, working, snoozed }: Counts, quiet: number): string[] =>
  [attention > 0 && `${attention} ${needWords(attention)}`, working > 0 && `${working} working`, snoozed > 0 && `${snoozed} snoozed`, quiet > 0 && `${quiet} quiet`].filter((part) => part !== false);

export const LIST = {
  back: 'All projects',
  empty: 'No sessions here yet.',
  showMore: (n: number) => `Show ${n} more`,
  agents: (n: number) => `${many(n, 'subagent')} running`,
  start: (name: string) => `Start a session in ${name}`,
  startChat: 'Start a chat with no project',
  startNow: 'Start',
  nothing: 'Write a message first',
  startFull: 'Open in the full composer',
  notStarted: 'The session was not started',
  startNowhere: 'No machine with this project can be reached now',
} as const;

export const STATUS = {
  region: 'Session status',
  close: 'Close',
  open: 'Open',
  reading: 'Reading its messages',
  unreadable: 'Its messages could not be read here. Open it to read them.',
  more: 'It may have said more before this. Open it to read everything.',
  another: 'It asks something else now.',
  review: 'Show it',
  nothing: 'Write a reply first',
  reply: 'Reply',
  replyTo: (title: string) => `Reply to ${title}`,
  send: 'Send',
  sent: 'Sent',
  queued: 'Queued',
  unsure: 'It may already have arrived. Open the session to see before you send it again.',
  notSent: 'The reply was not sent',
  noReply: (held: string, waits: boolean) => `${held}. ${waits ? 'Answer it' : 'Reply'} there, or open it to take it over.`,
  subagents: 'Subagents',
  noSubagents: 'None running',
  running: (n: number) => `${n} running`,
  branch: 'Branch',
  machine: 'Machine',
} as const;
