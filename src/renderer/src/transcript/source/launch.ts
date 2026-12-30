// The content of a launch that opened light (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md): a session's
// source answers with every event of the launch, the older ones cut (`@shared/graph/light-event`), and this reads what
// was cut, the way a transcript's older pages are read: the newest first, about 1 MB at a time, as the reader reaches
// the top, and through the launch's first row on into the transcript's own pages (`HistoryPager`). What it has read
// takes the light events' place in the store by id (`onContent`; reduce.ts `replaceEvents`), so nothing is hydrated again.
// The first of these reads was made with the opening itself (`session.recentContent`; main holds another machine's answer),
// so that a first screen of a few lines fills without another exchange, and is taken once what came first is painted.
//
// What was opened, and what came of the launch since where that could not be told an event at a time, is handed to it
// (`opened`, `goesOn`) by the source, which hears both in their place among the session's events (lane-b/open-launch.ts).
//
// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md): a long launch opens from a place on
// (`openedPart`), what is before it a page of the launch at a time (`LaunchParts`), once what is here is read. Each is told
// with all the window holds of it (`again`), from which the store rebuilds the key, what was read of the content standing.
// What such an opening's witnesses lack is not on its way: they are read, and never drawn. And neither such an opening
// nor a short launch's waits for where the transcript before it ends: that is asked once what came is painted (the seam).
//
// A call or a result too large for an opening or a page is a *head* (`model/cut.ts`): its cell is drawn and is not
// waited for, and its rest is read once the reader opens it (`whole`). What else is too large for a page, a message with
// a picture in it, is read by itself.
import { createStore } from 'zustand/vanilla';
import { CONTENT_MAX_BYTES, type ContentPage, type OpeningAnswer } from '@shared/ipc/schema/session';
import type { MawsBridge } from '@shared/ipc/schema';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId, MessageUuid, ToolUseId } from '@shared/graph/ids';
import { beforePlace, liveEventIdOf } from '@shared/graph/event-id';
import { CONTENT_STEP, isLight, isUndrawn, marked, type LightEvent, type OpeningEvent } from '@shared/graph/light-event';
import { ofMessage } from '@shared/graph/history-window';
import { presentationOf } from '../model/classify';
import { asHead, asShort, cutLength, isHead } from '../model/cut';
import { rowNamesOf } from '../model/partly';
import { readEarlier, readSeam, type PartLaunch } from '../../lane-b/open-launch';
import { withAppEvents, type HistoryPager } from './older';
import type { OlderPages, OlderPagesState, SeekResult, WholeResult } from './types';

/** The whole events after `after` up to `through`, whole rows within `maxBytes`; null when the launch is not there any more. */
export type ReadContent = (range: { launchId: string; build?: string; after: number; through: number; maxBytes: number }) => Promise<ContentPage | null>;

/** The newest of what an opening leaves light, asked with it: null where there is none, or the host doesn't know the read. */
export type ReadRecent = () => Promise<{ launchId: string; page: ContentPage } | null>;

/** The launch before what is held of it, which every reader of the session hears; and the transcript before the launch. */
export interface LaunchParts {
  earlier(enough: ((launch: PartLaunch) => boolean) | null): Promise<'read' | 'none' | 'gone'>;
  seam(launch: { launchId: string; build: string }): Promise<{ earlier: EventId | null; olderMessage: boolean } | null>;
}

/** How many steps of what came while nobody could be told of it are read without being asked for: the reader had come that far. */
const MISSED_STEPS = 4;

const STALE = Symbol('the launch was opened again');

/** The longest that what was asked with the opening waits for the opening to be on screen: a hidden window draws nothing. */
const DRAWN_WAIT_MS = 1_000;
const DRAWN = { wait: Promise.resolve(), now() {} };

