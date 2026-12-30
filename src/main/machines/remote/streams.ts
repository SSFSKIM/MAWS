// The RL2 link's streams (P5 O7 M3, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Streams", Interfaces §N,
// the link's half; RL §4.8): byte flows inside the current channel, each opened under an act the device sent (its opId),
// behind the peer's `rl2.streams`. A terminal's bytes (`pty`) and a forwarded port's connection (`tcp`) ride them.
//
// - A stream is sent only to a peer that listed `rl2.streams` in its `h2`; for any other it closes `not-offered` at once,
//   never sent, since the peer would close the channel on the kind. One opened while no channel is current waits for the
//   next; one sent on a channel dies with it (`carrier`), and the consumer opens it again if it should live on (a
//   terminal's, from its offsets under the same act; a connection is not reopened).
// - Each direction goes within the other side's credit. The endpoint's, given in `streamOpened` and refunded by its
//   `streamCredit`, bounds what this side sends: bytes past it wait here, and the consumer reads how many (`queued`).
//   This side's, given at the open and refunded by the consumer (`credit`, as the bytes are taken: a terminal's as the
//   renderer acknowledges them, a connection's as the local socket writes them), bounds what the endpoint sends.
//   Credit is counted in decoded bytes, and a refund given before the stream opened is held until it has, since the
//   endpoint is still admitting it. b3's review: this side holds the endpoint to the credit it granted (the open's, plus
//   each refund sent); a chunk past what is outstanding closes the stream `malformed`, none of it delivered.
// - Data goes in chunks of at most STREAM_CHUNK_BYTES, each unpadded base64url, at the sender's byte offset: this side
//   numbers its bytes from the open's `inputFrom` for a pty (the device's input offset in its epoch) and from zero for a
//   connection; the endpoint's are the pty host's output offsets, or the connection's.
// - A refusal is the stream's close with the refusal's reason; a close this side sends is not answered.
// - P5 O7 M5b (§N, the read open): a stream with no `op` is opened under a stream row of the endpoint's offer table, not
//   under an act: an artifact page's request (`http`, its answer's status and headers in `streamOpened.http`, the body
//   after) or its document (`document`). It goes only to a peer that listed `rl2.read-open` as well, judged on the
//   channel it goes out on, and closes `not-offered` otherwise: an older endpoint reads a missing `op` as `malformed`.
// - P5 O17 M9a (O17's Interfaces §K): the read open's `browser.screencast`, one viewer of an agent tab on the machine
//   (`browser`; browser-stream.ts reads its frames and sends its controls), goes only to a peer that listed
//   `rl2.browser-screencast` as well, and closes `not-offered` otherwise; its answer's `browser` reaches the consumer.
import {
  STREAM_CHUNK_BYTES,
  STREAM_CREDIT_MAX,
  base64urlEncode,
  type DeviceMessage,
  type EndpointMessage,
  type SendAs,
  type StreamBrowserOpen,
  type StreamDocumentOpen,
  type StreamHttpOpen,
  type StreamKind,
  type StreamOpenedMessage,
} from '../../../../apps/org-protocol/src/index.ts';
import { peerLists } from './capabilities';

/** The credit a stream gives the endpoint at its open, unless asked otherwise: twice a terminal's ring, which its opening sends whole. */
export const STREAM_OPEN_CREDIT = 1024 * 1024;

export interface StreamRequest {
  kind: StreamKind;
  /** The authorizing act's opId, sent on this link, for the act open (`pty`, `tcp`); absent for the read open (`http`, `document`; P5 O7 M5b). */
  op?: string;
  /** What the endpoint may send before a refund; STREAM_OPEN_CREDIT by default, at most STREAM_CREDIT_MAX. */
  credit?: number;
  pty?: { ptyId: string; from: number; inputEpoch: string; inputFrom: number; inputSent?: number };
  tcp?: { forward: string };
  /** P5 O7 M5b: one request of an artifact page, a `maws-artifact:` URL. */
  http?: StreamHttpOpen;
  /** P5 O7 M5b: an artifact's document, to edit or to view. */
  document?: StreamDocumentOpen;
  /** P5 O17 M9a: one agent tab of a session, read-only or under a done `machine.browserControl` act (`control.op`). */
  browser?: StreamBrowserOpen;
}
/**
 * `streamOpened` without its kind and id: a pty's `{info, ringStart, nextOffset}`, (P5 O7 M5b) an `http` answer's
 * `{status, headers}`, (P5 O17 M9a) a screencast's `{epoch, tabId, control}`, and the endpoint's credit for this side's bytes.
 */
