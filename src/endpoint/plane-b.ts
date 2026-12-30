// Lane B's subscriptions (O10 M8; RL3): a device's subscription to a lane B session is a stream of the engine host's
// session events from the device's cursor `(launchId, seq, idx)`, whose rules (the opening's `replay`, `snapshot` or
// `missing`, the replace-whole state read under a hold of live events, the catch-up from the journal under the
// device's credit, the relaunch) live in @shared/host/stream-catchup.ts since P5 O3-D M4, which `mawsd`'s services
// front streams by too. Lane B's choice there is `from: 'start'`: a `snapshot` and a `missing` stream go on from the
// launch's first event (`seq` 0), since lane B has no other copy of the transcript a remote viewer could start from, as
// DX4's lane A snapshot carries its rows. Each answer's state is `snap {status, queue, pendingItems, catalog}`, later
// replace-whole events `snap`s of their part, the latest of each part replacing one still unsent.
//
// Live events come from `onEvent`, which delivers lane B events while they are available (none is when the endpoint
// starts, and `onAttachment` says each change): with `mawsd`'s permanent client (P5 O3-D M3) from its engine-host link's
// streaming on, app or none; with O2's recycle per attachment, only while an app is attached. While none are, a
// subscription is `paused {reason: 'no-app'}`; once they are, each catches up from its cursor and its state is read
// again, then `resumed`. Each new streaming of the engine-host link (`onUpstream {connected: true}`) has every
// subscription catch up from its cursor the same way, quietly (P5 O3-D D41: under the permanent link availability does
// not drop with the link, and what the engine host wrote to a socket that closed counts as delivered on its side).
//
// A `cards` subscription carries only the session's pending requests, hydrated, as `snap {pendingItems: [{item,
// request, context, requestDigest}]}`; it never carries an event, the queue, the catalog or the status.
//
// P5 O7 M8: a `full` subscription also carries the session's operation completions and its panels' changes, each a
// `snap` of its own under its key (`{operation}` by its opId, `{subagents}`, `{workflow}` by its run, `{tasks}`, `{side}`:
// stream-catchup.ts), so a remote operation completes and a remote panel follows its session as a local one does.
//
// RW5: a `light` subscription's launch goes as one opening in its first state, packed, with the app's own rows as a part
// of that state (stream-catchup.ts), while the engine host answers for it. RW10 G13: a bounded one to a device that asked
// `first`, where the engine host answers so, with the launch's tally as another part.
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q4, V13): a stopped MAWS-run
// session's `cards` subscription stays open where both sides listed `rl2.sheet-cards` (`sheetCardsListed`), since its
// sheet part is what it carries then. A stream that ends `unavailable` before it was answered asks `session.status` once
// more: the engine host's answer that it holds no such session is answered `subbed {mode: 'snapshot', epoch: 'stopped',
// seq: 0}` with an empty set under the key `cards`, and the subscription kept; the stream opens itself when a launch of
// the session shows, and its own `subbed` and set replace these. Any other answer ends it as today; on any other channel
// nothing changes. The probe belongs to the opening that failed: an opening begun while it asks (a status of the session,
// the link's or the events' return, which SessionStreams opens on) supersedes it, whatever it hears.
import { ROWS_READ, SessionStreams, type StreamHandle, type StreamSink } from '@shared/host/stream-catchup';
import { ENGINE_FIRST_ANSWER_CAPABILITY, ENGINE_OPENING_CAPABILITY } from '@shared/host/socket-protocol';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionEvent } from '@shared/graph/events';
import { isAppSynthesised } from '@shared/sessions/app-events';
import type { EndedWhy } from 'org-protocol';
import type { EndpointServices } from './services';
import type { Plane, SessionSubscription } from './subscriptions';

export { BACKLOG_BYTES, PAGE_EVENTS } from '@shared/host/stream-catchup';

export type PlaneBContext = {
  dispatch: EndpointServices['dispatch'];
  /** RW5: whether the engine host's welcome lists `capability` now; absent, never. */
  engineHostLists?(capability: string): boolean;
  log(line: string): void;
  backlogBytes?: number;
  /** C6.3: both sides listed `rl2.sheet-cards` on the channel (`Endpoint.sheetCardsListed`); absent, never. */
  sheetCardsListed?(channel: SessionSubscription['channel']): boolean;
};

