// The board as App wires it (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md M3's Proves; P21, B.g's other
// half): the real live client (live.ts), the page's live wiring (page-live.ts), the real board store and the page's
// board host over the real requests (api.ts), against a scripted socket that plays the server and a fetch that plays
// the board's routes. No new press goes out on a card older than its connection; a line sent before goes again as the
// bytes it was.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commentLine, deferLine, dismissLine, doneLine, reopenLine } from '@shared/task-board/lines';
import type { BoardTask } from '@shared/task-board/model';
import { pinTask } from '../../../../src/renderer/src/task-board/test-support/pin';
import { createApi } from '../api';
import { connect, RETRY_MS, type LiveSocket } from '../live';
import { pageLive } from '../page-live';
import { macOf, proofKeyOf } from '../proof';
import { createStore } from '../store';
import { pageBoardHost, withDefers, withDismisses } from './host';
import { createBoardStore, wakesMawsOf } from './store';

const PAIRING = { id: '0a1b2c3d', credential: Buffer.alloc(32, 7).toString('base64url') };
const ORIGIN = 'http://sheet.localhost:47590';
const THREAD = '7d000000-0000-4000-8000-0000000000b1';
const PROJECT = '1c0de000-0000-5000-8000-0000000000aa';

class Socket implements LiveSocket {
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code: 1005 });
  }
  say(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  // the real mawsd: proves itself, pairs, says the board is on
  serve() {
    this.readyState = 1;
    this.onopen?.();
    const hello = JSON.parse(this.sent[0]!) as { nonce: string };
    this.say({ t: 'proof', mac: macOf(proofKeyOf(PAIRING.credential), ORIGIN, PAIRING.id, hello.nonce) });
    this.say({ t: 'paired' });
    this.say({ t: 'board', stamp: '-' });
  }
  end(code: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

type Out = { url: string; body: string; done(response: Response): void; fail(error: Error): void };
let sockets: Socket[];
let out: Out[];

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
const snapshot = (task: BoardTask, set?: number) => json({ ok: true, board: { v: 1, seq: 3, tasks: [task], ...(set !== undefined && { set }) } });
const reads = () => out.filter((request) => request.url === '/api/tasks');
const acts = () => out.filter((request) => request.url === '/api/tasks/act');
// a Response's body is read over more than microtasks, so the answers are let through on the real event loop, which
// these suites leave unfaked: only the timers the client and the store wait on are
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done));
};

function wired() {
  const fetch = vi.fn(
    (url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((done, fail) => void out.push({ url: String(url), body: typeof init?.body === 'string' ? init.body : '', done, fail })),
  );
  let live: ReturnType<typeof connect> | null = null;
  const api = createApi({ proven: () => live?.proven() ?? null, fetch });
  const board = createBoardStore({ api, visible: () => true, watchVisibility: () => () => {} });
  live = connect({
    url: 'ws://sheet.localhost:47590/live',
    origin: ORIGIN,
    pairing: () => PAIRING,
    ...pageLive({ store: createStore({ read: () => new Promise(() => {}) }), board, chunks: { opened: () => {} }, paired: () => {}, state: () => {} }),
    open: () => (sockets.push(new Socket()), sockets.at(-1)!),
  });
  const host = pageBoardHost({ api, current: board.current, pairing: board.pairing, link: () => board.state().live, wakesMaws: () => wakesMawsOf(board.state()), takesReopen: board.takesReopen, takesFiles: board.takesFiles });
  board.show({ task: 't1' });
  return { board, host };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  sockets = [];
  out = [];
});
afterEach(() => vi.useRealTimers());

