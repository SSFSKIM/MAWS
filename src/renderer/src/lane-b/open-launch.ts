// RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "One opening instead of three reads"): how anything
// in this window hears what a session's launch does. Nothing else in the window listens to `session.eventBatch` or
// `session.opened` (test/lane-b/renderer-guards.test.ts), because a launch goes on in more ways than one:
//  - live, a batch of new events at a time; what a lost link held back too, where it is short enough to come so;
//  - missed: what a lost link held back where it is long, in one telling, its older texts cut;
//  - whole: some reader here asked for all of it (`openLaunch`), and it is told to the window;
//  - or by none of these: where this window stands in it can't be told, and it is to be read again.
//
// To hear a session, call `listenToLaunch` and answer both of a `LaunchReader`:
//  - `events`: what each telling (`how`) does to what is kept here. Missed events are new to this window. A whole launch
//    holds what is kept already; who has a read of their own leaves it. A cut event is marked (`isLight`): its ids,
//    numbers, flags, names, questions and answers are whole, its long texts are not, so no text is compared as if it were.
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
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { marked } from '@shared/graph/light-event';
import type { EventSource, MawsBridge, SessionEventsInterest } from '@shared/ipc/schema';
import type { OpeningAnswer } from '@shared/ipc/schema/session';

/** Events of a session's launch as they reach this window. */
export type Told = { appSessionId: AppSessionId; events: SessionEvent[] } & (
  | { how: 'live' }
  | { how: 'missed' | 'whole'; opening: OpeningAnswer; rows: SessionEvent[] } // `rows`, the app's own (side threads)
);
/** Who keeps something from what a session does. */
export interface LaunchReader {
  events(told: Told, from: EventSource): void;
  readAgain(appSessionId: AppSessionId): void;
}
/** Who keeps nothing: what is told as missed, or with the whole launch, is not played afterwards. */
export interface NewPlayer {
  playsNew(told: Extract<Told, { how: 'live' }>, from: EventSource): void;
}

const markedOf = new WeakMap<OpeningAnswer, SessionEvent[]>(); // one telling's, for every reader of it
function eventsOf(opening: OpeningAnswer): SessionEvent[] {
  const known = markedOf.get(opening);
  if (known !== undefined) return known;
  const events = marked(opening.events, opening.light);
  markedOf.set(opening, events);
  return events;
}

/** The window's one way to hear sessions: those of `interest`, by session, by kinds of event (a telling that holds one comes whole), or all. */
export function listenToLaunch(client: Pick<MawsBridge, 'on' | 'onSessionEvents'>, interest: SessionEventsInterest, reader: LaunchReader | NewPlayer): () => void {
  if ('playsNew' in reader) return client.onSessionEvents(interest, ({ appSessionId, events }, from) => reader.playsNew({ how: 'live', appSessionId, events }, from));
  const { appSessionId: wanted, kinds } = interest;
  const offs = [
    client.onSessionEvents(interest, ({ appSessionId, events }, from) => reader.events({ how: 'live', appSessionId, events }, from)),
    client.on('session.opened', ({ appSessionId, opening, rows }, from) => {
      if (wanted !== undefined && appSessionId !== wanted) return;
      if (opening === null) return reader.readAgain(appSessionId);
      if (kinds !== undefined && !opening.events.some((event) => kinds.includes(event.kind))) return;
      reader.events({ how: opening.after === undefined ? 'whole' : 'missed', appSessionId, events: eventsOf(opening), opening, rows }, from);
    }),
  ];
  return () => offs.forEach((off) => off());
}

/** A launch from its start, with the rows the app adds of its own. */
export interface OpenedLaunch {
  opening: OpeningAnswer;
  rows: SessionEvent[];
}
type Client = Pick<MawsBridge, 'invoke' | 'on'>;
interface Ask {
  hearers: ((launch: OpenedLaunch) => void)[];
  told: Promise<boolean>;
}
const asks = new WeakMap<Client, Map<AppSessionId, Ask>>(); // those not told yet: who asks meanwhile hears the same one
const UNHEARD_MS = 10_000; // said to be told, and not heard: it did not read (../ipc/client.ts drops such an event)

/** Asks for the session's launch. `hear` is called with it in the event that tells it, before any later one; false when there is none to tell. */
export function openLaunch(client: Client, appSessionId: AppSessionId, hear: (launch: OpenedLaunch) => void): Promise<boolean> {
  const out = asks.get(client) ?? new Map<AppSessionId, Ask>();
  asks.set(client, out);
  const asked = out.get(appSessionId);
  if (asked !== undefined) {
    asked.hearers.push(hear);
    return asked.told;
  }
  const hearers = [hear];
  const told = new Promise<boolean>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const over = (is: boolean) => {
      if (settled) return;
      settled = true;
      if (out.get(appSessionId)?.hearers === hearers) out.delete(appSessionId);
      off();
      clearTimeout(timer);
      resolve(is);
    };
    const off = client.on('session.opened', ({ appSessionId: said, opening, rows }) => {
      if (said !== appSessionId || opening === null || opening.after !== undefined) return;
      over(true);
      for (const hearer of hearers) hearer({ opening, rows });
    });
    client.invoke('session.open', { appSessionId }).then((answer) => {
      if (!answer.ok || !answer.value.opened) over(false);
      else if (!settled) timer = setTimeout(() => over(false), UNHEARD_MS); // told already, as a session of this Mac is
    }, () => over(false));
  });
  out.set(appSessionId, { hearers, told });
  return told;
}

/**
 * Every event of the session's launch, what it did so far and what it does from now on, to a reader of what happens in it:
 * some come more than once, in no order of the two, and an old one's long texts can be cut. `failed`: what it did so far
 * could not be read.
 */
export function watchLaunch(client: Client & Pick<MawsBridge, 'onSessionEvents'>, appSessionId: AppSessionId, kinds: readonly SessionEvent['kind'][], hear: (events: readonly SessionEvent[]) => void, failed: (error: unknown) => void): () => void {
  let over = false;
  const read = async () => {
    if (await openLaunch(client, appSessionId, ({ opening }) => over || hear(opening.events))) return;
    const answer = await client.invoke('session.events', { appSessionId, afterSeq: null, limit: null });
    if (over) return;
    if (answer.ok) hear(answer.value.events);
    else failed(new Error(answer.error.message));
  };
  const again = () => void read().catch((error: unknown) => over || failed(error));
  const off = listenToLaunch(client, { appSessionId, kinds }, { events: ({ events }) => over || hear(events), readAgain: () => over || again() });
  again();
  return () => {
    over = true;
    off();
  };
}
