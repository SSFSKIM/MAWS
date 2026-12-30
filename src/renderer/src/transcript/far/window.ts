// A far window (RW10 X9; docs/doperpowers/specs/2026-12-30-rw10-g4-long-conversations-design.md, P3): history that is not
// loaded, as a transcript source of its own under a key that is no session's. It is never spliced into the present,
// which stays attached and hearing. It grows from its two edges, one ask at a time at each; what comes before is put in
// by a rebuild and what comes after as a live batch would be, so the store and the list treat it as any other
// transcript. When its machine reads the conversation otherwise than it did (another branch, an edge it no longer knows),
// it is asked for anew around the message being read.
import { createStore } from 'zustand/vanilla';
import type { SessionEvent } from '@shared/graph/events';
import type { HistoryFrom, HistoryStretch, Place, PlaceGone } from '@shared/graph/history-place';
import type { AgentId } from '@shared/graph/ids';
import { asLeftOut, asNotFinished } from '../model/cut';
import { farKeyOf } from '../model/keys';
import { messageOf } from '../model/said';
import type { OlderPages, OlderPagesState, TranscriptSource } from '../source/types';
import { historyHost } from './ask';
import { join, joinPast, stretchOf, type Side, type Stretch } from './stretch';

export interface FarState {
  session: HistoryStretch['session'];
  end: boolean; // it holds the last thing written, as of the last answer
  loadingNewer: boolean;
  away: boolean; // its machine didn't answer: it goes on once it does
  lost: PlaceGone['why'] | 'unavailable' | null; // it can't be read on: what is drawn stays
}

/** What the reader has at the top of their view: a message, and the block of it where the row is one's. */
export type BeingRead = Pick<Place, 'message' | 'block'>;

const ASKS: ReadonlySet<string> = new Set(['AskUserQuestion', 'ExitPlanMode']);
const READING_MS = 500;
let made = 0;

export class FarWindow implements TranscriptSource {
  readonly key = farKeyOf(++made);
  readonly agentId?: AgentId;
  held: Stretch;
  readonly state;
  readonly older: OlderPages;
  private reader: () => BeingRead | null = () => null;
  private readonly listeners = new Set<(events: SessionEvent[]) => void>();
  private readonly rebuilds = new Set<() => void>();
  private readonly asking = new Set<Side>();
  private readonly waiting = new Set<Side>(); // asked for while the machine was away
  private run = 0; // an answer of an earlier one is dropped
  private open = false; // the rows say of a call that it had not finished: what comes after is read with them
  private offBack: (() => void) | null = null;

  constructor(readonly machine: string, first: HistoryStretch, options: { agent?: AgentId } = {}) {
    if (options.agent !== undefined) this.agentId = options.agent;
    this.held = stretchOf(first);
    this.state = createStore<FarState>(() => ({ session: this.held.session, end: this.held.end, loadingNewer: false, away: false, lost: null }));
    this.older = {
      state: createStore<OlderPagesState>(() => ({ more: this.held.before !== null, loadingOlder: false, olderFailed: null, revision: 0 })),
      loadOlder: () => void this.page('before'),
    };
  }

