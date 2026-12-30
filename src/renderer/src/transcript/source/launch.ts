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
// All of it is of one `Opening` (lane-b/open-launch.ts): a read made for one never answers for the next, and what was
// read stands in the next only where that places its events alike.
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
import { machineOf, isAddress } from '@shared/machine/address';
import { EventReading, ResultError } from './result';
import { isPersonsPrompt } from '@shared/engine/persons-message';
import { CONTENT_STEP, isLight, isUndrawn, marked, unmarked, type LightEvent, type OpeningEvent } from '@shared/graph/light-event';
import { ofMessage } from '@shared/graph/history-window';
import { bareOf } from '@shared/machine/address';
import { presentationOf } from '../model/classify';
import { asHead, asShort, cutLength, isHead } from '../model/cut';
import { historyGapEvent, LAUNCH_OMITTED } from '../model/gap';
import { rowNamesOf } from '../model/partly';
import { readContent, readRecent } from '../../lane-b/launch-reads';
import { readEarlier, readSeam, samePlaces, type OpenedLaunch, type Opening, type PartLaunch, type Seam } from '../../lane-b/open-launch';
import { withAppEvents, type HistoryPager } from './older';
import type { OlderPages, OlderPagesState, SeekResult, WholeResult } from './types';

/** The whole events after `after` up to `through`, whole rows within `maxBytes`; null when the launch is not there any more. */
export type ReadContent = (range: { launchId: string; build?: string; after: number; through: number; maxBytes: number }) => Promise<ContentPage | null>;

/** The newest of what an opening leaves light, asked with it: null where there is none, or the host doesn't know the read. */
export type ReadRecent = () => Promise<{ launchId: string; page: ContentPage } | null>;

/** The launch before what is held of it, which every reader of the session hears; and the transcript before the launch. */
export interface LaunchParts {
  earlier(enough: ((launch: PartLaunch) => boolean) | null): Promise<'read' | 'none' | 'gone'>;
  seam(opening: Opening, soFar: (earlier: EventId) => void): Promise<Seam>;
  /** The app's rows that no opening of a launch told from its start had room for. */
  rows?(rows: SessionEvent[]): void;
}

/** The bar that says how many events nothing could be sent of, where they were: before `at`. */
export type OmittedBar = (omitted: number, at: SessionEvent) => SessionEvent;

/** Where the transcript before an opening's launch ends, still to be read, with the read on its way. */
interface OpenSeam {
  readonly opening: Opening;
  cursor: EventId | null; // the pages' in the transcript, which stands for its end while the host still reads that
  read: Promise<Seam> | null;
}

/** How many steps of what came while nobody could be told of it are read without being asked for: the reader had come that far. */
const MISSED_STEPS = 4;

const STALE = Symbol('the launch was opened again');

/** The longest that what was asked with the opening waits for the opening to be on screen: a hidden window draws nothing. */
const DRAWN_WAIT_MS = 1_000;
const DRAWN = { wait: Promise.resolve(), now() {} };

