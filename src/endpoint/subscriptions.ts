// Subscriptions (O10 M8; RL3, RL §4.4; Interfaces §B): a device subscribes to a lane A or lane B session with a cursor,
// is answered `subbed` (`replay`, `snapshot` or `missing`), then gets the session's stream under the byte credit it
// grants, for as long as it keeps the grade the subscription needs. The planes run the streams (plane-a.ts: sminos's
// session plane over RL10; plane-b.ts: the engine host's events); this file keeps the table and what every subscription
// shares.
//
// The table. A `sub` is registered when it arrives, before it is authorized (authorization reads asynchronously, so the
// device's `credit` or `unsub` can come first), and handed to its plane once the gate lets it through; a refusal ends it
// (`ended {reason}`). A `sub` that names a subscription the channel already holds replaces it. A channel holds at most
// `MAX_SUBS` (`busy` past it): each lane A one holds an upstream subscription in sminos.
//
// The stream. What a subscription carries goes out in order through one outbox: `subbed`, which costs nothing, then
// `snap` pages and `ev`s, each costing its message's bytes against the credit (initially the `sub`'s, topped up by
// `credit`, never above SUB_CREDIT_MAX). A message goes while any credit is left, so one larger than the credit still
// goes once and the credit runs negative until topped up. The outbox drains through the channel's stream window
// (stream-window.ts), which keeps only a small window of stream traffic in the channel's own queue, so control messages
// (`ack`, `done`, `result`, `caps`, `paused`, `resumed`, `ended`), sent on the channel directly, never wait behind the
// stream. A snapshot is replace-whole state: one JSON value, its text cut into `snap` pages of at most SNAP_PAGE_BYTES of
// plaintext each, `last` on the final one; the device joins the pages' bodies and reads them. A snapshot of a kind (a
// lane B part, a cards set) replaces one of its kind not yet begun, so while the device's credit is out only the latest
// of each kind waits; a snapshot begun is never cut. An `ev` whose message would be over the channel's limit goes as
// `{omitted: 'too-large', bytes}` at its cursor, so a cursor never skips. An `ev` true only while a condition stands
// (P5 O8 M6a: a record as the machine's owners read it, told to one of them) is checked again as it goes: one whose
// condition fell while it waited ends the subscription `behind`, so the device starts over rather than skip a cursor.
//
// Access is re-checked whenever it can change: on every change of a session's record (`RecordSource`) and every new
// head, each open subscription, and each lane A cursor a dropped channel left resumable, is authorized again. A
// subscription's stream is held from the change until a current check grants it, so nothing the session produces
// meanwhile reaches a viewer who lost it; a check that can't be answered now (`unavailable`) keeps it held and is tried
// again on RECHECK_RETRY_MS, and one still unanswered after the last ends the subscription `unavailable`, its resume
// authorized afresh. One that no longer qualifies ends `removed` and its upstream subscription and retained cursor are
// dropped, so a resume can't restore what was withdrawn. A device's lane B subscriptions count as interest
// (interest.ts).
//
// Feeds (P5 O7 M4, §R): a `sub` naming a feed is one of the table's subscriptions too, re-checked as any, and streamed by
// the feeds' plane (plane-feeds.ts); a session's `checkout` feed is no interest in its stream. The machine's `attention`
// feed (M6) names no session, so it has no target to re-check: its plane hears every change of access instead
// (`Plane.accessChanged`) and cuts what it carries to the member's sessions as it goes.
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q4): a `cards` subscription
// may carry a second stream beside its plane's, the session's sheet part (sheet-cards.ts: `SubscriptionsContext.parts`),
// opened once its plane has it and closed with it, and told of every change of access. The part's messages wait for the
// subscription's `subbed` (`whenSubbed`), and a plane that clears what is queued (`clear`, a stream past its backlog)
// tells it (`onCleared`), so the part queues its latest cut again rather than leave it dropped unsaid.
//
// P5 O15 M2b §H: each `subbed` queued is a line with its mode, its position, the cursor its `sub` asked from and the
// milliseconds since the table received that `sub` (§F's `J`), in the forms the app's own `subbed` line writes, so the
// two can be paired.
import { isMachineFeedSub, MESSAGE_MAX_BYTES, packMessage, SUB_CREDIT_MAX, type Cursor, type EndedWhy, type EndpointMessage, type PackedMessage, type RefusalReason, type SendAs, type SessionRef, type SessionSubMessage, type SubMessage, type CreditMessage, type UnsubMessage } from 'org-protocol';
import type { AuthorizeRequest, Decision, Who } from './authorize';
import type { RemoteChannel } from './channels';
import type { Granted } from './gate';
import type { Interest } from './interest';
import type { RecordSource, SessionTarget } from './sources';
import { StreamWindow, type StreamSource } from './stream-window';