export type StreamOpened = Omit<StreamOpenedMessage, 't' | 'id'>;
export interface StreamSink {
  opened(opened: StreamOpened): void;
  data(offset: number, bytes: Uint8Array): void;
  /** RW9: a refund lets what waits here go: said before it goes, so a consumer whose bytes are too old by now can close the stream. */
  going?(): void;
  /** At the channel's first frame, after both credit and pacing. False retires these bytes unsent. */
  sending?(end: number): boolean;
  /** The endpoint refunded `bytes` of what this side sent: they were taken (written, or dropped as a resend). Said once what waited has gone. */
  credit(bytes: number): void;
  /** Final: the endpoint's close or refusal, `carrier` with its channel, `not-offered`, or the link's end. Never after `close()`. */
  closed(reason: string): void;
}
export interface RemoteStream {
  readonly id: string;
  send(bytes: Uint8Array): void;
  control(control: Record<string, unknown>): void;
  /** Gives the endpoint back `bytes` of credit: what this side took of its output. */
  credit(bytes: number): void;
  close(reason?: string): void;
  /** P5 O7 M3: bytes sent here that wait for the endpoint's credit (a connection's local socket pauses on it). */
  queued(): number;
}

export interface StreamTableDeps {
  /** Sends on the current channel; false when none is current. */
  send(message: DeviceMessage, as?: SendAs): boolean;
  current(): boolean;
  peerCapabilities(): readonly string[] | null;
  /** A stream ended, or a terminal's carried something (link.ts: a move by choice waits for a quiet moment). */
  eased?(): void;
  log(line: string): void;
}

type Entry = {
  id: string;
  request: StreamRequest;
  sink: StreamSink;
  state: 'waiting' | 'sent' | 'opened';
  /** The endpoint's credit for this side's bytes. */
  credit: number;
  /** This side's next byte offset. */
  offset: number;
  outbox: Uint8Array[];
  queued: number;
  controls: Array<Record<string, unknown>>;
  /** This side's bytes sent and not yet refunded: taken by the endpoint, or not. */
  untaken: number;
  /** A terminal's output its opening named and still owes. */
  owed: number;
  /** A refund given before the stream opened. */
  refund: number;
  /** The credit this side granted the endpoint that it hasn't yet spent: the open's, plus each refund sent, less its chunks. */
  inbound: number;
};

/**
 * RW7 (X6): how a stream's messages go on a paced channel: its opening, its bytes, its controls and its close in one
 * order. What a person does (a key in a terminal or a page) goes at once, unless a paste before it still waits; what a
 * page or a port sends waits its turn, however small.
 */
const sendAs = ({ id, request: { kind } }: Entry): SendAs => (kind === 'tcp' || kind === 'http' ? { flow: `stream:${id}`, as: 'bulk', stream: true } : { flow: `stream:${id}`, as: 'live' });

const toBase64url = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64url');
const fromBase64url = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'base64url'));

export class StreamTable {
  readonly #entries = new Map<string, Entry>();
  readonly #deps: StreamTableDeps;

  constructor(deps: StreamTableDeps) {
    this.#deps = deps;
  }

  get size(): number {
    return this.#entries.size;
  }

  /**
   * Whether the current channel's end would lose a stream something. A terminal's loses nothing once the endpoint has
   * taken what was typed and holds no output back (its opening's, or for want of credit): its consumer opens it again from
   * its offsets, and the pty's ring holds what it printed meanwhile.
   */
  get busy(): boolean {
    const quiet = (entry: Entry) => entry.request.kind === 'pty' && entry.state === 'opened' && entry.queued + entry.untaken + entry.owed === 0 && entry.inbound > 0;
    return [...this.#entries.values()].some((entry) => entry.state !== 'waiting' && !quiet(entry));
  }

  #drop(entry: Entry): void {
    this.#entries.delete(entry.id);
    this.#deps.eased?.();
  }

