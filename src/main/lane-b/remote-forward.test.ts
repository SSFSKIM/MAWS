// P5 O7 M3's forwarded ports over a link in memory (test/lane-b/fake-link.ts) and a real listener on 127.0.0.1: what
// bounds a connection when the machine doesn't answer, how one the machine ended is closed, and what ends a forward
// (the link's end, a renewal that fails its grade).
import { connect, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forwardRefusal } from '@shared/browser/forward-refusal';
import type { CommandResult, CommandName, IpcError } from '@shared/ipc/schema';
import { FakeLink, MINI, type FakeAct } from '../../../test/lane-b/fake-link';
import { joinedEnds } from '../browser/machine-proxy';
import { listenLoopback, type LocalListener } from '../forwards';
import type { ActOutcome } from '../machines/remote/link';
import { FORWARD_WAITING_MAX, createRemoteForwards, type RemoteForwardsTiming } from './remote-forward';

const PORT = 5173;
const GRANTED: ActOutcome = { state: 'done', result: { forward: 'fwd-1' } };
const FAILED_GRADE: ActOutcome = { state: 'failed', error: { code: 'grade', message: 'forward.open: no shell grant' } };

const stops: Array<() => void> = [];
afterEach(() => {
  vi.useRealTimers();
  for (const stop of stops.splice(0)) stop();
});

function lab(timing: Partial<RemoteForwardsTiming> = {}, answer: (act: FakeAct) => void = (act) => act.settle(GRANTED)) {
  const link = new FakeLink();
  link.peers = ['rl2.executor.machine', 'rl2.streams'];
  link.onAct = answer;
  const listeners: Array<{ port: number; closed: boolean }> = [];
  const accepted: Socket[] = [];
  // The state listeners the forwards hold on the link: a subscription let go is no longer counted.
  let watching = 0;
  const onState = link.onState.bind(link);
  link.onState = (listener) => {
    watching += 1;
    const off = onState(listener);
    return () => (watching -= 1, off());
  };
  let held = link;
  const forwards = createRemoteForwards({
    remote: () => held,
    listen: async (onConnection) => {
      const real: LocalListener = await listenLoopback((socket) => (accepted.push(socket), onConnection(socket)));
      const seen = { port: real.port, closed: false };
      listeners.push(seen);
      return { port: real.port, close: () => ((seen.closed = true), real.close()) };
    },
    bounded: (handle) => handle.outcome,
    pendingMs: 60_000,
    timing: { forwardWaitMs: 60_000, forwardDrainMs: 60_000, ...timing },
    now: Date.now,
    log: () => {},
  });
  stops.push(() => forwards.stop());
  const open = () => forwards.open({ machine: MINI, port: PORT }) as Promise<CommandResult<CommandName>>;
  return { relink: () => void (held = new FakeLink()), link, forwards, listeners, accepted, open, watching: () => watching };
}

const localPort = (result: CommandResult<CommandName>) => (result as { ok: true; value: { localPort: number } }).value.localPort;

/** A client of the local listener, connected; its end is heard as `ended` and its close as `closed`. */
async function client(port: number, options: { allowHalfOpen?: boolean } = {}) {
  const socket = connect({ port, host: '127.0.0.1', ...options });
  socket.on('error', () => {});
  const seen = { data: '', ended: false, closed: false };
  socket.on('data', (chunk) => (seen.data += chunk.toString()));
  socket.on('end', () => (seen.ended = true));
  socket.on('close', () => (seen.closed = true));
  await new Promise<void>((resolve, reject) => socket.once('connect', resolve).once('error', reject));
  stops.push(() => socket.destroy());
  return { socket, seen };
}

