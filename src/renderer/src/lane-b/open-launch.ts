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
import { beforePlace, liveEventIdOf } from '@shared/graph/event-id';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId } from '@shared/graph/ids';
import { FIRST_ANSWER_BYTES, isLight, marked } from '@shared/graph/light-event';
import { HeldMessages } from '@shared/graph/takes-back';
import type { EventSource, MawsBridge, SessionEventsInterest } from '@shared/ipc/schema';
import type { EarlierPage, OpeningAnswer, OpeningShort } from '@shared/ipc/schema/session';

export interface LaunchPlace {
  seq: number;
  idx: number;
}

/** What this window holds of a launch that it doesn't hold all of. */
export interface PartLaunch {
  launchId: string;
  build: string;
  /** Every event from here on is in it; those of the launch before (`beforePlace`) are witnesses: read with the rest, never shown. */
  from: LaunchPlace & { launchId: string };
  /** In order; after the launch's own, those of one that followed it. */
  events: SessionEvent[];
  rows: SessionEvent[];
  /** Where each telling begins, the oldest first, and the last row in it whose event is light for its age. */
  parts: readonly { at: LaunchPlace; lightThrough: number | null }[];
  /** Nothing of the launch is older; `earlier` is then the transcript's cursor before it. */
  beginning: boolean;
  earlier?: EventId;
  /** Whether what is older than `from`, in the launch or before it, holds a message to the person; null: not known yet. */
  olderMessage: boolean | null;
  /** Of what is open, the sorts that not all of are here, with how many there are. */
  short: OpeningShort;
  /** Another with each telling that brought something. */
  revision: number;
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

/** A launch as it was opened: from its start, or a part of it. */
export type OpenedLaunch = { opening: OpeningAnswer; rows: SessionEvent[]; part?: undefined } | { part: PartLaunch };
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
  const known = new Set(held.map(({ id }) => id));
  const rows = brought.filter(({ id }) => !known.has(id));
  return rows.length === 0 ? held : [...held, ...rows].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The one holder of a session's launch in this window. */
class Held {
  readonly launchId: string;
  readonly build: string;
  from: PartLaunch['from'];
  beginning = false;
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
  #parts: { at: LaunchPlace; lightThrough: number | null }[];
  #messages: HeldMessages;
  #end: LaunchPlace;
  #short: OpeningShort;
  #earlier: EventId | undefined;
  #olderHere: boolean; // in the launch, before `from`
  #olderBefore: boolean | null; // in the transcript before it

  constructor(opening: OpeningAnswer, rows: SessionEvent[], readonly source: EventSource) {
    this.launchId = opening.launchId;
    this.build = opening.build ?? '';
    this.from = { ...opening.from!, launchId: opening.launchId };
    this.#own = [...markedOf(opening)];
    this.#rows = rows;
    this.#parts = [{ at: opening.from!, lightThrough: opening.lightThrough }];
    this.#messages = new HeldMessages(this.from, this.#own);
    this.#end = endOf(opening);
    this.#short = opening.short ?? {};
    this.#olderHere = opening.olderMessage === true;
    this.#olderBefore = opening.olderMessageKnown === true && opening.olderMessage !== true ? false : null;
  }

