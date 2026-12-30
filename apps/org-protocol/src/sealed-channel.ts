// Common RL2 carrier and sealed message stream. Handshake identity checks, domains and key schedules stay
// in channel.ts and peer-channel.ts; the stream is identical from the handoff onward.
import { base64urlDecode, base64urlEncode } from './base64url.ts';
import type { ByteDuplex, Channel, ChannelMessage, PeerInfo, SendAs } from './channel.ts';
import { deflate, inflate } from './deflate.ts';
import { FRAME_HEADER_BYTES, FRAME_PLAINTEXT_MAX, GCM_TAG_BYTES, type FrameOpener, type FrameSealer } from './frames.ts';
import { utf8 } from './keys.ts';
import { BEGUN_MAX, SendScheduler, TAKEN_AT_ONCE, TAKEN_MS, type Piece } from './send-scheduler.ts';

/** The largest JSON message a channel carries, in parts beyond a frame. */
export const MESSAGE_MAX_BYTES = 4 * 1024 * 1024;
/** The bytes of a message each `part` carries, base64url in its `data`, so a part's frame stays under 256 KiB. */
export const PART_CHUNK_BYTES = 180 * 1024;
const MAX_PARTS = Math.ceil(MESSAGE_MAX_BYTES / PART_CHUNK_BYTES);
const KIND_JSON = 0;
/**
 * A packed message's first byte, which no JSON begins with; the message's JSON follows, deflated. It stands where the
 * JSON would, in a frame or in parts. Sent only to a peer that listed a capability that says it reads one (`sub.light`).
 */
const PACKED = 1;
/**
 * RW7, between two sides that both listed PACED_CAPABILITY: a message, or a part of one, whose frame goes when the
 * send scheduler says (send-scheduler.ts), so that parts of several come between one another:
 *
 *     1 ‖ u32 BE id ‖ u32 BE offset ‖ bytes, and at offset 0: 1 ‖ id ‖ 0 ‖ u32 BE total ‖ u8 the flow's length ‖ flow ‖ bytes
 *
 * The end that reads answers with `{t: 'took', bytes, at}`: the total of these frames it has read since the channel
 * began, and its own monotonic clock then, in milliseconds.
 */
const KIND_PIECE = 1;
/** Both sides of a channel cut and pace what they send (RW7). */
export const PACED_CAPABILITY = 'rl2.paced';
/** A message no longer than this goes at once, unless its flow waits or it is a stream's (`SendAs.stream`). */
export const AT_ONCE_BYTES = 4 * 1024;
/** UTF-8 that refuses a malformed sequence and keeps a byte-order mark (which JSON then refuses). */
export const STRICT_UTF8 = { fatal: true, ignoreBOM: true };

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/**
 * Why a handshake or a channel ended. A handshake refusal names its first failing check (`malformed`, `protocol`,
 * `too-large`, `timeout`, `closed`, `wrong-machine`, `unknown-machine`, `contested`, `unknown-device`, `class`,
 * `revoked`, `bad-mac`, `bad-signature`, `behind`); a frame's is frames.ts's (`sequence`, `epoch`, `tag`, …) or `kind`;
 * a sealed `close` carries the peer's. `behind` carries the endpoint's `stateVersion`, and `advanced` when this
 * connection moved either side's head, so another connection can carry the next page.
 */
export class ChannelError extends Error {
  readonly reason: string;
  readonly stateVersion?: number;
  readonly advanced?: boolean;
  constructor(reason: string, detail: { stateVersion?: number; advanced?: boolean } = {}) {
    super(`channel: ${reason}`);
    this.name = 'ChannelError';
    this.reason = reason;
    this.stateVersion = detail.stateVersion;
    this.advanced = detail.advanced;
  }
}

/** The carrier's messages, held for the handshake one at a time, then handed whole to the sealed channel. */
export class Inbox {
  private queue: Uint8Array[] = [];
  private waiter: { resolve: (bytes: Uint8Array) => void; reject: (error: ChannelError) => void } | null = null;
  private ended: string | null = null;
  private overflow = false;
  private sink: ((bytes: Uint8Array) => void) | null = null;
  private endSink: ((reason: string) => void) | null = null;

  constructor(io: ByteDuplex) {
    io.onBytes((bytes) => this.push(bytes));
    io.onClose?.((reason) => this.end(reason));
  }

