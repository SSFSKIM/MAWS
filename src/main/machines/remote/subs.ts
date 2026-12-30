// The RL2 link's subscriptions (P5 O7 M1, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Subscriptions";
// RL3, RL §4.4): one entry per subscription, under an id that stays the same on every channel, so a lane A read can name
// it in `input.sub` after a reconnect.
//
// The cursor is what a resubscribe sends: the position of the last `ev` delivered to the sink. A `subbed {mode: 'replay'}`
// keeps it; a `subbed {mode: 'snapshot' | 'missing'}` moves it to the `subbed` position only once the snapshot that
// follows has arrived whole, so a drop in the middle of a snapshot asks again from where the sink stood. A replace-whole
// `snap` after that (lane B's parts, a cards set) doesn't move it. An `ev` at or before the last delivered position of its
// epoch is dropped (`(seq, idx ?? -1)`): the endpoint guarantees no repeat, and this is a defence.
//
// `snap` pages carry a JSON value's text: the pages `0..last` of one position are joined and parsed; a page out of order,
// or of another position, discards the assembly (the endpoint sends replace-whole state again on every resume). Each
// delivered `ev` and `snap` costs its message's UTF-8 JSON length, as the endpoint charges it, and goes back as `credit`
// in batches: the sink is in-process, so delivery is consumption.
//
// The order at a channel (RW4): what is on screen, and the machine's feeds a waiting request is heard on (`attention`,
// `sheet`), subscribe first; everything else once each of those was served (its `ready`; from an endpoint that sends none,
// its first whole state), ended, or BACKGROUND_WAIT_MS passed, whichever is first. So a background view never contends
// with the one a person waits for, and a slow one holds up nobody. `turn` gives a read of a background view that moment.
//
// P5 O15 M2b §H: each `subbed` is a line with its mode, its position and the cursor the `sub` on this channel asked
// from, and so is the first delivery after it (the first `ev` after a replay, the first whole snapshot after a snapshot
// or a missing), once on a channel: the wake's bound is read off `subbed`, and when content resumed off the second.
import { base64urlEncode, SUB_CREDIT_MAX, type Cursor, type EndedWhy, type DeviceMessage, type EndpointMessage, type SessionFeed, type SessionRef } from '../../../../apps/org-protocol/src/index.ts';
import { basisOf, type OpeningBasis } from '@shared/graph/opening-basis';
import { FIRST_ANSWER_CAPABILITY } from '@shared/graph/light-event';
import { MACHINE_SAYS_CAPABILITY } from '@shared/machine/says';
import { MAX_SUBS, type RemoteTiming } from './timing';

/**
 * A session's stream, or one of the machine's feeds (P5 O7 M4 and M6, §R), each sent only to a peer that listed
 * `rl2.feeds` (an older endpoint would read a `checkout` feed as the session's own stream, and close the channel on an
 * `attention` one); for any other the subscription ends `not-offered`, never sent. Every opening of a feed is a snapshot,
 * so a feed resubscribes with no cursor and its `view` is not sent.
 */
export type SubscribeRequest = SessionSubscribeRequest | MachineFeedRequest;
export interface SessionSubscribeRequest {
  session: SessionRef;
  view?: 'full' | 'cards';
  cursor?: Cursor | null;
  /**
   * P5 O7 M4: the session's `checkout` feed rather than its stream. P5 O17 M9a: its `browser.inventory` feed (behind
   * `rl2.browser-screencast`): the agent's tabs on it, a BrowserInventory as the `snapshot` at each opening and as each
   * later `event`, every one complete, stamped with the epoch a screencast open names.
   */
  feed?: SessionFeed;
  /**
   * 2026-11-06: one subagent's transcript of a lane A session's `full` stream, sent only to an endpoint that listed
   * `rl2.agent-scope` (an older one would pass the field by and serve the main transcript); for any other the
   * subscription ends `not-offered`, never sent.
   */
  agentId?: string;
  /**
   * RW5: its sink takes the launch as one `opening` in the state a snapshot starts from. Asked of an endpoint that listed
   * `rl2.light-opening`, for a lane B session's `full` stream; from any other, and where the engine host there has none to
   * give, the state comes without one and the launch's events follow it.
   * RW10 G13: `first`, and that opening bounded, of an endpoint that listed `rl2.first-answer`. `build`: the engine host's
   * whose places the sink holds, where `cursor` is one it was given. Places of a build are good for an endpoint that reads
   * whose they are, so one that doesn't list the name is asked for all of it anew.
   */
  light?: true;
  first?: true;
  build?: string | null;
}
/**
 * P5 O7 M6: the machine's `attention` feed, which names no session; M5a's `artifacts` feed (behind `rl2.artifacts`) the
 * same. P5 O8 M7b: a project's `channel` feed (behind `rl2.channel`) names its project, and no other feed does. The
 * question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, §Q2, Z3): the machine's
 * `sheet` feed (behind `rl2.sheet`) names none either. Its gate is here and not in the adapter alone, since this table
 * sends a kept subscription again on every channel by itself: an endpoint older than the name closes the channel on it.
 */
