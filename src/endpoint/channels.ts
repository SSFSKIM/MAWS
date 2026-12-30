// The endpoint's channels (O10 M4; RL2, RL7, RL §4.5): one table of the devices' channels, whichever carrier brought
// them. A relayed channel is numbered by the hub (RL1's multiplex, hub-link.ts); a direct one is a WebSocket of the
// direct listener (direct-listener.ts). Both run the protocol package's `acceptChannel` against the endpoint's org view
// and then the same loop, so nothing above a channel knows its carrier.
//
// Admission is `acceptChannel`'s: the device's entry in the head (after any successors its `h3` carried, adopted on disk
// through the org view), of the class it claims, its channel key unrevoked, under a member still in the state; a device
// still missing behind its own `stateVersion` is closed `behind`. The table then checks the device once more against the
// head it registers under, sends `caps` (RL7's device half: the member's grades on the machine) as the channel's first
// message, which the device's `openChannel` resolves on, and sends it again whenever those grades change.
//
// A new head re-checks every channel synchronously, before anything else runs, and closes `removed` each whose device or
// key it no longer holds. `ping` is answered with `pong` (stamped with this machine's clock, P5 O7 M7); a channel silent for one ping period is pinged, and one that
// let two pings go unanswered is closed (`timeout`). While any channel is open the endpoint holds `mawsd`.
//
// The loop: `call`, `act`, `query`, `sub`, `credit` and `unsub` go to their routes (M5–M8 fill them; until then each
// request is refused `not-offered`, and a query answered `unavailable`), invoked one at a time in arrival order and not
// awaited, so a slow call holds nothing behind it; `state` is adopted through the org view; a kind this version doesn't
// know is ignored (OX1), and a known kind out of shape closes the channel (`malformed`).
//
// P5 O7 M3: the stream kinds go to the stream table (streams.ts), and every `caps` refresh (a grant kept or ended, an
// owner changed, a new head) authorizes its streams again (`refreshed`), as the subscriptions are at every new head.
//
// P5 O7 M2: each admitted channel is one asker on the machine, its `client` a `ClientRef` minted at admission
// (`<device>/<RL2 channel id>`) and ended at the channel's close, which every request it carries passes to `dispatch`, so
// whatever the machine keys by its asker (a watch, a hold) is released with the channel.
import {
  acceptChannel,
  ENGINE_OFFERS,
  keyId,
  readMessage,
  type ActMessage,
  type ByteDuplex,
  type CallMessage,
  type Channel,
  type ClientAnswerMessage,
  type ChannelMessage,
  type PackedMessage,
  type CreditMessage,
  type DeviceClass,
  type DeviceStreamMessage,
  type DevicePeer,
  type EndpointMessage,
  type MachineIdentity,
  type OrgState,
  type OrgView,
  type QueryMessage,
  type Right,
  type SendAs,
  type SubMessage,
  type UnsubMessage,
} from 'org-protocol';
import { endableClientRef, type ClientRef, type EndableClientRef } from '@shared/ipc/client';
import type { ChannelHandler } from './hub-link';

export type Carrier = 'relayed' | 'direct';

/** An admitted channel, as the routes see it. */
export interface RemoteChannel {
  /** `relayed:<the hub's number>` or `direct:<n>`. */
  readonly key: string;
  readonly carrier: Carrier;
  /** RL2's channel id (for logs). */
  readonly id: string;
  readonly member: string;
  readonly device: string;
  readonly clientClass: DeviceClass;
  /** The channel as the machine's asker (P5 O7 M2): passed to every `dispatch` its requests make, ended at its close. */
  readonly client: ClientRef;
  /** P5 O7 M5a: what the device listed in its `h1` (`rl2.bytes`: bytes.ts). */
  readonly capabilities: readonly string[];
  readonly closed: boolean;
  /**
   * Sends `message`; false once the channel is closed. It goes after everything sent before it, or, on a paced channel
   * (RW7), after what was sent before it `as` its flow: what is large waits its turn there, what is small goes at once.
   */
  send(message: EndpointMessage | PackedMessage, as?: SendAs): boolean;
  /**
   * `send`, resolved once the message is sealed onto the carrier and the carrier has room again (its send buffer under
   * its soft cap, send-buffer.ts), or the carrier has ended; false: the channel closed first. It never rejects. A subscription's stream goes
   * through it (stream-window.ts), so the channel's queue, and the socket under it, hold only a window of the stream.
   */
  transmit(message: EndpointMessage | PackedMessage, as?: SendAs): Promise<boolean>;
  /** RW7: both sides pace the channel (X6): how long the device has taken nothing of what is on its way. */
  readonly paced?: { readonly stalledMs: number } | null;
  /** RW7: the device let go of `flow`: what of it still waits its turn is dropped. */
  drop?(flow: string): void;
  close(reason: string): void;
  /**
   * Ends the carrier under the channel at once, with no sealed close: for a send that never completes, behind which a
   * sealed close would wait too. The channel closes with `reason`, so its subscriptions' cursors stay resumable.
   */
  terminate(reason: string): void;
  onClose(listener: (reason: string) => void): () => void;
}

