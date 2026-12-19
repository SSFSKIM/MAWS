// A single serial exchange at a time per authenticated target. RL2 replies carry opId but not attempt nonce:
// after a timeout or protocol failure retire that channel, so a late reply cannot satisfy the next exchange.
import { WebSocket } from 'ws';
import {
  connectPeerChannel,
  decodeChannelFrame,
  encodeChannelFrame,
  readPeerMessage,
  type ByteDuplex,
  type Channel,
  type OrgView,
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

type Target = { ref: string; hub: HubTarget; identity: PeerMachineIdentity; org: OrgView; now: () => Date };
type Session = { channel: Channel; next(ms: number): Promise<PeerMessage>; capabilities: string[] };
type Slot = {
  tail: Promise<void>;
  idle?: ReturnType<typeof setTimeout>;
  socket?: WebSocket;
  session?: Session;
};

export class PeerRelayPool {
  readonly #slots = new Map<string, Slot>();
  readonly #sockets = new Set<WebSocket>();

  closeAll(reason: string): void {
    for (const slot of this.#slots.values()) {
      clearTimeout(slot.idle);
      slot.session?.channel.close(reason);
    }
    this.#slots.clear();
    for (const socket of this.#sockets) socket.terminate();
  }

  async use<T>(target: Target, timeoutMs: number, exchange: (session: Session) => Promise<T>): Promise<T> {
    const { ref } = target;
    const slot: Slot = this.#slots.get(ref) ?? { tail: Promise.resolve() };
    this.#slots.set(ref, slot);
    clearTimeout(slot.idle);
    slot.idle = undefined;
    const previous = slot.tail;
    let release!: () => void;
    const turn = (slot.tail = new Promise<void>((resolve) => { release = resolve; }));
    await previous;
    try {
      if (this.#slots.get(ref) !== slot) throw new PeerCallError('removed', 'peer relay cancelled');
      if (!slot.session || slot.session.channel.closed || slot.socket?.readyState !== WebSocket.OPEN) {
        slot.socket?.terminate();
        const session = await this.#open(slot, target, Math.min(OPEN_MS, timeoutMs));
        if (this.#slots.get(ref) !== slot || session.channel.closed) throw new PeerCallError('closed', 'peer relay closed');
        slot.session = session;
      }
      return await exchange(slot.session);
    } catch (error) {
      slot.session?.channel.close('closed');
      slot.socket?.terminate();
      slot.session = undefined;
      throw error;
    } finally {
      release();
      if (slot.tail === turn && this.#slots.get(ref) === slot) {
        if (!slot.session || slot.session.channel.closed) this.#slots.delete(ref);
        else {
          slot.idle = setTimeout(() => {
            if (this.#slots.get(ref) !== slot || slot.tail !== turn) return;
            this.#slots.delete(ref);
            slot.session?.channel.close('idle');
            slot.socket?.close();
          }, IDLE_MS);
          slot.idle.unref();
        }
      }
    }
  }

  async #open(slot: Slot, target: Target, timeout: number): Promise<Session> {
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
        clearTimeout(timer);
        res.destroy();
        const status = res.statusCode ?? 0;
        reject(new PeerCallError(status === 404 ? 'unknown-machine' : 'hub-http-' + status, 'hub refused peer relay (' + status + ')'));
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
    const channel = await connectPeerChannel(dial, identity, org, { machine: ref, timeoutMs: timeout, now });
    channel.onClose(() => {
      ws.close();
      if (slot.session?.channel === channel) {
        slot.session = undefined;
        if (slot.idle && this.#slots.get(ref) === slot) {
          clearTimeout(slot.idle);
          this.#slots.delete(ref);
        }
      }
    });
    const next = replies(channel);
    const ready = await next(timeout);
    if (ready.t !== 'peer-ready' || ready.ref !== ref) throw new PeerCallError('protocol', 'expected peer-ready for target');
    return { channel, next, capabilities: ready.capabilities };
  }
}

function replies(channel: Channel): Session['next'] {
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
    if (parsed.message.t === 'pong') return;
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
