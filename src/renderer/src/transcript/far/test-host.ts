// A host of synthetic conversations, as `history.window` and `history.find` answer for them, for the far window's tests and the harness: one
// ordered list of messages per conversation, cut into answers of `turns` turns, with a branch mark that a rewind or a
// restart changes and edges good for that mark alone.
import type { SessionEvent } from '@shared/graph/events';
import { pieceText, withPieceText, type HistoryAnswer, type HistoryFindAnswer, type HistoryEdge, type HistoryFrom, type HistoryPiece } from '@shared/graph/history-place';
import type { AgentId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { HistoryFindInput } from '@shared/ipc/schema/history';
import type { FindHeard, HistoryAsk, HistoryHeard, HistoryHost } from './ask';

export interface Kept {
  events: SessionEvent[];
  branch: number;
  appSessionId: string | null;
  ended: { at: string | null; title: string | null } | null;
  gone: Map<string, Extract<HistoryAnswer, { is: 'gone' }>['why']>;
  agents: Map<string, SessionEvent[]>;
}

export class TestHost implements HistoryHost {
  readonly conversations = new Map<string, Kept>();
  readonly asked: { machine: string; ask: HistoryAsk }[] = [];
  /** Answers given before the list's own are, in order. */
  readonly first: (HistoryHeard | (() => HistoryHeard | Promise<HistoryHeard>))[] = [];
  readonly searches: { machine: string; ask: HistoryFindInput }[] = [];
  readonly firstFinds: (FindHeard | (() => FindHeard | Promise<FindHeard>))[] = [];
  served: boolean | null = true;
  servedEnded: boolean | null = true;
  found: boolean | null = true;
  /** Events one ask searches. */
  findStep = Infinity;
  findDelayMs = 0;
  /** Asks to find that were under way at one time, at most. */
  atOnce = 0;
  private underWay = 0;
  up = true;
  /** Characters of one text past which it comes in parts. */
  textBound = Infinity;
  delayMs = 0;
  private readonly waiting = new Set<() => void>();

  constructor(public turns = 2) {}

  keep(conversation: string, events: SessionEvent[], appSessionId: string | null = null): Kept {
    const kept: Kept = { events: events.map((event) => ({ ...event, sessionId: conversation as SessionId, seq: null })), branch: 1, appSessionId, ended: null, gone: new Map(), agents: new Map() };
    this.conversations.set(conversation, kept);
    return kept;
  }

  append(conversation: string, events: SessionEvent[]): void {
    this.conversations.get(conversation)!.events.push(...events.map((event) => ({ ...event, sessionId: conversation as SessionId, seq: null })));
  }

  /** Takes a message and all after it off the branch. */
  rewind(conversation: string, message: string): void {
    const kept = this.conversations.get(conversation)!;
    const at = kept.events.findIndex((event) => event.kind === 'turn.started' && event.userMessageUuid === message);
    for (const event of kept.events.splice(at)) if ('messageUuid' in event && event.messageUuid !== null) kept.gone.set(event.messageUuid, 'rewound');
    kept.branch += 1;
  }

  restart(): void {
    for (const kept of this.conversations.values()) kept.branch += 100;
  }

  cut(): void {
    this.up = false;
  }
  mend(): void {
    this.up = true;
    for (const then of [...this.waiting]) then();
  }

  serves = (): boolean | null => this.served;
  servesEnded = (): boolean | null => this.servedEnded;
  finds = (): boolean | null => this.found;
  back = (_machine: string, then: () => void): (() => void) => {
    this.waiting.add(then);
    return () => void this.waiting.delete(then);
  };

  ask = async (machine: string, ask: HistoryAsk): Promise<HistoryHeard> => {
    this.asked.push({ machine, ask });
    if (this.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (!this.up) return { is: 'away' };
    const given = this.first.shift();
    if (given !== undefined) return typeof given === 'function' ? given() : given;
    const found = 'conversation' in ask.of ? ([ask.of.conversation, this.conversations.get(ask.of.conversation)] as const) : [...this.conversations].find(([, kept]) => kept.appSessionId === (ask.of as { appSessionId: string }).appSessionId);
    if (found?.[1] === undefined) return { is: 'unavailable' };
    const answer = this.answer(found[0], found[1], ask.from, ask.agent ?? null);
    return answer.is === 'gone' && answer.why === 'absent' && 'appSessionId' in ask.of ? { is: 'gone', why: 'not-here' } : answer;
  };

  find = async (machine: string, ask: HistoryFindInput): Promise<FindHeard> => {
    this.searches.push({ machine, ask });
    this.atOnce = Math.max(this.atOnce, (this.underWay += 1));
    await new Promise((resolve) => (this.findDelayMs > 0 ? setTimeout(resolve, this.findDelayMs) : resolve(null)));
    this.underWay -= 1;
    if (!this.up) return { is: 'away' };
    const given = this.firstFinds.shift();
    if (given !== undefined) return typeof given === 'function' ? given() : given;
    const conversation = 'conversation' in ask.of ? ask.of.conversation : null;
    const kept = conversation === null ? undefined : this.conversations.get(conversation);
    return kept === undefined ? { is: 'unavailable' } : this.search(conversation!, kept, ask);
  };

  /** The next of the words, each occurrence once; those of a thought too, which a window draws and Find doesn't search. */
  private search(conversation: SessionId, kept: Kept, { agent, words, direction, from }: HistoryFindInput): HistoryFindAnswer {
    const list = agent === undefined ? kept.events : kept.agents.get(agent);
    if (list === undefined) return { is: 'unavailable' };
    const branch = `b${kept.branch}`;
    if (!('end' in from) && from.branch !== branch) return { is: 'stale' };
    const earlier = direction === 'earlier';
    let [at, offset] = [list.length, 0]; // the gap before an event, or inside one
    if ('edge' in from) {
      const [where, characters = '0'] = String(from.edge).split('/');
      [at, offset] = [where === 'end' ? list.length : Number(where), Number(characters)];
    } else if ('place' in from) {
      const { message, block } = from.place;
      const its = (event: SessionEvent) => 'messageUuid' in event && event.messageUuid === message;
      const named = (event: SessionEvent) => its(event) && event.kind === 'assistant.block.complete' && event.blockIndex === block;
      const of = list.some(named) ? named : its;
      at = earlier ? list.findIndex(of) : list.findLastIndex(of) + 1;
      if (at < 0 || !list.some(of)) return { is: 'gone', why: kept.gone.get(from.place.message) ?? 'absent' };
    }
    const answer = (match: Extract<HistoryFindAnswer, { is: 'searched' }>['match']): HistoryFindAnswer => {
      const done = offset === 0 && at === (earlier ? 0 : list.length);
      return { is: 'searched', conversation, branch, match, next: edgeAt(offset === 0 ? at : `${at}/${offset}`), done, share: (earlier ? list.length - at : at) / list.length };
    };
    for (let looked = 0; looked < this.findStep; looked += 1) {
      const i = earlier && offset === 0 ? at - 1 : at;
      const event = list[i];
      if (event === undefined) break;
      const text = (event.kind === 'user.message' || event.kind === 'assistant.block.complete' ? pieceText(event) : null)?.toLowerCase() ?? '';
      const start = earlier ? (offset === 0 ? text.lastIndexOf(words.toLowerCase()) : offset < words.length ? -1 : text.lastIndexOf(words.toLowerCase(), offset - words.length)) : text.indexOf(words.toLowerCase(), offset);
      if (start < 0) {
        [at, offset] = [earlier ? i : i + 1, 0];
        continue;
      }
      const end = start + words.length;
      [at, offset] = earlier ? [i, start] : end === text.length ? [i + 1, 0] : [i, end];
      return answer({ conversation, message: (event as { messageUuid: MessageUuid }).messageUuid, words, ...(event.kind === 'assistant.block.complete' && { block: event.blockIndex }), start, end, source: { from: start, to: end }, edge: edgeAt(text.length > this.textBound ? `${i}/${start}` : i) });
    }
    return answer(null);
  }

  private answer(conversation: string, kept: Kept, from: HistoryFrom, agent: AgentId | null): HistoryAnswer {
    const list = agent === null ? kept.events : kept.agents.get(agent);
    if (list === undefined) return { is: 'unavailable' };
    const branch = `b${kept.branch}`;
    const starts = list.flatMap((event, i) => (event.kind === 'turn.started' ? [i] : []));
    if (starts[0] !== 0) starts.unshift(0);
    const turnAt = (i: number) => starts.findLastIndex((start) => start <= i);
    let begin: number; // turns
    let end: number;
    let part: { index: number; from: number; side: 'before' | 'after' } | null = null;
    if ('end' in from) [begin, end] = [Math.max(0, starts.length - this.turns), starts.length];
    else if ('around' in from) {
      const { message, block, words } = from.around;
      const its = list.flatMap((event, i) => ('messageUuid' in event && event.messageUuid === message ? [i] : []));
      const at = its.find((i) => { const event = list[i]!; return event.kind === 'assistant.block.complete' && event.blockIndex === block; }) ?? its[0] ?? -1;
      if (at < 0) return { is: 'gone', why: kept.gone.get(from.around.message) ?? 'absent' };
      begin = Math.max(0, turnAt(at) - Math.floor(this.turns / 2));
      end = Math.min(starts.length, begin + this.turns);
      const long = pieceText(list[at]!)?.length ?? 0;
      // a third of what comes stands before the words, as the machine's own answer has it
      if (long > this.textBound) part = { index: at, from: Math.max(0, (words === undefined ? 0 : pieceText(list[at]!)!.indexOf(words)) - Math.floor(this.textBound / 3)), side: 'after' };
    } else {
      if (from.branch !== branch) return { is: 'stale' };
      const side = 'before' in from ? 'before' : 'after'; // around an edge: from it on
      const edge = String('before' in from ? from.before : 'after' in from ? from.after : from.on);
      const [where, characters] = edge.split('/');
      const at = where === 'end' ? list.length : Number(where);
      if (characters !== undefined) part = { index: at, from: Number(characters), side };
      const turn = at >= list.length ? starts.length : turnAt(at);
      [begin, end] = side === 'before' ? [Math.max(0, turn - this.turns), turn] : [turn, Math.min(starts.length, turn + this.turns)];
    }
    const session: Extract<HistoryAnswer, { is: 'window' }>['session'] = kept.ended ? { is: 'ended', ...kept.ended } : { is: 'there', appSessionId: kept.appSessionId as never };
    const base = { is: 'window' as const, conversation: conversation as SessionId, branch, session };
    if (part !== null) {
      const whole = list[part.index]!;
      const text = pieceText(whole)!;
      const [a, b] = part.side === 'after' ? [part.from, Math.min(text.length, part.from + this.textBound)] : [Math.max(0, part.from - this.textBound), part.from];
      const piece: HistoryPiece = { event: whole.id, from: a, to: b, of: text.length };
      const turn = turnAt(part.index);
      const head = a === 0 && part.index > 0 ? list.slice(starts[turn], part.index) : [];
      const last = b === text.length;
      return { ...base, events: [...head, withPieceText(whole, text.slice(a, b))], pieces: [piece], before: a > 0 ? edgeAt(`${part.index}/${a}`) : starts[turn] === 0 ? null : edgeAt(starts[turn]!), after: last ? edgeAt(part.index + 1) : edgeAt(`${part.index}/${b}`), end: last && part.index === list.length - 1 };
    }
    const [first, last] = [starts[begin] ?? list.length, starts[end] ?? list.length];
    return { ...base, events: list.slice(first, last), before: first === 0 ? null : edgeAt(first), after: edgeAt(last), end: last >= list.length };
  }
}

const edgeAt = (at: number | string): HistoryEdge => String(at) as HistoryEdge;

/** The messages of events, each once, in order. */
export const messagesOf = (events: readonly SessionEvent[]): MessageUuid[] => [...new Set(events.flatMap((event) => ('messageUuid' in event && event.messageUuid !== null ? [event.messageUuid] : [])))];
export const idsOf = (events: readonly SessionEvent[]): EventId[] => events.map((event) => event.id);
