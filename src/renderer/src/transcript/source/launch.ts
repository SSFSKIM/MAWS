// The content of a launch that opened light (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md): a session's
// source answers with every event of the launch, the older ones cut (`@shared/graph/light-event`), and this reads what
// was cut, the way a transcript's older pages are read: the newest first, about 1 MB at a time, as the reader reaches
// the top, and through the launch's first row on into the transcript's own pages (`HistoryPager`). What it has read
// takes the light events' place in the store by id (`onContent`; reduce.ts `replaceEvents`), so nothing is hydrated again.
//
// It reads through `LaunchReads`, an opening and a range of content: `launchPages` answers them with the engine host's two
// commands, for a session of this Mac, and what holds a session's view in main can answer the same two.
//
// A call or a result too large for an opening or a page is a *head* (`model/cut.ts`): its cell is drawn and is not
// waited for, and its rest is read once the reader opens it (`whole`). What else is too large for a page, a message with
// a picture in it, is read by itself.
import { createStore } from 'zustand/vanilla';
import { CONTENT_MAX_BYTES, type ContentPage, type EventsSnapshot, type OpeningAnswer } from '@shared/ipc/schema/session';
import type { MawsBridge } from '@shared/ipc/schema';
import type { SessionEvent } from '@shared/graph/events';
import { liveEventIdOf } from '@shared/graph/event-id';
import type { AppSessionId, EventId, MessageUuid, ToolUseId } from '@shared/graph/ids';
import { isLight, isUndrawn, type LightEvent, type OpeningEvent } from '@shared/graph/light-event';
import { ofMessage } from '@shared/graph/history-window';
import { presentationOf } from '../model/classify';
import { asHead, asShort, cutLength, isHead } from '../model/cut';
import type { HistoryPager } from './older';
import type { OlderPages, OlderPagesState, SeekResult, WholeResult } from './types';

/** How much content one step back asks for, and the most of a running turn read ahead of the reader. */
export const CONTENT_STEP = 1024 * 1024;

export interface LaunchReads {
  /** The launch the session's host has, light, with the live events after `lastSeq` on their way; null when there is none to open so. */
  opening(): Promise<OpeningAnswer | null>;
  /** The whole events after `after` up to `through`, whole rows within `maxBytes`; null when the launch is not there any more. */
  content(range: { launchId: string; after: number; through: number; maxBytes: number }): Promise<ContentPage | null>;
}

const STALE = Symbol('the launch was opened again');

export class LaunchPages implements OlderPages {
  readonly state = createStore<OlderPagesState>(() => ({ more: false, loadingOlder: false, olderFailed: null, revision: 0 }));
  private launchId: string | null = null; // null: the key was not opened light, and its pages are the pager's alone
  private lastSeq = -1; // the last row of the launch its opening told
  private unread = new Map<EventId, LightEvent>(); // whose content is on its way, or will be, in order
  private heads = new Map<EventId, LightEvent>();
  private launch: readonly OpeningEvent[] = []; // as it was opened: where a message stands in it
  private tools = new Map<ToolUseId, string>(); // its calls, by what they called
  private kept: { launchId: string; events: Map<EventId, SessionEvent> } | null = null; // what was read of the launch, for the key opened again
  private unreadable: string | null = null; // the launch whose journal could not be read: it opens as one with no light form
  private generation = 0;
  private reads: Promise<unknown> = Promise.resolve(); // one read at a time
  private loading = 0; // the reads asked for that bring rows
  private brought: SessionEvent[] = []; // what the read that runs has brought, given at its end
  private failed: string | null = null;
  private readonly listeners = new Set<(events: SessionEvent[]) => void>();

  constructor(
    private readonly pager: HistoryPager,
    private readonly source: LaunchReads,
    private readonly step = CONTENT_STEP,
  ) {
    pager.state.subscribe(() => this.tell());
  }