export type MachineFeedRequest = { feed: 'attention' | 'artifacts' | 'sheet' | 'summaries' /* RW10 G3 */ | 'machine' /* RW11 H1: what the machine says of itself, behind `rl2.machine-says` */; project?: undefined; session?: undefined; view?: undefined; cursor?: undefined } | { feed: 'channel'; project: string; session?: undefined; view?: undefined; cursor?: undefined } | { feed: 'folder'; folder: string; project?: undefined; session?: undefined; view?: undefined; cursor?: undefined };
export interface SubscriptionSink {
  /** A snapshot or missing starts the stream over from `at`. */
  subbed(mode: 'replay' | 'snapshot' | 'missing', at: Cursor): void;
  /** One whole snapshot or replace-whole part, its pages joined and parsed. */
  snapshot(at: Cursor, value: unknown): void;
  /** Lane B: a SessionEvent (or `{ omitted: 'too-large', bytes }`); lane A: one sminos plane message. */
  event(at: Cursor, body: unknown): void;
  /**
   * RW4, from an endpoint that listed `rl2.ready-mark`: everything up to `at` was delivered, but the parts of the state
   * `missing` names, which the machine couldn't read.
   */
  ready?(at: Cursor, missing: readonly string[]): void;
  /** The endpoint's ('no-app', RW4's 'service') or the link's ('offline'). */
  paused(reason: string): void;
  resumed(): void;
  /** Final; the link won't resume it. `why` where the endpoint said it (RW4). */
  ended(reason: string, why?: EndedWhy): void;
}
export interface SubscribeOptions {
  /** RW4: whether its view is on screen, read at each channel: it goes before the rest. */
  first?(): boolean;
}
export interface Subscription {
  /** Stable across channels; a lane A read names it in input.sub. */
  readonly id: string;
  cursor(): Cursor | null;
  /** Sends unsub. */
  close(): void;
}

export interface SubTableDeps {
  /** Sends on the current channel; false when none is current. */
  send(message: DeviceMessage): boolean;
  current(): boolean;
  /** RW4: the subscriptions that waited their turn on this channel went. */
  wentOn?(): void;
  /** The capabilities the current channel's peer listed in `h2`; null while none is current (P5 O7 M4: feeds). */
  peerCapabilities(): readonly string[] | null;
  timing: RemoteTiming;
  log(line: string): void;
}

type Entry = {
  id: string;
  request: SubscribeRequest;
  sink: SubscriptionSink;
  /** What a resubscribe sends. */
  cursor: Cursor | null;
  /** The last position delivered in its epoch, below which an `ev` is a repeat. */
  floor: Cursor | null;
  /** RW10 G13: a cursor of an opening, even a legacy one, is not a journal fallback. */
  basis: OpeningBasis | null;
  /** A snapshot's position, taken as the cursor when the snapshot that follows the `subbed` is whole. */
  pending: Cursor | null;
  assembly: { at: Cursor; next: number; bodies: string[]; size: number } | null;
  /** Bytes delivered and not yet returned as credit. */
  owed: number;
  creditTimer: ReturnType<typeof setTimeout> | null;
  pausedOffline: boolean;
  ended: boolean;
  /** The cursor the `sub` on this channel carried (null for none), for its `subbed` line. */
  asked: Cursor | null;
  /** The first delivery the line after a `subbed` waits for on this channel, or null once written. */
  firstOwed: 'event' | 'snapshot' | null;
  first: (() => boolean) | null;
  /** RW4: it waits for those ahead of it on this channel: its `sub` has not gone. */
  behind: boolean;
};