/** A `snap` page's message is at most this many bytes of plaintext. */
export const SNAP_PAGE_BYTES = 256 * 1024;
/** RW5: one that goes packed, before it is: text deflates to a fifth or less, so it takes one frame. */
export const PACKED_PAGE_BYTES = 512 * 1024;
/** How many subscriptions one channel may hold at once. */
export const MAX_SUBS = 64;
export { STREAM_WINDOW_BYTES } from './stream-window';

export type Mode = 'replay' | 'snapshot' | 'missing';
/** Where a stream stands: lane A's `(epoch, seq)`, lane B's `(launchId, seq, idx)`. */
export type Position = { epoch: string; seq: number; idx?: number };

/**
 * A plane: lane A's or lane B's half of every subscription on its lane (each names its session: `SessionSubscription`),
 * or the feeds'.
 */
export interface Plane<S extends Subscription = Subscription> {
  /** An authorized subscription: answer it (`subbed`, or `end`) and stream to it. */
  open(sub: S): void;
  /** The subscription is over (unsubscribed, replaced, ended, its channel gone); `retain`: keep its cursor resumable. */
  close(sub: S, retain: boolean): void;
  /** The cursors a dropped channel left resumable, for the access re-check (lane A's). */
  retained?(): Array<{ key: string; session: SessionRef; view: 'full' | 'cards'; who: Who }>;
  /** A retained cursor that no longer qualifies: dropped. */
  forget?(key: string): void;
  /**
   * A session's record moved: what the plane carries of it (lane A cards' launch) goes again. Called after the table
   * held the session's subscriptions for their re-check, so it reaches a device only after a current grant.
   */
  recordChanged?(target: SessionTarget): void;
  /**
   * P5 O7 M6: access may have changed (a record moved, or a new head), for a subscription the table can't re-check by its
   * target (the machine's `attention` feed). Called after the table held what it re-checks.
   */
  accessChanged?(): void;
  /** RW6: a `checkout` feed was granted again, on `sub.target`, which may be another than before. */
  regranted?(sub: Subscription): void;
  stop(): void;
}

/**
 * A queued stream message: its credit cost (`subbed` costs none) and size; a snapshot page, its snapshot and kind; an
 * `ev` (or, the question sheet's C6.1, a snapshot's page) true only while a condition stands, that condition; RW5: one
 * that goes packed, what goes, null until it is made, which the stream waits for; `uncounted`, left out of the backlog.
 */
type Out = { message: EndpointMessage; packed?: PackedMessage | null; uncounted?: true; cost: number; bytes: number; group?: number; key?: string; stands?: () => boolean; lapsed?: () => void };
const backlogOf = (out: Out): number => (out.uncounted ? 0 : out.cost);

/** One subscription of one channel. */
/** Who holds a subscription's stream (`Subscription.hold`). */
// The question sheet's C8 (M4's fix round 2): `verify`, a sheet message's condition that found the record moved on the
// disk at the take, holding the stream while the record is read again
export type Holder = 'access' | 'sheet' | 'verify';

export class Subscription implements StreamSource {
  readonly id: string;
  readonly channel: RemoteChannel;
  readonly who: Who;
  /** Its session; null for the machine's own feeds (P5 O7 M6's `attention`, M5a's `artifacts`), which name none. */
  readonly session: SessionRef | null;
  readonly view: 'full' | 'cards';
  /** 2026-11-06 (`rl2.agent-scope`): the subagent whose transcript a lane A `full` stream carries; null for the main one. */
  readonly agentId: string | null;
  readonly cursor: Cursor | null;
  /** RW5: its device takes the launch as one opening, and what goes packed. */
  readonly light: boolean;
  /** RW10 G13: and a bounded one; `build`, the engine host's whose place its cursor is, where the device knows it. */
  readonly first: boolean;
  readonly build: string | null;
  /** RW4: both sides listed `rl2.ready-mark` on its channel: it is told where it stands current (`ready`), and why not. */
  readonly marked: boolean;
  /** The `sub` message it answers (a later `sub` of the same id replaces it); a feed's names it (`feed`). */
  readonly message: SubMessage;
  /** The session as authorization placed it, once authorized. */
  target: SessionTarget | null = null;
  /**
   * The plane's hook, run when there may be room to send more: credit came, the device took some of the stream, a hold
   * ended (lane B reads on from the journal; a stale lane A cards view sends its set). Once per turn, after it.
   */
  onRoom: (() => void) | null = null;
  /** C6.3: told when `clear()` dropped what was queued, so a second stream on it (the sheet part) queues its state again. */
  onCleared: (() => void) | null = null;
  #waking = false;
  /** C6.3: `subbed` was queued; what waits for it (`whenSubbed`) runs then. */
  #subbedSent = false;
  readonly #afterSubbed: Array<() => void> = [];
  #credit: number;
  readonly #out: Out[] = [];
  #backlog = 0;
  #packing = 0;
  #ended = false;
  /** RW7: a ready mark went: what comes now is what happens. */
  #opened = false;
  readonly #afterOpened: Array<(went: boolean) => void> = [];
  /**
   * Who holds it: its access re-check (`access`, also a machine feed's own standing), and C6.3's sheet part while it
   * prepares its check again (`sheet`). Nothing more goes while anyone does.
   */
  readonly #holds = new Set<Holder>();
  #groups = 0;
  /** The snapshot whose first page went and whose last hasn't: never cut, never replaced. */
  #started: number | null = null;
  readonly #window: StreamWindow;
  readonly #over: (sub: Subscription) => void;
  readonly #answered: (mode: Mode, at: Position) => void;

