// Find past what is loaded (RW10 P7): the machine is asked for the next match, one small ask after another, and the match
// is gone to by its place; nothing between is loaded. A match the present draws is gone to there, any other as the tab's
// far window, and one whose words the rows don't show (a thought's, a word cut by a shortened line) is passed over in the
// same press. Nothing runs on the machine between two asks: a search ends by not asking on.
import type { SessionEvent } from '@shared/graph/events';
import { pieceText, type HistoryPiece, type HistorySearch } from '@shared/graph/history-place';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { HistoryFindInput } from '@shared/ipc/schema/history';
import { machineFor } from '../../ipc/machine';
import { useTranscriptStore, type TranscriptEntry } from '../../stores/transcript';
import { drawnTurns } from '../model/derive';
import { messageOf } from '../model/said';
import { holds, shownAt } from '../view/find/shown';
import { arriveByFind, type DrawnMatch, type FindDirection, type FoundBeyond } from '../view/find-beyond';
import { historyHost, type FindHeard, type HistoryAsk, type HistoryHeard } from './ask';
import { conversationIn, nameOfMachine, stopGoing } from './go';
import { discard, farOf, leaveFar, openFar, openFarAgent, type Landing } from './store';
import { FarWindow } from './window';

const READING_MS = 150;
const STALE_TIMES = 3; // a transcript that is read otherwise each time it is asked is not being searched
type HistoryFindFrom = HistoryFindInput['from'];
type Match = NonNullable<HistorySearch['match']>;
type HistoryFrom = HistoryAsk['from'];
type Around = { message: MessageUuid; block?: number };
/** Where a stretch ends: beside a block of a message, or `inside` its text, at that character. */
interface End { at: Around; inside: { event: SessionEvent; piece: HistoryPiece } | null }
const SNIPPET = 160; // characters of a long text by which the place it is cut at is found again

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

/** The message at an end of the events, with its block where the end is one's: the rest of a reply can be past it. */
function messageAtEnd(events: readonly SessionEvent[], direction: FindDirection): Around | null {
  const first = direction === 'earlier';
  const message = first ? events.map(messageOf).find((each) => each !== null) : events.map(messageOf).findLast((each) => each !== null);
  if (message === undefined || message === null) return null;
  const blocks = events.flatMap((event) => (event.kind === 'assistant.block.complete' && event.messageUuid === message ? [event.blockIndex] : []));
  const block = first ? blocks[0] : blocks.at(-1);
  return { message, ...(block !== undefined && { block }) };
}

function endOf({ held }: FarWindow, direction: FindDirection): End | null {
  const at = messageAtEnd(held.events, direction);
  const event = direction === 'earlier' ? held.events[0] : held.events.at(-1);
  const piece = event === undefined ? undefined : held.pieces.get(event.id);
  const cut = piece !== undefined && (direction === 'earlier' ? piece.from > 0 : piece.to < piece.of);
  return at === null ? null : { at, inside: cut ? { event: event!, piece } : null };
}