  /**
   * The key is read again: the launch's events as the store takes them, what was read of it before or came whole
   * meanwhile (`live`) in the place of its light form, and the heads marked. Null when `session.events` is to answer:
   * there is no light form to give, or the read failed, which that one asks again and says. `live` answers null once the
   * hydration that asked is over: a late answer is not the key's.
   */
  async open(live: () => readonly SessionEvent[] | null): Promise<EventsSnapshot | null> {
    this.forget(); // what is on its way belongs to the history this answer replaces
    const { generation } = this;
    const opening = await this.source.opening().catch(() => null);
    const arrived = live();
    if (opening === null || generation !== this.generation || arrived === null) return null;
    const { launchId, lightThrough, light, ...answer } = opening;
    const events: OpeningEvent[] = [...opening.events];
    for (const { at, cuts } of light) if (events[at] !== undefined) events[at] = { ...events[at], light: cuts };
    if (launchId === this.unreadable || events.some((event) => isLight(event) && event.seq === null)) return null;
    this.lastSeq = answer.lastSeq;
    return { ...answer, events: this.started(launchId, events, lightThrough, arrived), complete: true };
  }

  /**
   * The live events the opening did not tell already. One that streamed while it was made comes again here, and what the
   * opening leaves out of a finished block, its pieces, must not follow the block's end. Nor must the last of the launch
   * before this one, its exit, which would end what runs now.
   */
  untold(events: readonly SessionEvent[]): SessionEvent[] {
    const first = this.launch[0];
    return events.filter((event) => {
      const of = event.seq === null || this.launchId === null ? null : liveEventIdOf(event.id);
      if (of === null) return true;
      return of.launchId === this.launchId ? event.seq! > this.lastSeq : first === undefined || Date.parse(event.at) >= Date.parse(first.at);
    });
  }

  /** The opening's events with what was read since in their place, for whoever keeps them after a wait of its own. */
  asRead(events: readonly SessionEvent[]): SessionEvent[] {
    return events.map((event) => (isLight(event) ? (this.kept?.events.get(event.id) ?? (this.heads.has(event.id) ? asHead(event) : event)) : event));
  }

  private forget(): void {
    this.generation += 1;
    this.launchId = null;
    this.lastSeq = -1;
    this.brought = [];
    this.unread = new Map();
    this.heads = new Map();
    this.launch = [];
    this.tools = new Map();
    this.loading = 0;
    this.failed = null;
    this.tell();
  }

  private started(launchId: string, opened: OpeningEvent[], lightThrough: number | null, live: readonly SessionEvent[]): SessionEvent[] {
    this.launchId = launchId;
    this.launch = opened;
    if (this.kept?.launchId !== launchId) this.kept = { launchId, events: new Map() };
    const { events: kept } = this.kept;
    const arrived = new Map(live.map((event) => [event.id, event]));
    for (const event of opened) if (event.kind === 'tool.use') this.tools.set(event.toolUseId, event.toolName);
    const events = opened.map((event): SessionEvent => {
      if (!isLight(event) || isUndrawn(event)) return event;
      const whole = kept.get(event.id) ?? arrived.get(event.id);
      if (whole !== undefined) return whole;
      // the light events after `lightThrough` are light for their size, not their age
      if (event.seq! > (lightThrough ?? -1) && this.canStandAsHead(event)) return this.stand(event);
      this.unread.set(event.id, event);
      return event;
    });
    this.tell();
    return events;
  }

