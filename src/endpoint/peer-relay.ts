// A target can run a spawn, a stop and a ledger exchange concurrently, each on its own authenticated channel.
// RL2 replies carry opId but not attempt nonce: serialize on each channel and retire it on failure or timeout,
// so a late reply cannot satisfy the next exchange. Sequential calls of any kind reuse a warm channel.
import { channel as diagnosticChannel, type Channel as Diagnostic } from 'node:diagnostics_channel';
import { WebSocket } from 'ws';
import {
  connectPeerChannel,
  decodeChannelFrame,
  encodeChannelFrame,
  readPeerMessage,
  type ByteDuplex,
  type Channel,
  type OrgView,
  type OutboundPeerChannel,
  type PeerMachineIdentity,
  type PeerMessage,
} from 'org-protocol';
import type { HubTarget } from './hub-link';

const OPEN_MS = 10_000;
const IDLE_MS = 60_000;

export class PeerCallError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export type PeerDeadline = { deadlineMs: number; signal: AbortSignal };

export function remaining({ deadlineMs, signal }: PeerDeadline): number {
  if (signal.aborted) throw signal.reason;
  const ms = deadlineMs - Date.now();
  if (ms <= 0) throw new PeerCallError('timeout', 'peer request timed out');
  return ms;
}

/** Abort the wait, not a shared operation (directory sync, or the previous exchange on the socket). */
export async function bounded<T>(work: Promise<T>, { signal }: PeerDeadline): Promise<T> {
  let cancel!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

type Target = { ref: string; hub: HubTarget; identity: PeerMachineIdentity; org: OrgView; now: () => Date };
type Session = { identity: PeerMachineIdentity; channel: OutboundPeerChannel; next(ms: number): Promise<PeerMessage>; capabilities: string[] };
type Lane = 'spawn' | 'stop' | 'ledger';
type Slot = {
  busy?: Lane;
  waiting: Set<() => void>;
  idle?: ReturnType<typeof setTimeout>;
  socket?: WebSocket;
  session?: Session;
};

export class PeerRelayPool {
  readonly #slots = new Map<string, Set<Slot>>();
  readonly #sockets = new Set<WebSocket>();

  #remove(ref: string, slot: Slot): void {
    const slots = this.#slots.get(ref);
    if (slots?.delete(slot) && slots.size === 0) this.#slots.delete(ref);
  }

  closeAll(reason: string): void {
    for (const slots of this.#slots.values()) for (const slot of slots) {
      clearTimeout(slot.idle);
      slot.session?.channel.close(reason);
      for (const wake of slot.waiting) wake();
    }
    this.#slots.clear();
    for (const socket of this.#sockets) socket.terminate();
  }

  recheck(authorize: (ref: string, identity: PeerMachineIdentity, pub: string) => Promise<unknown>): void {
    for (const [ref, slots] of this.#slots) for (const { session } of slots) {
      if (!session) continue; // A pending handshake is authorized against its resulting head before dispatch.
      void authorize(ref, session.identity, session.channel.responderPub).catch(() => session.channel.close('removed'));
    }
  }

  async use<T>(target: Target, lane: Lane, budget: PeerDeadline, exchange: (session: Session) => Promise<T>): Promise<T> {
    remaining(budget);
    // The private RW rig observes entry before any queue, distinct from starting the exchange.
    const meter = process.env.MAWS_E2E_PEER_METER === '1' && process.env.MAWS_E2E === '1' &&
      process.argv[1]?.endsWith('/mawsd.js') && !/\.asar[/\\]/.test(process.argv[1]) &&
      process.argv[2] === 'run' && process.argv[3] === '--private' ? diagnosticChannel('maws.rw.peer-rpc') : undefined;
    meter?.publish('enter');
    const { ref } = target;
    const slots = this.#slots.get(ref) ?? new Set<Slot>();
    this.#slots.set(ref, slots);
    // Queue behind our own lane even if another is idle: a burst of spawns must not consume the stop lane.
    const candidates = [...slots];
    const slot: Slot = candidates.find(s => s.busy === lane) ?? candidates.find(s => !s.busy) ?? { waiting: new Set() };
    slots.add(slot);
    clearTimeout(slot.idle);
    slot.idle = undefined;
    const { signal } = budget;
    if (slot.busy) {
      // Unlink abandoned requests immediately: they may each hold a full RL10 frame behind a slow call.
      await new Promise<void>((resolve, reject) => {
        const cancel = () => {
          slot.waiting.delete(wake);
          reject(signal.reason);
        };
        const wake = () => {
          slot.waiting.delete(wake);
          signal.removeEventListener('abort', cancel);
          resolve();
        };
        slot.waiting.add(wake);
        signal.addEventListener('abort', cancel, { once: true });
      });
    }
    slot.busy = lane;
    const retire = () => {
      slot.session?.channel.close('closed');
      slot.socket?.terminate();
      slot.session = undefined;
    };
    try {
      if (this.#slots.get(ref) !== slots) throw new PeerCallError('removed', 'peer relay cancelled');
      remaining(budget);
      signal.addEventListener('abort', retire, { once: true });
      if (!slot.session || slot.session.channel.closed || slot.socket?.readyState !== WebSocket.OPEN) {
        slot.socket?.terminate();
        const session = await bounded(this.#open(slot, target, budget, meter), budget);
        if (this.#slots.get(ref) !== slots || session.channel.closed) throw new PeerCallError('closed', 'peer relay closed');
        slot.session = session;
      }
      remaining(budget);
      meter?.publish('exchange');
      return await bounded(exchange(slot.session), budget);
    } catch (error) {
      retire();
      throw error;
    } finally {
      meter?.publish('finish');
      signal.removeEventListener('abort', retire);
      const next = slot.waiting.values().next().value;
      if (next) next();
      else if (this.#slots.get(ref) === slots) {
        slot.busy = undefined;
        if (!slot.session || slot.session.channel.closed) this.#remove(ref, slot);
        else {
          slot.idle = setTimeout(() => {
            if (this.#slots.get(ref) !== slots || slot.busy) return;
            this.#remove(ref, slot);
            slot.session?.channel.close('idle');
            slot.socket?.close();
          }, IDLE_MS);
          slot.idle.unref();
        }
      }
    }
  }

  async #open(slot: Slot, target: Target, budget: PeerDeadline, meter?: Diagnostic): Promise<Session> {
    const timeout = Math.min(OPEN_MS, remaining(budget));
    const { hub, ref, identity, org, now } = target;
    const url = new URL('/machine/peer/' + encodeURIComponent(ref), hub.hub);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url, {
      headers: {
        'CF-Access-Client-Id': hub.credentials.clientId,
        'CF-Access-Client-Secret': hub.credentials.clientSecret,
      },
      handshakeTimeout: timeout,
    });
    this.#sockets.add(ws);
    slot.socket = ws;
    let deliver: ((raw: Uint8Array) => void) | undefined;
    let end: ((reason: string) => void) | undefined;
    // Presence may arrive in the same read as the upgrade. Wait for that frame directly.
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new PeerCallError('hub-timeout', 'no presence on peer socket')), timeout);
      timer.unref();
      ws.once('unexpected-response', (_req, res) => {
        const status = res.statusCode ?? 0;
        const fail = (code: string) => {
          clearTimeout(timer);
          reject(new PeerCallError(code, 'hub refused peer relay (' + status + ')'));
          res.destroy();
        };
        if (status !== 404) return fail(status === 503 ? 'hub-updating' : 'hub-http-' + status);
        // An old Worker also returns 404. Only an explicit directory verdict proves the ref unknown.
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
          if (body.length > 4096) fail('hub-updating');
        });
        res.on('error', () => fail('hub-updating'));
        res.on('end', () => {
          try {
            if (JSON.parse(body)?.error === 'unknown-machine') return fail('unknown-machine');
          } catch { /* A pre-peer Worker can return text or HTML. */ }
          fail('hub-updating');
        });
      });
      ws.on('error', (error) => {
        clearTimeout(timer);
        reject(new PeerCallError('hub-unreachable', error.message));
        ws.terminate();
      });
      ws.on('close', () => {
        this.#sockets.delete(ws);
        clearTimeout(timer);
        reject(new PeerCallError('hub-closed', 'peer socket closed before presence'));
        end?.('hub-closed');
      });
      ws.on('message', (data, binary) => {
        if (binary) {
          deliver?.(Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer));
          return;
        }
        try {
          const frame = JSON.parse(data.toString('utf8'));
          if (frame?.t !== 'presence') return;
          clearTimeout(timer);
          if (frame.online === true) resolve();
          else {
            reject(new PeerCallError('target-offline', 'target machine is offline'));
            ws.close();
          }
        } catch {
          ws.terminate();
        }
      });
    });

    // connectPeerChannel may dial another tag on the same carrier during paged catch-up.
    let nextTag = 1;
    const dial = (): ByteDuplex => {
      remaining(budget);
      if (ws.readyState !== WebSocket.OPEN) throw new PeerCallError('hub-closed', 'peer socket closed');
      const tag = nextTag++;
      let assigned: number | undefined;
      let opened = false;
      let receive: ((bytes: Uint8Array) => void) | undefined;
      let onClose: ((reason: string) => void) | undefined;
      const finish = (reason: string) => {
        if (end !== finish) return;
        end = deliver = undefined;
        onClose?.(reason);
      };
      end = finish;
      deliver = (raw) => {
        const frame = decodeChannelFrame(raw);
        if (!frame) return;
        if (frame.type === 'open' && frame.payload.byteLength === 4) {
          if (new DataView(frame.payload.buffer, frame.payload.byteOffset, 4).getUint32(0) === tag) assigned = frame.channel;
        } else if (assigned !== undefined && frame.channel === assigned) {
          if (frame.type === 'data') receive?.(frame.payload);
          if (frame.type === 'close') finish('channel-closed');
        }
      };
      return {
        send(bytes) {
          if (end !== finish || ws.readyState !== WebSocket.OPEN) throw new PeerCallError('closed', 'peer relay closed');
          // The handshake is lockstep: p2 must follow the relay's open acknowledgment before we send p3.
          if (!opened) {
            opened = true;
            ws.send(encodeChannelFrame('open', tag, bytes));
          } else if (assigned !== undefined) ws.send(encodeChannelFrame('data', assigned, bytes));
          else throw new PeerCallError('protocol', 'peer relay has not acknowledged open');
        },
        close() {
          if (end === finish && assigned !== undefined && ws.readyState === WebSocket.OPEN) {
            ws.send(encodeChannelFrame('close', assigned, new Uint8Array()));
          }
          finish('closed');
        },
        onBytes(fn) { receive = fn; },
        onClose(fn) { onClose = fn; },
      };
    };
    const channel = await connectPeerChannel(dial, identity, org, { machine: ref, timeoutMs: Math.min(OPEN_MS, remaining(budget)), now });
    channel.onClose(() => {
      meter?.publish('closed');
      ws.close();
      if (slot.session?.channel === channel) {
        slot.session = undefined;
        if (slot.idle) {
          clearTimeout(slot.idle);
          this.#remove(ref, slot);
        }
      }
    });
    const next = replies(channel, meter);
    const ready = await next(Math.min(OPEN_MS, remaining(budget)));
    if (ready.t !== 'peer-ready' || ready.ref !== ref) throw new PeerCallError('protocol', 'expected peer-ready for target');
    // Only an empty application ping on this idle, authenticated session. No channel, identity,
    // target or messages cross the diagnostic boundary; the RPC's reply queue is untouched.
    if (meter && ready.capabilities.includes('peer-rpc')) meter.publish(() => {
      if (slot.busy || slot.session?.channel !== channel || channel.closed) return false;
      void channel.send({ t: 'ping' }).catch(() => meter.publish('failed'));
      return true;
    });
    return { identity, channel, next, capabilities: ready.capabilities };
  }
}

