// Find past what is loaded (RW10 P7): the machine is asked for the next match, one small ask after another, and the match
// is gone to by its place; nothing between is loaded. A match the present draws is gone to there, any other as the tab's
// far window, and one whose words the rows don't show (a thought's, a word cut by a shortened line) is passed over in the
// same press. Nothing runs on the machine between two asks: a search ends by not asking on.
import type { HistorySearch } from '@shared/graph/history-place';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { HistoryFindInput } from '@shared/ipc/schema/history';
import { machineFor } from '../../ipc/machine';
import { useTranscriptStore, type TranscriptEntry } from '../../stores/transcript';
import { drawnTurns } from '../model/derive';
import { shownAt, turnDrawing, type Sought } from '../view/find/shown';
import { arriveByFind, type DrawnMatch, type FindDirection, type FoundBeyond } from '../view/find-beyond';
import { historyHost, type FindHeard, type HistoryHeard } from './ask';
import { conversationIn, nameOfMachine, stopGoing } from './go';
import { discard, farOf, leaveFar, openFar, openFarAgent, type Landing } from './store';
import { messageOf } from './stretch';
import { FarWindow } from './window';

const READING_MS = 150;
const STALE_TIMES = 3; // a transcript that is read otherwise each time it is asked is not being searched
type HistoryFindFrom = HistoryFindInput['from'];
type Match = NonNullable<HistorySearch['match']>;
type Around = { message: MessageUuid; block?: number };

