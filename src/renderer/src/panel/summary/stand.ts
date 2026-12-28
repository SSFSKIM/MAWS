// How a session stands, for the Now card and the line over a tab (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md,
// Binding 3): one answer over the four kinds of session, from what each says of itself. Whether it runs is read from the
// one source that knows it, in this order: the bridge that drives a terminal's session (its port's `turn`); the digest of
// a session MAWS runs here; the engine's own record of a process no bridge drives (`held`); the listing of a session of
// another machine. How a turn ended, and its words, are its transcript's (`last-turn.ts`). Pure: the hook gathers.
//
// A turn that is over is not the end while agents or commands it left still run, whoever holds the session: the engine
// says so of a session MAWS runs, and the session's own tasks, which the cards count, say it of every kind (`work`).
//
// Nothing is guessed. A process that says nothing is `unknown`, not at rest; a turn the transcript left open in a session
// that rests is `rest`, neither finished nor stopped; a machine that is away has no state of now at all.
import type { SessionDigest } from '@shared/ipc/schema';
import type { HeldState } from '@shared/triage/facts';
import { isBoardItem } from '@shared/attention/board-item';
import { waitsOnAnswer } from '@shared/attention/kinds';
import { isSheetItem } from '@shared/attention/sheet-item';
import type { AttentionItem } from '@shared/graph/attention';
import type { LastTurn } from './last-turn';

export type StandKind = 'away' | 'waiting' | 'starting' | 'working' | 'background' | 'finished' | 'stopped' | 'failed' | 'rest' | 'unstarted' | 'unknown';

export interface StandFacts {
  offline: boolean; // the session's machine
  turn: { running: boolean; unknown?: true } | null; // the port of a session a bridge drives
  digest: Pick<SessionDigest, 'phase' | 'activity' | 'turnStartedAt' | 'lastTurnEndedAt' | 'background'> | null;
  held: HeldState | null; // a terminal's or a background job's process, by the engine's files
  listed: string | null; // the listing's word, where the listing decides (`listedStateOf`, or a row with no record)
  asks: string | null; // since when the oldest request that holds its turn has waited (`askedSince`)
  work: boolean; // an agent or a command of its own is seen to run, as the cards under it count them
  compacting: boolean;
  read: boolean; // its transcript is read
  last: LastTurn | null;
  kept?: string | null; // RW5: what the tab says while its transcript is what was kept of the session (`RemoteStanding.kept`)
}

export interface Stand {
  kind: StandKind;
  headline: string;
  since: string | null; // since when it does that: the turn's start, the request, the end
  ended: { at: string; tookMs: number | null } | null; // a turn that is over, and how long it took
}

export const STAND_COPY = {
  waiting: 'Waiting for you',
  starting: 'Starting',
  working: 'Working',
  compacting: 'Compacting the conversation',
  background: 'Working in the background',
  finished: 'Finished',
  stopped: 'Stopped',
  failed: 'Failed',
  rest: 'Not running now',
  unstarted: 'Nothing run yet',
  unknown: 'Open in a terminal',
  away: (machine: string) => `${machine} is offline`,
} as const;

type Running = 'waiting' | 'starting' | 'working' | 'background' | 'rest' | 'unknown';

/** Since when a request has held the turn. A question it asked and went on working beside holds none, nor does a task on the board or a question on the sheet. */
export const askedSince = (items: readonly AttentionItem[]): string | null =>
  items.filter((item) => waitsOnAnswer(item) && item.kind !== 'async_input' && !isBoardItem(item.id) && !isSheetItem(item.id)).map((item) => item.createdAt).sort()[0] ?? null;

/** Whether it runs: its turn, else the work the turn left. Of a process that is gone, no work is left. */
export function runningOf(facts: StandFacts): Running {
  const turn = turnOf(facts);
  const gone = facts.digest?.phase === 'exited' || facts.digest?.phase === 'failed';
  return turn === 'rest' && facts.work && !(gone && facts.turn === null) ? 'background' : turn;
}

