// Why a tab or a card that works in a session's folder has none to work in (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md,
// Binding 8): no session is open, the session has no folder, its details are not in this window yet, its machine is
// away, or its machine gives none of a session a terminal holds there, for the reason `terminal` says
// (../lane-a/terminal-records.ts). Each is its own sentence, since each asks something else of the person: a newer MAWS or
// a share offers no Try again, which could not help; what may change by itself is asked again without the person. Pure in
// `sessionStanding`; the hook gathers its facts from the stores and asks nothing of a machine.
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { addressOf, isAddress, machineOf } from '@shared/machine/address';
import { removedWords } from '@shared/machine/condition';
import { workingFolder } from '@shared/sessions/working-folder';
import { useMachineMark, type MachineMark } from '../app/machine-mark';
import { useTerminalStanding } from '../lane-a/terminal-records';
import type { TerminalStanding } from '@shared/ipc/schema/remote';
import { ipc } from '../ipc/client';
import { usePlace } from '../ipc/place';
import { BEFORE_CHAT } from '../sessions/folder-words';
import { useSessions } from '../stores/sessions';
import { SUMMARY_COPY } from './copy';
import type { StandingState } from '../ui/standing';

/** What the surface is for, as its sentences name it. */
export interface StandingWords { // a tool's copy.ts gives it untyped: the node and e2e projects read those files, and not this one
  subject: string; // the surface's own name, heading its sentences: "Files", "Review", "The terminal"
  open: string; // no session open: "Open a session to review its changes"
  none: string; // the session has no folder: "It was started outside any folder, so there are no files to show."
}

export interface SessionStandingFacts {
  session: AppSessionId | null;
  record: SessionRecord | null;
  mark: AwayMark & Pick<MachineMark, 'local' | 'offline'>;
  terminal: TerminalStanding | null; // of a session a terminal holds on another machine, whether that machine gave its record
  unstarted: boolean; // nothing was sent in it yet
}

export const SESSION_STANDING = {
  noFolder: 'This session has no folder',
  reading: 'Reading this session’s details',
  notStarted: 'Nothing here yet',
  notStartedDetail: 'This session starts with your first message.',
  tooOld: (subject: string, machine: string) => `${subject} can’t be shown with the MAWS on ${machine}`,
  noAccess: (subject: string, machine: string) => `${subject} can’t be shown for this session on ${machine}`,
  noAccessWhy: 'You are not given its folder. Ask whoever runs it to share the session with you.',
  notKnown: (machine: string) => `MAWS on ${machine} has not found this session yet`,
  notKnownWhy: 'It is asked again by itself.',
  failed: (machine: string) => `${machine} could not say which folder this session works in`,
  returns: (subject: string) => `${subject} opens again when it is back.`,
} as const;

/** For a session a terminal holds on another machine, how its machine's answer of its record stands; null for any other. */
export function useRecordOwed(session: AppSessionId | null): TerminalStanding | null {
  const said = useTerminalStanding(session);
  const listed = useSessions((s) => session !== null && s.listed.get(session)?.lane === 'A' && !s.records.has(session));
  return said ?? (listed && session !== null && isAddress(session) && machineOf(session) !== ipc.localMachine ? 'reading' : null);
}

type AwayMark = Pick<MachineMark, 'name' | 'phase' | 'since' | 'words'>;
/** What stands in place of a surface whose machine is away. One that let this Mac go is not waited for. */
export const awayFrom = ({ name, phase, since, words }: AwayMark, returns: string): StandingState =>
  phase === 'removed' ? { kind: 'nothing', title: words ?? removedWords(name) } : { kind: 'away', machine: name, ...(words !== null && { words }), since, returns };

/** Why there is no folder; null when there is one. */
export function sessionStanding(facts: SessionStandingFacts, words: StandingWords): StandingState | null {
  const { session, record, mark } = facts;
  if (session === null) return { kind: 'nothing', title: words.open };
  if (record !== null) return workingFolder(record).path === '' ? { kind: 'nothing', title: SESSION_STANDING.noFolder, detail: words.none } : null;
  if (!mark.local && mark.offline) return awayFrom(mark, SESSION_STANDING.returns(words.subject));
  switch (facts.terminal) {
    case 'away':
      return awayFrom(mark, SESSION_STANDING.returns(words.subject));
    case 'too-old':
      return { kind: 'not-offered', title: SESSION_STANDING.tooOld(words.subject, mark.name), why: SUMMARY_COPY.noRecord['too-old'](mark.name) };
    case 'no-access':
      return { kind: 'not-offered', title: SESSION_STANDING.noAccess(words.subject, mark.name), why: SESSION_STANDING.noAccessWhy };
    case 'not-known':
      return { kind: 'nothing', title: SESSION_STANDING.notKnown(mark.name), detail: SESSION_STANDING.notKnownWhy };
    case 'failed':
      return { kind: 'failed', title: SESSION_STANDING.failed(mark.name), reason: SESSION_STANDING.notKnownWhy, retry: null };
  }
  if (facts.unstarted) return { kind: 'nothing', title: SESSION_STANDING.notStarted, detail: SESSION_STANDING.notStartedDetail };
  return { kind: 'reading', what: SESSION_STANDING.reading };
}

/** The same, followed in a render, for the session a tab or a card shows. */
export function useSessionStanding(session: AppSessionId | null, record: SessionRecord | null, words: StandingWords): StandingState | null {
  const place = usePlace(session);
  const mark = useMachineMark(session !== null && isAddress(session) ? session : addressOf(ipc.localMachine, 'none')); // no session, or a bare id of this Mac's: this Mac's mark
  const terminal = useRecordOwed(session);
  const unstarted = useSessions((s) => session !== null && s.unstarted.has(session));
  // RW9 F1: a chat set to another machine has no session for the tool to ask yet. Files and the Git tools work in the folder opened there (./folder-checkout.ts)
  if (place.at !== 'session') return { kind: 'not-offered', title: BEFORE_CHAT.tool(words.subject, place.name), why: BEFORE_CHAT.toolDetail };
  return sessionStanding({ session, record, mark, terminal, unstarted }, words);
}