  private push(bytes: Uint8Array): void {
    if (this.sink !== null) return this.sink(bytes);
    if (this.waiter !== null) {
      const { resolve } = this.waiter;
      this.waiter = null;
      return resolve(bytes);
    }
    // The handshake is lockstep: a peer that sends ahead of its turn sends what nothing reads before it verifies.
    if (this.queue.length >= 1) this.overflow = true;
    else this.queue.push(bytes);
  }

  private end(reason: string): void {
    if (this.ended !== null) return;
    this.ended = reason;
    if (this.endSink !== null) return this.endSink(reason);
    if (this.waiter !== null) {
      const { reject } = this.waiter;
      this.waiter = null;
      reject(new ChannelError('closed'));
    }
  }

  next(timeoutMs: number): Promise<Uint8Array> {
    if (this.overflow) return Promise.reject(new ChannelError('malformed'));
    const queued = this.queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    if (this.ended !== null) return Promise.reject(new ChannelError('closed'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new ChannelError('timeout'));
      }, timeoutMs);
      this.waiter = {
        resolve: (bytes) => {
          clearTimeout(timer);
          resolve(bytes);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
    });
  }

  handOff(sink: (bytes: Uint8Array) => void, endSink: (reason: string) => void): void {
    this.sink = sink;
    this.endSink = endSink;
    for (const bytes of this.queue.splice(0)) sink(bytes);
    if (this.ended !== null) endSink(this.ended);
  }
}

/** A message made ready to go packed (`packMessage`), which a channel sends as any. */
export interface PackedMessage {
  readonly t: string;
  readonly packed: Uint8Array<ArrayBuffer>;
}
const isPacked = (message: ChannelMessage | PackedMessage): message is PackedMessage => message.packed instanceof Uint8Array;

/** `message` deflated; the channel's bound is on what it inflates to, as the peer that reads it holds it to. */
export async function packMessage(message: ChannelMessage): Promise<PackedMessage> {
  const json = utf8(JSON.stringify(message));
  if (json.length > MESSAGE_MAX_BYTES) throw new ChannelError('too-large');
  const body = await deflate(json);
  const packed = new Uint8Array(body.length + 1);
  packed[0] = PACKED;
  packed.set(body, 1);
  return { t: message.t, packed };
}

export function closeQuietly(io: ByteDuplex, reason: string): void {
  try {
    io.close(reason);
  } catch {
    // already closed
  }
}

// ---- The sealed channel ---------------------------------------------------------------------------------------------

/** The messages part read of a paced channel, by id: at most both classes' BEGUN_MAX, each of MESSAGE_MAX_BYTES. */
type Arriving = { flow: string; whole: Uint8Array; bytes: number };

type Assembly = { id: number; count: number; next: number; chunks: Uint8Array[]; bytes: number };

function messageOf(bytes: Uint8Array): ChannelMessage | null {
  try {
    const value = JSON.parse(new TextDecoder('utf-8', STRICT_UTF8).decode(Uint8Array.from(bytes))) as unknown;
    return isObject(value) && typeof value.t === 'string' ? (value as ChannelMessage) : null;
  } catch {
    return null;
  }
}

// A packed message is held to what any is: its size, inflated, then its shape. The bound holds while it inflates.
async function unpacked(bytes: Uint8Array): Promise<ChannelMessage | 'too-large' | null> {
  const json = await inflate(Uint8Array.from(bytes.subarray(1)), MESSAGE_MAX_BYTES).catch(() => undefined);
  return json === undefined ? null : json === null ? 'too-large' : messageOf(json);
}

function framed(json: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(json.length + 1);
  out[0] = KIND_JSON;
  out.set(json, 1);
  return out;
}

/** A piece's frame. */
function pieceFrame({ id, flow, bytes, at, total }: Piece): Uint8Array<ArrayBuffer> {
  const name = at === 0 ? utf8(flow).subarray(0, 255) : null;
  const head = name === null ? 9 : 14 + name.length;
  const out = new Uint8Array(head + bytes.length);
  const view = new DataView(out.buffer);
  out[0] = KIND_PIECE;
  view.setUint32(1, id);
  view.setUint32(5, at);
  if (name !== null) {
    view.setUint32(9, total);
    out[13] = name.length;
    out.set(name, 14);
  }
  out.set(bytes, head);
  return out;
}