export class LaunchPages implements OlderPages {
  readonly state = createStore<OlderPagesState>(() => ({ more: false, loadingOlder: false, olderFailed: null, revision: 0 }));
  private opening: Opening | null = null; // null: the key was not opened light, and its pages are the pager's alone
  private revision = 0; // of what this window holds of it, as the store has it
  private unread = new Map<EventId, LightEvent>(); // whose content is on its way, or will be, in order
  private heads = new Map<EventId, LightEvent>();
  private launch: readonly OpeningEvent[] = []; // as it was opened: where a message stands in it
  private tools = new Map<ToolUseId, string>(); // its calls, by what they called: as opened, and those that came live since
  private parts: number[] = []; // the first row of each telling of what came later: what lies between two of them came live, whole
  private part: PartLaunch | null = null; // the launch as it was told last, where it isn't all here
  private bare = new Set<EventId>(); // of the light ones, those that came without a field the store reads
  private seam: OpenSeam | null = null;
  private witnesses = new Map<EventId, LightEvent>(); // the light ones among those before its place, which are waited for by nothing
  private bars = new Set<EventId>();
  private missed = new Set<EventId>(); // of what the last ones told, what is read without being asked for
  private steps = 0; // and how many more reads that may take
  private kept: { opening: Opening; events: Map<EventId, SessionEvent> } | null = null; // what was read of the launch, for the key opened again
  private unreadable: Opening | null = null; // the launch whose journal could not be read: it opens as one with no light form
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
    private readonly omittedBar: OmittedBar | null = null,
    private readonly result?: (event: LightEvent, current: () => boolean) => Promise<SessionEvent | null>,
  ) {
    pager.state.subscribe(() => this.tell());
  }

  /** The key is read again: what is on its way belongs to the history the answer replaces, and until one is `opened` its pages are the pager's alone. */
  forget(): void {
    this.generation += 1;
    this.opening = null;
    this.brought = [];
    this.unread = new Map();
    this.heads = new Map();
    this.witnesses = new Map();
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
  opened({ opening, of, revision }: Exclude<OpenedLaunch, { part: PartLaunch }>): SessionEvent[] | null {
    if (samePlaces(of, this.unreadable)) return null;
    this.goOnFrom(of, revision);
    if (of.build !== null && opening.earlier === undefined) this.seam = { opening: of, cursor: null, read: null };
    const events = this.taken(opening);
    const first = events.find((event) => event.seq !== null);
    this.begin();
    return opening.short?.omitted && first !== undefined ? [...this.bar(opening.short.omitted, first), ...events] : events;
  }

  /** The launch as it was opened from a place on; null as of `opened`. */
  openedPart(part: PartLaunch): ReturnType<LaunchPages['again']> | null {
    if (samePlaces(part.opening, this.unreadable)) return null;
    const now = this.again(part);
    this.begin();
    return now;
  }

  private goOnFrom(opening: Opening, revision: number): void {
    [this.opening, this.revision] = [opening, revision];
    if (samePlaces(this.kept?.opening ?? null, opening)) return;
    this.kept = { opening, events: new Map() };
    this.brought = [];
  }

  /** Whether the part tells what isn't here yet. */
  isNews(part: PartLaunch): boolean {
    return this.opening !== part.opening || this.revision !== part.revision;
  }

  /**
   * The history from a launch that is held in part, as it is now: its events as `opened` gives them, the app's rows where
   * they stand, and what else the key was told since (a gap's bar, a loss's end) after what it followed. `aside`: rows older
   * than the launch, for the transcript's pages; `earlier`, those pages' cursor.
   */
  again(part: PartLaunch): { events: SessionEvent[]; aside: SessionEvent[]; earlier: EventId | null; olderMessage: boolean } {
    // one that was all here before has the transcript's pages in front of it, which go on from where they are
    const stands = part.beginning && this.opening?.launchId === part.launchId && (this.part === null || this.part.beginning);
    this.goOnFrom(part.opening, part.revision);
    this.part = part;
    if (stands ? this.seam !== null : !part.seamRead && (part.beginning || part.olderMessage === null)) {
      if (this.seam?.opening !== part.opening) this.seam = { opening: part.opening, cursor: stands ? this.seam!.cursor : null, read: null };
      if (!stands && part.beginning) this.seam!.cursor = part.earlier ?? null; // where its pages begin until the end is known
    } else this.seam = null;
    this.launch = part.events;
    this.parts = part.parts.map(({ at }) => at.seq);
    [this.unread, this.heads, this.bare, this.witnesses] = [new Map(), new Map(), new Set(), new Map()];
    this.pager.incomplete = false;
    for (const event of part.events) if (event.kind === 'tool.use') this.tools.set(event.toolUseId, event.toolName);
    const light = part.parts.map(({ lightThrough }) => lightThrough);
    const omitted = part.parts.map((one) => one.omitted ?? 0);
    const own = part.events.flatMap((event) => {
      if (beforePlace(event, part.from)) return this.witness(event);
      const at = this.partOf(event);
      const missing = omitted[at] ?? 0;
      if (missing > 0) omitted[at] = 0;
      return [...(missing > 0 ? this.bar(missing, event) : []), this.placed(event, () => light[at] ?? null)];
    });
    const [front, after] = this.told(new Set(part.rows.map(({ id }) => id)));
    const events = [...(stands ? front : []), ...own.flatMap((event) => [event, ...(after.get(event.id) ?? [])])];
    const earlier = stands ? this.pager.cursor : (part.earlier ?? null);
    const first = part.beginning && earlier === null && this.seam === null ? undefined : events.find((event) => !beforePlace(event, part.from));
    const placed = first === undefined ? part.rows : part.rows.filter((row) => Date.parse(row.at) >= Date.parse(first.at));
    this.tell();
    return { events: withAppEvents(placed, events), aside: part.beginning && !stands ? part.rows.filter((row) => !placed.includes(row)) : [], earlier, olderMessage: part.olderMessage === true };
  }

  private bar(omitted: number, at: SessionEvent): SessionEvent[] {
    if (this.omittedBar === null) return [];
    const bar = this.omittedBar(omitted, at);
    this.bars.add(bar.id);
    return [bar];
  }

  // Read for what it says of the present, and by itself where somebody needs all of it (`whole`)
  private witness(event: OpeningEvent): SessionEvent {
    const whole = isLight(event) ? this.kept?.events.get(event.id) : undefined;
    if (whole !== undefined) return whole;
    if (isLight(event) && !isUndrawn(event)) this.witnesses.set(event.id, event);
    return event;
  }

  // What the store was told that is no event of a launch, by the one it came after; and what came before them all
  private told(rows: ReadonlySet<EventId>): [front: SessionEvent[], after: Map<EventId, SessionEvent[]>] {
    const front: SessionEvent[] = [];
    const after = new Map<EventId, SessionEvent[]>();
    let last: EventId | null = null;
    for (const event of this.pager.history) {
      if (event.seq !== null) last = event.id;
      else if (rows.has(event.id) || this.bars.has(event.id)) continue;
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
    this.recent = (this.readRecent !== null || this.opening!.build !== null) && this.unread.size > 0 && this.kept!.events.size === 0;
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

  // Where the transcript before the launch ends; asked once of an opening, whoever wants it first. One that couldn't be
  // read is still to be.
  private async readSeam(): Promise<void> {
    const { seam } = this;
    if (seam === null || this.launchParts === null) return;
    const isAtEnd = () => this.seam === seam && (this.part === null || this.part.beginning) && this.pager.cursor === seam.cursor;
    // each that comes while the host still reads may end the one before it
    seam.read ??= this.launchParts.seam(seam.opening, (earlier) => {
      if (seam.cursor === null || !isAtEnd()) return;
      seam.cursor = earlier;
      this.pager.goesOnAt(earlier);
    }).finally(() => (seam.read = null));
    const answer = await seam.read;
    if (this.seam !== seam) throw STALE;
    if (answer.is === 'unread') throw new Error(answer.why);
    if (answer.is === 'gone') {
      this.pager.refresh();
      throw STALE;
    }
    const begins = isAtEnd();
    this.seam = null;
    if (this.part === null || this.part.beginning) this.launchParts.rows?.(answer.rows);
    if (begins) this.pager.began(answer.earlier, answer.olderMessage === true);
    else this.pager.holdsOlder(answer.olderMessage === true || this.part?.olderMessage === true);
    this.tell();
  }

  /** What came of the launch after what the key holds, as `opened` gives it; null when the key holds another, or one that was not opened so. */
  goesOn(opening: OpeningAnswer): SessionEvent[] | null {
    if (this.opening?.launchId !== opening.launchId || (opening.build !== undefined && opening.build !== this.opening.build)) return null;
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
    for (const event of events) if (event.kind === 'tool.use' && liveEventIdOf(event.id)?.launchId === this.opening?.launchId) this.tools.set(event.toolUseId, event.toolName);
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
      if (!this.seamFirst) return this.pager.loadOlder();
      return void (this.busy || this.bring(() => this.readSeam()).then((outcome) => outcome === 'read' && this.pager.loadOlder()));
    }
    if (this.busy) return;
    void this.bring(async () => {
      if (!(await this.takeRecent())) await this.newest([...this.unread.values()]);
    });
  }

  // Whether what is older can't be asked for until the seam is read
  private get seamFirst(): boolean {
    return this.seam !== null && (this.part === null || (this.part.beginning && this.pager.cursor === null));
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
    const answer = await this.newestRead();
    if (generation !== this.generation) throw STALE;
    if (answer === null) return false;
    const before = this.unread.size;
    const cut = answer.page.events.flatMap(({ id }) => this.unread.get(id) ?? this.heads.get(id) ?? []);
    this.early = cut.reduce((bytes, event) => bytes + bytesOf(event), 0);
    this.take(answer.page.events);
    return this.unread.size < before;
  }

  // Of a host that says which build it is, by the places it gave; the read that names none can't tell whose events it brings
  private async newestRead(): Promise<{ page: ContentPage } | null> {
    if (this.opening!.build === null) {
      const answer = await this.readRecent!();
      return answer?.launchId === this.opening?.launchId ? answer : null;
    }
    const unread = [...this.unread.values()];
    const part = this.partOf(unread.at(-1));
    let room = this.step * 0.8; // of a guess at their size, as in `ahead`
    const fits = unread.slice(unread.findLastIndex((event) => this.partOf(event) !== part || (room -= bytesOf(event)) < 0) + 1);
    return fits.length === 0 ? null : { page: await this.content(fits[0]!.seq! - 1, fits.at(-1)!.seq!, this.step) };
  }

  async whole(ids: Iterable<EventId>): Promise<WholeResult> {
    const wanted = new Set(ids);
    // of an opening this one replaces, or that is still on its way: nothing here says that they are whole
    if ([...wanted].some((id) => !this.unread.has(id) && !this.heads.has(id) && !this.witnesses.has(id) && !this.kept?.events.has(id))) return 'stopped';
    const rows = [...wanted].some((id) => this.unread.has(id));
    const read = async () => {
      const waiting = [...this.unread.values()].filter((event) => wanted.has(event.id));
      if (waiting.length > 0) await this.span(waiting);
      for (const id of wanted) {
        const by = this.heads.get(id) ?? this.witnesses.get(id);
        if (by !== undefined) await this.alone(by);
      }
    };
    const outcome = rows ? await this.bring(read) : await this.next(read);
    if (outcome !== 'read') return outcome;
    return [...wanted].some((id) => this.heads.has(id) || this.witnesses.has(id)) ? 'too_large' : 'whole';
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
    if (this.seamFirst && !this.launch.some((event) => ofMessage(event, target))) {
      const run = ++this.seekRun;
      const outcome = await this.bring(() => this.readSeam());
      if (run !== this.seekRun || outcome === 'stopped') return { outcome: 'stopped' };
      if (outcome === 'failed') return { outcome: 'failed', error: this.failed ?? '' };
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
    if (this.result && (this.unread.has(event.id) || this.heads.has(event.id))) {
      const generation = this.generation;
      const whole = await this.result(event, () => generation === this.generation);
      if (generation !== this.generation) throw STALE;
      if (whole) this.replace([whole]);
    }
    if (this.unread.has(event.id)) this.replace([asShort(event)]);
  }

  private async content(after: number, through: number, maxBytes: number): Promise<ContentPage> {
    const { generation, opening } = this;
    if (opening === null) throw STALE;
    const page = await this.read({ launchId: opening.launchId, after, through, maxBytes, ...(opening.build !== null && { build: opening.build }) });
    if (generation !== this.generation || !samePlaces(this.opening, opening)) throw STALE;
    if (page === null || page.historyUnavailable === true) {
      if (page !== null) this.unreadable = opening; // its journal is gone or unreadable: `session.events` answers what is left, and says what is not
      this.pager.refresh(); // the launch is another now, or none: the key is read again, what is drawn staying until it is
      throw STALE;
    }
    return page;
  }

  private take(events: readonly SessionEvent[]): void {
    this.replace(events.filter((event) => this.unread.has(event.id) || this.heads.has(event.id) || this.witnesses.has(event.id)));
  }

  private replace(events: SessionEvent[]): void {
    if (events.length === 0) return;
    for (const event of events) {
      if (isHead(event)) continue;
      this.unread.delete(event.id);
      this.heads.delete(event.id);
      this.witnesses.delete(event.id);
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
    const next: OlderPagesState = this.opening === null ? older : {
      ...older, more: older.more || this.unread.size > 0 || this.from !== undefined || this.seamFirst, loadingOlder: older.loadingOlder || (!over && !this.landed && this.loading > 0),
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
export const launchPages = (pager: HistoryPager, client: Pick<MawsBridge, 'invoke' | 'on' | 'onSessionEvents'> & Partial<Pick<MawsBridge, 'localMachine'>>, appSessionId: AppSessionId, rows: (rows: SessionEvent[]) => void = () => {}): LaunchPages =>
  new LaunchPages(pager, async (range) => {
    const read = await readContent(client, appSessionId, range);
    if (read.is === 'failed') throw new Error(read.why);
    return read.is === 'read' ? read.answer : null;
  }, CONTENT_STEP, async () => {
    const read = await readRecent(client, appSessionId, CONTENT_STEP);
    return read.is === 'read' ? read.answer : null; // the reader's own step asks as ever
  }, {
    earlier: (enough) => readEarlier(client, appSessionId, enough),
    seam: (opening, soFar) => readSeam(client, appSessionId, opening, soFar),
    rows,
  }, (omitted, at) => historyGapEvent(bareOf(appSessionId), `omitted:${at.id}`, at.at, at.sessionId, LAUNCH_OMITTED(omitted)), isAddress(appSessionId) && machineOf(appSessionId) !== client.localMachine ? launchResult(client, appSessionId) : undefined);

// The id of a live event names a launch, not a disk occurrence. Read by the call or prompt the launch
// named; import its content alone, never its position or its authority to answer a request.
function launchResult(client: Pick<MawsBridge, 'invoke'>, app: AppSessionId) {
  const reading = new WeakMap<LightEvent, EventReading>();
  return async (event: LightEvent, current: () => boolean): Promise<SessionEvent | null> => {
    const item = event.kind === 'tool.result' || event.kind === 'tool.use'
      ? { is: 'call' as const, kind: event.kind, toolUseId: event.toolUseId }
      : event.kind === 'user.message' && event.messageUuid && isPersonsPrompt(event) ? { is: 'message' as const, message: event.messageUuid } : null;
    if (!item) return null;
    const body = reading.get(event) ?? new EventReading();
    const ref = { of: { conversation: event.sessionId }, agent: event.agentId ?? undefined, item };
    let whole;
    try {
      whole = await body.read(client, machineOf(app), ref, current);
    } catch (error) {
      if (error instanceof ResultError && error.retry) {
        reading.set(event, body);
        throw error;
      }
      return null;
    }
    reading.delete(event);
    const held = unmarked(event);
    if (held.kind === 'tool.result' && whole.kind === held.kind && whole.toolUseId === held.toolUseId) return { ...held, content: whole.content, structured: whole.structured };
    if (held.kind === 'tool.use' && whole.kind === held.kind && whole.toolUseId === held.toolUseId && whole.toolName === held.toolName) return { ...held, input: whole.input };
    if (held.kind === 'user.message' && whole.kind === held.kind && whole.messageUuid === held.messageUuid) return { ...held, content: whole.content };
    return null;
  };
}
