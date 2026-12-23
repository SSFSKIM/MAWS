// Why a tab or a card that works in a session's folder has none to work in (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md,
// Binding 8): no session is open, the session has no folder, its details are not in this window yet, its machine is
// away, or MAWS there does not send them. Each is its own sentence, since each asks something else of the person. Pure
// in `sessionStanding`; the hook gathers its facts from the stores and asks nothing of a machine.
//
// `ux-remote-records` gives a terminal session of another machine a record, and a typed reason where that machine's
// build is too old for it; until then such a session has none here, which `terminal` says.
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { addressOf, isAddress } from '@shared/machine/address';
import { workingFolder } from '@shared/sessions/working-folder';
import { useMachineMark, type MachineMark } from '../app/machine-mark';
import { ipc } from '../ipc/client';
import { useSessions } from '../stores/sessions';
import type { StandingState } from '../ui/standing';

/** What the surface is for, as its sentences name it. */
export interface StandingWords { // a tool's copy.ts gives it untyped: the node and e2e projects read those files, and not this one
  subject: string; // the surface's own name, heading its sentences: "Files", "Review", "The terminal"
  open: string; // no session open: "Open a session to review its changes"
  none: string; // the session has no folder: "It was started outside any folder, so there are no files to show."
  unsent?: string; // what the surface needs of a terminal's session that MAWS on its machine does not send, when it is not the folder: "tasks"
}

export interface SessionStandingFacts {
  session: AppSessionId | null;
  record: SessionRecord | null;
  mark: Pick<MachineMark, 'local' | 'name' | 'offline' | 'since'>;
  terminal: boolean; // another machine's session a terminal holds, known here by its listing alone
  unstarted: boolean; // nothing was sent in it yet
}

export const SESSION_STANDING = {
  noFolder: 'This session has no folder',
  reading: 'Reading this session’s details',
  notStarted: 'Nothing here yet',
  notStartedDetail: 'This session starts with your first message.',
  notSent: (subject: string, machine: string) => `${subject} can’t be shown for this session on ${machine}`,
  runsInTerminal: (machine: string, unsent = 'folder') => `A terminal on ${machine} runs it, and MAWS there sends no ${unsent} for such a session. Open it in MAWS on ${machine}.`,
  returns: (subject: string) => `${subject} opens again when it is back.`,
} as const;

/** Why there is no folder; null when there is one. */
export function sessionStanding(facts: SessionStandingFacts, words: StandingWords): StandingState | null {
  const { session, record, mark } = facts;
  if (session === null) return { kind: 'nothing', title: words.open };
  if (record !== null) return workingFolder(record).path === '' ? { kind: 'nothing', title: SESSION_STANDING.noFolder, detail: words.none } : null;
  if (!mark.local && mark.offline) return { kind: 'away', machine: mark.name, since: mark.since, returns: SESSION_STANDING.returns(words.subject) };
  if (facts.terminal) return { kind: 'not-offered', title: SESSION_STANDING.notSent(words.subject, mark.name), why: SESSION_STANDING.runsInTerminal(mark.name, words.unsent) };
  if (facts.unstarted) return { kind: 'nothing', title: SESSION_STANDING.notStarted, detail: SESSION_STANDING.notStartedDetail };
  return { kind: 'reading', what: SESSION_STANDING.reading };
}

/** The same, followed in a render, for the session a tab or a card shows. */
export function useSessionStanding(session: AppSessionId | null, record: SessionRecord | null, words: StandingWords): StandingState | null {
  const mark = useMachineMark(session !== null && isAddress(session) ? session : addressOf(ipc.localMachine, 'none')); // no session, or a bare id of this Mac's: this Mac's mark
  const terminal = useSessions((s) => session !== null && s.listed.get(session)?.lane === 'A');
  const unstarted = useSessions((s) => session !== null && s.unstarted.has(session));
  return sessionStanding({ session, record, mark, terminal, unstarted }, words);
}