/** The requests a channel carries, each to the milestone that answers it. */
export type ChannelRoutes = {
  call(channel: RemoteChannel, message: CallMessage): void;
  act(channel: RemoteChannel, message: ActMessage): void;
  query(channel: RemoteChannel, message: QueryMessage): void;
  sub(channel: RemoteChannel, message: SubMessage): void;
  credit(channel: RemoteChannel, message: CreditMessage): void;
  unsub(channel: RemoteChannel, message: UnsubMessage): void;
  /** P5 O7 M3: the stream kinds (§N), to the stream table. */
  stream(channel: RemoteChannel, message: DeviceStreamMessage): void;
  /** P5 O7 M5c: the device's answer to the client port's request (client-port.ts). */
  clientAnswer(channel: RemoteChannel, message: ClientAnswerMessage): void;
};

/** A carrier as a channel runs on it: RL2's duplex and, for one with a send buffer (CarrierDuplex), when it has room. */
type ChannelCarrier = ByteDuplex & { writable?(): Promise<void> };

/** Until a route is set, nothing is offered. */
const NOT_OFFERED: ChannelRoutes = {
  call: (channel, m) => void channel.send({ t: 'result', id: m.id, ok: false, error: { code: 'not-offered' } }),
  act: (channel, m) => void channel.send({ t: 'ack', opId: m.action.opId, state: 'refused', reason: 'not-offered' }),
  // Nothing can say whether an executing side holds it: ask later, never `not-received` (M7).
  query: (channel, m) => void channel.send({ t: 'queried', opId: m.opId, state: 'unavailable' }),
  sub: (channel, m) => void channel.send({ t: 'ended', sub: m.sub, reason: 'not-offered' }),
  credit: () => {},
  unsub: () => {},
  stream: (channel, m) => void (m.t === 'streamOpen' && channel.send({ t: 'streamRefused', id: m.id, reason: 'unavailable' })),
  // Nothing was asked of a channel the port does not serve.
  clientAnswer: () => {},
};

export type ChannelsContext = {
  /** The machine as `h2` signs it; null while the endpoint serves no channel (unenrolled, no head, stopped). */
  identity(): MachineIdentity | null;
  org(): OrgView | null;
  /** A device's `state`: verified and adopted as any delivery is (on disk, then applied, `adopted` among it). */
  adopt(states: unknown, transitions: unknown): Promise<unknown>;
  /** The member's grades on this machine: all three for an owner, else what a grant in force gives. */
  rights(member: string): Promise<Right[]>;
  hold(reason: string, standing?: boolean): () => void;
  counts(counts: { relayed: number; direct: number }): void;
  log(line: string): void;
  now?(): number;
  /** The silence before a ping, drawn anew each period from this range (RL §4.5's 5–7 s). */
  pingMs?: readonly [number, number];
  /**
   * The members' rights are read again (`refreshCaps`: a grant kept or ended, an owner changed, a new head): what rests
   * on them beyond `caps` is authorized again (P5 O7 M3: the open streams and the kept forwards).
   */
  refreshed?(): void;
  /** P5 O7 M5c: a channel admitted, `caps` sent, before any message of it is read (its client port target registered). */
  admitted?(channel: RemoteChannel): void;
};

