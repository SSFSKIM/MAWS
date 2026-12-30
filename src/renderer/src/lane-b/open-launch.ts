// RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "One opening instead of three reads"): how anything
// in this window hears what a session's launch does. Nothing else in the window listens to `session.eventBatch` or
// `session.opened` (test/lane-b/renderer-guards.test.ts), because a launch goes on in more ways than one:
//  - live, a batch of new events at a time; what a lost link held back too, where it is short enough to come so;
//  - missed: what a lost link held back where it is long, in one telling, its older texts cut;
//  - whole: some reader here asked for all of it (`openLaunch`), and it is told to the window;
//  - in part (RW10 G13, below): the launch from a place on, and again as its older pages come;
//  - or by none of these: where this window stands in it can't be told, and it is to be read again.
//
// To hear a session, call `listenToLaunch` and answer all of a `LaunchReader`:
//  - `events`: what each telling (`how`) does to what is kept here. Missed events are new to this window. A whole launch
//    holds what is kept already; who has a read of their own leaves it. A cut event is marked (`isLight`): its ids,
//    numbers, flags, names, questions and answers are whole, its long texts are not, so no text is compared as if it were.
//  - `part`: what is kept, made afresh of what this window now holds of the launch, in the place of what was: no older
//    event is ever folded after a newer one. What isn't there before `from` isn't known to be absent.
//  - `readAgain`: how what is kept comes right without having heard what happened. Empty only where the whole launch, told
//    next to whoever asks for it again, does that; say so there.
// Who only plays what is new (a sound, a toast, a move of the screen) gives `playsNew` instead, and hears live alone: after
// a short drop that is a sound some seconds late, as it always was; a missed or a whole telling never reaches it.
//
// `openLaunch` asks for a launch from its start. `session.open` asks, and `session.opened` tells it, at one place in the
// session's events: every batch heard before holds only what the opening tells too, and every one after only what it does
// not. Main holds the launch of a session on another machine, so none of this asks that machine again; one of this Mac
// comes from its engine host. An older host, and a session nobody runs, has none to tell, and is read with
// `session.events`.
//
// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md): a long launch is told from a place `from`
// on, with the witnesses of what is older. While anybody here listens to that session by its name, one holder has what
// this window was given of it, in order: what was told, all that came since, and the pages read before it
// (`readEarlier`), whose events take the place of what they bring again. It is told whole each time (`PartLaunch`). An
// answer that reaches back to what is held joins it; one that has a gap to it takes its place. A live event that takes
// something back may leave standing what only the host knows (@shared/graph/takes-back.ts): the launch is then asked for
// anew, and a reader whose fold hides such things (`takesBack`) is told nothing until the answer, which tells it all.
//
// What this window goes on from is one `Opening`: a launch, the build that places its events, and, by being the object it
// is, the telling it began with. An answer that joins what is held goes on with it, another begins the next. Whatever is
// read, asked or kept for one ends with it, or is asked anew of the next (`readOn`), and is never taken for the next one's
// answer; and a read that failed says that it did (`Seam`), never that there is nothing. A launch told whole by a host
// that answers so is held too, so an answer of a part of it, asked for by another reader, takes nothing from its readers.
import { beforePlace, liveEventIdOf } from '@shared/graph/event-id';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId } from '@shared/graph/ids';
import { FIRST_ANSWER_BYTES, isLight, marked } from '@shared/graph/light-event';
import { HeldMessages } from '@shared/graph/takes-back';
import { bareOf } from '@shared/machine/address';
import { isAppSynthesised } from '@shared/sessions/app-events';
import type { EventSource, MawsBridge, SessionEventsInterest } from '@shared/ipc/schema';
import type { EarlierPage, OpeningAnswer, OpeningShort } from '@shared/ipc/schema/session';

export interface LaunchPlace {
  seq: number;
  idx: number;
}

/** One opening of a launch, for as long as this window goes on from it: the same only while it is the same object. */
export interface Opening {
  readonly launchId: string;
  /** Of the engine host that places its events; null from one that doesn't say. */
  readonly build: string | null;
}
/** Whether the two place events alike: what was read of one stands in the other. */
export const samePlaces = (a: Opening | null, b: Opening | null): boolean => a !== null && b !== null && a.launchId === b.launchId && a.build === b.build;