function replies(channel: Channel, meter?: Diagnostic): Session['next'] {
  const queue: PeerMessage[] = [];
  let failure: Error | undefined;
  let waiter: { resolve(message: PeerMessage): void; reject(error: Error): void } | undefined;
  channel.onMessage((raw) => {
    const parsed = readPeerMessage(raw);
    if (parsed.ok === 'unknown') return;
    if (!parsed.ok) return channel.close('malformed');
    if (parsed.message.t === 'ping') {
      void channel.send({ t: 'pong' }).catch(() => channel.close('closed'));
      return;
    }
    if (parsed.message.t === 'pong') return meter?.publish('pong');
    if (waiter) waiter.resolve(parsed.message);
    else if (queue.length < 2) queue.push(parsed.message);
    else channel.close('protocol');
  });
  channel.onClose((reason) => {
    failure = new PeerCallError(reason || 'closed', 'peer channel closed: ' + reason);
    waiter?.reject(failure);
  });
  return (ms) => {
    if (queue.length) return Promise.resolve(queue.shift()!);
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => waiter?.reject(new PeerCallError('timeout', 'timed out waiting for peer reply')), ms);
      timer.unref();
      waiter = {
        resolve: (message) => { clearTimeout(timer); waiter = undefined; resolve(message); },
        reject: (error) => { clearTimeout(timer); waiter = undefined; reject(error); },
      };
    });
  };
}