export class LaunchPages implements OlderPages {
  readonly state = createStore<OlderPagesState>(() => ({ more: false, loadingOlder: false, olderFailed: null, revision: 0 }));
  private launchId: string | null = null; // null: the key was not opened light, and its pages are the pager's alone
  private unread = new Map<EventId, LightEvent>(); // whose content is on its way, or will be, in order
  private heads = new Map<EventId, LightEvent>();
  private launch: readonly OpeningEvent[] = []; // as it was opened: where a message stands in it
  private tools = new Map<ToolUseId, string>(); // its calls, by what they called: as opened, and those that came live since
  private parts: number[] = []; // the first row of each telling of what came later: what lies between two of them came live, whole
  private part: PartLaunch | null = null; // the launch as it was told last, where it isn't all here
  private bare = new Set<EventId>(); // of the light ones, those that came without a field the store reads
  private seam: { launchId: string; build: string } | null = null; // where the transcript before this launch ends is still to be asked
  private missed = new Set<EventId>(); // of what the last ones told, what is read without being asked for
  private steps = 0; // and how many more reads that may take
  private kept: { launchId: string; events: Map<EventId, SessionEvent> } | null = null; // what was read of the launch, for the key opened again
  private unreadable: string | null = null; // the launch whose journal could not be read: it opens as one with no light form
  private recent = false; // the newest of it is still to be taken: it was asked with the opening
  private drawn: { wait: Promise<void>; now(): void } = DRAWN; // what was opened is on screen (`ahead`), or was long to come
  private early = 0; // about the bytes that taking it brought, which count for what is read ahead of the reader
  private generation = 0;
  private reads: Promise<unknown> = Promise.resolve(); // one read at a time
  private loading = 0; // the reads asked for that bring rows
  private brought: SessionEvent[] = []; // what the read that runs has brought, given at its end
  private failed: string | null = null;
  private readonly listeners = new Set<(events: SessionEvent[]) => void>();

  constructor(
    private readonly pager: HistoryPager,
    private readonly read: ReadContent,
    private readonly step = CONTENT_STEP,
    private readonly readRecent: ReadRecent | null = null,
    private readonly launchParts: LaunchParts | null = null,
  ) {
    pager.state.subscribe(() => this.tell());
  }

  /** The key is read again: what is on its way belongs to the history the answer replaces, and until one is `opened` its pages are the pager's alone. */
  forget(): void {
    this.generation += 1;
    this.launchId = null;
    this.brought = [];
    this.unread = new Map();
    this.heads = new Map();
    this.bare = new Set();
    this.pager.incomplete = false;
    this.launch = [];
    this.tools = new Map();
    this.parts = [];
    this.part = null;
    this.seam = null;
    this.missed = new Set();
    this.recent = false;
    this.drawn.now();
    this.loading = 0;
    this.failed = null;
    this.tell();
  }

  /**
   * The launch as it was opened: its events as the store takes them, what was read of it before in the place of its light
   * form, and the heads marked. Null for one whose content could not be read, which `session.events` answers.
   */
  opened(opening: OpeningAnswer): SessionEvent[] | null {
    const { launchId } = opening;
    if (launchId === this.unreadable) return null;
    this.launchId = launchId;
    if (this.kept?.launchId !== launchId) this.kept = { launchId, events: new Map() };
    if (opening.build !== undefined && opening.earlier === undefined) this.seam = { launchId, build: opening.build };
    const events = this.taken(opening);
    this.begin();
    return events;
  }

  /** The launch as it was opened from a place on; null as of `opened`. */
  openedPart(part: PartLaunch): ReturnType<LaunchPages['again']> | null {
    const { launchId } = part;
    if (launchId === this.unreadable) return null;
    this.launchId = launchId;
    if (this.kept?.launchId !== launchId) this.kept = { launchId, events: new Map() };
    const now = this.again(part);
    this.begin();
    return now;
  }

  /** Whether the part tells what isn't here yet. */
  isNews(part: PartLaunch): boolean {
    return this.part?.launchId !== part.launchId || this.part.build !== part.build || this.part.revision !== part.revision;
  }