  onContent(listener: (events: SessionEvent[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  loadOlder(): void {
    if (this.unread.size === 0) return this.pager.loadOlder();
    if (this.loading === 0) void this.bring(() => this.newest([...this.unread.values()]));
  }

  /**
   * What of `ids` is not whole, ahead of the reader: the newest of it that one step has room for, in one read, and the
   * heads that fit in what it leaves. What is too large for that waits until it is asked for. Its failure is not said:
   * nobody asked, and the reader's own step asks again.
   */
  ahead(ids: ReadonlySet<EventId>): void {
    void this.bring(async () => {
      const unread = [...this.unread.values()].filter((event) => ids.has(event.id));
      let room = this.step * 0.8; // of a guess at their size; the read's own bound is the step
      const fits = unread.slice(unread.findLastIndex((event) => (room -= bytesOf(event)) < 0) + 1);
      if (fits.length > 0) this.take((await this.page(fits[0]!.seq! - 1, fits.at(-1)!.seq!, this.step)).events);
      if (fits.length < unread.length) return;
      const heads = [...this.heads.values()].filter((event) => ids.has(event.id)).reverse();
      for (const seq of new Set(heads.map((event) => event.seq!))) { // a row is read whole
        if ((room -= heads.reduce((bytes, event) => bytes + (event.seq === seq ? bytesOf(event) : 0), 0)) < 0) return;
        this.take((await this.page(seq - 1, seq, this.step)).events);
      }
    }, false);
  }

  async whole(ids: Iterable<EventId>): Promise<WholeResult> {
    const wanted = new Set(ids);
    // of an opening this one replaces, or that is still on its way: nothing here says that they are whole
    if ([...wanted].some((id) => !this.unread.has(id) && !this.heads.has(id) && !this.kept?.events.has(id))) return 'stopped';
    const rows = [...wanted].some((id) => this.unread.has(id));
    const read = async () => {
      const waiting = [...this.unread.values()].filter((event) => wanted.has(event.id));
      if (waiting.length > 0) await this.span(waiting);
      for (const id of wanted) {
        const head = this.heads.get(id);
        if (head !== undefined) await this.alone(head);
      }
    };
    const outcome = rows ? await this.bring(read) : await this.next(read);
    if (outcome !== 'read') return outcome;
    return [...wanted].some((id) => this.heads.has(id)) ? 'too_large' : 'whole';
  }

  // A message in the launch is reached by reading back to it; one before it, once the launch is read, in the transcript.
  async seek(target: MessageUuid, progress?: (share: number) => void): Promise<SeekResult> {
    const at = this.launch.find((event) => ofMessage(event, target))?.seq ?? null;
    const left = () => [...this.unread.values()].filter((event) => at === null || event.seq! >= at);
    const total = left().length;
    if (total === 0) return at === null ? this.pager.seek(target, progress) : { outcome: 'held' };
    const run = ++this.seekRun;
    for (let light = left(); light.length > 0; light = left()) {
      const outcome = await this.bring(() => this.newest(light));
      if (run !== this.seekRun || outcome === 'stopped') return { outcome: 'stopped' };
      if (outcome === 'failed') return { outcome: 'failed', error: this.failed ?? '' };
      progress?.(1 - left().length / total);
    }
    return at === null ? this.pager.seek(target, progress) : { outcome: 'found' };
  }
  private seekRun = 0;

  stopSeek(): void {
    this.seekRun += 1;
    this.pager.stopSeek();
  }

  // ---- Reading

  /** Runs a read that brings rows, saying so from now until its end, and how it failed where somebody `asked`. */
  private bring(read: () => Promise<void>, asked = true): Promise<'read' | 'failed' | 'stopped'> {
    this.loading += 1;
    this.failed = null;
    this.tell();
    return this.next(read, { asked });
  }

  // What a read brought is given at its end, and in the same step it is said to be over, though another waits: the list
  // keeps the reader's place through rows that come with the word that they came (lane-a/view/keep-place.ts).
  private next(read: () => Promise<void>, rows: { asked: boolean } | null = null): Promise<'read' | 'failed' | 'stopped'> {
    const generation = this.generation;
    const run = this.reads.then(async () => {
      if (generation !== this.generation) return 'stopped' as const;
      if (rows !== null) this.tell();
      let outcome: 'read' | 'failed' | 'stopped' = 'read';
      let failed: string | null = null;
      try {
        await read();
      } catch (error) {
        outcome = error === STALE ? 'stopped' : 'failed';
        if (error !== STALE && rows?.asked === true) failed = error instanceof Error ? error.message : String(error);
      }
      if (generation !== this.generation) return 'stopped' as const;
      const brought = this.brought.splice(0);
      if (brought.length > 0) for (const listener of [...this.listeners]) listener(brought);
      if (rows !== null) {
        this.loading -= 1;
        this.failed = failed;
        this.tell(true);
      }
      return outcome;
    });
    this.reads = run;
    return run;
  }

  private newest(events: LightEvent[]): Promise<void> {
    let size = 0;
    const from = events.findLastIndex((event) => (size += cutLength(event)) >= this.step);
    return this.span(events.slice(Math.max(from, 0)));
  }

  // The content from the first of `events` to the last, whatever is light between them with it
  private async span(events: LightEvent[]): Promise<void> {
    if (events.length === 0) return;
    const seqs = events.map((event) => event.seq!);
    const through = Math.max(...seqs);
    for (let after = Math.min(...seqs) - 1; after < through; ) {
      const page = await this.page(after, through, this.step);
      const to = page.complete ? through : page.lastSeq;
      if (to <= after) throw new Error('the session’s host sent no content');
      this.take(page.events);
      // what is still light there did not fit the page, or the host has it no more
      for (const event of [...this.unread.values()].filter(({ seq }) => seq! > after && seq! <= to)) {
        if (this.canStandAsHead(event)) this.replace([this.stand(event)]);
        else await this.alone(event);
      }
      after = to;
    }
  }

  // One event by itself, which a page has no room for. One too large even so stays a head, or ends where it was cut.
  private async alone(event: LightEvent): Promise<void> {
    const page = await this.page(event.seq! - 1, event.seq!, CONTENT_MAX_BYTES);
    this.take(page.events);
    if (this.unread.has(event.id)) this.replace([asShort(event)]);
  }

  private async page(after: number, through: number, maxBytes: number): Promise<ContentPage> {
    const { generation, launchId } = this;
    if (launchId === null) throw STALE;
    const page = await this.source.content({ launchId, after, through, maxBytes });
    if (generation !== this.generation) throw STALE;
    if (page === null || page.historyUnavailable === true) {
      if (page !== null) this.unreadable = launchId; // its journal is gone or unreadable: `session.events` answers what is left, and says what is not
      this.pager.refresh(); // the launch is another now, or none: the key is read again, what is drawn staying until it is
      throw STALE;
    }
    return page;
  }

  private take(events: readonly SessionEvent[]): void {
    this.replace(events.filter((event) => this.unread.has(event.id) || this.heads.has(event.id)));
  }

  private replace(events: SessionEvent[]): void {
    if (events.length === 0) return;
    for (const event of events) {
      if (isHead(event)) continue;
      this.unread.delete(event.id);
      this.heads.delete(event.id);
      this.kept?.events.set(event.id, event);
    }
    this.pager.replaced(events);
    this.brought.push(...events);
  }

  // ---- Heads

  private canStandAsHead(event: SessionEvent): boolean {
    const tool = event.kind === 'tool.use' ? event.toolName : event.kind === 'tool.result' ? this.tools.get(event.toolUseId) : event.kind === 'assistant.block.complete' && event.block.type === 'tool_use' ? String(event.block.name) : undefined;
    return tool !== undefined && presentationOf(tool) === 'cell';
  }

  private stand(event: LightEvent): SessionEvent {
    this.unread.delete(event.id);
    this.heads.set(event.id, event);
    return asHead(event);
  }

  private tell(over = false): void {
    const older = this.pager.state.getState();
    const next: OlderPagesState = this.launchId === null ? older : {
      ...older, more: older.more || this.unread.size > 0, loadingOlder: older.loadingOlder || (!over && this.loading > 0), olderFailed: this.failed ?? older.olderFailed, ...(this.unread.size > 0 && { unread: true as const }),
    };
    this.state.setState(next, true);
  }
}

// About how many bytes the content of a light event is: what is held of it says how its characters weigh.
function bytesOf(event: LightEvent): number {
  const held = JSON.stringify(event);
  return cutLength(event) * (new TextEncoder().encode(held).length / held.length);
}

/** The pages of a session of this Mac, whose engine host has its launch. */
export function launchPages(pager: HistoryPager, client: Pick<MawsBridge, 'invoke'>, appSessionId: AppSessionId): LaunchPages {
  return new LaunchPages(pager, {
    async opening() {
      const result = await client.invoke('session.opening', { appSessionId });
      return result.ok ? result.value.opening : null;
    },
    async content(range) {
      const result = await client.invoke('session.content', { appSessionId, ...range, after: range.after < 0 ? null : range.after });
      if (!result.ok) throw new Error(result.error.message);
      return result.value.page;
    },
  });
}