describe('the board’s live wiring (P21)', () => {
  it('reads the board at the connection’s first `board` message, and the task it carries is current once that read is applied', async () => {
    const { board } = wired();
    sockets[0]!.serve();
    expect(board.state().on).toBe(true);
    expect(reads()).toHaveLength(1);
    expect(board.current('t1')).toBe(false);
    reads()[0]!.done(snapshot(pinTask({ target: { state: 'running' } })));
    await flush();
    expect(board.current('t1')).toBe(true);
  });

  it('offers no press on a card older than its connection: a new line goes only once the new connection’s read has landed, and a line sent before goes again as its bytes', async () => {
    const { board, host } = wired();
    sockets[0]!.serve();
    reads()[0]!.done(snapshot(pinTask({ target: { state: 'running' } }))); // the asker runs
    await flush();
    expect(board.current('t1')).toBe(true);

    // a comment pressed and sent, its answer never heard: the connection goes with it
    const sentBefore = commentLine({ key: '5eed0000-0000-4000-8000-00000000c004', task: 't1', text: 'which account?', wake: null });
    const unanswered = host.act(sentBefore);
    await flush();
    expect(acts()).toHaveLength(1);
    const bytes = acts()[0]!.body;
    sockets[0]!.end(1006);
    acts()[0]!.fail(new TypeError('Failed to fetch'));
    expect(await unanswered).toMatchObject({ ok: false, why: 'failed' });
    expect(board.current('t1')).toBe(false);

    // while the tab is away the asker stops; a new socket proves and pairs, and its first read is held
    vi.advanceTimersByTime(RETRY_MS[0]!);
    sockets[1]!.serve();
    expect(reads()).toHaveLength(2);
    expect(board.current('t1')).toBe(false);
    const press = doneLine({ key: '5eed0000-0000-4000-8000-00000000c001', task: 't1', revision: 2, text: '', wake: null }); // drawn while the card still read running
    expect(await host.act(press)).toMatchObject({ ok: false, why: 'failed' });
    await flush();
    expect(acts()).toHaveLength(1);

    // the line sent before goes again as the bytes it was, held read or not
    const again = host.act(sentBefore);
    await flush();
    expect(acts()).toHaveLength(2);
    expect(acts()[1]!.body).toBe(bytes);
    acts()[1]!.done(json({ ok: true, verdicts: [] }));
    await again;

    // the read released with the asker stopped: the task is current, and the same press goes
    reads()[1]!.done(snapshot(pinTask({ target: { state: 'stopped', thread: THREAD, project: PROJECT, wake: 'woken' } })));
    await flush();
    expect(board.current('t1')).toBe(true);
    void host.act(press);
    await flush();
    expect(acts()).toHaveLength(3);
    expect(JSON.parse(acts()[2]!.body)).toEqual(press);
  });

  it('keeps a line only until the door gives its act a verdict: answered, the same key is a new line again', async () => {
    const { host } = wired();
    sockets[0]!.serve();
    reads()[0]!.done(snapshot(pinTask()));
    await flush();
    const line = commentLine({ key: '5eed0000-0000-4000-8000-00000000c004', task: 't1', text: 'which account?', wake: null });
    const first = host.act(line);
    await flush();
    acts()[0]!.done(json({ ok: true, verdicts: [{ v: 1, key: line.key, act: 'comment', verdict: 'applied', task: 't1', revision: 2, state: 'open', outcome: 't1.1', told: 'now' }] }));
    await first;
    sockets[0]!.end(1006); // the card is no longer current
    vi.advanceTimersByTime(RETRY_MS[0]!);
    sockets[1]!.serve(); // its first read held
    expect(await host.act(line)).toMatchObject({ ok: false, why: 'failed' });
    await flush();
    expect(acts()).toHaveLength(1);
  });

  it('keeps no line across a revocation by the server it proved: under the pairing after it, a kept key is a new line', async () => {
    const { host } = wired();
    sockets[0]!.serve();
    reads()[0]!.done(snapshot(pinTask()));
    await flush();
    const line = commentLine({ key: '5eed0000-0000-4000-8000-00000000c004', task: 't1', text: 'which account?', wake: null });
    const out = host.act(line);
    await flush();
    sockets[0]!.end(4403); // unpaired by the real mawsd: the pairing's reads let go
    acts()[0]!.fail(new TypeError('Failed to fetch'));
    await out;
    vi.advanceTimersByTime(RETRY_MS[0]!);
    sockets[1]!.serve(); // paired again, its first read held
    expect(await host.act(line)).toMatchObject({ ok: false, why: 'failed' });
    await flush();
    expect(acts()).toHaveLength(1);
  });

  it('lets go of the board when the server it proved unpairs the browser', async () => {
    const { board } = wired();
    sockets[0]!.serve();
    reads()[0]!.done(snapshot(pinTask()));
    await flush();
    expect(board.state().board).not.toBeNull();
    sockets[0]!.end(4403);
    expect(board.state()).toMatchObject({ on: false, board: null });
    expect(board.current('t1')).toBe(false);
  });

  it('starts the board afresh, and not current, when the connection comes back from `unavailable`', async () => {
    const { board } = wired();
    sockets[0]!.serve();
    reads()[0]!.done(snapshot(pinTask()));
    await flush();
    sockets[0]!.say({ t: 'unavailable', why: 'yielded' });
    expect(board.current('t1')).toBe(false);
    sockets[0]!.say({ t: 'ready', v: 1, sessions: [], door: { known: true, available: true } });
    expect(reads()).toHaveLength(2);
    reads()[1]!.done(snapshot(pinTask()));
    await flush();
    expect(board.current('t1')).toBe(true);
  });
  // The Task Board's B6 (§28, W19): a Reopen is offered, and a new reopen line goes, only once a board read of the
  // present connection said the door takes one; a reconnect waits for its own, which may say an older door now
  it('takes a reopen only on a board read of the present connection at the set’s version 6, and a reopen sent before is held until one does, then goes again as its bytes (X2)', async () => {
    const { board, host } = wired();
    sockets[0]!.serve();
    const closed = pinTask({ state: 'done', closed: { how: 'done', seq: 3, at: '2026-11-27T16:15:00.000Z', text: '' } });
    expect(board.takesReopen()).toBe(false);
    reads()[0]!.done(snapshot(closed, 6));
    await flush();
    expect(host.takesReopen).toBe(true);
    const line = reopenLine({ key: '5eed0000-0000-4000-8000-00000000c060', task: 't1', revision: 2, text: 'not yet' });
    const first = host.act(line);
    await flush();
    expect(acts()).toHaveLength(1);
    const bytes = acts()[0]!.body;
    sockets[0]!.end(1006); // its answer never heard
    acts()[0]!.fail(new TypeError('Failed to fetch'));
    await first;
    expect(host.takesReopen, 'the connection that read it is gone').toBe(false);

    vi.advanceTimersByTime(RETRY_MS[0]!);
    sockets[1]!.serve(); // its first read held
    expect(host.takesReopen).toBe(false);
    // the door not yet known on this connection: neither a new reopen nor the one sent before goes, which stays under its key
    const fresh = reopenLine({ key: '5eed0000-0000-4000-8000-00000000c061', task: 't1', revision: 2, text: '' });
    expect(await host.act(fresh)).toMatchObject({ ok: false, why: 'failed' });
    expect(await host.act(line), 'held, answered as a line not sent').toMatchObject({ ok: false, why: 'failed' });
    expect(acts()).toHaveLength(1);

    reads()[1]!.done(snapshot(closed)); // the door was replaced by an older one meanwhile: no `set`
    await flush();
    expect(host.takesReopen).toBe(false);
    expect(await host.act(line), 'an older door: still held').toMatchObject({ ok: false, why: 'failed' });
    expect(await host.act(fresh)).toMatchObject({ ok: false, why: 'failed' });
    expect(acts()).toHaveLength(1);

    // the door back at 6, read again on this connection: the line sent before goes as its bytes, under its key
    sockets[1]!.say({ t: 'unavailable', why: 'yielded' });
    sockets[1]!.say({ t: 'ready', v: 1, sessions: [], door: { known: true, available: true } });
    expect(reads()).toHaveLength(3);
    reads()[2]!.done(snapshot(closed, 6));
    await flush();
    expect(host.takesReopen).toBe(true);
    const again = host.act(line);
    await flush();
    expect(acts()).toHaveLength(2);
    expect(acts()[1]!.body).toBe(bytes);
    acts()[1]!.done(json({ ok: true, verdicts: [], reopened: [{ v: 1, key: line.key, act: 'reopen', verdict: 'applied', task: 't1', revision: 3, state: 'open' }] }));
    await again;
  });

  // The Task Board's B8 (§42, L16): the host as the board's view hands it on, with the store's word on deferrals
  it('takes a deferral only on a board read of the present connection at the set’s version 8 with the service’s word, and none goes otherwise', async () => {
    const { board, host } = wired();
    const deferring = withDefers(host, board.takesDefer);
    sockets[0]!.serve();
    const eight = (defers: boolean) => json({ ok: true, board: { v: 1, seq: 3, tasks: [pinTask()], set: 8 }, ...(defers && { defers: true }) });
    reads()[0]!.done(eight(false));
    await flush();
    expect(deferring.takesDefer, 'set 8 and no word of the service: a daemon of before B8').toBe(false);
    const line = deferLine({ key: '5eed0000-0000-4000-8000-00000000c070', task: 't1', revision: 2, text: '', until: null, wake: null });
    expect(await deferring.act(line)).toMatchObject({ ok: false, why: 'failed' });
    expect(acts()).toHaveLength(0);
    sockets[0]!.say({ t: 'board', stamp: '+' });
    reads()[1]!.done(eight(true));
    await flush();
    expect(deferring.takesDefer).toBe(true);
    const going = deferring.act(line);
    await flush();
    expect(acts()).toHaveLength(1);
    acts()[0]!.done(json({ ok: true, verdicts: [], deferred: [{ v: 1, key: line.key, act: 'defer', verdict: 'applied', task: 't1', revision: 2, state: 'open', outcome: 't1.1', told: 'now' }] }));
    await going;
    sockets[0]!.end(1006);
    expect(deferring.takesDefer, 'the connection that read it is gone').toBe(false);
  });

  // The Task Board's B8 (§47, L36): and with the store's word on dismissals
  it('takes a dismissal only on a board read of the present connection at the set’s version 9 with the service’s word, and none goes otherwise', async () => {
    const { board, host } = wired();
    const dismissing = withDismisses(host, board.takesDismiss);
    sockets[0]!.serve();
    const nine = (dismisses: boolean) => json({ ok: true, board: { v: 1, seq: 3, tasks: [pinTask()], set: 9 }, defers: true, ...(dismisses && { dismisses: true }) });
    reads()[0]!.done(nine(false));
    await flush();
    expect(dismissing.takesDismiss, 'set 9 and no word of the service: a daemon of B8a').toBe(false);
    const line = dismissLine({ key: '5eed0000-0000-4000-8000-00000000c071', task: 't1', revision: 2, text: '' });
    expect(await dismissing.act(line)).toMatchObject({ ok: false, why: 'failed' });
    expect(acts()).toHaveLength(0);
    sockets[0]!.say({ t: 'board', stamp: '+' });
    reads()[1]!.done(nine(true));
    await flush();
    expect(dismissing.takesDismiss).toBe(true);
    const going = dismissing.act(line);
    await flush();
    expect(acts()).toHaveLength(1);
    acts()[0]!.done(json({ ok: true, verdicts: [], dismissed: [{ v: 1, key: line.key, act: 'dismiss', verdict: 'applied', task: 't1', revision: 2, state: 'done' }] }));
    await going;
    sockets[0]!.end(1006);
    expect(dismissing.takesDismiss, 'the connection that read it is gone').toBe(false);
  });
});