  /**
   * The history from a launch that is held in part, as it is now: its events as `opened` gives them, the app's rows where
   * they stand, and what else the key was told since (a gap's bar, a loss's end) after what it followed. `aside`: rows older
   * than the launch, for the transcript's pages; `earlier`, those pages' cursor.
   */
  again(part: PartLaunch): { events: SessionEvent[]; aside: SessionEvent[]; earlier: EventId | null; olderMessage: boolean } {
    const was = this.part;
    this.part = part;
    this.seam = part.olderMessage === null ? { launchId: part.launchId, build: part.build } : null;
    this.launch = part.events;
    this.parts = part.parts.map(({ at }) => at.seq);
    [this.unread, this.heads, this.bare] = [new Map(), new Map(), new Set()];
    this.pager.incomplete = false;
    for (const event of part.events) if (event.kind === 'tool.use') this.tools.set(event.toolUseId, event.toolName);
    const light = part.parts.map(({ lightThrough }) => lightThrough);
    const own = part.events.map((event) => (beforePlace(event, part.from) ? event : this.placed(event, () => light[this.partOf(event)] ?? null)));
    // one that was read to its beginning before has the transcript's pages in front of it, which go on from where they are
    const stands = part.beginning && was?.beginning === true && was.launchId === part.launchId;
    const [front, after] = this.told(new Set(part.rows.map(({ id }) => id)));
    const events = [...(stands ? front : []), ...own.flatMap((event) => [event, ...(after.get(event.id) ?? [])])];
    const earlier = stands ? this.pager.cursor : (part.earlier ?? null);
    const first = part.beginning && earlier === null ? undefined : events.find((event) => !beforePlace(event, part.from));
    const placed = first === undefined ? part.rows : part.rows.filter((row) => Date.parse(row.at) >= Date.parse(first.at));
    this.tell();
    return { events: withAppEvents(placed, events), aside: part.beginning && !stands ? part.rows.filter((row) => !placed.includes(row)) : [], earlier, olderMessage: part.olderMessage === true };
  }

  // What the store was told that is no event of a launch, by the one it came after; and what came before them all
  private told(rows: ReadonlySet<EventId>): [front: SessionEvent[], after: Map<EventId, SessionEvent[]>] {
    const front: SessionEvent[] = [];
    const after = new Map<EventId, SessionEvent[]>();
    let last: EventId | null = null;
    for (const event of this.pager.history) {
      if (event.seq !== null) last = event.id;
      else if (rows.has(event.id)) continue;
      else if (last === null) front.push(event);
      else after.set(last, [...(after.get(last) ?? []), event]);
    }
    return [front, after];
  }

  /** Whether more of the launch, or what is before it, is still to be asked for (`HistoryPager.started`'s `behind`). */
  get behind(): boolean {
    return this.part !== null || this.seam !== null;
  }

  /** The place the launch is held from, while it isn't all here. */
  get from(): PartLaunch['from'] | undefined {
    return this.part === null || this.part.beginning ? undefined : this.part.from;
  }

  // What waits until what was opened is on screen
  private begin(): void {
    this.recent = this.readRecent !== null && this.unread.size > 0 && this.kept!.events.size === 0;
    this.early = 0;
    this.drawn.now();
    if (this.recent || this.seam !== null) {
      let now = () => {};
      const wait = new Promise<void>((resolve) => (now = resolve));
      const late = setTimeout(now, DRAWN_WAIT_MS);
      this.drawn = { wait, now: () => (clearTimeout(late), now()) };
    }
    const { seam } = this;
    if (seam !== null) void this.drawn.wait.then(() => (this.seam === seam ? this.readSeam() : undefined)).catch(() => {}); // asked again as the reader gets there
  }

  // Where the transcript before the launch ends; asked once, whoever wants it first.
  private async readSeam(): Promise<void> {
    const { seam, generation } = this;
    if (seam === null || this.launchParts === null) return;
    this.asked ??= this.launchParts.seam(seam).finally(() => (this.asked = null));
    const answer = await this.asked;
    if (generation !== this.generation) throw STALE;
    if (this.seam === null || this.seam.launchId !== seam.launchId) return;
    this.seam = null;
    if (this.part === null) this.pager.began(answer?.earlier ?? null, answer?.olderMessage === true);
    else if (answer !== null) this.pager.holdsOlder(answer.olderMessage || this.part.olderMessage === true);
    this.tell();
  }
  private asked: ReturnType<LaunchParts['seam']> | null = null;