export const PING_MS: readonly [number, number] = [5000, 7000];
/** RW7: what waits its turn on a paced channel, at most: answers asked for faster than the device takes them end it. */
export const UNSENT_MAX_BYTES = 32 * 1024 * 1024;

type Entry = {
  remote: Remote;
  channel: Channel;
  peer: DevicePeer;
  /** The key id of the channel key the device signed `h3` with. */
  kid: string;
  /** The machine key `h2` was signed with. */
  machinePub: string;
  /** The grades `caps` last said; one refresh at a time, in order. */
  grades: Right[];
  offers?: string[];
  caps: Promise<void>;
  heard: boolean;
  unanswered: number;
  timer: ReturnType<typeof setTimeout> | null;
};

class Remote implements RemoteChannel {
  readonly #channel: Channel;
  readonly #io: ChannelCarrier;
  readonly #log: (line: string) => void;
  readonly key: string;
  readonly carrier: Carrier;
  readonly member: string;
  readonly device: string;
  readonly clientClass: DeviceClass;
  readonly capabilities: readonly string[];
  readonly #client: EndableClientRef;

  constructor(key: string, carrier: Carrier, channel: Channel, io: ChannelCarrier, peer: DevicePeer, log: (line: string) => void) {
    this.key = key;
    this.carrier = carrier;
    this.#channel = channel;
    this.#io = io;
    this.member = peer.member;
    this.device = peer.device;
    this.clientClass = peer.clientClass;
    this.capabilities = [...peer.capabilities];
    this.#log = log;
    // The RL2 channel id is fresh per handshake, so no later channel (a hub number given again) shares the ref's id.
    this.#client = endableClientRef(`${peer.device}/${channel.id}`);
    channel.onClose(() => this.#client.end());
  }

  get client(): ClientRef {
    return this.#client;
  }

  get id(): string {
    return this.#channel.id;
  }

  get closed(): boolean {
    return this.#channel.closed;
  }

  get paced(): { readonly stalledMs: number } | null {
    return this.#channel.paced ?? null;
  }

  drop(flow: string): void {
    this.#channel.drop?.(flow);
  }

  send(message: EndpointMessage | PackedMessage, as?: SendAs): boolean {
    if (this.#channel.closed) return false;
    void this.#sent(message, as);
    return true;
  }

  async transmit(message: EndpointMessage | PackedMessage, as?: SendAs): Promise<boolean> {
    if (this.#channel.closed || !(await this.#sent(message, as))) return false;
    await this.#io.writable?.();
    return true;
  }

  /** Whether it went. */
  #sent(message: EndpointMessage | PackedMessage, as?: SendAs): Promise<boolean> {
    const sent = this.#channel.send(message, as).then(
      () => true,
      (error: Error & { reason?: string }) => {
        if (!this.#channel.closed && error.reason !== 'dropped') this.#log(`endpoint: a \`${message.t}\` could not be sent on channel ${this.key}: ${error.message}`);
        return false;
      },
    );
    if ((this.#channel.paced?.held ?? 0) > UNSENT_MAX_BYTES) {
      this.#log(`endpoint: channel ${this.key} holds more than ${UNSENT_MAX_BYTES} bytes its device hasn't taken; ended`);
      this.close('overflow');
    }
    return sent;
  }

  close(reason: string): void {
    this.#channel.close(reason);
  }

  terminate(reason: string): void {
    this.#io.close(reason);
  }

  onClose(listener: (reason: string) => void): () => void {
    return this.#channel.onClose((reason) => listener(reason));
  }
}

/** How a carrier sends: its socket's send and close, and, where it keeps a send buffer (send-buffer.ts), that buffer's state. */
export type CarrierOut = {
  send(bytes: Uint8Array): void;
  close(reason: string): void;
  /** Resolves once the carrier has room again (under its soft cap), or `signal` aborts (the wait unregistered). */
  writable?(signal: AbortSignal): Promise<void>;
  /** The bytes it holds unsent. */
  buffered?(): number;
};

/** A carrier's two directions as RL2 needs them: what it delivered and how it ended, and how to send and close. */
export class CarrierDuplex implements ByteDuplex {
  readonly #out: CarrierOut;
  readonly #bytes: Array<(bytes: Uint8Array) => void> = [];
  readonly #ends: Array<(reason: string) => void> = [];
  readonly #waiting: Uint8Array[] = [];
  /** Aborted at the carrier's end: every wait for room it still has is let go. */
  readonly #ending = new AbortController();
  #ended: string | null = null;

  constructor(out: CarrierOut) {
    this.#out = out;
  }

  /** The bytes the carrier holds unsent. */
  get buffered(): number {
    return this.#out.buffered?.() ?? 0;
  }

  send(bytes: Uint8Array): void {
    if (this.#ended === null) this.#out.send(bytes);
  }

  /** Resolves once the carrier has room again, or has ended: what a channel's stream waits on (`transmit`). */
  writable(): Promise<void> {
    return this.#ended === null ? (this.#out.writable?.(this.#ending.signal) ?? Promise.resolve()) : Promise.resolve();
  }

  /** Closes the carrier; what reads it (a handshake waiting for its next message) learns it ended. */
  close(reason: string): void {
    if (this.#ended !== null) return;
    this.#ended = reason;
    this.#ending.abort();
    this.#out.close(reason);
    for (const listener of this.#ends) listener(reason);
  }

  onBytes(listener: (bytes: Uint8Array) => void): void {
    this.#bytes.push(listener);
    for (const bytes of this.#waiting.splice(0)) listener(bytes);
  }

  onClose(listener: (reason: string) => void): void {
    this.#ends.push(listener);
  }

  /** A message the carrier delivered; held until something listens. */
  deliver(bytes: Uint8Array): void {
    if (this.#ended !== null) return;
    if (this.#bytes.length === 0) this.#waiting.push(bytes);
    for (const listener of this.#bytes) listener(bytes);
  }

  /** The carrier ended from the other side or the transport. */
  end(reason: string): void {
    if (this.#ended !== null) return;
    this.#ended = reason;
    this.#ending.abort();
    for (const listener of this.#ends) listener(reason);
  }
}

export class Channels {
  readonly #ctx: ChannelsContext;
  readonly #entries = new Map<string, Entry>();
  /** Carriers whose handshake is still running, so a stop can end them. */
  readonly #pending = new Set<ByteDuplex>();
  readonly #once = new Set<string>();
  #routes: ChannelRoutes = NOT_OFFERED;
  #direct = 0;
  #release: (() => void) | null = null;
  /** Counts `refreshCaps` calls, so a channel whose grades were read before one is read again. */
  #capsEpoch = 0;

  constructor(ctx: ChannelsContext) {
    this.#ctx = ctx;
  }

  get size(): number {
    return this.#entries.size;
  }

  /** The channel and device as admitted, judged again in the step private history is sent. */
  stillAdmitted(channel: RemoteChannel): boolean {
    const entry = this.#entries.get(channel.key);
    const org = this.#ctx.org();
    return entry?.remote === channel && !channel.closed && org !== null && this.#ctx.identity()?.key.pub === entry.machinePub && holds(org.head().state, entry.peer, entry.kid);
  }

  /** Sets the routes M5–M8 fill; a route left out keeps refusing. */
  setRoutes(routes: Partial<ChannelRoutes>): void {
    this.#routes = { ...this.#routes, ...routes };
  }

  /**
   * Runs RL2's handshake on `io` and admits the device: the admitted channel, or null when it was refused (the carrier
   * is then closed). `deadlineMs` bounds the whole handshake (the direct listener's 10 s).
   */
  async accept(carrier: Carrier, io: ChannelCarrier, options: { key?: string; deadlineMs?: number } = {}): Promise<RemoteChannel | null> {
    const key = options.key ?? `direct:${++this.#direct}`;
    const identity = this.#ctx.identity();
    const org = this.#ctx.org();
    if (identity === null || org === null) {
      io.close('unavailable');
      this.#ctx.log(`endpoint: a ${carrier} channel was refused: unavailable`);
      return null;
    }
    this.#pending.add(io);
    const epoch = this.#capsEpoch;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const handshake = acceptChannel(io, identity, org, { now: () => new Date(this.#now()) });
      // A carrier's own close may not end the handshake's read (only the other end's does), so the deadline answers
      // for it, and a handshake that still completes after it is closed.
      const late = options.deadlineMs === undefined ? null : new Promise<'timeout'>((resolve) => (timer = setTimeout(() => resolve('timeout'), options.deadlineMs)));
      let channel: Channel;
      let peer: DevicePeer;
      try {
        const done = late === null ? await handshake : await Promise.race([handshake, late]);
        if (done === 'timeout') {
          io.close('timeout');
          void handshake.then(({ channel: stray }) => stray.close('timeout'), () => {});
          this.#ctx.log(`endpoint: a ${carrier} channel was refused: timeout`);
          return null;
        }
        ({ channel, peer } = done);
      } catch (error) {
        this.#ctx.log(`endpoint: a ${carrier} channel was refused: ${(error as { reason?: string }).reason ?? (error as Error).message}`);
        return null;
      } finally {
        clearTimeout(timer);
      }
      return await this.#admit(key, carrier, channel, io, peer, epoch, identity.key.pub);
    } finally {
      this.#pending.delete(io);
    }
  }

  /**
   * Registers a channel whose handshake verified, `caps` first. Whatever ran since the handshake checked the device (a
   * head adopted, the device gone, the endpoint stopped) is read once more here, synchronously with registering it, so
   * nothing falls between the two.
   */
  async #admit(key: string, carrier: Carrier, channel: Channel, io: ChannelCarrier, peer: DevicePeer, epoch: number, machinePub: string): Promise<RemoteChannel | null> {
    let kid: string;
    let grades: Right[];
    try {
      kid = await keyId(peer.channelPub);
      grades = await this.#ctx.rights(peer.member);
    } catch (error) {
      this.#ctx.log(`endpoint: a ${carrier} channel's grades could not be read: ${(error as Error).message}`);
      channel.close('unavailable');
      return null;
    }
    if (channel.closed) return null;
    // The endpoint still serves, under the key this handshake was signed with.
    const org = this.#ctx.identity()?.key.pub !== machinePub ? null : this.#ctx.org();
    const reason = org === null ? 'unavailable' : holds(org.head().state, peer, kid) ? null : 'removed';
    if (org === null || reason !== null) {
      channel.close(reason ?? 'unavailable');
      this.#ctx.log(`endpoint: a ${carrier} channel was refused: ${reason}`);
      return null;
    }
    const entry = this.#register(key, carrier, channel, io, peer, kid, grades, machinePub);
    entry.remote.send(this.#caps(entry, grades, org.head().state.version));
    if (epoch !== this.#capsEpoch) this.#refresh(entry);
    try {
      this.#ctx.admitted?.(entry.remote);
    } catch (error) {
      this.#ctx.log(`endpoint: channel ${key}'s admission could not be told: ${(error as Error).message}`);
    }
    channel.onMessage((message) => this.#receive(entry, message));
    return entry.remote;
  }

  /**
   * The hub's multiplex as carriers: each channel the hub opens, numbered by it, is one (`link` is the hub link). They
   * share the link's socket, so each has room while the link does.
   */
  relay(link: { sendChannel(channel: number, payload: Uint8Array): boolean; closeChannel(channel: number): void; writable?(signal?: AbortSignal): Promise<void> }): ChannelHandler {
    const carriers = new Map<number, CarrierDuplex>();
    return {
      opened: (number, payload) => {
        const io = new CarrierDuplex({
          send: (bytes) => {
            try {
              if (!link.sendChannel(number, bytes)) io.end('endpoint-gone');
            } catch (error) {
              this.#ctx.log(`endpoint: relayed channel ${number} could not send: ${(error as Error).message}`);
              io.close('too-large');
            }
          },
          close: () => {
            carriers.delete(number);
            link.closeChannel(number);
          },
          writable: (signal) => link.writable?.(signal) ?? Promise.resolve(),
        });
        carriers.set(number, io);
        void this.accept('relayed', io, { key: `relayed:${number}` });
        // The app's first payload rides the hub's `open`: the device's `h1`.
        if (payload.length > 0) io.deliver(payload);
      },
      data: (number, payload) => carriers.get(number)?.deliver(payload),
      closed: (number, reason) => {
        const io = carriers.get(number);
        carriers.delete(number);
        io?.end(reason ?? 'closed');
      },
    };
  }

  /**
   * A new head is on disk: every channel whose device it no longer holds as admitted is closed `removed` now, before
   * anything else runs; then each channel's grades are read again.
   */
  adopted(head: OrgState): void {
    for (const entry of [...this.#entries.values()]) {
      if (!holds(head, entry.peer, entry.kid)) entry.remote.close('removed');
    }
    this.refreshCaps();
  }

  /**
   * The machine key was replaced (`--replace`): every channel the old key authenticated closes `restart`, so its device
   * handshakes again against the new one once the head lists it (a replaced key is often a suspect one).
   */
  keyReplaced(current: string): void {
    for (const entry of [...this.#entries.values()]) if (entry.machinePub !== current) entry.remote.close('restart');
  }

  /** A different engine host may sit behind the same daemon after an update. Keep one-channel
   * operations and interactive streams intact; a handshake in progress gets the latest list in its first caps. */
  refreshOffers(): void {
    for (const entry of this.#entries.values()) {
      if (entry.offers !== undefined && !sameNames(entry.offers, this.#offers(entry) ?? [])) this.#refresh(entry);
    }
  }

  /** Reads each channel's grades again and sends `caps` where they changed (a grant kept or ended, an owner changed). */
  refreshCaps(): void {
    this.#capsEpoch++;
    for (const entry of this.#entries.values()) this.#refresh(entry);
    try {
      this.#ctx.refreshed?.();
    } catch (error) {
      this.#ctx.log(`endpoint: what rests on the members' rights could not be checked again: ${(error as Error).message}`);
    }
  }

  /** Closes every channel (a sealed close with `reason`) and every handshake; resolves once all ended, or after `waitMs`. */
  async closeAll(reason: string, waitMs = 1000): Promise<void> {
    for (const io of this.#pending) io.close(reason);
    const ends = [...this.#entries.values()].map((entry) => new Promise<void>((resolve) => {
      entry.remote.onClose(() => resolve());
      entry.remote.close(reason);
    }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.all(ends), new Promise<void>((resolve) => (timer = setTimeout(resolve, waitMs)))]);
    clearTimeout(timer);
  }

  #register(key: string, carrier: Carrier, channel: Channel, io: ChannelCarrier, peer: DevicePeer, kid: string, grades: Right[], machinePub: string): Entry {
    const entry: Entry = { remote: new Remote(key, carrier, channel, io, peer, this.#ctx.log), channel, peer, kid, machinePub, grades, caps: Promise.resolve(), heard: false, unanswered: 0, timer: null };
    // A number the hub gives again on a later connection replaces whatever still closes under it.
    this.#entries.get(key)?.remote.close('endpoint-gone');
    this.#entries.set(key, entry);
    this.#release ??= this.#ctx.hold('channel', true); // P5 Decision Log 273: standing while any channel is open, no operation
    this.#counted();
    channel.onClose(() => this.#forget(entry));
    this.#arm(entry);
    return entry;
  }

  #forget(entry: Entry): void {
    if (this.#entries.get(entry.remote.key) !== entry) return;
    this.#entries.delete(entry.remote.key);
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
    this.#counted();
    if (this.#entries.size === 0 && this.#release !== null) {
      this.#release();
      this.#release = null;
    }
  }

  #counted(): void {
    let relayed = 0;
    for (const entry of this.#entries.values()) if (entry.remote.carrier === 'relayed') relayed++;
    this.#ctx.counts({ relayed, direct: this.#entries.size - relayed });
  }

  #offers(entry: Entry): string[] | undefined {
    if (!entry.remote.capabilities.includes('rl2.live-offers')) return;
    const names = this.#ctx.identity()?.capabilities;
    return names?.includes('rl2.live-offers') ? names.filter((name) => ENGINE_OFFERS.has(name)) : undefined;
  }

  #caps(entry: Entry, grades: Right[], stateVersion: number): EndpointMessage {
    entry.offers = this.#offers(entry);
    return { t: 'caps', member: entry.peer.member, device: entry.peer.device, clientClass: entry.peer.clientClass, machine: { grades }, stateVersion, ...(entry.offers && { offers: entry.offers }) };
  }

  #refresh(entry: Entry): void {
    entry.caps = entry.caps.then(async () => {
      if (entry.remote.closed) return;
      const grades = await this.#ctx.rights(entry.peer.member);
      const org = this.#ctx.org();
      if (entry.remote.closed || org === null) return;
      if (sameNames(grades, entry.grades) && sameNames(this.#offers(entry) ?? [], entry.offers ?? [])) return;
      entry.grades = grades;
      entry.remote.send(this.#caps(entry, grades, org.head().state.version));
    }).catch((error: unknown) => this.#ctx.log(`endpoint: channel ${entry.remote.key}'s grades could not be read: ${(error as Error).message}`));
  }

  // ---- The loop ---------------------------------------------------------------------------------------------------

  #receive(entry: Entry, value: ChannelMessage): void {
    if (entry.remote.closed) return;
    entry.heard = true;
    const read = readMessage('device', value);
    if (read.kind === 'malformed') return entry.remote.close('malformed');
    if (read.kind === 'unknown') return this.#logOnce(`kind:${read.t}`, `endpoint: a channel sent a \`${read.t.slice(0, 64)}\`, which this version doesn't know; ignored`);
    const message = read.message;
    const routes = this.#routes;
    const remote = entry.remote;
    try {
      switch (message.t) {
        case 'ping': {
          // P5 O7 M7 (`rl2.pong-clock`): this machine's clock at the ping's arrival and at the pong's send, for a
          // device's clock-offset estimate
          const received = this.#now();
          remote.send({ t: 'pong', at: message.at, received, sent: this.#now() });
          return;
        }
        case 'pong':
        case 'close':
          return;
        case 'state':
          void this.#ctx.adopt(message.states, message.transitions).catch((error: unknown) => this.#ctx.log(`endpoint: a state delivered on channel ${remote.key} could not be adopted: ${(error as Error).message}`));
          return;
        case 'call':
          return routes.call(remote, message);
        case 'act':
          return routes.act(remote, message);
        case 'query':
          return routes.query(remote, message);
        case 'sub':
          return routes.sub(remote, message);
        case 'credit':
          return routes.credit(remote, message);
        case 'unsub':
          return routes.unsub(remote, message);
        case 'streamOpen':
        case 'streamData':
        case 'streamControl':
        case 'streamCredit':
        case 'streamClose':
          return routes.stream(remote, message);
        case 'clientAnswer':
          return routes.clientAnswer(remote, message);
      }
    } catch (error) {
      this.#ctx.log(`endpoint: channel ${remote.key}'s \`${message.t}\` route failed: ${(error as Error).message}`);
    }
  }

  // ---- Liveness (RL §4.5) -----------------------------------------------------------------------------------------

  /** One ping period: heard from → nothing; silent → a ping, and the third silent period in a row closes. */
  #arm(entry: Entry): void {
    const [min, max] = this.#ctx.pingMs ?? PING_MS;
    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (entry.remote.closed) return;
      if (entry.heard) {
        entry.heard = false;
        entry.unanswered = 0;
      } else if (entry.unanswered >= 2) {
        return entry.remote.close('timeout');
      } else {
        entry.unanswered++;
        entry.remote.send({ t: 'ping', at: this.#now() });
      }
      this.#arm(entry);
    }, min + Math.random() * (max - min));
    entry.timer.unref?.();
  }

  #now(): number {
    return this.#ctx.now?.() ?? Date.now();
  }

  /** One line per kind for the endpoint's life, and none past 64 kinds (a device can name kinds without end). */
  #logOnce(kind: string, line: string): void {
    if (this.#once.has(kind) || this.#once.size >= 64) return;
    this.#once.add(kind);
    this.#ctx.log(line);
  }
}

/** The head still holds the device as it was admitted: under its member, of its class, with its channel key unrevoked. */
function holds(head: OrgState, peer: DevicePeer, kid: string): boolean {
  const device = head.members.find((m) => m.id === peer.member)?.devices.find((d) => d.id === peer.device);
  return device !== undefined && device.class === peer.clientClass && device.channelPub === peer.channelPub && !head.revoked.some((r) => r.keyId === kid);
}

const sameNames = (x: readonly string[], y: readonly string[]) => x.length === y.length && x.every((g, i) => g === y[i]);