  subscribe(listener: (events: SessionEvent[]) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  snapshot(): Promise<SessionEvent[]> {
    return Promise.resolve([...this.drawn(this.held.events), ...this.unfinished()]);
  }
  onRebuild(listener: () => void): () => void {
    this.rebuilds.add(listener);
    return () => void this.rebuilds.delete(listener);
  }

  /** What is written after it; also when it ends with the last thing written, since there may be more by now. */
  loadNewer(): void {
    void this.page('after');
  }

  /** Told by its view how to find the message being read, around which it is asked for anew. */
  readBy(reader: () => BeingRead | null): void {
    this.reader = reader;
  }

  close(): void {
    this.run = -1;
    this.offBack?.();
    this.offBack = null;
  }

  // X10: replace only a row this very window still holds in this reading. Never put the loaded bytes in a tab's
  // live source. Later paging rebuilds from this same copy.
  complete(branch: string, event: SessionEvent): boolean {
    if (this.run < 0 || this.state.getState().lost !== null || branch !== this.held.branch || !this.held.omitted.has(event.id)) return false;
    const omitted = new Map(this.held.omitted);
    const pieces = new Map(this.held.pieces);
    omitted.delete(event.id);
    pieces.delete(event.id);
    this.held = { ...this.held, events: this.held.events.map(e => e.id === event.id ? event : e), pieces, omitted };
    this.rebuild();
    return true;
  }

  /** The events as the rows read them: a result past what an answer carries is one left out, which its row says. */
  private drawn(events: readonly SessionEvent[]): SessionEvent[] {
    const { omitted } = this.held;
    return events.map((event) => ((event.kind === 'tool.result' || event.kind === 'tool.use') && omitted.has(event.id) ? asLeftOut(event) : event));
  }

  /** Of the calls no result is held of, that they had not finished; not of a question, whose row says it was not answered. */
  private unfinished(): SessionEvent[] {
    const over = new Set(this.held.events.flatMap((event) => (event.kind === 'tool.result' ? [event.toolUseId] : [])));
    const since = this.held.events.findLastIndex((event) => event.kind === 'turn.ended' || event.kind === 'process.exited');
    const calls = this.held.events.slice(since + 1).flatMap((event) => (event.kind === 'tool.use' && !over.has(event.toolUseId) && !ASKS.has(event.toolName) ? [event] : []));
    this.open = calls.length > 0;
    return calls.map(asNotFinished);
  }

  private ask(from: HistoryFrom) {
    const { conversation } = this.held;
    return historyHost().ask(this.machine, { of: { conversation }, from, ...(this.agentId !== undefined && { agent: this.agentId }) });
  }

  private async page(side: Side): Promise<void> {
    if (this.run < 0 || this.state.getState().lost !== null || this.asking.has(side)) return;
    if (this.state.getState().away) return void this.waiting.add(side);
    const edge = this.held[side];
    const last = this.held.events.map(messageOf).findLast((message) => message !== null);
    if (edge === null && (side === 'before' || last === undefined || last === null)) return;
    this.asking.add(side);
    // A text that grows at the edge under the reader's eyes moves with its row: the list keeps their place over it
    const inside = this.held.pieces.has((side === 'before' ? this.held.events[0] : this.held.events.at(-1))!.id);
    if (side === 'before' || inside) this.older.state.setState({ loadingOlder: true });
    if (side === 'after') this.state.setState({ loadingNewer: true });
    const { branch } = this.held;
    const heard = await this.heard(edge === null ? { around: { message: last! } } : side === 'before' ? { before: edge, branch } : { after: edge, branch });
    if (heard === null) return;
    this.asking.delete(side);
    if (heard.is === 'away') return this.wait(side);
    if (heard.is === 'stale') return this.anew();
    if (heard.is !== 'window') return this.lose(heard.is === 'gone' ? heard.why : 'unavailable');
    const joined = edge === null ? joinPast(this.held, heard) : join(this.held, side, edge, heard);
    if (joined.is === 'other') return this.anew();
    if (joined.is === 'joined') this.held = joined.stretch;
    if (joined.is === 'joined' && (joined.text || ((side === 'before' || this.open) && joined.added.length > 0))) this.rebuild(side === 'before' && joined.text);
    else if (joined.is === 'joined' && joined.added.length > 0) for (const listener of [...this.listeners]) listener(this.drawn(joined.added));
    this.tell();
  }

  /** The answer to an ask, once the machine has read the transcript; null where nobody waits for it any more. */
  private async heard(from: HistoryFrom) {
    const run = this.run;
    for (;;) {
      const heard = await this.ask(from);
      if (this.run !== run) return null;
      if (heard.is !== 'reading') return heard;
      await new Promise((resolve) => setTimeout(resolve, READING_MS));
      if (this.run !== run) return null;
    }
  }

  private async anew(): Promise<void> {
    this.run += 1;
    this.asking.clear();
    this.asking.add('before').add('after');
    this.older.state.setState({ loadingOlder: true });
    this.state.setState({ loadingNewer: false });
    const first = this.held.events.map(messageOf).find((each) => each !== null) ?? null;
    const around = this.reader() ?? (first === null ? null : { message: first });
    const heard = await this.heard(around === null ? { end: true } : { around });
    if (heard === null) return;
    this.asking.clear();
    if (heard.is === 'away') return this.wait('anew');
    if (heard.is !== 'window') return this.lose(heard.is === 'gone' ? heard.why : 'unavailable');
    this.held = stretchOf(heard);
    this.rebuild();
    this.tell();
  }

  private wait(what: Side | 'anew'): void {
    if (what !== 'anew') this.waiting.add(what);
    this.older.state.setState({ loadingOlder: false });
    this.state.setState({ away: true, loadingNewer: false });
    this.offBack ??= historyHost().back(this.machine, () => {
      this.offBack = null;
      this.state.setState({ away: false });
      const sides = [...this.waiting];
      this.waiting.clear();
      if (what === 'anew') void this.anew();
      else for (const side of sides) void this.page(side);
    });
  }

  private lose(lost: NonNullable<FarState['lost']>): void {
    this.run += 1;
    this.asking.clear();
    this.older.state.setState({ more: false, loadingOlder: false });
    this.state.setState({ lost, loadingNewer: false });
  }

  private rebuild(grewAtStart = false): void {
    this.older.state.setState(({ revision }) => ({ revision: revision + 1, ...(grewAtStart ? { grewAtStart } : { grewAtStart: undefined }) }));
    for (const listener of [...this.rebuilds]) listener();
  }

  private tell(): void {
    this.older.state.setState({ more: this.held.before !== null, loadingOlder: this.asking.has('before') });
    this.state.setState({ session: this.held.session, end: this.held.end, loadingNewer: this.asking.has('after') });
  }
}