/** The engine host's word that it holds no row for `appSessionId` (engine-host/ipc.ts' `unknownSession`). */
const unknownSession = (error: { code: string; message?: string }, appSessionId: string): boolean => error.code === 'internal' && error.message === `unknown session ${appSessionId}`;
/**
 * C6.3 (V13): a stream as a stopped session's probe reads it: whether it answered its reader itself, and how many
 * openings it was set on since it opened (a live status of its session, the link's or the events' return). A probe
 * belongs to the opening that failed: one begun after it, published or not, supersedes it.
 */
type StreamState = { answered: boolean; openings: number };
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Lane B's plane: each subscription a stream of `@shared/host/stream-catchup`, from the launch's start. */
export class PlaneB implements Plane<SessionSubscription> {
  readonly #streams: SessionStreams;
  readonly #handles = new Map<SessionSubscription, StreamHandle>();
  readonly #ctx: PlaneBContext;
  /** C6.3 (V13): the `cards` subscriptions answered as a stopped session's, until their stream answers itself. */
  readonly #stoppedSent = new Set<SessionSubscription>();
  /** C6.3 (V13): each stream's state as its probe reads it, and whether events are available (`attachment`). */
  readonly #states = new Map<SessionSubscription, StreamState>();
  #available = false;
  /** RW4: the sessions the engine host last said it runs none of (`session.status`), for `ended`'s `why`. */
  readonly #unknown = new Set<string>();