export class SealedChannel implements Channel {
  closed = false;
  /** RW7: what waits to go and what goes next; null on a channel whose other side didn't list PACED_CAPABILITY. */
  private readonly scheduler: SendScheduler | null;
  private readonly partials = new Map<number, Arriving>();
  private readonly partListeners = new Set<(flow: string) => void>();
  private unnamed = 0;
  /** The bytes of the pieces read, and of those said to be (`took`). */
  private took = { read: 0, said: 0 };
  private tookTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<(message: ChannelMessage) => void>();
  private readonly closeListeners = new Set<(reason: string, stateVersion?: number) => void>();
  private readonly buffered: ChannelMessage[] = [];
  private flushing = false;
  private ending: { reason: string; stateVersion?: number } | null = null;
  private sending: Promise<void> = Promise.resolve();
  private receiving: Promise<void> = Promise.resolve();
  private assembly: Assembly | null = null;
  private partId = 0;
  private firstSeen = false;
  private readonly firstWaiters: Array<{ ok: () => void; fail: (reason: string, stateVersion?: number) => void }> = [];

  private readonly io: ByteDuplex;
  private readonly sealer: FrameSealer;
  private readonly opener: FrameOpener;
  readonly id: string;
  readonly peer: PeerInfo;

  constructor(io: ByteDuplex, inbox: Inbox, sealer: FrameSealer, opener: FrameOpener, id: string, peer: PeerInfo, capabilities: readonly string[] = []) {
    this.io = io;
    this.sealer = sealer;
    this.opener = opener;
    this.id = id;
    this.peer = peer;
    const paced = capabilities.includes(PACED_CAPABILITY) && peer.capabilities.includes(PACED_CAPABILITY);
    this.scheduler = !paced ? null : new SendScheduler((piece) => {
      const frame = pieceFrame(piece);
      this.write([frame]).catch(() => this.fail('closed')); // a message without one of its parts is no use, nor what comes after
      return frame.length + FRAME_HEADER_BYTES + GCM_TAG_BYTES;
    });
    // The carrier's end waits behind every frame it delivered first: a sealed close just before it (a `behind` with
    // its stateVersion) is still read, whatever turns the carrier delivers on.
    inbox.handOff(
      (bytes) => {
        this.receiving = this.receiving.then(() => this.receive(bytes));
      },
      (reason) => {
        this.receiving = this.receiving.then(() => this.ended(reason));
      },
    );
  }

  send(message: ChannelMessage | PackedMessage, as?: SendAs): Promise<void> {
    if (this.closed) return Promise.reject(new ChannelError('closed'));
    let json: Uint8Array<ArrayBuffer>;
    try {
      json = isPacked(message) ? message.packed : utf8(JSON.stringify(message));
    } catch {
      return Promise.reject(new ChannelError('malformed'));
    }
    if (json.length > MESSAGE_MAX_BYTES) return Promise.reject(new ChannelError('too-large'));
    const { scheduler } = this;
    if (scheduler !== null && (json.length > AT_ONCE_BYTES || (as !== undefined && (as.stream === true || scheduler.waits(as.flow))))) {
      return scheduler.push(json, as?.flow ?? `-${this.unnamed++}`, as?.as ?? 'live', as?.start).then(() => this.sending).then(
        () => (this.closed ? Promise.reject(new ChannelError('closed')) : undefined),
        (error: Error) => Promise.reject(new ChannelError(error.message === 'dropped' ? 'dropped' : 'closed')),
      );
    }
    if (as?.start?.() === false) return Promise.reject(new ChannelError('dropped'));
    return this.write(json.length + 1 <= FRAME_PLAINTEXT_MAX ? [framed(json)] : this.parts(json));
  }

  get paced(): { held: number; stalledMs: number } | null {
    return this.scheduler;
  }

  waits(flow: string): boolean {
    return this.scheduler?.waits(flow) === true;
  }

  drop(flow: string): void {
    this.scheduler?.drop(flow);
  }

  onPart(listener: (flow: string) => void): () => void {
    this.partListeners.add(listener);
    return () => this.partListeners.delete(listener);
  }

  onMessage(listener: (message: ChannelMessage) => void): () => void {
    this.listeners.add(listener);
    this.scheduleFlush();
    return () => this.listeners.delete(listener);
  }