/** The first message the present draws: what comes before it isn't loaded, or not whole. */
function firstDrawn({ state }: TranscriptEntry): Around | null {
  for (const turn of drawnTurns(state)) {
    if (state.hidden?.turns.includes(turn) === true) continue;
    const at = messageAtEnd(state.turns.get(turn)?.events ?? [], 'earlier');
    if (at !== null) return at;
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
  /** A stretch of the conversation, once it is read. */
  const windowOf = async (from: HistoryFrom): Promise<HistoryHeard | null> => {
    for (;;) {
      if (stopped()) return null;
      const heard = await historyHost().ask(machine, { of: { conversation }, ...(agent !== undefined && { agent }), from });
      if (stopped()) return null;
      if (heard.is !== 'reading') return heard;
      await pause(READING_MS);
    }
  };

  /** To the match, in what shows its words; `passed`: nothing does. */
  const goTo = async (match: Match, branch: string): Promise<'there' | 'passed' | 'stopped' | 'away' | 'stale'> => {
    const here = entryOf(key);
    if (here !== undefined && holds(here, match, source?.held.pieces)) return 'passed'; // counted there where it shows
    const arrive = (of: string, at: DrawnMatch, open: () => void): 'there' => {
      const keyboard = document.activeElement?.closest('[data-transcript-find]') != null;
      stopGoing(tab);
      open();
      arriveByFind(of, { words, at, keyboard });
      return 'there';
    };
    const fromAfter = direction === 'earlier';
    const present = entryOf(tab);
    if (source !== null && agent === undefined && source.state.getState().session.is !== 'ended' && present?.phase === 'live' && useTranscriptStore.getState().attached(tab) && conversationIn(session) === conversation && machineFor(session) === machine && holds(present, match)) {
      const at = shownAt(tab, present, match, words, fromAfter);
      return at === null ? 'passed' : arrive(tab, at, () => leaveFar(tab));
    }
    const heard = await windowOf({ on: match.edge, branch });
    if (heard === null) return 'stopped';
    if (heard.is === 'away') return 'away';
    if (heard.is === 'stale') return 'stale'; // it is come to again, where it is now
    if (heard.is !== 'window') return 'passed';
    const window = new FarWindow(machine, heard, { ...(agent !== undefined && { agent }) });
    await useTranscriptStore.getState().attach(window.key, window); // held until the window is let go
    const at = stopped() ? null : shownAt(window.key, entryOf(window.key)!, match, words, fromAfter, window.held.pieces);
    if (at === null) {
      discard(window);
      return stopped() ? 'stopped' : 'passed';
    }
    const landing: Landing = { message: match.message, found: { target: at.target, turnId: at.turnId } };
    return arrive(window.key, at, () => (agent === undefined ? openFar(tab, window, landing) : openFarAgent(tab, window, farOf(tab).agent?.title ?? null, landing)));
  };

  /**
   * An end inside a long text, as the machine reads the conversation now: a place names no character, so a stretch that
   * holds that one is asked for by the words there, and searched on from its far side; `held` tells the matches between.
   */
  const inText = async ({ at, inside }: End): Promise<{ from: HistoryFindFrom; held: (match: Match) => boolean } | HistoryHeard | null> => {
    const { event, piece } = inside!;
    const text = pieceText(event) ?? '';
    const earlier = direction === 'earlier';
    const end = earlier ? piece.from : piece.to;
    let heard = await windowOf({ around: { ...at, words: earlier ? text.slice(0, SNIPPET) : text.slice(-SNIPPET) } });
    for (;;) {
      if (heard?.is !== 'window') return heard;
      const { events, pieces = [], before, after, branch } = heard;
      const now = pieces.find(({ event: id, of }) => of === piece.of && events.some((each) => each.id === id && messageOf(each) === at.message));
      if (now === undefined) return { is: 'unread' }; // it is another text now, or comes whole
      const on: HistoryFrom | null = now.to < end && after !== null ? { after, branch } : now.from > end && before !== null ? { before, branch } : null;
      if (on === null) {
        const edge = earlier ? after : (before ?? after);
        return edge === null ? { is: 'unread' } : { from: { branch, edge }, held: ({ message, block, start, end: to }) => message === at.message && block === at.block && (earlier ? start >= end : to <= end) }; // one across the cut is on neither side of it
      }
      heard = await windowOf(on);
    }
  };

  // Where it goes on from: the window's own edge, or the first message the present draws. As the machine reads the
  // conversation otherwise, it is found again from what is held, and what was passed over since is passed over again
  const start: End | null = source === null ? null : endOf(source, direction);
  let first: Around | null = null;
  let from: HistoryFindFrom | null = null;
  let held: (match: Match) => boolean = () => false;
  if (source === null) {
    const entry = entryOf(tab);
    first = entry === undefined ? null : firstDrawn(entry);
  } else {
    const edge = direction === 'earlier' ? source.held.before : source.held.after;
    if (edge === null) return 'none';
    from = { branch: source.held.branch, edge };
    first = start?.at ?? null;
  }
  for (let stale = 0; ; ) {
    if (from === null && start?.inside != null) {
      const there = await inText(start);
      if (there === null) return 'stopped';
      if ('from' in there) ({ from, held } = there);
      else if (there.is === 'away') return { away: nameOfMachine(machine) };
      else if (there.is === 'stale') {
        if ((stale += 1) > STALE_TIMES) return 'unserved';
        continue;
      }
    }
    if (from === null) {
      const mark = await find({ end: true }, 'later'); // past the end there is nothing to search: it says how the branch is marked now
      if (mark === null) return 'stopped';
      if (mark.is === 'away') return { away: nameOfMachine(machine) };
      if (mark.is !== 'searched') return 'unserved';
      from = first === null ? { end: true } : { branch: mark.branch, place: first };
    }
    const heard = await find(from);
    if (heard === null) return 'stopped';
    if (heard.is === 'away') return { away: nameOfMachine(machine) };
    if (heard.is === 'gone' && heard.why !== 'cleaned' && source === null && first !== null) {
      first = null; // the message it was to go on from was taken back: from the end, past what is held
      from = { end: true };
      continue;
    }
    if (heard.is !== 'searched' && heard.is !== 'stale') return 'unserved';
    let went: Awaited<ReturnType<typeof goTo>> = heard.is === 'stale' ? 'stale' : 'passed';
    if (heard.is === 'searched') {
      told(heard.share);
      if (heard.match !== null && !held(heard.match)) went = await goTo(heard.match, heard.branch);
    }
    if (went === 'stale') {
      if ((stale += 1) > STALE_TIMES) return 'unserved';
      from = null;
      continue;
    }
    if (went === 'away') return { away: nameOfMachine(machine) };
    if (went !== 'passed') return went;
    if (heard.is !== 'searched') continue;
    if (heard.done) return 'none';
    from = { branch: heard.branch, edge: heard.next };
  }
}