  /** An answer that begins no later than what is held ends is one with it; false where it has a gap to it. */
  join(opening: OpeningAnswer, rows: SessionEvent[]): boolean {
    const from = opening.from!;
    if (opening.launchId !== this.launchId || (opening.build ?? '') !== this.build || this.#next.length > 0 || compare(from, this.#end) > 0) return false;
    const [held, last] = [this.#own.length, this.#end];
    this.#own = joined(this.#own, markedOf(opening));
    this.#rows = withRows(this.#rows, rows);
    if (compare(from, this.from) < 0) {
      this.from = { ...from, launchId: this.launchId };
      this.#olderHere = opening.olderMessage === true;
      this.#parts.unshift({ at: from, lightThrough: opening.lightThrough });
    }
    if (compare(endOf(opening), last) > 0) {
      this.#end = endOf(opening);
      const since = this.#own.find((event) => compare(placeOf(event), last) > 0);
      if (since !== undefined) this.#parts.push({ at: placeOf(since), lightThrough: opening.lightThrough });
    }
    this.#messages = new HeldMessages(this.from, this.#own);
    this.#short = opening.short ?? {};
    if (this.asking || this.#own.length > held) this.revision += 1;
    [this.open, this.asking] = [true, false];
    return true;
  }

  /** What came since; whether it takes something back. */
  push(events: readonly SessionEvent[], told?: OpeningAnswer, rows: readonly SessionEvent[] = []): boolean {
    this.#rows = withRows(this.#rows, [...rows, ...events.filter((event) => event.seq === null)]);
    const came: SessionEvent[] = [];
    for (const event of events) {
      if (event.seq === null) continue;
      if (liveEventIdOf(event.id)?.launchId !== this.launchId) this.#next.push(event);
      else if (compare(placeOf(event), this.#end) > 0) {
        this.#own.push(event);
        this.#end = placeOf(event);
      } else continue;
      came.push(event);
    }
    if (told !== undefined && came.length > 0 && this.#next.length === 0) this.#parts.push({ at: placeOf(came[0]!), lightThrough: told.lightThrough });
    this.#messages.push(came);
    return came.some((event) => this.#messages.asks(event));
  }

  page(page: EarlierPage): void {
    this.from = { ...page.from, launchId: this.launchId };
    this.#own = joined(marked(page.events, page.light), this.#own);
    this.#rows = withRows(this.#rows, page.rows ?? []);
    this.#parts.unshift({ at: page.from, lightThrough: page.lightThrough });
    this.beginning = page.beginning;
    this.#earlier = page.beginning ? page.earlier : undefined;
    this.#olderHere = !page.beginning && page.olderMessage === true;
    if (page.beginning) this.#olderBefore = page.olderMessageKnown === false ? null : page.olderMessage === true;
    this.#messages = new HeldMessages(this.from, this.#own);
    this.revision += 1;
  }

  /** What the transcript before the launch holds, once it is known. */
  before(message: boolean): void {
    this.#olderBefore = message;
  }

  now(): PartLaunch {
    const { launchId, build, from, beginning, revision } = this;
    return {
      launchId, build, from, beginning, revision, events: [...this.#own, ...this.#next], rows: [...this.#rows], parts: [...this.#parts], short: this.#short,
      olderMessage: this.#olderHere || this.#olderBefore, ...(this.#earlier !== undefined && { earlier: this.#earlier }),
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
          const { launchId, build, from: before } = held;
          const answer = await this.client.invoke('session.earlier', { appSessionId, launchId, build, before: { seq: before.seq, idx: before.idx }, maxBytes: FIRST_ANSWER_BYTES });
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
        else if (is && this.held(appSessionId) === null) this.#sayAgain(appSessionId); // it came whole, which who has a read of their own leaves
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
    if (how === 'whole') {
      this.#letGo(appSessionId);
      this.#answer(appSessionId, { opening, rows });
    }
    const withheld = how === 'missed' && held !== null && this.#push(appSessionId, held, markedOf(opening), opening, rows);
    for (const { interest, reader } of this.#of(appSessionId)) {
      if (withheld && reader.takesBack === true) continue;
      if (interest.kinds !== undefined && !opening.events.some((event) => interest.kinds!.includes(event.kind))) continue;
      reader.events({ how, appSessionId, events: markedOf(opening), opening, rows }, from);
    }
  }

  #openedPart(appSessionId: AppSessionId, opening: OpeningAnswer, rows: SessionEvent[], from: EventSource): void {
    let held = this.held(appSessionId);
    if (held === null || !held.join(opening, rows)) {
      this.#letGo(appSessionId);
      held = new Held(opening, rows, from);
      if (this.#isNamed(appSessionId)) this.#held.set(appSessionId, { held, off: this.client.onSessionEvents({ appSessionId }, ({ events }) => void this.#live(appSessionId, events)) });
    }
    const part = held.now();
    this.#answer(appSessionId, { part });
    this.#tellPart(appSessionId, 'first', part, from);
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

/** What this window holds of a launch it doesn't hold all of; null of any other. */
export const partOf = (client: Client, appSessionId: AppSessionId): PartLaunch | null => launchesOf(client).held(appSessionId)?.now() ?? null;

/**
 * The next page of the launch before what this window holds, or those until `enough` is, told to every reader as `more`
 * before this settles. `none`: nothing of the launch is older, or it was enough; `gone`: the launch is opened again.
 */
export const readEarlier = (client: Client, appSessionId: AppSessionId, enough: ((launch: PartLaunch) => boolean) | null = null, progress?: (launch: PartLaunch) => void): Promise<'read' | 'none' | 'gone'> =>
  launchesOf(client).earlier(appSessionId, enough, progress);

/** The transcript before a launch: its cursor, and whether a message to the person is in it. Null where nothing says. */
export async function readSeam(client: Client, appSessionId: AppSessionId, { launchId, build }: { launchId: string; build: string }): Promise<{ earlier: EventId | null; olderMessage: boolean } | null> {
  // a page that got there told that the transcript is still being read: this goes on with that look
  const looked = launchesOf(client).held(appSessionId)?.beginning === true;
  for (let tries = 0; tries <= SEAM_RETRIES; tries += 1) {
    if (tries > 0) await new Promise((resolve) => setTimeout(resolve, SEAM_RETRY_MS));
    const answer = await client.invoke('session.earlier', { appSessionId, launchId, build, before: { seq: 0, idx: -1 }, maxBytes: FIRST_ANSWER_BYTES, ...((looked || tries > 0) && { retry: true as const }) });
    if (!answer.ok || answer.value.page === null) return null;
    const { earlier, olderMessage, olderMessageKnown } = answer.value.page;
    if (olderMessageKnown === false) continue;
    const held = launchesOf(client).held(appSessionId);
    if (held?.launchId === launchId) held.before(olderMessage === true);
    return { earlier: earlier ?? null, olderMessage: olderMessage === true };
  }
  return null;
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