  /** What came of the launch after what the key holds, as `opened` gives it; null when the key holds another, or one that was not opened so. */
  goesOn(opening: OpeningAnswer): SessionEvent[] | null {
    if (this.launchId !== opening.launchId) return null;
    const held = new Set(this.unread.keys());
    if (opening.events.length > 0) this.parts.push(opening.events[0]!.seq!);
    const events = this.taken(opening);
    const reading = this.missed.size > 0;
    for (const id of this.unread.keys()) if (!held.has(id)) this.missed.add(id);
    this.steps = MISSED_STEPS;
    if (!reading) void this.readMissed();
    return events;
  }

  // Only what was missed: what was unread before is the reader's to ask for
  private async readMissed(): Promise<void> {
    const { generation } = this;
    const left = () => [...this.unread.values()].filter(({ id }) => this.missed.has(id));
    while (this.steps > 0 && left().length > 0) {
      this.steps -= 1;
      if ((await this.bring(() => this.newest(left()), false)) !== 'read') break;
    }
    if (generation === this.generation) this.missed = new Set();
  }

  /** What came live, of the launch as it was opened: a result can come light later, by a telling, and its call says what it is. */
  heard(events: readonly SessionEvent[]): void {
    for (const event of events) if (event.kind === 'tool.use' && liveEventIdOf(event.id)?.launchId === this.launchId) this.tools.set(event.toolUseId, event.toolName);
  }

  private taken({ events: all, light, lightThrough }: OpeningAnswer): SessionEvent[] {
    const opened = marked(all, light);
    this.launch = [...this.launch, ...opened];
    for (const event of opened) if (event.kind === 'tool.use') this.tools.set(event.toolUseId, event.toolName);
    const events = opened.map((event) => this.placed(event, () => lightThrough));
    this.tell();
    return events;
  }

  private placed(event: OpeningEvent, lightThrough: () => number | null): SessionEvent {
    if (!isLight(event) || isUndrawn(event)) return event;
    const whole = this.kept?.events.get(event.id);
    if (whole !== undefined) return whole;
    if (isBare(event)) {
      this.bare.add(event.id);
      this.pager.incomplete = true;
    }
    // the light events after `lightThrough` are light for their size, not their age
    if (event.seq! > (lightThrough() ?? -1) && this.canStandAsHead(event)) return this.stand(event);
    this.unread.set(event.id, event);
    return event;
  }

