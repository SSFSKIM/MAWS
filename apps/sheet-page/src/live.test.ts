// The live connection's client, the opening's half (§L, §P; T28): against a scripted socket, the tab sends its
// credential only after the server's MAC matched its own, on no other condition, and with a fresh nonce on each socket.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connect, PROOF_WAIT_MS, RETRY_MS, type Connection, type LiveSocket } from './live';
import { macOf, proofKeyOf } from './proof';

const ID = '0a1b2c3d';
const CREDENTIAL = Buffer.alloc(32, 7).toString('base64url');
const KEY = proofKeyOf(CREDENTIAL);
const ORIGIN = 'http://sheet.localhost:47590';

class Scripted implements LiveSocket {
  readyState = 0;
  sent: string[] = [];
  closedBy: 'tab' | 'server' | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  send(text: string) {
    if (this.readyState !== 1) throw new Error('sent on a socket that is not open');
    this.sent.push(text);
  }
  close() {
    if (this.readyState >= 2) return;
    this.closedBy = 'tab';
    this.readyState = 3;
    this.onclose?.({ code: 1005 });
  }
  // the server's side
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  say(message: unknown) {
    this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) });
  }
  end(code: number) {
    this.closedBy = 'server';
    this.readyState = 3;
    this.onclose?.({ code });
  }
  hello(): { t: string; v: number; id: string; nonce: string } {
    return JSON.parse(this.sent[0]!);
  }
  credentialSent(): boolean {
    return this.sent.some((text) => text.includes(CREDENTIAL));
  }
}

let sockets: Scripted[];
let states: Connection[];
let paired: number;

const live = () =>
  connect({
    url: 'ws://sheet.localhost:47590/live',
    origin: ORIGIN,
    pairing: () => ({ id: ID, credential: CREDENTIAL }),
    onPaired: () => void (paired += 1),
    onState: (state) => void states.push(state),
    open: (url) => {
      const socket = new Scripted(url);
      sockets.push(socket);
      return socket;
    },
  });

beforeEach(() => {
  vi.useFakeTimers();
  sockets = [];
  states = [];
  paired = 0;
});
afterEach(() => vi.useRealTimers());

const last = () => sockets.at(-1)!;
const proofFor = (socket: Scripted) => ({ t: 'proof', mac: macOf(KEY, ORIGIN, ID, socket.hello().nonce) });

describe('the opening', () => {
  const refusedOpenings: [string, (socket: Scripted) => void][] = [
    ['a MAC for another nonce (a recorded proof)', (socket) => socket.say({ t: 'proof', mac: macOf(KEY, ORIGIN, ID, Buffer.alloc(32, 1).toString('base64url')) })],
    ['paired, with no proof before it', (socket) => socket.say({ t: 'paired' })],
    ['a frame that is not JSON', (socket) => socket.say('proof')],
    ['nothing, past the wait', () => vi.advanceTimersByTime(PROOF_WAIT_MS)],
  ];
  it.each(refusedOpenings)('sends nothing more, and closes, on %s', (_, play) => {
    const connection = live();
    last().open();
    play(last());
    expect(last().credentialSent()).toBe(false);
    expect(last().sent).toHaveLength(1); // the hello alone
    expect(last().closedBy).toBe('tab');
    expect(connection.proven()).toBeNull();
    expect(paired).toBe(0);
  });
});

describe('proven()', () => {
  it('reads the socket’s own state when asked, before any close event', () => {
    const connection = live();
    last().open();
    last().say(proofFor(last()));
    last().say({ t: 'paired' });
    last().readyState = 2; // closing: the event has not come yet
    expect(connection.proven()).toBeNull();
  });
});

describe('after a close', () => {
  it('tries again after 1, 2, 5 and then every 10 seconds, with a new nonce each time', () => {
    expect(RETRY_MS).toEqual([1_000, 2_000, 5_000, 10_000]);
    live();
    last().open();
    const nonces = [last().hello().nonce];
    for (const wait of [1_000, 2_000, 5_000, 10_000, 10_000]) {
      last().end(1006);
      vi.advanceTimersByTime(wait - 1);
      const before = sockets.length;
      vi.advanceTimersByTime(1);
      expect(sockets.length, `after ${wait} ms`).toBe(before + 1);
      last().open();
      nonces.push(last().hello().nonce);
    }
    expect(new Set(nonces).size).toBe(nonces.length);
  });
});

describe('after paired: the snapshot (§N)', () => {
  const DOOR = { known: true, available: true };
  const asked = (socket: Scripted) => socket.sent.filter((text) => JSON.parse(text).t === 'list').length;

  it('reads unavailable as so, keeps the socket, and asks again after 5 and then every 10 seconds until a snapshot comes', () => {
    live();
    last().open();
    last().say(proofFor(last()));
    last().say({ t: 'paired' });
    last().say({ t: 'unavailable', why: 'refused' });
    expect(states.at(-1)).toBe('unavailable');
    expect(last().closedBy).toBeNull();
    vi.advanceTimersByTime(4_999);
    expect(asked(last())).toBe(0);
    vi.advanceTimersByTime(1);
    expect(asked(last())).toBe(1);
    vi.advanceTimersByTime(10_000);
    expect(asked(last())).toBe(2);
    last().say({ t: 'ready', v: 1, sessions: [], door: DOOR });
    expect(states.at(-1)).toBe('connected');
    vi.advanceTimersByTime(30_000);
    expect(asked(last())).toBe(2);
  });
});