/** What is before a launch: that it was read, that it couldn't be (yet), or that the launch it was asked of is gone. `olderMessage` null: the host is still reading, and the cursor is good meanwhile. */
export type Seam = { is: 'read'; earlier: EventId | null; olderMessage: boolean | null } | { is: 'unread'; why: string } | { is: 'gone' };

/** What this window holds of a launch that it doesn't hold all of. */
export interface PartLaunch {
  opening: Opening;
  launchId: string;
  build: string;
  /** Every event from here on is in it; those of the launch before (`beforePlace`) are witnesses: read with the rest, never shown. */
  from: LaunchPlace & { launchId: string };
  /** In order; after the launch's own, those of one that followed it. */
  events: SessionEvent[];
  rows: SessionEvent[];
  /** Where each telling begins, the oldest first, and the last row in it whose event is light for its age. */
  parts: readonly Part[];
  /** Nothing of the launch is older; `earlier` is then the transcript's cursor before it. */
  beginning: boolean;
  earlier?: EventId;
  /** Whether it is known what the transcript before the launch holds. */
  seamRead: boolean;
  /** Whether what is older than `from`, in the launch or before it, holds a message to the person; null: not known yet. */
  olderMessage: boolean | null;
  /** Of what is open, the sorts that not all of are here, with how many there are. */
  short: OpeningShort;
  /** Another with each telling that brought something. */
  revision: number;
}

/** `omitted`: of its events, how many not even the ids had room for. */
interface Part {
  at: LaunchPlace;
  lightThrough: number | null;
  omitted?: number;
}

/** Events of a session's launch as they reach this window. */
export type Told = { appSessionId: AppSessionId; events: SessionEvent[] } & (
  | { how: 'live' }
  | { how: 'missed' | 'whole'; opening: OpeningAnswer; rows: SessionEvent[] } // `rows`, the app's own (side threads)
);
/** `first`: opened so, or anew; `more`: with older pages. */
export interface PartTold {
  appSessionId: AppSessionId;
  how: 'first' | 'more';
  launch: PartLaunch;
}
/** Who keeps something from what a session does. */
export interface LaunchReader {
  events(told: Told, from: EventSource): void;
  part(told: PartTold, from: EventSource): void;
  readAgain(appSessionId: AppSessionId): void;
  /** Its fold hides what a rewind, a retraction or a supersession takes back: from such an event on it is told nothing until a launch held in part is told anew. */
  takesBack?: true;
}
/** Who keeps nothing: what is told as missed, or with the launch, is not played afterwards. */
export interface NewPlayer {
  playsNew(told: Extract<Told, { how: 'live' }>, from: EventSource): void;
}

/** A launch as it was opened: from its start (`of` and `revision` as a `PartLaunch` of it would say them), or a part of it. */
export type OpenedLaunch = { opening: OpeningAnswer; rows: SessionEvent[]; of: Opening; revision: number; part?: undefined } | { part: PartLaunch };
export const eventsOf = (opened: OpenedLaunch): SessionEvent[] => (opened.part === undefined ? markedOf(opened.opening) : opened.part.events);

const marks = new WeakMap<OpeningAnswer, SessionEvent[]>(); // one telling's, for every reader of it
function markedOf(opening: OpeningAnswer): SessionEvent[] {
  const known = marks.get(opening);
  if (known !== undefined) return known;
  const events = marked(opening.events, opening.light);
  marks.set(opening, events);
  return events;
}

type Client = Pick<MawsBridge, 'invoke' | 'on' | 'onSessionEvents'>;
interface Listener {
  interest: SessionEventsInterest;
  reader: LaunchReader;
}
interface Ask {
  hearers: ((launch: OpenedLaunch) => void)[];
  told: Promise<boolean>;
  settle(is: boolean): void;
}
const UNHEARD_MS = 10_000; // said to be told, and not heard: it did not read (../ipc/client.ts drops such an event)
export const SEAM_RETRY_MS = 1_000; // while the host still reads the transcript through
const SEAM_RETRIES = 30;

