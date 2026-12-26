// RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "One opening instead of three reads"): the launch
// of a session, as whatever in this window reads it from its start asks for it: the transcript, the agents panel, a
// reply waited for. `session.open` asks, and `session.opened` tells it, at one place in the session's events: every
// `session.eventBatch` heard before holds only what the opening tells too, and every one after only what it does not.
// Main holds the launch of a session on another machine, so none of this asks that machine again; one of this Mac comes
// from its engine host. An older host, and a session nobody runs, has none to tell, and is read with `session.events`.
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { EventPayload, MawsBridge } from '@shared/ipc/schema';
import type { OpeningAnswer } from '@shared/ipc/schema/session';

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
    const over = (is: boolean) => {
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
      else timer = setTimeout(() => over(false), UNHEARD_MS);
    }, () => over(false));
  });
  out.set(appSessionId, { hearers, told });
  return told;
}

/**
 * What the session's launch did while a reader of it held on: the events since where the windows stand (`after`), some
 * light, or null where they can't be told and it is to be read again. Not the whole one another reader asked for.
 */
export function onLaunchMoved(client: Pick<MawsBridge, 'on'>, appSessionId: AppSessionId, listener: (moved: EventPayload<'session.opened'>) => void): () => void {
  return client.on('session.opened', (moved) => {
    if (moved.appSessionId === appSessionId && (moved.opening === null || moved.opening.after !== undefined)) listener(moved);
  });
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
  const offs = [
    client.onSessionEvents({ appSessionId, kinds }, ({ events }) => over || hear(events)),
    onLaunchMoved(client, appSessionId, ({ opening }) => over || (opening === null ? again() : hear(opening.events))),
  ];
  again();
  return () => {
    over = true;
    for (const off of offs) off();
  };
}