/** Whether a connection to the port is refused (nothing listens). */
const refused = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => (socket.destroy(), resolve(false)));
    socket.once('error', () => resolve(true));
  });

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('forwarded ports (P5 O7 M3)', () => {
  it('bounds the connections waiting for their stream: one past FORWARD_WAITING_MAX is reset at once, the rest past forwardWaitMs', async () => {
    const l = lab({ forwardWaitMs: 1500 });
    const port = localPort(await l.open());
    // The machine is offline: no stream ever opens.
    const clients = await Promise.all(Array.from({ length: FORWARD_WAITING_MAX + 1 }, () => client(port)));
    await until(() => l.link.streams.length === FORWARD_WAITING_MAX && clients.some((c) => c.seen.closed));
    await sleep(200);
    expect(clients.filter((c) => c.seen.closed)).toHaveLength(1);
    expect(l.link.streams).toHaveLength(FORWARD_WAITING_MAX);
    // Past forwardWaitMs every waiting one is reset, and its stream let go.
    await until(() => clients.every((c) => c.seen.closed), 4000);
    expect(l.link.streams.every((s) => s.closed === 'closed')).toBe(true);
    // The count went back: a new connection is admitted (its stream asked for).
    await client(port);
    await until(() => l.link.streams.length === FORWARD_WAITING_MAX + 1);
  }, 15_000);

  // A dev server's hot-reload socket or event stream stays open for hours: the bound is on the wait for its stream alone
  it('keeps a connection whose stream opened past forwardWaitMs, still carrying what the machine sends', async () => {
    const l = lab({ forwardWaitMs: 15_000 });
    const port = localPort(await l.open());
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { seen } = await client(port);
    await vi.waitFor(() => expect(l.link.streams).toHaveLength(1));
    const { sink } = l.link.streams[0];
    sink.opened({ credit: 1 << 20 });
    vi.advanceTimersByTime(60_000);
    sink.data(0, new TextEncoder().encode('reload'));
    await vi.waitFor(() => expect(seen.data !== '' || seen.closed).toBe(true));
    expect(seen).toEqual({ data: 'reload', ended: false, closed: false });
  });

  it('closes a connection the machine ended once what it holds is written, though its peer never ends its side', async () => {
    const l = lab();
    const port = localPort(await l.open());
    const { seen } = await client(port, { allowHalfOpen: true });
    await until(() => l.link.streams.length === 1);
    const stream = l.link.streams[0];
    stream.sink.opened({ credit: 1 << 20 });
    stream.sink.data(0, new TextEncoder().encode('served'));
    stream.sink.closed('closed');
    await until(() => seen.ended && l.accepted[0].destroyed);
    expect(seen.data).toBe('served');
    expect(stream.credited).toBe(6);
  });

  it('closes and forgets the forwards of a link that ended, and lets go of the link', async () => {
    const l = lab();
    const port = localPort(await l.open());
    expect(l.watching()).toBe(1);
    expect([l.forwards.granted(MINI, PORT), l.forwards.granted(MINI, PORT + 1)]).toEqual([true, false]);
    const { seen } = await client(port);
    await until(() => l.link.streams.length === 1);
    l.link.streams[0].sink.opened({ credit: 1 << 20 });
    l.link.end('closed');
    expect(l.listeners[0].closed).toBe(true);
    expect(l.link.streams[0].closed).toBe('closed');
    expect(l.watching()).toBe(0);
    expect(await refused(port)).toBe(true);
    expect(l.forwards.granted(MINI, PORT)).toBe(false);
    await until(() => seen.closed);
    // The ended link opens no forward again.
    expect(await l.open()).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    expect(l.link.acts).toHaveLength(1);
  });

  // M3 milestone review: an open meeting another whose act is pending (a non-owner at the sheet) never answers before it
  it('shares a pending opening: two opens both get its outcome, and nothing listens before the grant', async () => {
    const pending: FakeAct[] = [];
    const l = lab({}, (act) => void pending.push(act));
    const answers: unknown[] = [];
    const both = Promise.all([l.open(), l.open()].map((answer) => answer.then((result) => (answers.push(result), result))));
    await sleep(50);
    expect([answers, l.listeners, l.forwards.granted(MINI, PORT), l.link.acts.length]).toEqual([[], [], false, 1]);
    pending[0]!.settle(GRANTED);
    const [first, second] = await both;
    expect([first.ok, second.ok, localPort(first) === localPort(second), l.listeners.length]).toEqual([true, true, true, 1]);
  });

  // RW9 F5: the in-app browser's own way to a port (src/main/browser/machine-proxy.ts)
  it('opens a port for the browser without a listener, carries its connections, and resets them alone when it lets go', async () => {
    const l = lab();
    const near = () => {
      const ends = joinedEnds();
      const seen = { opened: false, closed: false, text: '' };
      ends.far.on('data', (chunk: Buffer) => (seen.text += chunk.toString())).on('close', () => (seen.closed = true));
      return { ...ends, seen, connect: () => l.forwards.connect(MINI, PORT, ends.near, () => (seen.opened = true)) };
    };
    const early = near();
    early.connect(); // never granted
    await until(() => early.seen.closed);
    expect(l.link.streams).toHaveLength(0);
    expect(await l.forwards.grant({ machine: MINI, port: PORT })).toEqual({ ok: true, value: undefined });
    expect([l.listeners, l.link.acts.length, l.forwards.granted(MINI, PORT)]).toEqual([[], 1, true]);
    const one = near();
    one.connect();
    await until(() => l.link.streams.length === 1);
    expect(one.seen.opened).toBe(false);
    l.link.streams[0].sink.opened({ credit: 1 << 20 });
    expect(one.seen.opened).toBe(true);
    one.far.write('asked');
    l.link.streams[0].sink.data(0, new TextEncoder().encode('served'));
    await until(() => one.seen.text === 'served');
    // a program outside the browser is given a listener, by the same act
    const port = localPort(await l.open());
    const outside = await client(port);
    await until(() => l.link.streams.length === 2);
    l.link.streams[1].sink.opened({ credit: 1 << 20 });
    l.forwards.release(MINI, PORT);
    await until(() => one.seen.closed && l.link.streams[0].closed === 'closed');
    await sleep(20);
    expect([outside.seen.closed, l.link.acts.length, l.forwards.granted(MINI, PORT)]).toEqual([false, 1, true]);
    l.link.end('closed');
    const late = near();
    late.connect();
    await until(() => late.seen.closed);
  });

  it('ends the forward when the renewal of a forgotten forward fails its grade: the connection resets, the listener closes, nothing is retried', async () => {
    let answers = 0;
    const l = lab({}, (act) => act.settle(++answers === 1 ? GRANTED : FAILED_GRADE));
    const port = localPort(await l.open());
    const { seen } = await client(port);
    await until(() => l.link.streams.length === 1);
    l.link.streams[0].sink.closed('unknown'); // past the endpoint's window: the forward is forgotten
    await until(() => seen.closed);
    expect(l.link.acts).toHaveLength(2);
    expect(l.listeners[0].closed).toBe(true);
    expect(await refused(port)).toBe(true);
    await sleep(100);
    expect(l.link.acts).toHaveLength(2);
    expect(l.link.streams).toHaveLength(1);
  });

  it('keeps the machine’s no past the forward when the whole link is withdrawn, as Chromium tells of the reset later; until it has another link, or grants again', async () => {
    const l = lab();
    await l.forwards.grant({ machine: MINI, port: PORT });
    const { near } = joinedEnds();
    l.forwards.connect(MINI, PORT, near);
    await until(() => l.link.streams.length === 1);
    l.link.streams[0].sink.closed('removed');
    l.link.end('removed');
    expect(l.forwards.granted(MINI, PORT)).toBe(false);
    expect(forwardRefusal(l.forwards.refusal(MINI, PORT)!)).toBe('grade');
    // enrolled anew
    l.relink();
    expect(l.forwards.refusal(MINI, PORT)).toBeNull();
    l.forwards.linksChanged();
    const again = lab();
    await again.forwards.grant({ machine: MINI, port: PORT });
    again.link.end('removed'); // no connection was open to be told
    expect(again.forwards.refusal(MINI, PORT)).not.toBeNull();
    // the act on its way then ends with the link, and says less than the withdrawal
    const asked: FakeAct[] = [];
    const late = lab({}, (act) => void asked.push(act));
    const waiting = late.forwards.grant({ machine: MINI, port: PORT });
    late.link.end('removed');
    asked[0]!.settle({ state: 'unknown', reason: 'removed' } as never);
    expect(forwardRefusal((await waiting as { error: IpcError }).error)).toBe('grade');
    expect(forwardRefusal(late.forwards.refusal(MINI, PORT)!)).toBe('grade');
  });

  // the browser says it in the tab in place of the reset (src/main/browser/forwarded.ts)
  it.each([
    ['a forward it forgot is not made again', (l: ReturnType<typeof lab>) => l.link.streams[0].sink.closed('unknown')],
    ['the right is taken away', (l: ReturnType<typeof lab>) => l.link.streams[0].sink.closed('removed')],
    ['the grade no longer reaches', (l: ReturnType<typeof lab>) => l.link.streams[0].sink.closed('grade')],
  ])('keeps the machine’s no for whoever asks when %s, before the connection is reset, until the port is opened again', async (_what, end) => {
    let answer: ActOutcome = GRANTED;
    const l = lab({}, (act) => act.settle(answer));
    await l.forwards.grant({ machine: MINI, port: PORT });
    expect(l.forwards.refusal(MINI, PORT)).toBeNull();
    const { near, far } = joinedEnds();
    let atReset: unknown;
    far.on('close', () => (atReset = l.forwards.refusal(MINI, PORT)));
    answer = FAILED_GRADE;
    l.forwards.connect(MINI, PORT, near);
    await until(() => l.link.streams.length === 1);
    end(l);
    await until(() => atReset !== undefined);
    expect(forwardRefusal(atReset as never)).toBe('grade');
    expect(l.forwards.granted(MINI, PORT)).toBe(false);
    answer = GRANTED;
    await l.forwards.grant({ machine: MINI, port: PORT });
    expect(l.forwards.refusal(MINI, PORT)).toBeNull();
  });
});