  constructor(channel: RemoteChannel, message: SubMessage, window: StreamWindow, over: (sub: Subscription) => void, answered: (mode: Mode, at: Position) => void, marked = false) {
    this.id = message.sub;
    this.channel = channel;
    this.who = { member: channel.member, device: channel.device, clientClass: channel.clientClass };
    this.session = isMachineFeedSub(message) ? null : message.session;
    this.view = isMachineFeedSub(message) ? 'full' : (message.view ?? 'full');
    this.agentId = isMachineFeedSub(message) ? null : (message.agentId ?? null);
    this.cursor = message.cursor;
    this.light = !isMachineFeedSub(message) && message.light === true;
    this.first = this.light && (message as SessionSubMessage).first === true;
    this.build = this.first ? ((message as SessionSubMessage).build ?? null) : null;
    this.message = message;
    this.#credit = Math.min(message.credit, SUB_CREDIT_MAX);
    this.#window = window;
    this.#over = over;
    this.#answered = answered;
    this.marked = marked;
  }

  get ended(): boolean {
    return this.#ended || this.channel.closed;
  }

  /** RW8: something of it is being packed, so what waits behind says nothing yet of the device's credit. */
  get packing(): boolean {
    return this.#packing > 0;
  }

  /** RW8: its device reads what comes packed (`packed`), whatever it asked for. */
  get readsPacked(): boolean {
    return this.channel.capabilities.includes('rl2.light-opening');
  }