const compare = (a: LaunchPlace, b: LaunchPlace) => a.seq - b.seq || a.idx - b.idx;
const placeOf = (event: SessionEvent): LaunchPlace => ({ seq: event.seq ?? 0, idx: liveEventIdOf(event.id)?.n ?? 0 });
const START: LaunchPlace = { seq: 0, idx: -1 };
const partOfAnswer = (at: LaunchPlace, { lightThrough, short }: { lightThrough: number | null; short?: OpeningShort | undefined }): Part => ({ at, lightThrough, ...(short?.omitted !== undefined && { omitted: short.omitted }) });
const endOf = ({ lastSeq, lastIdx }: OpeningAnswer): LaunchPlace => ({ seq: lastSeq, idx: lastIdx ?? Infinity });

/** Two lists of one launch's events as one, in order; of an event in both, the one that has more of it. */
function joined(held: readonly SessionEvent[], brought: readonly SessionEvent[]): SessionEvent[] {
  const by = new Map(held.map((event) => [event.id, event]));
  for (const event of brought) {
    const known = by.get(event.id);
    if (known === undefined || isLight(known)) by.set(event.id, event);
  }
  return [...by.values()].map((event) => ({ event, at: placeOf(event) })).sort((a, b) => compare(a.at, b.at)).map(({ event }) => event);
}
function withRows(held: SessionEvent[], brought: readonly SessionEvent[]): SessionEvent[] {
  if (brought.length === 0) return held;
  const known = new Set(held.map(({ id }) => id));
  const rows = brought.filter(({ id }) => !known.has(id));
  return rows.length === 0 ? held : [...held, ...rows].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The one holder of a session's launch in this window. */
class Held {
  readonly opening: Opening;
  /** Told from its start: nothing of it was ever missing here. */
  readonly whole: boolean;
  from: PartLaunch['from'];
  beginning: boolean;
  /** Something was taken back: nothing is told until the launch is, anew. */
  asking = false;
  /** All that happens is heard; not once where this window stands couldn't be told. */
  open = true;
  revision = 1;
  /** Of its pages, one at a time. */
  reads: Promise<unknown> = Promise.resolve();
  #own: SessionEvent[]; // the launch's
  #next: SessionEvent[] = []; // of one that followed it, all of it
  #rows: SessionEvent[];
  #parts: Part[];
  #messages: HeldMessages;
  #end: LaunchPlace;
  #short: OpeningShort;
  #olderHere: boolean; // in the launch, before `from`
  #before: { earlier: EventId | undefined; olderMessage: boolean | null; read: boolean }; // in the transcript before it

  constructor(readonly app: AppSessionId, opening: OpeningAnswer, rows: SessionEvent[], readonly source: EventSource) {
    this.opening = { launchId: opening.launchId, build: opening.build ?? null };
    this.whole = this.beginning = opening.from === undefined;
    const at = opening.from ?? START;
    this.from = { ...at, launchId: opening.launchId };
    this.#own = [...markedOf(opening)];
    this.#rows = rows;
    this.#parts = [partOfAnswer(at, opening)];
    this.#messages = new HeldMessages(this.from, this.#own);
    this.#end = endOf(opening);
    this.#short = opening.short ?? {};
    this.#olderHere = !this.whole && opening.olderMessage === true;
    const none = opening.olderMessageKnown === true && opening.olderMessage !== true;
    this.#before = { earlier: this.whole ? opening.earlier : undefined, olderMessage: this.whole && opening.olderMessage === true ? true : none ? false : null, read: this.whole && opening.earlier !== undefined };
  }

  /** An answer that begins no later than what is held ends is one with it; false where it has a gap to it. */
  join(opening: OpeningAnswer, rows: SessionEvent[]): boolean {
    const from = opening.from ?? START;
    if (!samePlaces(this.opening, { launchId: opening.launchId, build: opening.build ?? null }) || this.opening.build === null || this.#next.length > 0 || compare(from, this.#end) > 0) return false;
    const [held, last] = [this.#own.length, this.#end];
    this.#own = joined(this.#own, markedOf(opening));
    this.#rows = withRows(this.#rows, rows);
    if (compare(from, this.from) < 0) {
      this.from = { ...from, launchId: this.opening.launchId };
      this.#olderHere = opening.olderMessage === true;
      this.#parts = [partOfAnswer(from, opening), ...this.#parts.map((part) => ({ ...part, omitted: 0 }))];
    } else {
      const omitted = opening.short?.omitted ?? 0;
      const at = this.#parts.findLastIndex((part) => compare(part.at, from) <= 0);
      this.#parts = this.#parts.map((part, i) => (i < at ? part : { ...part, omitted: i > at ? 0 : Math.max(part.omitted ?? 0, omitted) }));
    }
    if (compare(endOf(opening), last) > 0) {
      this.#end = endOf(opening);
      const since = this.#own.find((event) => compare(placeOf(event), last) > 0);
      if (since !== undefined) this.#parts.push({ at: placeOf(since), lightThrough: opening.lightThrough });
    }
    this.#messages = new HeldMessages(this.from, this.#own);
    if (!this.whole) this.#short = opening.short ?? {};
    if (this.asking || !this.open || this.#own.length > held) this.revision += 1;
    [this.open, this.asking] = [true, false];
    return true;
  }

  /** What came since; whether it takes something back. */
  push(events: readonly SessionEvent[], told?: OpeningAnswer, rows: readonly SessionEvent[] = []): boolean {
    this.#rows = withRows(this.#rows, [...rows, ...events.filter((event) => isAppSynthesised(bareOf(this.app), event))]); // what else has no row is of a transcript on disk, its source's own
    const came: SessionEvent[] = [];
    for (const event of events) {
      if (event.seq === null) continue;
      if (liveEventIdOf(event.id)?.launchId !== this.opening.launchId) this.#next.push(event);
      else if (compare(placeOf(event), this.#end) > 0) {
        this.#own.push(event);
        this.#end = placeOf(event);
      } else continue;
      came.push(event);
    }
    if (told !== undefined && came.length > 0 && this.#next.length === 0) this.#parts.push({ at: placeOf(came[0]!), lightThrough: told.lightThrough });
    this.#messages.push(came);
    return !this.beginning && came.some((event) => this.#messages.asks(event)); // what stands again is here, else
  }

  page(page: EarlierPage): void {
    this.from = { ...page.from, launchId: this.opening.launchId };
    this.#own = joined(marked(page.events, page.light), this.#own);
    this.#rows = withRows(this.#rows, page.rows ?? []);
    this.#parts.unshift(partOfAnswer(page.from, page));
    this.beginning = page.beginning;
    this.#olderHere = !page.beginning && page.olderMessage === true;
    if (page.beginning) {
      const read = page.olderMessageKnown !== false;
      this.#before = { earlier: page.earlier, olderMessage: read ? page.olderMessage === true : null, read };
    }
    this.#messages = new HeldMessages(this.from, this.#own);
    this.revision += 1;
  }

  /** What the transcript before the launch holds, once it is known. */
  before({ earlier, olderMessage }: { earlier: EventId | null; olderMessage: boolean | null }): void {
    this.#before = { earlier: earlier ?? undefined, olderMessage, read: olderMessage !== null };
  }

  now(): PartLaunch {
    const { opening, from, beginning, revision } = this;
    const { earlier, olderMessage, read } = this.#before;
    return {
      opening, launchId: opening.launchId, build: opening.build ?? '', from, beginning, revision, events: [...this.#own, ...this.#next], rows: [...this.#rows], parts: [...this.#parts], short: this.#short,
      olderMessage: this.#olderHere || olderMessage, seamRead: read, ...(beginning && earlier !== undefined && { earlier }),
    };
  }
}

/** What every reader of one client's sessions has in common. */
class Launches {
  readonly #listeners = new Set<Listener>();
  readonly #asks = new Map<AppSessionId, Ask>(); // those not told yet: who asks meanwhile hears the same one
  readonly #held = new Map<AppSessionId, { held: Held; off: () => void }>();
  readonly #withheld = new WeakMap<readonly SessionEvent[], boolean>(); // a batch reaches each of its readers by itself
  #off: (() => void) | null = null;

  constructor(readonly client: Client) {}

  held(appSessionId: AppSessionId): Held | null {
    return this.#held.get(appSessionId)?.held ?? null;
  }

  listen(interest: SessionEventsInterest, reader: LaunchReader): () => void {
    const listener = { interest, reader };
    this.#listeners.add(listener);
    this.#hear();
    const off = this.client.onSessionEvents(interest, ({ appSessionId, events }, from) => {
      if (!this.#live(appSessionId, events) || reader.takesBack !== true) reader.events({ how: 'live', appSessionId, events }, from);
    });
    return () => {
      off();
      this.#listeners.delete(listener);
      const { appSessionId } = interest;
      // a reader that starts over stops listening and listens again in one step: what is held is still its
      if (appSessionId !== undefined) queueMicrotask(() => this.#isNamed(appSessionId) || this.#letGo(appSessionId));
      this.#hear();
    };
  }

  open(appSessionId: AppSessionId, hear: (launch: OpenedLaunch) => void): Promise<boolean> {
    const asked = this.#asks.get(appSessionId);
    if (asked !== undefined) {
      asked.hearers.push(hear);
      return asked.told;
    }
    let resolve!: (is: boolean) => void;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask: Ask = {
      hearers: [hear],
      told: new Promise<boolean>((settled) => (resolve = settled)),
      settle: (is) => {
        if (this.#asks.get(appSessionId) !== ask) return;
        clearTimeout(timer);
        this.#asks.delete(appSessionId);
        this.#hear();
        resolve(is);
      },
    };
    this.#asks.set(appSessionId, ask);
    this.#hear();
    const invoke = async () => {
      const answer = await this.client.invoke('session.open', { appSessionId, first: true });
      return !answer.ok && answer.error.code === 'invalid_input' ? this.client.invoke('session.open', { appSessionId }) : answer; // services of an older build
    };
    invoke().then((answer) => {
      if (!answer.ok || !answer.value.opened) ask.settle(false);
      else if (this.#asks.get(appSessionId) === ask) timer = setTimeout(() => ask.settle(false), UNHEARD_MS); // told already, as a session of this Mac is
    }, () => ask.settle(false));
    return ask.told;
  }

  /** The launch's pages before what is held, until `enough`; told once, as `more`. Throws where one could not be read. */
  earlier(appSessionId: AppSessionId, enough: ((launch: PartLaunch) => boolean) | null, progress?: (launch: PartLaunch) => void): Promise<'read' | 'none' | 'gone'> {
    const held = this.held(appSessionId);
    if (held === null) return Promise.resolve('gone');
    const current = () => this.held(appSessionId) === held && held.open;
    const run = held.reads.then(async () => {
      let read = 0;
      try {
        while (current()) {
          if (held.beginning || (enough === null ? read > 0 : enough(held.now()))) return read > 0 ? ('read' as const) : ('none' as const);
          const { from: before, opening: { launchId, build } } = held;
          const answer = await this.client.invoke('session.earlier', { appSessionId, launchId, build: build ?? '', before: { seq: before.seq, idx: before.idx }, maxBytes: FIRST_ANSWER_BYTES });
          if (!current()) break;
          if (compare(before, held.from) !== 0) continue; // an answer reached further back meanwhile
          if (!answer.ok && answer.error.code !== 'unknown_command') throw new Error(answer.error.message);
          const page = answer.ok ? answer.value.page : null;
          if (page === null) {
            this.#lose(appSessionId, held); // another launch runs, or another build places its events: this one can't be gone on from
            break;
          }
          if (!page.beginning && compare(page.from, before) >= 0) throw new Error('the session’s host sent nothing older');
          held.page(page);
          read += 1;
          progress?.(held.now());
        }
        return 'gone' as const;
      } finally {
        if (read > 0 && current() && !held.asking) this.#tellPart(appSessionId, 'more', held.now(), held.source);
      }
    });
    held.reads = run.catch(() => {});
    return run;
  }

  #isNamed(appSessionId: AppSessionId): boolean {
    return [...this.#listeners].some(({ interest }) => interest.appSessionId === appSessionId);
  }

  #letGo(appSessionId: AppSessionId): void {
    this.#held.get(appSessionId)?.off();
    this.#held.delete(appSessionId);
  }

  #hear(): void {
    if (this.#listeners.size === 0 && this.#asks.size === 0) {
      this.#off?.();
      this.#off = null;
    } else this.#off ??= this.client.on('session.opened', ({ appSessionId, opening, rows }, from) => this.#opened(appSessionId, opening, rows, from));
  }

  /** What came live, for the holder; whether who folds what is taken back is not to be told of it now. */
  #live(appSessionId: AppSessionId, events: readonly SessionEvent[]): boolean {
    const held = this.held(appSessionId);
    if (held === null) return false;
    let withheld = this.#withheld.get(events);
    if (withheld === undefined) this.#withheld.set(events, (withheld = this.#push(appSessionId, held, events)));
    return withheld;
  }

  #push(appSessionId: AppSessionId, held: Held, events: readonly SessionEvent[], told?: OpeningAnswer, rows?: readonly SessionEvent[]): boolean {
    if (!held.open) return false;
    if (held.push(events, told, rows) && !held.asking) {
      held.asking = true;
      const over = (is: boolean) => {
        if (this.held(appSessionId) === held && held.asking) this.#lose(appSessionId, held);
        else if (is && this.held(appSessionId) !== held && this.held(appSessionId)?.whole !== false) this.#sayAgain(appSessionId); // it came whole, which who has a read of their own leaves
      };
      void this.open(appSessionId, () => {}).then(over);
    }
    return held.asking;
  }

  #lose(appSessionId: AppSessionId, held: Held): void {
    [held.open, held.asking] = [false, false];
    this.#sayAgain(appSessionId);
  }

  #sayAgain(appSessionId: AppSessionId): void {
    for (const { reader } of this.#of(appSessionId)) reader.readAgain(appSessionId);
  }

  #opened(appSessionId: AppSessionId, opening: OpeningAnswer | null, rows: SessionEvent[], from: EventSource): void {
    const held = this.held(appSessionId);
    if (opening === null) {
      if (held !== null) held.open = false; // an answer that reaches back to it can still be one with it
      if (held?.asking !== true) this.#sayAgain(appSessionId); // else what was asked for is told next
      return;
    }
    if (opening.kind === 'first' && opening.from !== undefined) return this.#openedPart(appSessionId, opening, rows, from);
    const how = opening.after === undefined ? 'whole' : 'missed';
    if (how === 'missed' && held !== null && opening.build !== undefined && held.opening.launchId === opening.launchId && held.opening.build !== opening.build) return this.#opened(appSessionId, null, rows, from); // these are not the places after those held
    if (how === 'whole') {
      const now = held !== null && held.whole && held.join(opening, rows) ? held : this.#hold(appSessionId, new Held(appSessionId, opening, rows, from));
      this.#answer(appSessionId, { opening, rows, of: now.opening, revision: now.revision });
      this.#isOpened(appSessionId);
    }
    const withheld = how === 'missed' && held !== null && this.#push(appSessionId, held, markedOf(opening), opening, rows);
    for (const { interest, reader } of this.#of(appSessionId)) {
      if (withheld && reader.takesBack === true) continue;
      if (interest.kinds !== undefined && !opening.events.some((event) => interest.kinds!.includes(event.kind))) continue;
      reader.events({ how, appSessionId, events: markedOf(opening), opening, rows }, from);
    }
  }

  #openedPart(appSessionId: AppSessionId, opening: OpeningAnswer, rows: SessionEvent[], from: EventSource): void {
    const held = this.held(appSessionId);
    const [stood, revision] = [held?.open === true && !held.asking, held?.revision];
    const now = held !== null && held.join(opening, rows) ? held : this.#hold(appSessionId, new Held(appSessionId, opening, rows, from));
    const part = now.now();
    this.#answer(appSessionId, { part });
    this.#isOpened(appSessionId);
    if (now !== held || !stood || now.revision !== revision) this.#tellPart(appSessionId, 'first', part, from); // else another reader's answer, with nothing new to those here
  }

  /** In the place of what was held, while somebody listens to the session by its name; one whose host names no build can't be gone on from by any answer, and isn't. */
  #hold(appSessionId: AppSessionId, held: Held): Held {
    this.#letGo(appSessionId);
    if (held.opening.build !== null && this.#isNamed(appSessionId)) this.#held.set(appSessionId, { held, off: this.client.onSessionEvents({ appSessionId }, ({ events }) => void this.#live(appSessionId, events)) });
    return held;
  }
  readonly #waits = new Map<AppSessionId, Set<() => void>>();
  #isOpened(appSessionId: AppSessionId): void {
    for (const heard of [...(this.#waits.get(appSessionId) ?? [])]) heard();
  }

  /** Settles once the session's launch is opened again; false where it isn't in time. */
  another(appSessionId: AppSessionId, ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const waits = this.#waits.get(appSessionId) ?? new Set();
      this.#waits.set(appSessionId, waits);
      const over = (is: boolean) => {
        clearTimeout(timer);
        waits.delete(heard);
        if (waits.size === 0 && this.#waits.get(appSessionId) === waits) this.#waits.delete(appSessionId);
        resolve(is);
      };
      const heard = () => over(true);
      const timer = setTimeout(() => over(false), ms);
      waits.add(heard);
    });
  }

  #tellPart(appSessionId: AppSessionId, how: PartTold['how'], launch: PartLaunch, from: EventSource): void {
    for (const { reader } of this.#of(appSessionId)) reader.part({ appSessionId, how, launch }, from);
  }

  #of(appSessionId: AppSessionId): Listener[] {
    return [...this.#listeners].filter(({ interest }) => interest.appSessionId === undefined || interest.appSessionId === appSessionId);
  }

  #answer(appSessionId: AppSessionId, launch: OpenedLaunch): void {
    const ask = this.#asks.get(appSessionId);
    if (ask === undefined) return;
    ask.settle(true);
    for (const hear of ask.hearers) hear(launch);
  }
}

const launches = new WeakMap<Client, Launches>();
function launchesOf(client: Client): Launches {
  let known = launches.get(client);
  if (known === undefined) launches.set(client, (known = new Launches(client)));
  return known;
}

/** The window's one way to hear sessions: those of `interest`, by session, by kinds of event (a telling that holds one comes whole), or all. */
export function listenToLaunch(client: Client, interest: SessionEventsInterest, reader: LaunchReader | NewPlayer): () => void {
  if ('playsNew' in reader) return client.onSessionEvents(interest, ({ appSessionId, events }, from) => reader.playsNew({ how: 'live', appSessionId, events }, from));
  return launchesOf(client).listen(interest, reader);
}

/** Asks for the session's launch. `hear` is called with it in the event that tells it, before any later one; false when there is none to tell. */
export const openLaunch = (client: Client, appSessionId: AppSessionId, hear: (launch: OpenedLaunch) => void): Promise<boolean> => launchesOf(client).open(appSessionId, hear);

/** What this window holds of a launch it doesn't hold all of, or didn't when it was opened; null of any other. */
export const partOf = (client: Client, appSessionId: AppSessionId): PartLaunch | null => {
  const held = launchesOf(client).held(appSessionId);
  return held === null || held.whole ? null : held.now();
};

/**
 * The next page of the launch before what this window holds, or those until `enough` is, told to every reader as `more`
 * before this settles. `none`: nothing of the launch is older, or it was enough; `gone`: what it read on from is held no
 * more, and the launch is opened again.
 */
export const readEarlier = (client: Client, appSessionId: AppSessionId, enough: ((launch: PartLaunch) => boolean) | null = null, progress?: (launch: PartLaunch) => void): Promise<'read' | 'none' | 'gone'> =>
  launchesOf(client).earlier(appSessionId, enough, progress);

/** `readEarlier` for who wants what is older whichever opening it comes with: it goes on in the next. Throws, too, where none comes. */
export async function readOn(client: Client, appSessionId: AppSessionId, enough: ((launch: PartLaunch) => boolean) | null = null): Promise<'read' | 'none'> {
  for (;;) {
    const read = await readEarlier(client, appSessionId, enough);
    if (read !== 'gone') return read;
    const known = launchesOf(client).held(appSessionId);
    if (known?.open !== true && !(await launchesOf(client).another(appSessionId, UNHEARD_MS))) throw new Error('the session’s launch was not opened again');
  }
}

/** The transcript before the launch of `opening`: its cursor, and whether a message to the person is in it. */
export async function readSeam(client: Client, appSessionId: AppSessionId, opening: Opening): Promise<Seam> {
  const { launchId, build } = opening;
  if (build === null) return { is: 'gone' };
  const held = () => {
    const now = launchesOf(client).held(appSessionId);
    return now !== null && samePlaces(now.opening, opening) ? now : null;
  };
  const looked = held()?.beginning === true && held()?.whole === false; // a page that got there told that the transcript is still being read: this goes on with that look
  let reading: EventId | null = null;
  for (let tries = 0; tries <= SEAM_RETRIES; tries += 1) {
    if (tries > 0) await new Promise((resolve) => setTimeout(resolve, SEAM_RETRY_MS));
    const answer = await client.invoke('session.earlier', { appSessionId, launchId, build, before: START, maxBytes: FIRST_ANSWER_BYTES, ...((looked || tries > 0) && { retry: true as const }) });
    if (!answer.ok && answer.error.code !== 'unknown_command') return { is: 'unread', why: answer.error.message };
    if (!answer.ok || answer.value.page === null) return { is: 'gone' };
    const { earlier, olderMessage, olderMessageKnown } = answer.value.page;
    reading = earlier ?? null;
    if (olderMessageKnown === false) continue;
    const read = { earlier: reading, olderMessage: olderMessage === true };
    held()?.before(read);
    return { is: 'read', ...read };
  }
  if (reading === null) return { is: 'unread', why: 'the transcript is still being read' };
  const read = { earlier: reading, olderMessage: null };
  held()?.before(read);
  return { is: 'read', ...read };
}

/**
 * Every event of the session's launch, what it did so far and what it does from now on, to a reader of what happens in it:
 * some come more than once, in no order of the two, and an old one's long texts can be cut. `failed`: what it did so far
 * could not be read. Of a launch that isn't all here it is told what is; `back` then says since when what it waits for can
 * have happened, and until it was `heard` the launch's pages are read back to there.
 */
export function watchLaunch(
  client: Client,
  appSessionId: AppSessionId,
  kinds: readonly SessionEvent['kind'][],
  hear: (events: readonly SessionEvent[]) => void,
  failed: (error: unknown) => void,
  back?: { since: number; heard(): boolean },
): () => void {
  let over = false;
  const reaches = ({ events, from }: PartLaunch, since: number) => Date.parse(events.find((event) => !beforePlace(event, from))?.at ?? '') <= since;
  const read = async () => {
    let part: PartLaunch | undefined;
    const opened = await openLaunch(client, appSessionId, (launch) => {
      part = launch.part;
      if (!over) hear(eventsOf(launch));
    });
    if (part !== undefined && back !== undefined) await readEarlier(client, appSessionId, (now) => over || back.heard() || reaches(now, back.since), ({ events }) => over || hear(events));
    if (opened) return;
    const answer = await client.invoke('session.events', { appSessionId, afterSeq: null, limit: null });
    if (over) return;
    if (answer.ok) hear(answer.value.events);
    else failed(new Error(answer.error.message));
  };
  const again = () => void read().catch((error: unknown) => over || failed(error));
  const off = listenToLaunch(client, { appSessionId, kinds }, {
    events: ({ events }) => over || hear(events),
    part: ({ launch }) => over || hear(launch.events),
    readAgain: () => over || again(),
  });
  again();
  return () => {
    over = true;
    off();
  };
}