  /** `ended` names the link's permanent end (`removed`, `closed`) when it holds one. */
  open(request: StreamRequest, sink: StreamSink, ended: 'removed' | 'closed' | null): RemoteStream {
    const id = base64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
    const entry: Entry = { id, request, sink, state: 'waiting', credit: 0, offset: request.pty?.inputFrom ?? 0, outbox: [], queued: 0, controls: [], untaken: 0, owed: 0, refund: 0, inbound: 0 };
    const stream: RemoteStream = {
      id,
      send: (bytes) => {
        if (this.#entries.get(id) !== entry || bytes.byteLength === 0) return;
        entry.outbox.push(bytes);
        entry.queued += bytes.byteLength;
        this.#flush(entry);
      },
      control: (control) => {
        if (this.#entries.get(id) !== entry) return;
        if (entry.state === 'opened') this.#deps.send({ t: 'streamControl', id, control }, sendAs(entry));
        else entry.controls.push(control);
      },
      credit: (bytes) => {
        if (this.#entries.get(id) !== entry || !(bytes > 0)) return;
        if (entry.state === 'opened') this.#refund(entry, bytes);
        else entry.refund += bytes;
      },
      close: (reason = 'closed') => {
        if (this.#entries.get(id) !== entry) return;
        this.#drop(entry);
        if (entry.state !== 'waiting') this.#deps.send({ t: 'streamClose', id, reason }, sendAs(entry));
      },
      queued: () => entry.queued,
    };
    if (ended !== null) {
      queueMicrotask(() => sink.closed(ended));
      return stream;
    }
    this.#entries.set(id, entry);
    if (this.#deps.current()) this.#open(entry);
    return stream;
  }

  /** A channel became current: every stream waiting for one is opened on it. */
  onCurrent(): void {
    for (const entry of [...this.#entries.values()]) if (entry.state === 'waiting') this.#open(entry);
  }

  /** The current channel was lost: every stream on it ends with it. */
  onLost(): void {
    for (const entry of [...this.#entries.values()]) {
      if (entry.state === 'waiting') continue;
      this.#entries.delete(entry.id);
      entry.sink.closed('carrier');
    }
  }

  /** The link ended for good. */
  close(reason: string): void {
    for (const entry of [...this.#entries.values()]) {
      this.#entries.delete(entry.id);
      entry.sink.closed(reason);
    }
  }

  receive(message: EndpointMessage): void {
    if (!('id' in message) || typeof message.id !== 'string') return;
    const entry = this.#entries.get(message.id);
    if (entry === undefined) return;
    switch (message.t) {
      case 'streamOpened': {
        if (entry.state !== 'sent') return;
        entry.state = 'opened';
        entry.credit = message.credit;
        const { pty, http, browser } = message;
        if (pty !== undefined) entry.owed = Math.max(0, pty.nextOffset - Math.max(pty.ringStart, entry.request.pty?.from ?? 0));
        entry.sink.opened({ ...(pty === undefined ? {} : { pty }), ...(http === undefined ? {} : { http }), ...(browser === undefined ? {} : { browser }), credit: message.credit });
        if (this.#entries.get(entry.id) !== entry) return;
        for (const control of entry.controls.splice(0)) this.#deps.send({ t: 'streamControl', id: entry.id, control }, sendAs(entry));
        if (entry.refund > 0) this.#refund(entry, entry.refund);
        entry.refund = 0;
        this.#flush(entry);
        return this.#deps.eased?.();
      }
      case 'streamRefused':
        this.#drop(entry);
        return entry.sink.closed(message.reason);
      case 'streamData': {
        if (entry.state !== 'opened') return;
        const bytes = fromBase64url(message.data);
        if (bytes.byteLength > entry.inbound) {
          this.#deps.log(`a stream's endpoint sent ${bytes.byteLength} bytes past the ${entry.inbound} of credit outstanding: closed`);
          this.#drop(entry);
          this.#deps.send({ t: 'streamClose', id: entry.id, reason: 'malformed' });
          return entry.sink.closed('malformed');
        }
        entry.inbound -= bytes.byteLength;
        entry.owed = Math.max(0, entry.owed - bytes.byteLength);
        entry.sink.data(message.offset, bytes);
        return this.#deps.eased?.();
      }
      case 'streamCredit':
        if (entry.state !== 'opened') return;
        entry.credit = Math.min(entry.credit + message.bytes, STREAM_CREDIT_MAX);
        entry.untaken = Math.max(0, entry.untaken - message.bytes);
        if (entry.outbox.length > 0) entry.sink.going?.();
        if (this.#entries.get(entry.id) !== entry) return;
        this.#flush(entry);
        entry.sink.credit(message.bytes);
        return this.#deps.eased?.();
      case 'streamClose':
        this.#drop(entry);
        return entry.sink.closed(message.reason);
      default:
        return;
    }
  }

  #open(entry: Entry): void {
    // What the peer could not read never goes: the stream ends here, as the peer would end the channel.
    const { kind, op, pty, tcp, http, document, browser } = entry.request;
    const unread = !peerLists(this.#deps, 'rl2.streams') || (op === undefined && !peerLists(this.#deps, 'rl2.read-open')) || (kind === 'browser.screencast' && !peerLists(this.#deps, 'rl2.browser-screencast'));
    if (unread) {
      this.#entries.delete(entry.id);
      return void queueMicrotask(() => entry.sink.closed('not-offered'));
    }
    const credit = Math.min(Math.max(1, entry.request.credit ?? STREAM_OPEN_CREDIT), STREAM_CREDIT_MAX);
    entry.inbound = credit;
    const fields = { ...(op === undefined ? {} : { op }), ...(pty === undefined ? {} : { pty }), ...(tcp === undefined ? {} : { tcp }), ...(http === undefined ? {} : { http }), ...(document === undefined ? {} : { document }), ...(browser === undefined ? {} : { browser }) };
    if (this.#deps.send({ t: 'streamOpen', id: entry.id, kind, credit, ...fields }, { flow: `stream:${entry.id}`, as: 'live' })) entry.state = 'sent';
  }

  #refund(entry: Entry, bytes: number): void {
    entry.inbound += bytes;
    for (let left = bytes; left > 0; left -= STREAM_CREDIT_MAX) this.#deps.send({ t: 'streamCredit', id: entry.id, bytes: Math.min(left, STREAM_CREDIT_MAX) });
    this.#deps.eased?.();
  }

  /** What waits goes out, in chunks, within the endpoint's credit. */
  #flush(entry: Entry): void {
    if (entry.state !== 'opened') return;
    while (entry.outbox.length > 0 && entry.credit > 0 && this.#entries.get(entry.id) === entry) {
      const head = entry.outbox[0];
      let n = Math.min(head.byteLength, STREAM_CHUNK_BYTES, entry.credit);
      // A pty refund must not strand half a character in the endpoint's decoder across a restart.
      if (entry.request.kind === 'pty' && n < head.byteLength) {
        while (n > 0 && (head[n] & 0xc0) === 0x80) n--;
        if (n === 0) return; // wait for credit for a whole character
      }
      const chunk = head.subarray(0, n);
      const as = sendAs(entry);
      const end = entry.offset + n;
      if (entry.sink.sending) as.start = () => this.#entries.get(entry.id) === entry && entry.sink.sending!(end);
      if (!this.#deps.send({ t: 'streamData', id: entry.id, offset: entry.offset, data: toBase64url(chunk) }, as)) return;
      if (n === head.byteLength) entry.outbox.shift();
      else entry.outbox[0] = head.subarray(n);
      entry.offset += n;
      entry.credit -= n;
      entry.untaken += n;
      entry.queued -= n;
    }
  }
}
