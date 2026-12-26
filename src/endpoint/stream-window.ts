// A channel's stream window (O10 M8; RL §4.4): what a channel's subscriptions stream goes through it, so that only a
// small window of stream messages is ever queued in the channel itself. The channel seals and sends in one queue, in
// order (RL2), so every stream message handed to it is one a later control message (`ack`, `done`, `result`, `caps`,
// `paused`, `ended`) waits behind; a device's credit alone allows 64 subscriptions × 4 MiB of them. Here a stream
// message goes to the channel only while less than STREAM_WINDOW_BYTES of stream traffic is still in it untaken (one
// message at least, whatever its size), and the channel's subscriptions take their turns, one message each. A message
// is taken once it is sealed and its carrier has room again (its socket's send buffer under the soft cap,
// send-buffer.ts), so a device that reads slowly holds the stream to its own pace and its socket holds at most about a
// window past the cap. A message not taken within its deadline (a carrier that stopped taking bytes while the device's
// own traffic keeps the channel alive) ends the carrier under it: a sealed close would wait behind the same bytes. The
// channel closes, and its subscriptions' cursors resume on the device's next channel.
//
// RW7: on a paced channel the send scheduler (org-protocol's send-scheduler.ts) decides whose message goes next, so one
// subscription's bytes hold no other's back here: each source has its own small window, handed over `sendAs` its flow,
// and the deadline is the device's having taken nothing for as long (a slow route that shares itself out is no carrier
// that stopped).
import type { EndpointMessage, SendAs } from 'org-protocol';
import type { RemoteChannel } from './channels';

/** Stream bytes handed to the channel and not yet taken by its carrier, at most (one message past it at most). */
export const STREAM_WINDOW_BYTES = 256 * 1024;
/** RW7: the same of one source on a paced channel. */
export const SOURCE_WINDOW_BYTES = 64 * 1024;

/** A subscription's side: its next message the device's credit allows, or null when it has none to send now. */
export interface StreamSource {
  /** RW7: its flow, and the class of what `next` answers, read before it. */
  readonly sendAs: SendAs;
  next(): { message: EndpointMessage; bytes: number } | null;
}

export class StreamWindow {
  readonly #channel: RemoteChannel;
  readonly #limit: number;
  readonly #deadlineMs: number;
  readonly #log: (line: string) => void;
  /** Sources that may have something to send, in turn order. */
  readonly #turns: StreamSource[] = [];
  #inFlight = 0;
  /** RW7: each source's bytes handed to a paced channel and not yet gone. */
  readonly #handed = new Map<StreamSource, number>();

  constructor(channel: RemoteChannel, options: { deadlineMs: number; log: (line: string) => void; limit?: number }) {
    this.#channel = channel;
    this.#limit = options.limit ?? STREAM_WINDOW_BYTES;
    this.#deadlineMs = options.deadlineMs;
    this.#log = options.log;
  }

  /** `source` may have something to send now (a message queued, credit come, its hold over). */
  ready(source: StreamSource): void {
    if ((this.#channel.paced ?? null) !== null) return this.#pull(source);
    if (!this.#turns.includes(source)) this.#turns.push(source);
    this.#pump();
  }

  /** RW7: a paced channel's: what the source may send, while less than its window waits to go. */
  #pull(source: StreamSource): void {
    while (!this.#channel.closed && (this.#handed.get(source) ?? 0) < SOURCE_WINDOW_BYTES) {
      const { sendAs } = source;
      const next = source.next();
      if (next === null) return;
      this.#handed.set(source, (this.#handed.get(source) ?? 0) + next.bytes);
      this.#transmit(next, sendAs, () => {
        const left = (this.#handed.get(source) ?? 0) - next.bytes;
        if (left > 0) this.#handed.set(source, left);
        else this.#handed.delete(source);
        this.#pull(source);
      });
    }
  }

  #pump(): void {
    while (this.#inFlight < this.#limit && this.#turns.length > 0 && !this.#channel.closed) {
      const source = this.#turns.shift()!;
      const next = source.next();
      if (next === null) continue;
      this.#turns.push(source);
      this.#inFlight += next.bytes;
      this.#transmit(next, undefined, () => {
        this.#inFlight -= next.bytes;
        this.#pump();
      });
    }
  }

  /** One message to the channel, which is ended if it isn't taken in time; `taken` once it is, or the channel closed. */
  #transmit({ message }: { message: EndpointMessage }, as: SendAs | undefined, taken: () => void): void {
    let stuck: ReturnType<typeof setTimeout>;
    const watch = (ms: number) => {
      stuck = setTimeout(() => {
        const paced = this.#channel.paced ?? null;
        if (paced !== null && paced.stalledMs < this.#deadlineMs) return watch(this.#deadlineMs - paced.stalledMs);
        this.#log(`endpoint: channel ${this.#channel.key} sealed no stream message in ${this.#deadlineMs} ms; its carrier is ended`);
        this.#channel.terminate('timeout');
      }, ms);
      stuck.unref?.();
    };
    watch(this.#deadlineMs);
    void this.#channel.transmit(message, as).then(() => {
      clearTimeout(stuck);
      taken();
    });
  }
}