const same = (a: Cursor, b: Cursor) => a.epoch === b.epoch && a.seq === b.seq && (a.idx ?? -1) === (b.idx ?? -1);
/** Whether `at` is at or before `floor` within the same epoch. */
const atOrBefore = (at: Cursor, floor: Cursor | null) => floor !== null && at.epoch === floor.epoch && (at.seq < floor.seq || (at.seq === floor.seq && (at.idx ?? -1) <= (floor.idx ?? -1)));
const cursorOf = (m: { epoch: string; seq: number; idx?: number }): Cursor => ({ epoch: m.epoch, seq: m.seq, ...(m.idx === undefined ? {} : { idx: m.idx }) });
/**
 * RW5: the most a snapshot's pages may come to, joined: above an opening at its own bound (OPENING_MAX_BYTES) with a queue
 * at its (20 MiB, in base64) and the catalog beside it, so no machine that keeps to those meets it.
 */
export const SNAPSHOT_MAX_CHARS = 64 * 1024 * 1024;
/**
 * RW5: how a `light` subscription ends here when its state can't be read (past the bound, a page missing, no JSON): the
 * machine is told to stop it, and its reader opens the session as before openings.
 */
export const UNREADABLE = 'unreadable';
const costOf = (message: EndpointMessage) => Buffer.byteLength(JSON.stringify(message), 'utf8');
/** A position as the lines write it: `<epoch>:<seq>:<idx or ->`. */
const positionOf = (at: Cursor | null) => (at === null ? 'none' : `${at.epoch}:${at.seq}:${at.idx ?? '-'}`);
/** What a subscription reads, as its lines name it: `session <lane>:<id>[ cards][ agent <id>]` or `feed <name>[ <whose>]`. */
function whatOf(request: SubscribeRequest): string {
  if (request.feed === undefined) return `session ${request.session.lane}:${request.session.id}${request.view === 'cards' ? ' cards' : ''}${request.agentId === undefined ? '' : ` agent ${request.agentId}`}`;
  if (request.feed === 'channel') return `feed channel ${request.project.slice(0, 8)}`;
  return request.session === undefined ? `feed ${request.feed}` : `feed ${request.feed} ${request.session.lane}:${request.session.id}`;
}

export class SubTable {
  readonly #entries = new Map<string, Entry>();
  readonly #deps: SubTableDeps;
  /** RW4: those the rest waits for on this channel, not served yet; null once the rest went. */
  #ahead: Set<Entry> | null = null;
  #aheadTimer: ReturnType<typeof setTimeout> | null = null;
  #turns: Array<() => void> = [];

  constructor(deps: SubTableDeps) {
    this.#deps = deps;
  }

  get size(): number {
    return this.#entries.size;
  }