  constructor(ctx: PlaneBContext) {
    this.#ctx = ctx;
    this.#streams = new SessionStreams({
      read: async (name, input) => {
        if (name === ROWS_READ) return ctx.dispatch('machine', name, input); // RW5: the spine's
        if (name !== 'session.status') return ctx.dispatch('engine-host', name, input);
        const app = input.appSessionId as string;
        this.#unknown.delete(app);
        const answer = await ctx.dispatch('engine-host', name, input);
        if (!answer.ok && unknownSession(answer.error, app)) this.#unknown.add(app);
        return answer;
      },
      log: (line) => ctx.log(`endpoint: ${line}`),
      backlogBytes: ctx.backlogBytes,
      available: false, // none is when the endpoint starts; `onAttachment` says each change
      opens: () => ctx.engineHostLists?.(ENGINE_OPENING_CAPABILITY) === true, // RW5
      firsts: () => ctx.engineHostLists?.(ENGINE_FIRST_ANSWER_CAPABILITY) === true, // RW10 G13
      inOneBytes: 32 * 1024, // RW5: a third of what a channel starts with on its way (RW7); unpacked, a long return takes a round trip for each such window
      panels: true, // P5 O7 M8: the session's operations and panels' changes, as parts of their own
    });
  }

  open(sub: SessionSubscription): void {
    const stream: StreamState = { answered: false, openings: 0 };
    this.#states.set(sub, stream);
    const stopped = sub.view === 'cards' && this.#ctx.sheetCardsListed?.(sub.channel) === true ? (reason: 'unavailable' | 'behind') => this.#stopped(sub, reason, stream) : null;
    const handle = this.#streams.openStream({ app: sub.session.id, cursor: sub.cursor === null ? null : { epoch: sub.cursor.epoch, seq: sub.cursor.seq, ...(sub.cursor.idx === undefined ? {} : { idx: sub.cursor.idx }) }, view: sub.view, from: 'start', light: sub.light, first: sub.first, build: sub.build }, sinkOf(sub, stopped, stream, () => (this.#unknown.has(sub.session.id) ? 'not-running' : 'service')));
    this.#handles.set(sub, handle);
    // Room to send more (credit came, the device took its stream, a hold ended): the journal reads on.
    sub.onRoom = () => this.#streams.room(handle);
  }

  close(sub: SessionSubscription): void {
    const handle = this.#handles.get(sub);
    if (handle === undefined) return;
    this.#handles.delete(sub);
    this.#stoppedSent.delete(sub);
    this.#states.delete(sub);
    sub.onRoom = null;
    this.#streams.closeStream(handle);
    if (![...this.#handles.keys()].some((other) => other.session.id === sub.session.id)) this.#unknown.delete(sub.session.id);
  }

  stop(): void {
    for (const sub of [...this.#handles.keys()]) this.close(sub);
  }

  /** Whether lane B events are available (`onAttachment`): an app's attachment, or `mawsd`'s permanent link (P5 O3-D M3). */
  attachment(attached: boolean): void {
    if (attached && !this.#available) this.#opening(); // every stream catches up (SessionStreams' `available`)
    this.#available = attached;
    this.#streams.available(attached);
  }

  /** RW4: the engine-host link dropped: no stream is vouched for until it streams again (`relinked`). */
  unlinked(): void {
    this.#streams.unlinked();
  }

  /** The engine-host link streams again (`onUpstream {connected: true}`; P5 O3-D D41): every stream catches up from its cursor. */
  relinked(): void {
    if (this.#available) this.#opening(); // as SessionStreams' `relinked`, which opens nothing while events are away
    this.#streams.relinked();
  }

  /** C6.3 (V13): the streams (of `app`; all of them) are set on an opening, which supersedes any probe they wait on. */
  #opening(app?: string): void {
    for (const [sub, state] of this.#states) if (app === undefined || sub.session.id === app) state.openings += 1;
  }

  /**
   * C6.3 (V13): a `cards` stream ended before it was answered, on a channel where both listed `rl2.sheet-cards`: kept
   * open, answered with an empty set, where the engine host says once more that it holds no such session. An opening
   * begun while the status was asked (a launch showed), published or still reading, supersedes the probe, whatever it
   * hears: that opening answers the reader, or fails and asks again.
   */
  async #stopped(sub: SessionSubscription, reason: 'unavailable' | 'behind', stream: StreamState): Promise<void> {
    if (reason !== 'unavailable') return sub.end(reason);
    const opening = stream.openings;
    let answer;
    try {
      answer = await this.#ctx.dispatch('engine-host', 'session.status', { appSessionId: sub.session.id });
    } catch (error) {
      this.#ctx.log(`endpoint: a stopped session's cards could not be asked of the engine host: ${(error as Error).message}`);
      answer = null;
    }
    if (sub.ended || !this.#handles.has(sub) || stream.answered || stream.openings !== opening) return;
    if (answer === null || answer.ok || !unknownSession(answer.error, sub.session.id)) return sub.end('unavailable', 'service');
    const at = { epoch: 'stopped', seq: 0 };
    if (this.#stoppedSent.has(sub)) return sub.ready(at); // answered so already: the stream opens itself when a launch shows
    this.#stoppedSent.add(sub);
    sub.subbed('snapshot', at);
    sub.snap(at, { pendingItems: [] }, 'cards');
    sub.ready(at);
  }

  /** A live engine-host event (`onEvent`). */
  event(owner: string, message: { name: string; payload: unknown }): void {
    // RW5: a row of the app's own, a side thread's, which the spine added to a session
    if (owner === 'machine' && message.name === 'session.eventBatch') {
      const { appSessionId, events } = message.payload as { appSessionId: AppSessionId; events: SessionEvent[] };
      if (events.some((event) => isAppSynthesised(appSessionId, event))) this.#streams.rowsChanged(appSessionId);
    }
    if (owner !== 'engine-host') return;
    // C6.3 (V13): a status of a session opens its streams that stand on no launch of it (SessionStreams' `#live`)
    const { payload } = message;
    if (message.name === 'session.status' && isObject(payload) && typeof payload.appSessionId === 'string' && isObject(payload.status)) this.#opening(payload.appSessionId);
    this.#streams.liveEvent(message.name, message.payload);
  }
}

/** A subscription as the stream's reader: its messages, with `paused` and `resumed` as its control messages. */
function sinkOf(sub: SessionSubscription, stopped: ((reason: 'unavailable' | 'behind') => Promise<void>) | null, stream: StreamState, why: () => EndedWhy): StreamSink {
  return {
    get ended() {
      return sub.ended;
    },
    get backlog() {
      return sub.backlog;
    },
    subbed: (mode, at) => {
      stream.answered = true; // C6.3 (V13)
      sub.subbed(mode, at);
    },
    snap: (at, values, kind) => sub.snap(at, values, kind),
    opening: (at, state, opening) => sub.packed(at, { ...state, opening }), // RW5: its text unread, as the engine host said it; the other Mac checks it (`spelled`)
    ev: (at, event) => sub.ev(at, event),
    paused: () => sub.paused('no-app'),
    resumed: () => sub.control({ t: 'resumed', sub: sub.id }),
    ready: (at, unknown) => sub.ready(at, unknown),
    unready: () => void sub.unready(),
    stalled: () => sub.stalled(),
    end: (reason) => (stopped === null || stream.answered ? sub.end(reason, reason === 'unavailable' ? why() : undefined) : void stopped(reason)),
  };
}
