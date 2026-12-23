// O16 M5: the gate's server (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M5 and Interfaces §E; D13, D27, D29,
// D37, D70): OX10 on `gate.sock` over a real Unix socket, a fake observer on the other end. An observer is keyed by the
// engine session id its hello carries against each row's lineage, pid a cross-check; a hello no row matches is closed;
// an observer is healthy while its last heartbeat is recent on a monotonic clock, unhealthy once silent or gone after it
// was seen (a later heartbeat on the same connection heals a silence; a closed connection needs a reconnect's hello),
// absent until then; an `armed` answers the oldest unanswered arm of its fence on its connection. The
// frames' whole exchange with a reap is gate-fixture.test.ts's.
import { lstatSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeObserver } from './fake-observer';
import { Gate, type GateChannel, type GateListener, type ObserverState } from './gate';

let root: string;
let gate: Gate;
let path: string;
const observers: FakeObserver[] = [];

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'maws-gate-'));
  path = join(root, 'supervisor', 'gate.sock');
  gate = new Gate({ log: () => {}, silenceMs: 150 });
  await gate.listen(path);
});

afterEach(async () => {
  vi.useRealTimers();
  for (const o of observers.splice(0)) if (!o.isClosed) await o.close();
  await gate.close();
  rmSync(root, { recursive: true, force: true });
});

const connect = async (at = path) => {
  const o = await FakeObserver.connect(at);
  observers.push(o);
  return o;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, what: string, ms = 2_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
};

function row(lineage: string[], pid: number | null = null) {
  const seen: number[] = [];
  const health: ObserverState[] = [];
  const channel = gate.channel({ lineage: () => new Set(lineage), pid: () => pid, seen: () => void seen.push(Date.now()) });
  channel.listen({ armed: () => {}, turn: () => 'proceed', health: (s) => void health.push(s) });
  return { channel, seen, health };
}

describe('the socket', () => {
  it('is 0600 in a 0700 directory it made', () => {
    expect(lstatSync(path).isSocket()).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(root, 'supervisor')).mode & 0o777).toBe(0o700);
  });
});

describe('hello', () => {
  it('a hello whose session is in a row’s lineage is welcomed; the observer is healthy, seen once, its child registered', async () => {
    const r = row(['old-id', 'eng-1']);
    expect(r.channel.observer).toBe('absent');
    const o = await connect();
    o.hello('eng-1', { pid: null, childPid: 812 });
    expect(await o.next()).toEqual({ t: 'welcome', protocol: 1 });
    expect(r.channel.observer).toBe('healthy');
    expect(r.channel.childPid).toBe(812);
    expect(r.seen).toHaveLength(1);
    expect(r.health).toEqual(['healthy']);
  });

  it('a hello no row holds is closed with nothing written, and so is a pid that is not the row’s', async () => {
    row(['eng-1'], 700);
    const stray = await connect();
    stray.hello('eng-other');
    await stray.closed;
    expect(stray.exchanged.filter((e) => e.from === 'host')).toEqual([]);
    const wrongPid = await connect();
    wrongPid.hello('eng-1', { pid: 701 });
    await wrongPid.closed;
    expect(wrongPid.exchanged.filter((e) => e.from === 'host')).toEqual([]);
    const rightPid = await connect();
    rightPid.hello('eng-1', { pid: 700 });
    expect((await rightPid.next()).t).toBe('welcome');
  });

  it('anything but a hello first, another protocol, or a line that is not JSON closes the connection', async () => {
    row(['eng-1']);
    for (const first of ['{"t":"hb"}', '{"t":"hello","protocol":2,"session":"eng-1"}', 'not json']) {
      const o = await connect();
      (o as unknown as { socket: { write(s: string): void } }).socket.write(`${first}\n`);
      await o.closed;
    }
  });
});