// The machine answers one ask of a conversation at a time; the next waits for the one before it, whoever's it was
const underWay = new Map<string, Promise<unknown>>();
async function inTurn<T>(key: string, ask: () => Promise<T>): Promise<T> {
  while (underWay.has(key)) await underWay.get(key);
  const mine = ask();
  const over = mine.catch(() => {}).then(() => void (underWay.get(key) === over && underWay.delete(key)));
  underWay.set(key, over);
  return mine;
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The first message the present draws: what comes before it isn't loaded, or not whole. */
function firstDrawn({ state }: TranscriptEntry): Around | null {
  for (const turn of drawnTurns(state)) {
    if (state.hidden?.turns.includes(turn) === true) continue;
    const message = state.turns.get(turn)?.events.map(messageOf).find((each) => each !== null);
    if (message !== undefined && message !== null) return { message };
  }
  return null;
}

/** `source`: the far window it is searched on from; null for the tab's present. */
export async function findOnward(tab: string, source: FarWindow | null, words: string, direction: FindDirection, told: (share: number) => void, ended: AbortSignal): Promise<FoundBeyond> {
  const session = tab as AppSessionId; // what is read of it, only a session's tab has
  const machine = source?.machine ?? machineFor(session);
  const conversation: SessionId | null = source?.held.conversation ?? conversationIn(session);
  if (conversation === null || historyHost().finds(machine) === false) return 'unserved';
  const agent = source?.agentId;
  const key = source?.key ?? tab;
  const entryOf = (of: string) => useTranscriptStore.getState().entries[of];
  const inFront = () => {
    const { open, agent: over } = farOf(tab);
    return (over ?? open)?.window === source || (source === null && open === null);
  };
  const stopped = () => ended.aborted || !inFront();

  const find = async (from: HistoryFindFrom, towards = direction): Promise<FindHeard | null> => {
    const ask: HistoryFindInput = { of: { conversation }, ...(agent !== undefined && { agent }), words, direction: towards, from };
    for (;;) {
      const heard = await inTurn(`${machine} ${conversation}`, async () => (stopped() ? null : historyHost().find(machine, ask)));
      if (heard === null || stopped()) return null;
      if (heard.is !== 'reading') return heard;
      await pause(READING_MS);
    }
  };
  const windowAt = async (match: Match, branch: string): Promise<HistoryHeard | null> => {
    let from: Parameters<ReturnType<typeof historyHost>['ask']>[1]['from'] = { on: match.edge, branch };
    for (;;) {
      if (stopped()) return null;
      const heard = await historyHost().ask(machine, { of: { conversation }, ...(agent !== undefined && { agent }), from });
      if (stopped()) return null;
      if (heard.is === 'stale' && 'on' in from) from = { around: { message: match.message, ...(match.block !== undefined && { block: match.block }), words } };
      else if (heard.is === 'reading') await pause(READING_MS);
      else return heard;
    }
  };

  /** To the match, in what shows its words; `passed`: nothing does. */
  const goTo = async (match: Match, branch: string): Promise<'there' | 'passed' | 'stopped' | 'away'> => {
    const here = entryOf(key);
    const piece = source?.held.events.some((event) => messageOf(event) === match.message && source.held.pieces.has(event.id)) ?? false;
    if (here !== undefined && !piece && turnDrawing(here, match.message) !== null) return 'passed'; // held already, and counted there where it shows
    const arrive = (of: string, at: DrawnMatch, open: () => void): 'there' => {
      const keyboard = document.activeElement?.closest('[data-transcript-find]') != null;
      stopGoing(tab);
      open();
      arriveByFind(of, { words, at, keyboard });
      return 'there';
    };
    const sought: Sought = match;
    const fromAfter = direction === 'earlier';
    const present = entryOf(tab);
    if (source !== null && agent === undefined && present?.phase === 'live' && useTranscriptStore.getState().attached(tab) && conversationIn(session) === conversation && machineFor(session) === machine && turnDrawing(present, match.message) !== null) {
      const at = shownAt(tab, present, sought, words, fromAfter);
      return at === null ? 'passed' : arrive(tab, at, () => leaveFar(tab));
    }
    const heard = await windowAt(match, branch);
    if (heard === null) return 'stopped';
    if (heard.is === 'away') return 'away';
    if (heard.is !== 'window') return 'passed';
    const window = new FarWindow(machine, heard, { ...(agent !== undefined && { agent }) });
    await useTranscriptStore.getState().attach(window.key, window); // held until the window is let go
    const at = stopped() ? null : shownAt(window.key, entryOf(window.key)!, sought, words, fromAfter, window.held.pieces);
    if (at === null) {
      discard(window);
      return stopped() ? 'stopped' : 'passed';
    }
    const landing: Landing = { message: match.message, found: { target: at.target, turnId: at.turnId } };
    return arrive(window.key, at, () => (agent === undefined ? openFar(tab, window, landing) : openFarAgent(tab, window, farOf(tab).agent?.title ?? null, landing)));
  };

  // Where it goes on from: the window's own edge, or the first message the present draws
  let last: Around | null;
  let from: HistoryFindFrom | null = null;
  if (source === null) {
    const entry = entryOf(tab);
    last = entry === undefined ? null : firstDrawn(entry);
  } else {
    const { held } = source;
    const edge = direction === 'earlier' ? held.before : held.after;
    if (edge === null) return 'none';
    from = { branch: held.branch, edge };
    const messages = held.events.map(messageOf).filter((message) => message !== null);
    const message = direction === 'earlier' ? messages[0] : messages.at(-1);
    last = message === undefined ? null : { message };
  }
  for (let stale = 0; ; ) {
    if (from === null) {
      const mark = await find({ end: true }, 'later'); // past the end there is nothing to search: it says how the branch is marked now
      if (mark === null) return 'stopped';
      if (mark.is === 'away') return { away: nameOfMachine(machine) };
      if (mark.is !== 'searched') return 'unserved';
      from = last === null ? { end: true } : { branch: mark.branch, place: last };
    }
    const heard = await find(from);
    if (heard === null) return 'stopped';
    if (heard.is === 'away') return { away: nameOfMachine(machine) };
    if (heard.is === 'stale') {
      if ((stale += 1) > STALE_TIMES) return 'unserved';
      from = null;
      continue;
    }
    if (heard.is === 'gone' && heard.why !== 'cleaned' && source === null && last !== null) {
      last = null; // the message it was to go on from was taken back: from the end, past what is held
      from = { end: true };
      continue;
    }
    if (heard.is !== 'searched') return 'unserved';
    told(heard.share);
    if (heard.match !== null) {
      const { message, block } = heard.match;
      last = { message, ...(block !== undefined && { block }) };
      const went = await goTo(heard.match, heard.branch);
      if (went === 'away') return { away: nameOfMachine(machine) };
      if (went !== 'passed') return went;
    }
    if (heard.done) return 'none';
    from = { branch: heard.branch, edge: heard.next };
  }
}