  /** `ended` names the link's permanent end (`removed`, `closed`) when it holds one. */
  subscribe(request: SubscribeRequest, sink: SubscriptionSink, ended: 'removed' | 'closed' | null, options: SubscribeOptions = {}): Subscription {
    const id = base64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
    const entry: Entry = {
      id,
      request,
      sink,
      cursor: request.cursor ?? null,
      floor: request.cursor ?? null,
      basis: request.feed === undefined && request.first === true && request.cursor ? basisOf(request.session.id, { launchId: request.cursor.epoch, build: request.build }) : null,
      pending: null,
      assembly: null,
      owed: 0,
      creditTimer: null,
      pausedOffline: false,
      ended: false,
      asked: null,
      firstOwed: null,
      first: options.first ?? null,
      behind: false,
    };
    const subscription: Subscription = {
      id,
      cursor: () => entry.cursor,
      close: () => {
        if (entry.ended) return;
        const sent = !entry.behind;
        this.#remove(entry);
        if (sent && this.#deps.current()) this.#deps.send({ t: 'unsub', sub: id });
      },
    };
    // Keep one place per machine report, including between an ending and its retry: a tab can otherwise
    // take the last place and silence that report for the rest of the channel.
    const reserved = new Set<SubscribeRequest['feed']>(['attention', 'machine', 'summaries']);
    reserved.delete(request.feed);
    if (this.#entries.size >= MAX_SUBS - reserved.size) {
      for (const held of this.#entries.values()) reserved.delete(held.request.feed);
    }
    const refusal = ended ?? (this.#entries.size >= MAX_SUBS - reserved.size ? 'busy' : null);
    if (refusal !== null) {
      entry.ended = true;
      queueMicrotask(() => sink.ended(refusal));
      return subscription;
    }
    this.#entries.set(id, entry);
    if (this.#deps.current()) this.#inTurn(entry);
    return subscription;
  }

  /**
   * A channel became current: every subscription again, from its cursor, with fresh credit, those on screen first.
   * `between`: what else goes ahead of the rest (a subscription made in it that is on screen is waited for too).
   */
  onCurrent(between: () => void = () => {}): void {
    this.#ahead = new Set();
    for (const entry of [...this.#entries.values()]) {
      entry.assembly = null;
      if (entry.pending !== null) entry.floor = entry.cursor; // that snapshot never came whole: what it stood for is still owed
      entry.pending = null;
      this.#dropCredit(entry);
      this.#inTurn(entry);
    }
    between();
    if (this.#ahead === null) return;
    if (this.#aheadTimer !== null) clearTimeout(this.#aheadTimer);
    this.#aheadTimer = setTimeout(() => this.#goOn(), this.#deps.timing.BACKGROUND_WAIT_MS);
    this.#served(null);
  }

  /** The channel ended: nothing waits for a turn on it. */
  onLost(): void {
    this.#goOn();
  }

  /** RW4: when a read of a view that is not on screen may go (one that is asks at once). */
  turn(): Promise<void> {
    return this.#ahead === null ? Promise.resolve() : new Promise((resolve) => this.#turns.push(resolve));
  }

  /** RW4: whether what is on screen is still being served on this channel, the rest waiting. */
  holding(): boolean {
    return this.#ahead !== null;
  }

  /** Whether subscription `id` waits its turn: a read naming it (lane A's) waits too, since the machine doesn't know it yet. */
  waiting(id: unknown): boolean {
    return typeof id === 'string' && this.#entries.get(id)?.behind === true;
  }

  #inTurn(entry: Entry): void {
    const { feed } = entry.request;
    const first = feed === 'attention' || feed === 'sheet' || entry.first?.() === true;
    entry.behind = this.#ahead !== null && !first;
    if (entry.behind) return;
    this.#ahead?.add(entry);
    this.#sub(entry);
  }

  #served(entry: Entry | null): void {
    if (entry !== null) this.#ahead?.delete(entry);
    // the timer is set once every subscription ahead was made
    if (this.#ahead?.size === 0 && this.#aheadTimer !== null) this.#goOn();
  }

  #goOn(): void {
    const waited = this.#ahead !== null;
    if (this.#aheadTimer !== null) clearTimeout(this.#aheadTimer);
    this.#aheadTimer = null;
    this.#ahead = null;
    for (const entry of [...this.#entries.values()]) {
      if (!entry.behind) continue;
      entry.behind = false;
      if (this.#deps.current()) this.#sub(entry);
    }
    if (waited && this.#deps.current()) this.#deps.wentOn?.();
    for (const go of this.#turns.splice(0)) go();
  }

  /** Whether the endpoint ends this subscription's openings with a mark. */
  #marked(entry: Entry): boolean {
    return entry.request.feed === undefined && this.#deps.peerCapabilities()?.includes('rl2.ready-mark') === true;
  }

  /** The link went `down` past its grace: each sink hears `paused('offline')` once. */
  onOffline(): void {
    for (const entry of [...this.#entries.values()]) {
      if (entry.pausedOffline) continue;
      entry.pausedOffline = true;
      entry.sink.paused('offline');
    }
  }

  /** The link ended for good. */
  close(reason: string): void {
    for (const entry of [...this.#entries.values()]) {
      this.#remove(entry);
      entry.sink.ended(reason);
    }
  }

  receive(message: EndpointMessage): void {
    if (!('sub' in message)) return;
    const entry = this.#entries.get(message.sub);
    if (entry === undefined) return;
    switch (message.t) {
      case 'subbed': {
        const at = cursorOf(message);
        entry.assembly = null;
        entry.pausedOffline = false;
        if (message.mode === 'replay') entry.pending = null;
        else {
          entry.pending = at;
          entry.floor = at;
        }
        entry.firstOwed = message.mode === 'replay' ? 'event' : 'snapshot';
        this.#deps.log(`subscription ${entry.id} ${whatOf(entry.request)}: subbed ${message.mode} at ${positionOf(at)}, asked from ${positionOf(entry.asked)}`);
        entry.sink.subbed(message.mode, at);
        if (message.mode === 'replay' && !this.#marked(entry)) this.#served(entry);
        return;
      }
      case 'snap':
        this.#owe(entry, costOf(message));
        return this.#page(entry, cursorOf(message), message.page, message.last, message.body);
      case 'ev': {
        this.#owe(entry, costOf(message));
        const at = cursorOf(message);
        if (atOrBefore(at, entry.floor)) return this.#deps.log(`subscription ${entry.id}: dropped a repeated event at ${at.epoch}:${at.seq}:${at.idx ?? '-'}`);
        if (this.#cutShort(entry)) return;
        entry.floor = at;
        entry.cursor = at;
        entry.pending = null;
        if (entry.firstOwed === 'event') this.#first(entry, 'event', at);
        return entry.sink.event(at, message.body);
      }
      case 'ready': {
        const at = cursorOf(message);
        if (this.#cutShort(entry)) return;
        this.#served(entry);
        // A snapshot whose pages were let go was never delivered: nothing vouches for what is held.
        if (entry.pending !== null) return this.#deps.log(`subscription ${entry.id}: ready at ${positionOf(at)} with its snapshot not whole; left out`);
        return entry.sink.ready?.(at, message.unknown ?? []);
      }
      case 'paused':
        return entry.sink.paused(message.reason);
      case 'resumed':
        return entry.sink.resumed();
      case 'ended':
        this.#remove(entry);
        return entry.sink.ended(message.reason, message.why);
    }
  }

  #sub(entry: Entry): void {
    const { request } = entry;
    const credit = this.#deps.timing.SUB_INITIAL_CREDIT;
    // RW7: the state of a view that is not on screen goes with the bulk
    const as = entry.first?.() === false && this.#deps.peerCapabilities()?.includes('rl2.paced') === true ? { as: 'bulk' as const } : {};
    entry.asked = request.feed === undefined ? entry.cursor : null;
    entry.firstOwed = null;
    // What the peer could not read never goes: the subscription ends here, as the endpoint would end a name it does not offer.
    const peers = this.#deps.peerCapabilities();
    if (request.feed === undefined) {
      const { agentId } = request;
      if (agentId !== undefined && peers?.includes('rl2.agent-scope') !== true) {
        this.#remove(entry);
        return void queueMicrotask(() => entry.sink.ended('not-offered'));
      }
      const light = request.light === true && peers?.includes('rl2.light-opening') === true;
      const first = light && request.first === true && peers.includes(FIRST_ANSWER_CAPABILITY);
      // A failed opening can leave a journal position without any opening to go on
      // from. Nor can an older peer vouch for a bounded position, or vice versa.
      const basis = entry.basis;
      if (request.first && (basis ? first !== (basis.build !== null) : light)) entry.basis = entry.cursor = entry.floor = entry.asked = null;
      // RW5: an opening is one state, read once whole: its credit is all it may need, so no page waits for a round trip
      return void this.#deps.send({ t: 'sub', sub: entry.id, session: request.session, ...(request.view === undefined ? {} : { view: request.view }), ...(agentId === undefined ? {} : { agentId }), ...(light && { light }), ...(first && { first, ...(entry.cursor !== null && basis?.build != null && { build: basis.build }) }), cursor: entry.cursor, credit: light ? SUB_CREDIT_MAX : credit, ...as });
    }
    const gated = request.feed === 'artifacts' ? 'rl2.artifacts' : request.feed === 'browser.inventory' ? 'rl2.browser-screencast' : request.feed === 'channel' ? 'rl2.channel' : request.feed === 'sheet' ? 'rl2.sheet' : request.feed === 'machine' ? MACHINE_SAYS_CAPABILITY : request.feed === 'folder' ? 'rl2.folders' : request.feed === 'summaries' ? 'rl2.summaries' : null;
    if (peers?.includes('rl2.feeds') !== true || (gated !== null && !peers.includes(gated))) {
      this.#remove(entry);
      return void queueMicrotask(() => entry.sink.ended('not-offered'));
    }
    // RW10: the items of the machine's terminal sessions too, from one that can also say what each of them asks
    const terminal = request.feed === 'attention' && peers.includes('rl2.whose-session') && peers.includes('rl2.terminal-requests');
    if (terminal) return void this.#deps.send({ t: 'sub', sub: entry.id, feed: request.feed, terminal, cursor: null, credit });
    if (request.feed === 'channel') return void this.#deps.send({ t: 'sub', sub: entry.id, feed: request.feed, project: request.project, cursor: null, credit });
    if (request.feed === 'folder') return void this.#deps.send({ t: 'sub', sub: entry.id, feed: request.feed, folder: request.folder, cursor: null, credit }); // RW9 F1
    if (request.session === undefined) return void this.#deps.send({ t: 'sub', sub: entry.id, feed: request.feed, cursor: null, credit });
    this.#deps.send({ t: 'sub', sub: entry.id, session: request.session, feed: request.feed, cursor: null, credit });
  }

  #page(entry: Entry, at: Cursor, page: number, last: boolean, body: unknown): void {
    if (page === 0 && this.#cutShort(entry)) return;
    if (page === 0) entry.assembly = { at, next: 0, bodies: [], size: 0 };
    const assembly = entry.assembly;
    if (assembly === null || page !== assembly.next || !same(at, assembly.at) || typeof body !== 'string') {
      return this.#unreadable(entry, `a snapshot page out of order (page ${page}); the assembly is discarded`);
    }
    assembly.size += body.length;
    if (assembly.size > SNAPSHOT_MAX_CHARS) {
      return this.#unreadable(entry, `a snapshot past ${SNAPSHOT_MAX_CHARS} characters; discarded`);
    }
    assembly.bodies.push(body);
    assembly.next += 1;
    if (!last) return;
    entry.assembly = null;
    let value: unknown;
    try {
      value = JSON.parse(assembly.bodies.join(''));
    } catch {
      return this.#unreadable(entry, 'a snapshot that does not parse; discarded');
    }
    if (entry.pending !== null) {
      entry.cursor = entry.pending;
      entry.pending = null;
      const opening = (value as { opening?: { launchId?: unknown; build?: unknown } } | null)?.opening;
      entry.basis = entry.request.feed === undefined && entry.request.first && opening?.launchId === at.epoch
        ? basisOf(entry.request.session.id, { launchId: at.epoch, build: typeof opening.build === 'string' ? opening.build : null })
        : null;
    }
    if (entry.firstOwed === 'snapshot') this.#first(entry, 'snapshot', at);
    entry.sink.snapshot(at, value);
    if (!this.#marked(entry)) this.#served(entry);
  }

  /** Whether another message came before a `light` opening's last page: what follows would stand for one never read. */
  #cutShort(entry: Entry): boolean {
    if (entry.assembly === null || entry.request.feed !== undefined || entry.request.light !== true) return false;
    this.#unreadable(entry, 'a snapshot cut short by what came after it; discarded');
    return true;
  }

  #unreadable(entry: Entry, why: string): void {
    entry.assembly = null;
    this.#deps.log(`subscription ${entry.id}: ${why}`);
    if (entry.request.feed !== undefined || entry.request.light !== true) return;
    this.#remove(entry);
    this.#deps.send({ t: 'unsub', sub: entry.id });
    entry.sink.ended(UNREADABLE);
  }

  /** The first delivery after this channel's `subbed`: when the subscription's content resumed. */
  #first(entry: Entry, what: 'event' | 'snapshot', at: Cursor): void {
    entry.firstOwed = null;
    this.#deps.log(`subscription ${entry.id} ${whatOf(entry.request)}: first ${what} after subbed, at ${positionOf(at)}`);
  }

  #owe(entry: Entry, bytes: number): void {
    entry.owed += bytes;
    if (entry.owed >= this.#deps.timing.CREDIT_BATCH_BYTES) return this.#flush(entry);
    entry.creditTimer ??= setTimeout(() => this.#flush(entry), this.#deps.timing.CREDIT_BATCH_MS);
  }

  #flush(entry: Entry): void {
    if (entry.creditTimer !== null) clearTimeout(entry.creditTimer);
    entry.creditTimer = null;
    while (entry.owed > 0 && !entry.ended) {
      const bytes = Math.min(entry.owed, SUB_CREDIT_MAX);
      if (!this.#deps.send({ t: 'credit', sub: entry.id, bytes })) break;
      entry.owed -= bytes;
    }
    entry.owed = 0;
  }

  /** A new channel's `sub` grants fresh credit: what the old one was owed is not returned. */
  #dropCredit(entry: Entry): void {
    if (entry.creditTimer !== null) clearTimeout(entry.creditTimer);
    entry.creditTimer = null;
    entry.owed = 0;
  }

  #remove(entry: Entry): void {
    entry.ended = true;
    this.#dropCredit(entry);
    this.#entries.delete(entry.id);
    this.#served(entry);
  }
}