// Whether a turn runs, by the one source that knows; the failed phase is the digest's own word of an end
function turnOf({ turn, digest, held, listed, asks }: StandFacts): Running {
  if (turn !== null) return turn.unknown ? 'unknown' : turn.running ? (asks !== null ? 'waiting' : 'working') : digest?.background !== undefined || held?.state === 'shell' || listed === 'shell' ? 'background' : 'rest';
  switch (digest?.phase) {
    case 'waiting':
      return 'waiting';
    case 'working':
      return 'working';
    case 'starting':
      return 'starting';
    case 'idle':
      return digest.background !== undefined ? 'background' : 'rest';
    case 'exited':
    case 'failed':
      return 'rest';
  }
  if (held !== null) return HELD[held.state];
  if (listed !== null) return LISTED[listed] ?? (listed === '' ? 'unknown' : 'rest');
  return digest?.phase === 'foreign' ? 'unknown' : 'rest';
}
const HELD: Record<HeldState['state'], Running> = { busy: 'working', shell: 'background', idle: 'rest', waiting: 'waiting', blocked: 'waiting', unknown: 'unknown' };
const LISTED: Readonly<Record<string, Running>> = { busy: 'working', waiting: 'waiting', shell: 'background', unknown: 'unknown' };

export function standOf(facts: StandFacts, machine: string): Stand {
  const { digest, held, last } = facts;
  if (facts.offline) return { kind: 'away', headline: STAND_COPY.away(machine), since: null, ended: null };
  const running = runningOf(facts);
  const wasOpen = last?.state === 'working';
  const openTurn = wasOpen && facts.kept == null ? last : null; // RW5: what runs now may be another
  const startedAt = openTurn?.startedAt ?? digest?.turnStartedAt ?? (held?.state === 'busy' ? held.since : null);
  switch (running) {
    case 'waiting':
      return { kind: 'waiting', headline: STAND_COPY.waiting, since: facts.asks ?? (held?.state === 'waiting' || held?.state === 'blocked' ? held.since : null), ended: null }; // never the turn's: beside these words it would read as the wait
    case 'starting':
      return { kind: 'starting', headline: STAND_COPY.starting, since: null, ended: null };
    case 'working':
      return { kind: 'working', headline: facts.compacting ? STAND_COPY.compacting : (openTurn?.activity ?? digest?.activity ?? STAND_COPY.working), since: startedAt, ended: null };
    case 'background':
      return { kind: 'background', headline: STAND_COPY.background, since: null, ended: endOf(last) };
    case 'unknown':
      return { kind: 'unknown', headline: STAND_COPY.unknown, since: null, ended: endOf(last) };
    case 'rest':
      break;
  }
  if (facts.read && last === null) return { kind: digest?.phase === 'failed' ? 'failed' : 'unstarted', headline: digest?.phase === 'failed' ? STAND_COPY.failed : STAND_COPY.unstarted, since: null, ended: null };
  // RW5: a turn that ran when the session was last seen: whether it still does comes with what the machine sends now
  if (facts.kept != null && wasOpen) return { kind: 'rest', headline: facts.kept, since: null, ended: null };
  const kind: StandKind = digest?.phase === 'failed' || last?.state === 'failed' ? 'failed' : last?.state === 'completed' ? 'finished' : last?.state === 'stopped' ? 'stopped' : 'rest';
  return { kind, headline: STAND_COPY[kind as 'failed' | 'finished' | 'stopped' | 'rest'], since: null, ended: endOf(last) };
}

function endOf(last: LastTurn | null): Stand['ended'] {
  if (last === null || last.endedAt === null || last.state === 'working') return null;
  const took = Date.parse(last.endedAt) - Date.parse(last.startedAt);
  return { at: last.endedAt, tookMs: Number.isFinite(took) && took >= 0 ? took : null };
}

/** The states in which something runs, so its time moves. */
export const standRuns = (kind: StandKind): boolean => kind === 'working' || kind === 'starting' || kind === 'waiting';