describe('health', () => {
  it('is read against the clock: past the window it reads unhealthy before the silence timer runs, and the late heartbeat tells the silence before it heals', async () => {
    const r = row(['eng-1']);
    const o = await connect();
    o.hello('eng-1');
    await o.next('welcome');
    const blockedUntil = Date.now() + 200; // the event loop blocked past the 150 ms window
    while (Date.now() < blockedUntil) { /* a slow synchronous step */ }
    expect(r.channel.observer).toBe('unhealthy');
    o.hb(); // queued behind the silence
    await until(() => r.channel.observer === 'healthy', 'the heal');
    expect(r.health).toEqual(['healthy', 'unhealthy', 'healthy']); // the span is told, so the reap cancels what it armed
  });

  // D70: silence is judged on a monotonic clock, which a sleeping Mac does not advance (nor the observer's, asleep too)
  it('sleep is not silence: a 20 s wall-clock jump with no monotonic time passed leaves the observer healthy', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
    const slept = new Gate({ log: () => {} }); // the production window and the default clock
    const at = join(root, 'supervisor', 'slept.sock');
    await slept.listen(at);
    try {
      const health: ObserverState[] = [];
      const channel = slept.channel({ lineage: () => new Set(['eng-z']), pid: () => null });
      channel.listen({ armed: () => {}, turn: () => 'proceed', health: (s) => void health.push(s) });
      const o = await connect(at);
      o.hello('eng-z');
      await o.next('welcome');
      vi.setSystemTime(Date.now() + 20_000); // the wall clock jumps; the monotonic clock and the timers do not move
      expect(channel.observer).toBe('healthy');
      o.hb();
      o.send({ t: 'turn', fence: 1, origin: 'query' }); // its answer follows the heartbeat's handling
      expect(await o.next('proceed')).toEqual({ t: 'proceed', fence: 1 });
      expect(channel.observer).toBe('healthy');
      expect(health).toEqual(['healthy']);
    } finally {
      await slept.close();
    }
  });

  // P5 O16 M3 (D37, D53): an adopted row whose observer was seen on the process before the handover starts unhealthy,
  // not absent, and is healthy again at its observer's fresh hello (the bridge reconnects on its 5 s backoff)
  it('a row restored as seen before is unhealthy until its observer\'s hello, which is not a first sighting', async () => {
    const seen: number[] = [];
    const health: ObserverState[] = [];
    const channel = gate.channel({ lineage: () => new Set(['eng-1']), pid: () => null, seen: () => void seen.push(1), seenBefore: true });
    channel.listen({ armed: () => {}, turn: () => 'proceed', health: (s) => void health.push(s) });
    expect(channel.observer).toBe('unhealthy');
    const o = await connect();
    o.hello('eng-1');
    await o.next('welcome');
    expect(channel.observer).toBe('healthy');
    expect(health).toEqual(['healthy']);
    expect(seen).toEqual([]); // the state file already says so
  });

  it('a connection that closes leaves the observer unhealthy until a reconnect’s hello; the reconnect replaces it', async () => {
    const r = row(['eng-1']);
    const first = await connect();
    first.hello('eng-1');
    await first.next('welcome');
    await first.close();
    await until(() => r.channel.observer === 'unhealthy', 'the close');
    const second = await connect();
    second.hello('eng-1');
    await second.next('welcome');
    expect(r.channel.observer).toBe('healthy');
    const third = await connect();
    third.hello('eng-1');
    await third.next('welcome');
    await second.closed; // the older connection is replaced
    expect(r.channel.observer).toBe('healthy');
  });
});

describe('frames', () => {
  async function observed(listener: Partial<GateListener>): Promise<{ channel: GateChannel; o: FakeObserver }> {
    const channel = gate.channel({ lineage: () => new Set(['eng-1']), pid: () => null });
    channel.listen({ armed: () => {}, turn: () => 'proceed', health: () => {}, ...listener });
    const o = await connect();
    o.hello('eng-1');
    await o.next('welcome');
    return { channel, o };
  }

  it('an armed that answers no arm on its connection reaches no listener, and an answer on a replaced connection confirms nothing', async () => {
    const armed: [number, number][] = [];
    const { channel, o } = await observed({ armed: (fence, arm) => void armed.push([fence, arm]) });
    o.send({ t: 'armed', fence: 7 }); // no arm of fence 7 was written
    const arm = channel.arm(2, 10_000)!;
    await o.next('arm');
    o.send({ t: 'armed', fence: 2 });
    await until(() => armed.length === 1, 'armed');
    expect(armed).toEqual([[2, arm]]);
    const again = await connect(); // a reconnect (a new bridge child, say) replaces the connection
    again.hello('eng-1');
    await again.next('welcome');
    await o.closed;
    expect(channel.acknowledged(arm)).toBe(false); // the stale connection's answer holds no lease on the new one
    again.send({ t: 'armed', fence: 2 }); // the arm was written on the old connection: nothing here answers it
    again.send({ t: 'turn', fence: 2, origin: 'query' });
    await again.next('proceed');
    expect(armed).toHaveLength(1);
    expect(channel.arm(2, 10_000)).toBeGreaterThan(arm);
  });

  it('a frame of a type it does not know is ignored, so the protocol grows additively', async () => {
    const { o } = await observed({});
    o.send({ t: 'later', x: 1 });
    o.send({ t: 'turn', fence: 1, origin: 'query' });
    expect(await o.next()).toEqual({ t: 'proceed', fence: 1 });
  });
});
