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
let stored: { id: string; credential: string } | null;
let heard: unknown[];
let revoked: number;

const live = () =>
  connect({
    url: 'ws://sheet.localhost:47590/live',
    origin: ORIGIN,
    pairing: () => stored,
    onPaired: () => void (paired += 1),
    onState: (state) => void states.push(state),
    onReady: (sessions, door) => void heard.push({ ready: sessions, door }),
    onChanged: (session, summary) => void heard.push({ changed: session, summary }),
    onRevoked: () => void (revoked += 1),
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
  stored = { id: ID, credential: CREDENTIAL };
  heard = [];
  revoked = 0;
});
afterEach(() => vi.useRealTimers());

const last = () => sockets.at(-1)!;
const proofFor = (socket: Scripted) => ({ t: 'proof', mac: macOf(KEY, ORIGIN, ID, socket.hello().nonce) });

describe('the opening', () => {
  it('says nothing before the socket opens, then the hello: its browser’s id and a fresh nonce', () => {
    live();
    expect(sockets).toHaveLength(1);
    expect(last().url).toBe('ws://sheet.localhost:47590/live');
    expect(last().sent).toEqual([]);
    last().open();
    expect(last().sent).toHaveLength(1);
    expect(last().hello()).toEqual({ t: 'hello', v: 1, id: ID, nonce: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
    expect(last().credentialSent()).toBe(false);
  });

  it('sends the credential once the server’s MAC is its own, and is connected at paired', () => {
    const connection = live();
    last().open();
    expect(connection.state()).toBe('connecting');
    last().say(proofFor(last()));
    expect(last().sent.slice(1).map((text) => JSON.parse(text))).toEqual([{ t: 'credential', credential: CREDENTIAL }]);
    expect(paired).toBe(0);
    last().say({ t: 'paired' });
    expect(paired).toBe(1);
    expect(connection.state()).toBe('connected');
    expect(states.at(-1)).toBe('connected');
  });

  const refusedOpenings: [string, (socket: Scripted) => void][] = [
    ['a MAC under another key', (socket) => socket.say({ t: 'proof', mac: macOf(proofKeyOf(Buffer.alloc(32, 9).toString('base64url')), ORIGIN, ID, socket.hello().nonce) })],
    ['a MAC for another nonce (a recorded proof)', (socket) => socket.say({ t: 'proof', mac: macOf(KEY, ORIGIN, ID, Buffer.alloc(32, 1).toString('base64url')) })],
    ['a MAC for another browser', (socket) => socket.say({ t: 'proof', mac: macOf(KEY, ORIGIN, 'ffffffff', socket.hello().nonce) })],
    ['a MAC made for the origin of another port', (socket) => socket.say({ t: 'proof', mac: macOf(KEY, 'http://sheet.localhost:47591', ID, socket.hello().nonce) })],
    ['a proof with no MAC', (socket) => socket.say({ t: 'proof' })],
    ['paired, with no proof before it', (socket) => socket.say({ t: 'paired' })],
    ['paired and ready, with no proof before them', (socket) => (socket.say({ t: 'paired' }), socket.say({ t: 'ready', v: 1, sessions: [], door: {} }))],
    ['a frame that is not JSON', (socket) => socket.say('proof')],
    ['a binary frame', (socket) => socket.onmessage?.({ data: new ArrayBuffer(4) })],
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

  it('closes when paired does not follow the credential in time, and is not connected', () => {
    const connection = live();
    last().open();
    last().say(proofFor(last()));
    vi.advanceTimersByTime(PROOF_WAIT_MS);
    expect(last().closedBy).toBe('tab');
    expect(connection.state()).not.toBe('connected');
  });

  it('opens no socket while no pairing is stored', () => {
    stored = null;
    live();
    expect(sockets).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toEqual([]);
  });
});

describe('proven()', () => {
  it('is false before the comparison, true from it until that socket closes', () => {
    const connection = live();
    expect(connection.proven()).toBeNull();
    last().open();
    expect(connection.proven()).toBeNull();
    last().say(proofFor(last()));
    expect(connection.proven()).toEqual({ id: ID, credential: CREDENTIAL });
    last().say({ t: 'paired' });
    expect(connection.proven()).toEqual({ id: ID, credential: CREDENTIAL });
    last().end(1001);
    expect(connection.proven()).toBeNull();
  });

  it('reads the socket’s own state when asked, before any close event', () => {
    const connection = live();
    last().open();
    last().say(proofFor(last()));
    last().say({ t: 'paired' });
    last().readyState = 2; // closing: the event has not come yet
    expect(connection.proven()).toBeNull();
  });

  it('is false again on the next socket until that socket’s own proof', () => {
    const connection = live();
    last().open();
    last().say(proofFor(last()));
    last().say({ t: 'paired' });
    last().end(1006);
    vi.advanceTimersByTime(RETRY_MS[0]!);
    expect(sockets).toHaveLength(2);
    last().open();
    expect(connection.proven()).toBeNull();
  });
});

describe('the pairing it proved', () => {
  it('is the one proven() answers, and no other: a pairing stored since is not authorized by the old proof', () => {
    const connection = live();
    last().open();
    last().say(proofFor(last()));
    last().say({ t: 'paired' });
    expect(connection.proven()).toEqual({ id: ID, credential: CREDENTIAL });
    stored = { id: 'ffffffff', credential: Buffer.alloc(32, 3).toString('base64url') }; // another tab paired anew
    expect(connection.proven()).toBeNull();
    expect(last().closedBy).toBe('tab'); // the connection goes, and comes back to prove the new one
    vi.advanceTimersByTime(RETRY_MS[0]!);
    last().open();
    expect(last().hello().id).toBe('ffffffff');
    expect(connection.proven()).toBeNull();
  });

  it('is gone once no pairing is stored', () => {
    const connection = live();
    last().open();
    last().say(proofFor(last()));
    last().say({ t: 'paired' });
    stored = null;
    expect(connection.proven()).toBeNull();
  });
});

describe('a revocation by the server it proved (B5)', () => {
  it('is told for 4403 on a paired socket and for 4401 after the proof matched, and never for an unproven refusal or a disconnect', () => {
    live();
    last().open();
    last().say(proofFor(last()));
    last().say({ t: 'paired' });
    last().end(4403);
    expect(revoked).toBe(1);
    vi.advanceTimersByTime(RETRY_MS[0]!);
    last().open();
    last().say(proofFor(last()));
    last().end(4401); // the proven server refused the credential
    expect(revoked).toBe(2);
    vi.advanceTimersByTime(RETRY_MS[0]!);
    last().open();
    last().end(4401); // refused at the hello: no proof, so it says nothing of who refused
    vi.advanceTimersByTime(RETRY_MS[1]!);
    last().open();
    last().end(4403); // a stranger's 4403 before any proof
    vi.advanceTimersByTime(RETRY_MS[2]!);
    last().open();
    last().say(proofFor(last()));
    last().say({ t: 'paired' });
    last().end(1006); // a disconnect
    expect(revoked).toBe(2);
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

  it('starts the waits again after a connection that was paired', () => {
    live();
    last().open();
    last().end(1006);
    vi.advanceTimersByTime(1_000);
    last().open();
    last().end(1006);
    vi.advanceTimersByTime(2_000);
    last().open();
    last().say(proofFor(last()));
    last().say({ t: 'paired' });
    last().end(1001);
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(4);
  });

  it('reads 4401 and 4403 as unpaired, and goes on trying with what is stored (T19: a refusal deletes nothing)', () => {
    for (const code of [4401, 4403]) {
      sockets = [];
      const connection = live();
      last().open();
      last().end(code);
      expect(connection.state()).toBe('unpaired');
      expect(stored).not.toBeNull();
      vi.advanceTimersByTime(1_000);
      expect(sockets).toHaveLength(2);
      last().open();
      expect(last().hello().id).toBe(ID);
      connection.close();
    }
  });

  it('reads any other close as lost', () => {
    const connection = live();
    last().open();
    last().end(1006);
    expect(connection.state()).toBe('lost');
  });

  it('uses the pairing stored when each socket opens', () => {
    live();
    last().open();
    last().end(4401);
    stored = { id: 'ffffffff', credential: Buffer.alloc(32, 3).toString('base64url') };
    vi.advanceTimersByTime(1_000);
    last().open();
    expect(last().hello().id).toBe('ffffffff');
  });

  it('close() ends the socket and tries nothing more', () => {
    const connection = live();
    last().open();
    connection.close();
    expect(last().closedBy).toBe('tab');
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });
});

describe('after paired: the snapshot and the changes (§N)', () => {
  const SUMMARY = { session: '5eed0000-0000-4000-8000-000000000019', appSessionId: null, title: 'Winter timetable import', live: true, seq: 2, open: 4, queued: 0, pending: 0, hidden: 0, oldestAskedAt: '2026-11-24T09:00:00.000Z', unreadable: false };
  const DOOR = { known: true, available: true };
  function pairedLive() {
    const connection = live();
    last().open();
    last().say(proofFor(last()));
    last().say({ t: 'paired' });
    return connection;
  }
  const asked = (socket: Scripted) => socket.sent.filter((text) => JSON.parse(text).t === 'list').length;

  it('hands on each snapshot and each change, and nothing that is not of their shape', () => {
    pairedLive();
    last().say({ t: 'ready', v: 1, sessions: [SUMMARY], door: DOOR });
    last().say({ t: 'changed', session: SUMMARY.session, summary: { ...SUMMARY, open: 3 } });
    last().say({ t: 'changed', session: SUMMARY.session, summary: null });
    last().say({ t: 'ready', v: 1, sessions: [{ session: 'x' }], door: DOOR });
    last().say({ t: 'changed', session: SUMMARY.session, summary: { open: 'many' } });
    expect(heard).toEqual([{ ready: [SUMMARY], door: DOOR }, { changed: SUMMARY.session, summary: { ...SUMMARY, open: 3 } }, { changed: SUMMARY.session, summary: null }]);
    expect(states.at(-1)).toBe('connected');
  });

  it('reads unavailable as so, keeps the socket, and asks again after 5 and then every 10 seconds until a snapshot comes', () => {
    pairedLive();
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

  it('asks nothing of a socket that closed while it waited to ask', () => {
    pairedLive();
    last().say({ t: 'unavailable', why: 'no-service' });
    const first = last();
    first.end(1001);
    vi.advanceTimersByTime(5_000);
    expect(asked(first)).toBe(0);
  });
});

describe('after paired: the board’s message (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §9, §12)', () => {
  const boardLive = (withBoard = true) => {
    const told: string[] = [];
    const connection = connect({
      url: 'ws://sheet.localhost:47590/live',
      origin: ORIGIN,
      pairing: () => stored,
      onPaired: () => void (paired += 1),
      onState: (state) => void states.push(state),
      ...(withBoard && { onBoard: (stamp: string) => void told.push(stamp) }),
      open: (url) => {
        const socket = new Scripted(url);
        sockets.push(socket);
        return socket;
      },
    });
    last().open();
    last().say(proofFor(last()));
    return { connection, told };
  };

  it('hands on each `board` message’s stamp once paired, and passes over one that carries none', () => {
    const { told } = boardLive();
    last().say({ t: 'paired' });
    last().say({ t: 'board', stamp: '-' });
    last().say({ t: 'board', stamp: '1234:56:7890' });
    last().say({ t: 'board' });
    last().say({ t: 'board', stamp: 7 });
    expect(told).toEqual(['-', '1234:56:7890']);
    expect(last().closedBy).toBeNull();
    expect(states.at(-1)).toBe('connected');
  });

  it('gives the connection up on a `board` message before `paired`, as on any other kind', () => {
    const { told } = boardLive();
    last().say({ t: 'board', stamp: '-' });
    expect(last().closedBy).toBe('tab');
    expect(told).toEqual([]);
    expect(paired).toBe(0);
  });

  it('is passed over by a page that does not read the board', () => {
    boardLive(false);
    last().say({ t: 'paired' });
    last().say({ t: 'board', stamp: '-' });
    expect(last().closedBy).toBeNull();
  });
});