  /** RW7 (X6): what opens a view that is not on screen, to its first ready mark, and its state go with the bulk; what happens in it later, and all of one that is, does not. */
  // RW11 H1: what the machine says of itself fits one frame and goes at once: it waits here, where it can be taken back, and nowhere behind
  get sendAs(): SendAs {
    if (this.message.feed === 'machine') return { flow: `sub:${this.id}`, as: 'live' };
    return { flow: `sub:${this.id}`, as: this.message.as === 'bulk' && (!this.#opened || this.#out[0]?.message.t === 'snap') ? 'bulk' : 'live', stream: true };
  }

  /** The stream's bytes queued and not yet sent; RW5: but for its openings, bounded where they are made, so that what waits behind one is held to the bound alone. */
  get backlog(): number {
    return this.#backlog;
  }

  credit(bytes: number): void {
    this.#credit = Math.min(this.#credit + bytes, SUB_CREDIT_MAX);
    this.#window.ready(this);
    this.#wake();
  }

  /** Its access is being checked again (or, `sheet`, its sheet part's check): the stream waits. */
  hold(by: Holder = 'access'): void {
    this.#holds.add(by);
  }

  /** A current decision granted it (or, `sheet`, the part's check is prepared): the stream goes on once no one holds it. */
  unhold(by: Holder = 'access'): void {
    if (!this.#holds.delete(by) || this.#holds.size > 0) return;
    this.#window.ready(this);
    this.#wake();
  }

  /** `subbed` in the stream's order: the position the stream goes on after. */
  subbed(mode: Mode, at: Position): void {
    if (this.ended) return;
    this.unready();
    const message: EndpointMessage = { t: 'subbed', sub: this.id, mode, ...at };
    this.#push({ message, cost: 0, bytes: byteLength(message) });
    this.#answered(mode, at);
    this.#subbedSent = true;
    for (const run of this.#afterSubbed.splice(0)) if (!this.ended) run();
  }

  /** C6.3: `run` once `subbed` is queued (now, if it is), so a second stream on the subscription never goes before it. */
  whenSubbed(run: () => void): void {
    if (this.ended) return;
    if (this.#subbedSent) run();
    else this.#afterSubbed.push(run);
  }

  /** RW5: `run` once its opening `went` to the device, or it ended before that; now where no mark says so. */
  whenOpened(run: (went: boolean) => void): void {
    if (this.#opened || this.ended || !this.marked) run(!this.ended);
    else this.#afterOpened.push(run);
  }

  /**
   * Replace-whole state at `at`, in pages. One of a `key` (a kind of state, which each one replaces whole) replaces any of
   * that key still wholly unsent: only the latest of each kind waits for the device's credit. With `stands` (the question
   * sheet's C6.1, §P6), every page may go only while it holds, as an `ev`'s: one taken when it no longer does ends the
   * stream `behind`.
   */
  snap(at: Position, value: unknown, key?: string, stands?: () => boolean): void {
    if (this.ended) return;
    // RW4: what it replaces may have been before a `ready` still unsent, which would then go ahead of the state it vouches for
    const marked = this.#out.findIndex((out) => out.message.t === 'ready');
    const moved = key !== undefined && marked >= 0 && this.#out.slice(0, marked).some((out) => out.key === key && out.group !== this.#started);
    if (key !== undefined) this.#unqueue((out) => out.key === key && out.group !== this.#started);
    const mark = moved ? this.unready() : null;
    const group = ++this.#groups;
    const text = JSON.stringify(value);
    for (const page of pagesOf(text, (body, n, last): EndpointMessage => ({ t: 'snap', sub: this.id, ...at, page: n, last, body }))) {
      const bytes = byteLength(page);
      this.#push({ message: page, cost: bytes, bytes, group, ...(key === undefined ? {} : { key }), ...(stands === undefined ? {} : { stands }) });
    }
    if (mark !== null) this.#push(mark);
  }

  /**
   * RW5: one value at `at`, its pages packed before they are sealed, for a device that reads them so. None replaces
   * another, and each costs the credit its JSON is, as the device counts it. `counted`: it is part of the backlog as any
   * state is; a lane B opening is not (`backlog`).
   */
  packed(at: Position, value: unknown, counted = false): void {
    if (this.ended) return;
    const group = ++this.#groups;
    for (const page of pagesOf(JSON.stringify(value), (body, n, last): EndpointMessage => ({ t: 'snap', sub: this.id, ...at, page: n, last, body }), PACKED_PAGE_BYTES)) {
      const bytes = byteLength(page);
      const out: Out = { message: page, packed: null, ...(counted ? {} : { uncounted: true }), cost: bytes, bytes, group };
      this.#push(out);
      this.#packing++;
      packMessage(page).then(
        (packed) => {
          this.#packing--;
          out.packed = packed;
          out.bytes = packed.packed.length;
          this.#window.ready(this);
        },
        () => this.end('unavailable'),
      );
    }
  }

  /**
   * RW4's ready mark, in the stream's order: everything the opening or the resume owed went before it, waiting requests
   * and state included, but for the parts `unknown` names. Free of credit, so it never waits on its own; only to a device
   * that listed it.
   */
  ready(at: Position, unknown: readonly string[] = []): void {
    if (this.ended || !this.marked) return;
    this.unready();
    const message: EndpointMessage = { t: 'ready', sub: this.id, ...at, ...(unknown.length === 0 ? {} : { unknown: [...unknown] }) };
    this.#push({ message, cost: 0, bytes: byteLength(message) });
  }

  /**
   * RW4: what runs the session stopped answering the endpoint: the view is told now (a control message, ahead of the
   * stream), and the next `ready` says it is over. A mark still queued is dropped: it would say so too early.
   */
  stalled(): void {
    if (this.marked) this.paused('service');
  }

  /** Nothing newer comes for now (`paused`). */
  paused(reason: string): void {
    this.unready();
    this.control({ t: 'paused', sub: this.id, reason });
  }

  /** Takes back a `ready` still unsent: what it vouched for is no longer all there is (the stream opens again, or pauses). */
  unready(): Out | null {
    const i = this.#out.findIndex((out) => out.message.t === 'ready');
    return i < 0 ? null : this.#out.splice(i, 1)[0];
  }

  /**
   * One message of the stream at `at`; with `stands`, one that may go only while it holds, else the stream ends `behind`,
   * or, with `lapsed` (RW6), it alone is dropped as its turn comes, and `lapsed` told.
   */
  ev(at: Position, body: unknown, stands?: () => boolean, lapsed?: () => void): void {
    let message: EndpointMessage = { t: 'ev', sub: this.id, ...at, body };
    let bytes = byteLength(message);
    if (bytes > MESSAGE_MAX_BYTES - 1024) {
      message = { t: 'ev', sub: this.id, ...at, body: { omitted: 'too-large', bytes } };
      bytes = byteLength(message);
    }
    this.#push({ message, cost: bytes, bytes, ...(stands === undefined ? {} : { stands }), ...(lapsed === undefined ? {} : { lapsed }) });
  }

  /** A control message, now: never behind the stream. */
  control(message: EndpointMessage): void {
    if (!this.ended) this.channel.send(message, this.sendAs);
  }

  /** A snapshot is part sent: its first page went and its last hasn't, so it can't be cut (P5 O7 M6). */
  get midSnapshot(): boolean {
    return this.#started !== null;
  }

  /** A snapshot of `key` queued and not yet begun is dropped (P5 O7 M6: one that no longer stands). */
  dropSnapshot(key: string): void {
    this.#unqueue((out) => out.key === key && out.group !== this.#started);
  }

  /** What is queued and unsent is dropped (the stream starts over), but for the rest of a snapshot already begun. */
  clear(): void {
    this.#unqueue((out) => out.group === undefined || out.group !== this.#started);
    if (!this.ended) this.onCleared?.();
  }

  /** The subscription ends with `reason` (`ended`), and `why` where the plane knows it (RW4); its plane lets go of it. */
  end(reason: RefusalReason | string, why?: EndedWhy): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#drop();
    if (!this.channel.closed) this.channel.send({ t: 'ended', sub: this.id, reason, ...(why === undefined || !this.marked ? {} : { why }) }, this.sendAs);
    this.#over(this);
  }

  /** Marks it over without a word (replaced, unsubscribed, its channel gone). */
  close(): void {
    this.#ended = true;
    this.#drop();
    this.channel.drop?.(this.sendAs.flow);
  }

  /** The stream window's turn: the next message, if the device's credit (and no hold) allows one. */
  next(): { message: EndpointMessage | PackedMessage; bytes: number } | null {
    if (this.ended || this.#holds.size > 0 || this.#out.length === 0) return null;
    const head = this.#out[0];
    if (head.packed === null || (head.cost > 0 && this.#credit <= 0)) return null;
    const stands = head.stands?.();
    // C8 (M4's fix round 2): a condition may hold the stream while what it needs is worked out: nothing goes, nothing ends
    if (this.#holds.size > 0) return null;
    if (stands === false && head.lapsed !== undefined) {
      this.#out.shift();
      this.#backlog -= backlogOf(head);
      head.lapsed();
      return this.next();
    }
    if (stands === false) {
      this.end('behind');
      return null;
    }
    this.#out.shift();
    if (head.message.t === 'ready') {
      this.#opened = true;
      for (const run of this.#afterOpened.splice(0)) run(true);
    }
    this.#backlog -= backlogOf(head);
    this.#credit -= head.cost;
    if (head.group !== undefined) this.#started = (head.message as { last?: boolean }).last === true ? null : head.group;
    this.#wake();
    return { message: head.packed ?? head.message, bytes: head.bytes };
  }

  /** Tells the plane there may be room, once per turn and outside the window's own loop. */
  #wake(): void {
    if (this.#waking) return;
    this.#waking = true;
    queueMicrotask(() => {
      this.#waking = false;
      if (!this.ended) this.onRoom?.();
    });
  }

  #push(out: Out): void {
    if (this.ended) return;
    this.#out.push(out);
    this.#backlog += backlogOf(out);
    this.#window.ready(this);
  }

  #unqueue(drop: (out: Out) => boolean): void {
    for (let i = this.#out.length - 1; i >= 0; i--) {
      if (!drop(this.#out[i])) continue;
      this.#backlog -= backlogOf(this.#out[i]);
      this.#out.splice(i, 1);
    }
  }

  #drop(): void {
    this.#afterSubbed.length = 0;
    for (const run of this.#afterOpened.splice(0)) run(false);
    this.#out.length = 0;
    this.#backlog = 0;
    this.#started = null;
  }
}

/** A subscription that names its session: a lane's stream, or a session's `checkout` feed. */
export type SessionSubscription = Subscription & { readonly session: SessionRef };

/** Whether `sub` names its session (every one but the machine's `attention` feed). */
export const namesSession = (sub: Subscription): sub is SessionSubscription => sub.session !== null;
/** C6.3: a session's `cards` view (no feed), which may carry the sheet part. */
const isCards = (sub: Subscription): sub is SessionSubscription => namesSession(sub) && sub.message.feed === undefined && sub.view === 'cards';

/** A re-check answered `unavailable` is tried again after each of these; still unanswered after the last, it ends. */
export const RECHECK_RETRY_MS: readonly number[] = [1000, 2000, 4000, 8000, 15000];
/** A stream message the channel's carrier hasn't taken within this ends the carrier (stream-window.ts). */
export const TRANSMIT_DEADLINE_MS = 30_000;

const OPENED_WITHIN_MS = 2_000;

/** C6.3: the sheet part a `cards` subscription may carry beside its plane's stream (sheet-cards.ts). */
export interface CardsParts {
  /** A `cards` subscription its plane has opened: the part decides whether its channel carries one. */
  open(sub: SessionSubscription): void;
  close(sub: SessionSubscription): void;
  /** Access may have changed (a record, a new head): what the parts queue is judged again now. */
  accessChanged(): void;
}

export type SubscriptionsContext = {
  authorize(request: AuthorizeRequest, who: Who, now: number): Promise<Decision>;
  /** C6.3: the sheet part of a `cards` subscription; absent, none. */
  parts?: CardsParts;
  /** RW4: both sides listed `rl2.ready-mark` on the channel; absent, never. */
  marks?(channel: RemoteChannel): boolean;
  /** Lane A's and lane B's sessions, and the feeds (P5 O7 M4). */
  planes: { A: Plane<SessionSubscription>; B: Plane<SessionSubscription>; feeds: Plane };
  interest: Interest;
  records: RecordSource;
  now(): number;
  log(line: string): void;
  /** The suites' seams: the re-check's retry delays, and a stuck send's deadline. */
  recheckRetryMs?: readonly number[];
  transmitDeadlineMs?: number;
};

export class Subscriptions {
  readonly #ctx: SubscriptionsContext;
  readonly #channels = new Map<RemoteChannel, Map<string, Subscription>>();
  readonly #windows = new Map<RemoteChannel, StreamWindow>();
  /** Re-checks begun per subscription or retained cursor: only the latest one's verdict is taken. */
  readonly #checks = new Map<unknown, number>();
  readonly #off: () => void;

  constructor(ctx: SubscriptionsContext) {
    this.#ctx = ctx;
    // RW10 X8: once sminos's word is whole again, no record is an answer
    const offSettled = ctx.records.onSettled?.(() => this.#ctx.planes.feeds.accessChanged?.()) ?? (() => {});
    // One listener, in this order: the re-check holds the session's subscriptions, then the plane refreshes what it
    // carries of the record, which so waits behind the hold (not on the order listeners were registered in).
    const offRecords = ctx.records.onChange((target) => {
      this.recheck(target);
      this.#ctx.planes[target.lane].recordChanged?.(target);
    });
    this.#off = () => (offSettled(), offRecords());
  }

  /** The channel's `sub` route: registered now, then `authorized` (the gate, which calls `start` or `refused`). */
  receive(channel: RemoteChannel, m: SubMessage, authorized: (channel: RemoteChannel, m: SubMessage) => void): void {
    const received = this.#ctx.now();
    if (channel.closed) return;
    let subs = this.#channels.get(channel);
    if (subs === undefined) {
      const mine = new Map<string, Subscription>();
      subs = mine;
      this.#channels.set(channel, mine);
      this.#windows.set(channel, new StreamWindow(channel, { deadlineMs: this.#ctx.transmitDeadlineMs ?? TRANSMIT_DEADLINE_MS, log: this.#ctx.log }));
      channel.onClose((reason) => this.#channelClosed(channel, mine, reason));
    }
    const before = subs.get(m.sub);
    if (before !== undefined) this.#close(before, false);
    if (subs.size >= MAX_SUBS) return void channel.send({ t: 'ended', sub: m.sub, reason: 'busy' });
    const answered = (mode: Mode, at: Position) => this.#ctx.log(`endpoint: channel ${channel.key} sub ${m.sub} ${whatOf(m)}: subbed ${mode} at ${positionOf(at)}, asked from ${positionOf(m.cursor)}, after ${Math.round(this.#ctx.now() - received)} ms`);
    subs.set(m.sub, new Subscription(channel, m, this.#windows.get(channel)!, (sub) => this.#ended(sub), answered, this.#ctx.marks?.(channel) === true));
    authorized(channel, m);
  }

  /** The gate's `sub` executor: the subscription authorized, to its plane. */
  start(channel: RemoteChannel, m: SubMessage, decision: Granted): void {
    const sub = this.#channels.get(channel)?.get(m.sub);
    if (sub === undefined || sub.message !== m || sub.ended) return;
    sub.target = decision.target ?? null;
    this.#toPlane(sub, (plane, s) => plane.open(s));
    if (isCards(sub) && !sub.ended) this.#ctx.parts?.open(sub);
    this.#report(channel);
  }

  /**
   * The gate refused it: it ends with the reason. A `sub` already replaced by a newer one of its id, or unsubscribed,
   * is answered nothing: an `ended` under its id would end the newer one at the device. RW4: `unavailable` here is the
   * machine's own service, which couldn't be asked who may read the session; not while the machine is only finding out
   * whose its sessions are (RW8), which is no trouble to tell of.
   */
  refused(channel: RemoteChannel, m: SubMessage, reason: string): void {
    const sub = this.#channels.get(channel)?.get(m.sub);
    if (sub === undefined || sub.message !== m) return;
    this.#channels.get(channel)?.delete(m.sub);
    sub.close();
    if (!channel.closed) channel.send({ t: 'ended', sub: m.sub, reason, ...(sub.marked && reason === 'unavailable' && this.#ctx.records.settling?.() !== true ? { why: 'service' as const } : {}) });
  }

  /** The channel's subscription `sub`, or null. */
  get(channel: RemoteChannel, sub: string): Subscription | null {
    return this.#channels.get(channel)?.get(sub) ?? null;
  }

  /**
   * RW5: once the channel's view of the lane B session `app` has its opening: what a device asks beside one is made after
   * it, or it would take the time of the processes that open it. At once where it has no such view; false where the view
   * ended before, or has not opened within OPENED_WITHIN_MS: then there is nothing to go beside.
   */
  whenOpened(channel: RemoteChannel, app: string): Promise<boolean> {
    const view = [...(this.#channels.get(channel)?.values() ?? [])].find((sub) => sub.light && namesSession(sub) && sub.message.feed === undefined && sub.session.lane === 'B' && sub.session.id === app);
    if (view === undefined) return Promise.resolve(!channel.closed);
    return new Promise((resolve) => {
      const late = setTimeout(() => resolve(false), OPENED_WITHIN_MS);
      late.unref?.();
      view.whenOpened((went) => (clearTimeout(late), resolve(went)));
    });
  }

  credit(channel: RemoteChannel, m: CreditMessage): void {
    this.#channels.get(channel)?.get(m.sub)?.credit(m.bytes);
  }

  unsub(channel: RemoteChannel, m: UnsubMessage): void {
    const sub = this.#channels.get(channel)?.get(m.sub);
    if (sub !== undefined) this.#close(sub, false);
    else channel.drop?.(`sub:${m.sub}`); // RW7: over here, its last bytes still on their turn
  }

  /**
   * Access may have changed (a record moved, `target`; a new head, everything): every open subscription, and every
   * retained cursor, on it is authorized again, and ends `removed` (or is dropped) when it no longer qualifies.
   */
  recheck(target?: SessionTarget): void {
    for (const subs of this.#channels.values()) {
      for (const sub of subs.values()) {
        if (sub.target === null || sub.ended || (target !== undefined && !concerns(sub.target, target, sub.message.feed === 'checkout'))) continue;
        // Uncertain until decided: what the session produces meanwhile waits, and goes only once a current check grants
        // it. One that can't be answered now (`unavailable`) stays held and is tried again; one never answered ends.
        sub.hold();
        this.#check(sub, sub.message, sub.who, (verdict, target) => (verdict === 'granted' ? this.#regranted(sub, target) : verdict === 'refused' ? sub.end('removed') : sub.end('unavailable', 'service')));
      }
    }
    for (const lane of ['A', 'B'] as const) {
      const plane = this.#ctx.planes[lane];
      for (const kept of plane.retained?.() ?? []) {
        if (target !== undefined && !(target.lane === kept.session.lane && (target.session === kept.session.id || (target.lane === 'B' && target.appSessionId === kept.session.id)))) continue;
        const message: SessionSubMessage = { t: 'sub', sub: kept.key, session: kept.session, view: kept.view, cursor: null, credit: 1 };
        // A retained cursor delivers nothing; its resume is authorized afresh. Only a refusal drops it.
        this.#check(kept.key, message, kept.who, (verdict) => verdict === 'refused' && plane.forget?.(kept.key));
      }
    }
    this.#ctx.planes.feeds.accessChanged?.();
    this.#ctx.parts?.accessChanged();
  }

  /**
   * A re-check granted `sub`, on `target`. A `checkout` feed goes on from the session it was granted on now: a terminal may
   * have taken over a session MAWS ran, or MAWS a terminal's, and the next change of its record must find the feed there.
   * One whose terminal session gave way to another engine session ends instead (2026-12-23, Binding 5).
   */
  #regranted(sub: Subscription, target: SessionTarget | undefined): void {
    const was = sub.target;
    if (sub.message.feed === 'checkout' && was !== null && target !== undefined) {
      if ((was.lane === 'A' || target.lane === 'A') && was.session !== target.session) return sub.end('unavailable');
      sub.target = target;
      this.#ctx.planes.feeds.regranted?.(sub);
    }
    sub.unhold();
  }

  stop(): void {
    this.#off();
    for (const [channel, subs] of this.#channels) {
      for (const sub of [...subs.values()]) this.#close(sub, false);
      this.#ctx.interest.closed(viewerOf(channel));
    }
    this.#channels.clear();
    this.#windows.clear();
    this.#ctx.planes.A.stop();
    this.#ctx.planes.B.stop();
    this.#ctx.planes.feeds.stop();
    this.#ctx.interest.stop();
  }

  /**
   * Authorizes `message` again for `who`, only the latest check of `key` counting. `granted` and `refused` are
   * decisions; an answer the endpoint can't give now (`unavailable`: the engine host away, a read timed out) is asked
   * again after each of the retry delays, and is `unanswered` after the last, as is a check that failed outright.
   */
  #check(key: unknown, message: SubMessage, who: Who, verdict: (verdict: 'granted' | 'refused' | 'unanswered', target?: SessionTarget) => void, attempt = 0): void {
    const n = attempt === 0 ? (this.#checks.get(key) ?? 0) + 1 : this.#checks.get(key)!;
    this.#checks.set(key, n);
    const current = () => this.#checks.get(key) === n && !(key instanceof Subscription && key.ended);
    const done = (answer: 'granted' | 'refused' | 'unanswered', target?: SessionTarget) => {
      this.#checks.delete(key);
      verdict(answer, target);
    };
    this.#ctx
      .authorize({ kind: 'sub', name: 'sub', input: message }, who, this.#ctx.now())
      .then((decision) => {
        if (!current()) return;
        if (decision.ok) return done('granted', decision.target);
        if (decision.reason !== 'unavailable') return done('refused');
        const retries = this.#ctx.recheckRetryMs ?? RECHECK_RETRY_MS;
        if (attempt >= retries.length) return done('unanswered');
        const timer = setTimeout(() => current() && this.#check(key, message, who, verdict, attempt + 1), retries[attempt]);
        timer.unref?.();
      })
      .catch((error: unknown) => {
        if (!current()) return;
        this.#ctx.log(`endpoint: a subscription's access could not be checked again: ${(error as Error).message}`);
        done('unanswered');
      });
  }

  /** A subscription ended by its plane (`end`): out of the table. */
  #ended(sub: Subscription): void {
    this.#checks.delete(sub);
    const subs = this.#channels.get(sub.channel);
    if (subs?.get(sub.id) === sub) subs.delete(sub.id);
    this.#toPlane(sub, (plane, s) => plane.close(s, false));
    if (isCards(sub)) this.#ctx.parts?.close(sub);
    this.#report(sub.channel);
  }

  #close(sub: Subscription, retain: boolean): void {
    this.#checks.delete(sub);
    const subs = this.#channels.get(sub.channel);
    if (subs?.get(sub.id) === sub) subs.delete(sub.id);
    sub.close();
    // Opened by its plane once authorized: a session's with its target; the machine's feed with none.
    if (sub.target !== null || isMachineFeedSub(sub.message)) this.#toPlane(sub, (plane, s) => plane.close(s, retain));
    if (isCards(sub)) this.#ctx.parts?.close(sub);
    this.#report(sub.channel);
  }

  /** A channel closed: its subscriptions end with it, a lane A cursor resumable for the window unless the device was removed. */
  #channelClosed(channel: RemoteChannel, subs: Map<string, Subscription>, reason: string): void {
    for (const sub of [...subs.values()]) this.#close(sub, reason !== 'removed');
    this.#channels.delete(channel);
    this.#windows.delete(channel);
    this.#ctx.interest.closed(viewerOf(channel));
  }

  /** The channel's lane B sessions, as its viewer's interest. */
  #report(channel: RemoteChannel): void {
    if (channel.closed) return;
    const sessions = [...(this.#channels.get(channel)?.values() ?? [])].flatMap((s) => (s.message.feed === undefined && s.message.session.lane === 'B' && s.target !== null && !s.ended ? [s.message.session.id] : []));
    this.#ctx.interest.report(viewerOf(channel), sessions);
  }

  /** `sub` to the plane that streams it: its lane's (a session's stream names its session), or the feeds'. */
  #toPlane(sub: Subscription, run: <S extends Subscription>(plane: Plane<S>, sub: S) => void): void {
    if (sub.message.feed === undefined && namesSession(sub)) run(this.#ctx.planes[sub.session.lane], sub);
    else run(this.#ctx.planes.feeds, sub);
  }
}

/** A position as the `subbed` line writes it: `<epoch>:<seq>:<idx or ->`, or `none`. */
const positionOf = (at: Position | null) => (at === null ? 'none' : `${at.epoch}:${at.seq}:${at.idx ?? '-'}`);

/**
 * What a `sub` reads, as the line names it: `session <lane>:<id>[ cards][ agent <id>]`, `feed <name>[ <lane>:<id>]`, or
 * `feed channel <the project's first 8>`.
 */
function whatOf(m: SubMessage): string {
  if (isMachineFeedSub(m)) return m.feed === 'channel' && m.project !== undefined ? `feed channel ${m.project.slice(0, 8)}` : `feed ${m.feed}`;
  if (m.feed !== undefined) return `feed ${m.feed} ${m.session.lane}:${m.session.id}`;
  return `session ${m.session.lane}:${m.session.id}${m.view === 'cards' ? ' cards' : ''}${m.agentId === undefined ? '' : ` agent ${m.agentId}`}`;
}

/** A channel as one viewer of OX5's union. */
export const viewerOf = (channel: RemoteChannel): string => `${channel.device}/${channel.key}`;

/**
 * Whether a record change of `changed` can move what `target` rests on. 2026-12-23: a `checkout` feed's (`eitherLane`),
 * whatever lane the change is on: a terminal may have taken its session over, or MAWS a terminal's.
 */
function concerns(target: SessionTarget, changed: SessionTarget, eitherLane: boolean): boolean {
  if (target.lane !== changed.lane && !eitherLane) return false;
  return target.session === changed.session || (target.appSessionId !== undefined && changed.lane === 'B' && changed.appSessionId !== '' && target.appSessionId === changed.appSessionId);
}

const byteLength = (message: unknown): number => Buffer.byteLength(JSON.stringify(message));

/**
 * `text` cut into pages whose whole message (`make`) is at most SNAP_PAGE_BYTES of JSON, never between the two halves of
 * a surrogate pair; at least one page.
 */
export function pagesOf<M>(text: string, make: (body: string, page: number, last: boolean) => M, limit = SNAP_PAGE_BYTES - 64): M[] {
  const pages: M[] = [];
  let at = 0;
  do {
    let n = Math.min(text.length - at, limit);
    for (;;) {
      if (n < text.length - at && isHigh(text.charCodeAt(at + n - 1))) n--;
      const bytes = byteLength(make(text.slice(at, at + n), pages.length, at + n >= text.length));
      if (bytes <= limit || n <= 1) break;
      n = Math.max(1, Math.floor((n * limit) / bytes) - 16);
    }
    pages.push(make(text.slice(at, at + n), pages.length, at + n >= text.length));
    at += n;
  } while (at < text.length);
  return pages;
}

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