  onClose(listener: (reason: string, stateVersion?: number) => void): () => void {
    if (this.ending !== null) {
      const { reason, stateVersion } = this.ending;
      void Promise.resolve().then(() => listener(reason, stateVersion));
      return () => {};
    }
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  close(reason: string, stateVersion?: number): void {
    void this.closeWith(reason, stateVersion);
  }

  /** Sends the sealed close, then ends the carrier; resolves once both are done. */
  async closeWith(reason: string, stateVersion?: number): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.unpace();
    const message: ChannelMessage = stateVersion === undefined ? { t: 'close', reason } : { t: 'close', reason, stateVersion };
    await this.write([framed(utf8(JSON.stringify(message)))], true).catch(() => {});
    closeQuietly(this.io, reason);
    this.finish(reason, stateVersion);
  }

  /** Resolves at the first message the peer sends, or rejects with its close. */
  whenFirst(timeoutMs: number): Promise<void> {
    if (this.firstSeen) return Promise.resolve();
    if (this.ending !== null) return Promise.reject(new ChannelError(this.ending.reason, { stateVersion: this.ending.stateVersion }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        void this.closeWith('timeout');
      }, timeoutMs);
      this.firstWaiters.push({
        ok: () => {
          clearTimeout(timer);
          resolve();
        },
        fail: (reason, stateVersion) => {
          clearTimeout(timer);
          reject(new ChannelError(reason, { stateVersion }));
        },
      });
    });
  }

  private write(plaintexts: Uint8Array<ArrayBuffer>[], closing = false): Promise<void> {
    const run = this.sending.then(async () => {
      for (const plaintext of plaintexts) {
        if (this.closed && !closing) throw new ChannelError('closed');
        this.io.send(await this.sealer.seal(plaintext));
      }
    });
    this.sending = run.catch(() => {});
    return run;
  }

  private parts(json: Uint8Array): Uint8Array<ArrayBuffer>[] {
    const id = this.partId++;
    const count = Math.ceil(json.length / PART_CHUNK_BYTES);
    const out: Uint8Array<ArrayBuffer>[] = [];
    for (let index = 0; index < count; index++) {
      const data = base64urlEncode(json.subarray(index * PART_CHUNK_BYTES, (index + 1) * PART_CHUNK_BYTES));
      out.push(framed(utf8(JSON.stringify({ t: 'part', id, index, count, data }))));
    }
    return out;
  }

  private async receive(bytes: Uint8Array): Promise<void> {
    if (this.closed) return;
    const opened = await this.opener.open(bytes);
    if (!opened.ok) return this.fail(opened.reason);
    const { plaintext } = opened;
    if (plaintext[0] === KIND_PIECE && this.scheduler !== null) return this.piece(plaintext, bytes.length);
    if (plaintext.length === 0 || plaintext[0] !== KIND_JSON) return this.fail('kind');
    const message = await this.read(plaintext.subarray(1));
    if (message === null) return;
    if (message.t === 'part') return this.part(message);
    if (message.t === 'took' && this.scheduler !== null) return isCount(message.bytes) && typeof message.at === 'number' ? this.scheduler.took(message.bytes, message.at) : this.fail('malformed');
    if (this.assembly !== null) return this.fail('malformed');
    this.deliver(message);
  }

  /** A message's bytes read, packed or not; null once the channel ended on them (or meanwhile). */
  private async read(bytes: Uint8Array): Promise<ChannelMessage | null> {
    const message = bytes[0] === PACKED ? await unpacked(bytes) : messageOf(bytes);
    if (this.closed) return null;
    if (message !== null && message !== 'too-large') return message;
    this.fail(message ?? 'malformed');
    return null;
  }

  /** RW7: one piece, of `size` bytes as it came: the message it ends is delivered, and what was read is said. */
  private async piece(frame: Uint8Array, size: number): Promise<void> {
    const view = new DataView(frame.buffer, frame.byteOffset, frame.length);
    if (frame.length < 9) return this.fail('malformed');
    const id = view.getUint32(1);
    let body = 9;
    if (view.getUint32(5) === 0) {
      if (frame.length < 14 || frame.length < 14 + frame[13]) return this.fail('malformed');
      const total = view.getUint32(9);
      body = 14 + frame[13];
      if (total > MESSAGE_MAX_BYTES) return this.fail('too-large');
      if (this.partials.has(id) || this.partials.size > 2 * BEGUN_MAX) return this.fail('malformed');
      this.partials.set(id, { flow: new TextDecoder().decode(frame.slice(14, body)), whole: new Uint8Array(total), bytes: 0 });
    }
    const partial = this.partials.get(id);
    const bytes = frame.subarray(body);
    if (partial === undefined || view.getUint32(5) !== partial.bytes || bytes.length === 0 || partial.bytes + bytes.length > partial.whole.length) return this.fail('malformed');
    partial.whole.set(bytes, partial.bytes);
    partial.bytes += bytes.length;
    if (partial.bytes === partial.whole.length) {
      this.partials.delete(id);
      const message = await this.read(partial.whole);
      if (message === null) return;
      if (message.t === 'part' || message.t === 'took' || message.t === 'close') return this.fail('malformed');
      this.deliver(message);
    } else for (const listener of [...this.partListeners]) listener(partial.flow);
    this.took.read += size;
    if (this.took.read - this.took.said >= TAKEN_AT_ONCE) return this.sayTook();
    this.tookTimer ??= setTimeout(() => this.sayTook(), TAKEN_MS);
  }

  private sayTook(): void {
    if (this.tookTimer !== null) clearTimeout(this.tookTimer);
    this.tookTimer = null;
    if (this.closed) return;
    this.took.said = this.took.read;
    this.write([framed(utf8(JSON.stringify({ t: 'took', bytes: this.took.said, at: performance.now() })))]).catch(() => {});
  }

  /** The channel is over: what waits to go never will. */
  private unpace(): void {
    this.scheduler?.end();
    this.partials.clear();
    if (this.tookTimer !== null) clearTimeout(this.tookTimer);
    this.tookTimer = null;
  }

  private async part(message: ChannelMessage): Promise<void> {
    const { id, index, count, data } = message;
    if (!isCount(id) || !isCount(index) || !isCount(count) || count < 2 || count > MAX_PARTS || typeof data !== 'string') return this.fail('malformed');
    if (this.assembly === null) {
      if (index !== 0) return this.fail('malformed');
      this.assembly = { id, count, next: 0, chunks: [], bytes: 0 };
    }
    const a = this.assembly;
    if (id !== a.id || count !== a.count || index !== a.next) return this.fail('malformed');
    let chunk: Uint8Array;
    try {
      chunk = base64urlDecode(data);
    } catch {
      return this.fail('malformed');
    }
    a.chunks.push(chunk);
    a.bytes += chunk.length;
    a.next++;
    if (a.bytes > MESSAGE_MAX_BYTES) return this.fail('too-large');
    if (a.next < a.count) return;
    this.assembly = null;
    const whole = new Uint8Array(a.bytes);
    let at = 0;
    for (const c of a.chunks) {
      whole.set(c, at);
      at += c.length;
    }
    const joined = await this.read(whole);
    if (joined === null) return;
    if (joined.t === 'part') return this.fail('malformed');
    this.deliver(joined);
  }

  private deliver(message: ChannelMessage): void {
    if (message.t === 'close') {
      const reason = typeof message.reason === 'string' && message.reason !== '' ? message.reason : 'closed';
      const stateVersion = isCount(message.stateVersion) ? message.stateVersion : undefined;
      this.closed = true;
      closeQuietly(this.io, reason);
      return this.finish(reason, stateVersion);
    }
    if (!this.firstSeen) {
      this.firstSeen = true;
      for (const w of this.firstWaiters.splice(0)) w.ok();
    }
    this.buffered.push(message);
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushing || this.buffered.length === 0 || this.listeners.size === 0) return;
    this.flushing = true;
    void Promise.resolve().then(() => {
      this.flushing = false;
      while (this.buffered.length > 0 && this.listeners.size > 0) {
        const message = this.buffered.shift() as ChannelMessage;
        for (const listener of [...this.listeners]) listener(message);
      }
    });
  }

  private fail(reason: string): void {
    void this.closeWith(reason);
  }

  private ended(reason: string): void {
    if (this.ending !== null) return;
    this.closed = true;
    this.finish(reason || 'closed');
  }

  private finish(reason: string, stateVersion?: number): void {
    if (this.ending !== null) return;
    this.ending = { reason, stateVersion };
    this.unpace();
    for (const w of this.firstWaiters.splice(0)) w.fail(reason, stateVersion);
    for (const listener of [...this.closeListeners]) listener(reason, stateVersion);
    this.closeListeners.clear();
  }
}