  onContent(listener: (events: SessionEvent[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  loadOlder(): void {
    if (this.unread.size === 0) {
      if (this.from !== undefined) return void (this.busy || this.page(null));
      if (this.seam === null || this.part !== null) return this.pager.loadOlder();
      return void (this.busy || this.bring(() => this.readSeam()).then((outcome) => outcome === 'read' && this.pager.loadOlder()));
    }
    if (this.busy) return;
    void this.bring(async () => {
      if (!(await this.takeRecent())) await this.newest([...this.unread.values()]);
    });
  }

  /** The launch's page before what is here, or those until `enough`; the source hears them as every reader does, and gives the store the history anew. */
  private page(enough: ((launch: PartLaunch) => boolean) | null): Promise<'read' | 'failed' | 'stopped'> {
    return this.bring(async () => {
      const { generation } = this;
      if ((await this.launchParts!.earlier(enough)) !== 'gone') return;
      if (generation === this.generation) this.pager.refresh(); // nobody holds it any more, and nothing said so here
      throw STALE;
    });
  }

  /** The history was given anew, with what the page on its way brought: its rows come with the word that they came. */
  hasLanded(): void {
    this.landed = this.loading > 0;
    this.tell();
    if (this.seam !== null) void this.readSeam().catch(() => {});
  }
  private landed = false;

  // A page whose rows are drawn is over for its reader, who may ask for the next before its read has returned
  private get busy(): boolean {
    return this.loading > (this.landed ? 1 : 0);
  }

  async back(to: { seq: number; idx: number } | { row: string }): Promise<'read' | 'none' | 'failed' | 'stopped'> {
    if (this.from === undefined) return 'none';
    const holds = ({ events, from }: PartLaunch) =>
      'row' in to ? events.some((event) => !beforePlace(event, from) && rowNamesOf(event).includes(to.row)) : from.seq < to.seq || (from.seq === to.seq && from.idx <= to.idx);
    const outcome = await this.page(holds);
    return outcome === 'read' && this.part !== null && !holds(this.part) ? 'none' : outcome;
  }

  /**
   * What was opened is on screen. What was asked with it is given as soon as it is here; then what of `ids` is not
   * whole, ahead of the reader: the newest of it that one step has room for beside that, in one read, and the heads that
   * fit in what it leaves. What is too large for that waits until it is asked for. Its failure is not said: nobody
   * asked, and the reader's own step asks again.
   */
  ahead(ids: ReadonlySet<EventId>): void {
    this.drawn.now();
    if (this.recent) {
      void this.bring(async () => void (await this.takeRecent()), false).then((outcome) => outcome === 'read' && this.ahead(ids));
      return;
    }
    if (ids.size === 0) return;
    void this.bring(async () => {
      const part = this.partOf([...this.unread.values()].findLast((event) => ids.has(event.id)));
      const unread = [...this.unread.values()].filter((event) => ids.has(event.id) && this.partOf(event) === part);
      let room = this.step * 0.8 - this.early; // of a guess at their size; the read's own bound is the step
      const fits = unread.slice(unread.findLastIndex((event) => (room -= bytesOf(event)) < 0) + 1);
      if (fits.length > 0) this.take((await this.content(fits[0]!.seq! - 1, fits.at(-1)!.seq!, this.step)).events);
      if (fits.length < unread.length) return;
      const heads = [...this.heads.values()].filter((event) => ids.has(event.id)).reverse();
      for (const seq of new Set(heads.map((event) => event.seq!))) { // a row is read whole
        if ((room -= heads.reduce((bytes, event) => bytes + (event.seq === seq ? bytesOf(event) : 0), 0)) < 0) return;
        this.take((await this.content(seq - 1, seq, this.step)).events);
      }
    }, false);
  }

  /** The newest of the content, which a short first screen needs next, and which must not delay that. Whether it brought any. */
  private async takeRecent(): Promise<boolean> {
    if (!this.recent) return false;
    this.recent = false;
    const { generation } = this;
    await this.drawn.wait;
    if (generation !== this.generation) throw STALE;
    const answer = await this.readRecent!();
    if (generation !== this.generation) throw STALE;
    if (answer?.launchId !== this.launchId) return false;
    const before = this.unread.size;
    const cut = answer.page.events.flatMap(({ id }) => this.unread.get(id) ?? this.heads.get(id) ?? []);
    this.early = cut.reduce((bytes, event) => bytes + bytesOf(event), 0);
    this.take(answer.page.events);
    return this.unread.size < before;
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
  // One the launch is not known to hold is looked for in its pages first.
  async seek(target: MessageUuid, progress?: (share: number) => void): Promise<SeekResult> {
    const holds = ({ events, from }: PartLaunch) => events.some((event) => !beforePlace(event, from) && ofMessage(event, target));
    if (this.part !== null && this.from !== undefined && !holds(this.part)) {
      const run = ++this.seekRun;
      const outcome = await this.page((launch) => run !== this.seekRun || holds(launch));
      if (run !== this.seekRun || outcome === 'stopped') return { outcome: 'stopped' };
      if (outcome === 'failed') return { outcome: 'failed', error: this.failed ?? '' };
      const rest = await this.sought(target, progress);
      return rest.outcome === 'held' ? { outcome: 'found' } : rest;
    }
    return this.sought(target, progress);
  }

  private async sought(target: MessageUuid, progress?: (share: number) => void): Promise<SeekResult> {
    if (this.seam !== null && this.part === null && !this.launch.some((event) => ofMessage(event, target))) {
      const run = ++this.seekRun;
      const outcome = await this.next(() => this.readSeam());
      if (run !== this.seekRun || outcome === 'stopped') return { outcome: 'stopped' };
    }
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
    this.landed = false;
    this.tell();
    return this.next(read, { asked });
  }

  // What a read brought is given at its end, and in the same step it is said to be over, though another waits: the list
  // keeps the reader's place through rows that come with the word that they came (lane-a/view/keep-place.ts).
  private next(read: () => Promise<void>, rows: { asked: boolean } | null = null): Promise<'read' | 'failed' | 'stopped'> {
    const generation = this.generation;
    const run = this.reads.then(async () => {
      if (generation !== this.generation) return 'stopped' as const;
      if (rows !== null) {
        this.landed = false;
        this.tell();
      }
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
      const bare = this.bare.size;
      for (const event of brought) if (!isHead(event)) this.bare.delete(event.id);
      if (this.bare.size < bare) {
        this.pager.incomplete = this.bare.size > 0;
        this.pager.refold();
      } else if (brought.length > 0) for (const listener of [...this.listeners]) listener(brought);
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
    const part = this.partOf(events.at(-1));
    const from = events.findLastIndex((event) => this.partOf(event) !== part || (size += cutLength(event)) >= this.step);
    return this.span(events.slice(from < 0 ? 0 : this.partOf(events[from]) === part ? from : from + 1));
  }

  // The telling an event came with. A read that ran from one's to another's would carry all that came live between them.
  private partOf(event: OpeningEvent | undefined): number {
    return event === undefined ? -1 : this.parts.findLastIndex((from) => event.seq! >= from);
  }

  // The content from the first of `events` to the last, whatever is light between them with it, the newest telling's first
  private async span(events: LightEvent[]): Promise<void> {
    if (events.length === 0) return;
    const part = this.partOf(events.at(-1));
    const before = events.filter((event) => this.partOf(event) !== part);
    if (before.length > 0) {
      await this.span(events.filter((event) => this.partOf(event) === part));
      return this.span(before);
    }
    const seqs = events.map((event) => event.seq!);
    const through = Math.max(...seqs);
    for (let after = Math.min(...seqs) - 1; after < through; ) {
      const page = await this.content(after, through, this.step);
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
    const page = await this.content(event.seq! - 1, event.seq!, CONTENT_MAX_BYTES);
    this.take(page.events);
    if (this.unread.has(event.id)) this.replace([asShort(event)]);
  }

  private async content(after: number, through: number, maxBytes: number): Promise<ContentPage> {
    const { generation, launchId } = this;
    if (launchId === null) throw STALE;
    const page = await this.read({ launchId, after, through, maxBytes, ...(this.part !== null && { build: this.part.build }) });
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
      ...older, more: older.more || this.unread.size > 0 || this.from !== undefined || (this.part === null && this.seam !== null), loadingOlder: older.loadingOlder || (!over && !this.landed && this.loading > 0),
      olderFailed: this.failed ?? older.olderFailed, ...((this.unread.size > 0 || this.from !== undefined) && { unread: true as const }),
    };
    this.state.setState(next, true);
  }
}

// Whether the light form left a whole field of the event out (`smallestOf`), and not only words: the store has made its
// rows without what that says, so its whole form can't just stand where this one does.
function isBare(event: LightEvent): boolean {
  return event.light.some(([key]) => !key.includes('.') && key in event && typeof (event as unknown as Record<string, unknown>)[key] !== 'string');
}

// About how many bytes the content of a light event is: what is held of it says how its characters weigh.
function bytesOf(event: LightEvent): number {
  const held = JSON.stringify(event);
  return cutLength(event) * (new TextEncoder().encode(held).length / held.length);
}

/** The pages of an app session. */
export const launchPages = (pager: HistoryPager, client: Pick<MawsBridge, 'invoke' | 'on' | 'onSessionEvents'>, appSessionId: AppSessionId): LaunchPages =>
  new LaunchPages(pager, async (range) => {
    const result = await client.invoke('session.content', { appSessionId, ...range, after: range.after < 0 ? null : range.after });
    if (result.ok) return result.value.page;
    if (result.error.code === 'unknown_command') return null; // an engine host of an older build took the session over: it opens as one does there
    throw new Error(result.error.message);
  }, CONTENT_STEP, async () => {
    const result = await client.invoke('session.recentContent', { appSessionId, maxBytes: CONTENT_STEP });
    return result.ok ? result.value.recent : null; // the reader's own step asks as ever
  }, {
    earlier: (enough) => readEarlier(client, appSessionId, enough),
    seam: (launch) => readSeam(client, appSessionId, launch),
  });
