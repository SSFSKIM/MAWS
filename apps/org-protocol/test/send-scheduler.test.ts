// What goes next on a paced channel (RW7, contract X6), over a link in virtual time: what a keystroke waits while bulk
// moves, what the bulk still gets, and the order and the bounds the other end relies on.
import { describe, expect, it } from 'vitest';
import { BEGUN_MAX, PART_MIN, SendScheduler, TAKEN_AT_ONCE, TAKEN_MS, WINDOW_START, type Piece } from '../src/send-scheduler.ts';

/** Two ends joined by `rate` bytes a millisecond and `oneWay` ms each way, in order, each with its own clock; `until(ms)` runs them to then. */
function joined(rate: number, oneWay: number) {
  let now = 0;
  const due: Array<{ at: number; run(): void }> = [];
  const later = (run: () => void, ms: number) => {
    const at = now + ms;
    due.splice(due.findLastIndex((d) => d.at <= at) + 1, 0, { at, run });
  };
  const free = [0, 0];
  /** `size` bytes from end `from` to the other. */
  const cross = (from: 0 | 1, size: number, arrived: () => void) => {
    free[from] = Math.max(free[from], now) + size / rate;
    later(arrived, free[from] - now + oneWay);
  };
  const arrived: [Piece[], Piece[]] = [[], []];
  const end = (from: 0 | 1): SendScheduler => {
    let read = 0;
    let said = 0;
    const say = () => {
      const [total, at] = [(said = read), now + 1_000_000 * from];
      cross(from === 0 ? 1 : 0, 100, () => scheduler.took(total, at));
    };
    const scheduler: SendScheduler = new SendScheduler((piece) => {
      cross(from, piece.bytes.length, () => {
        arrived[from].push(piece);
        const before = said;
        read += piece.bytes.length;
        if (read - said >= TAKEN_AT_ONCE) say();
        else if (read - said === piece.bytes.length) later(() => void (said === before && say()), TAKEN_MS);
      });
      return piece.bytes.length;
    }, () => now, later);
    return scheduler;
  };
  const ends = [end(0), end(1)] as const;
  const until = async (ms: number) => {
    while (due.length > 0 && due[0].at <= ms) {
      const next = due.shift()!;
      now = next.at;
      next.run();
      await Promise.resolve();
      await Promise.resolve();
    }
    now = ms;
  };
  return { ends, arrived, cross, until, now: () => now };
}
/** Never answered by the other end. */
function unread() {
  let now = 0;
  const sent: Piece[] = [];
  const waiting: Array<() => void> = [];
  const scheduler = new SendScheduler((piece) => (sent.push(piece), piece.bytes.length), () => (now += 1), (run) => void waiting.push(run));
  const woken = () => waiting.splice(0).forEach((run) => run());
  return { scheduler, sent, woken };
}
const endless = (scheduler: SendScheduler, flow: string, as: 'live' | 'bulk', size: number): void => void scheduler.push(new Uint8Array(size), flow, as).then(() => endless(scheduler, flow, as, size), () => {});

describe('the send scheduler', () => {
  it.each([
    { route: '100 Mbit/s, 40 ms', rate: 12_500, oneWay: 20 },
    { route: '10 Mbit/s, 200 ms', rate: 1_250, oneWay: 100 },
  ])('over $route, large flows under way both ways: what crosses and comes back at once waits less than 100 ms at the 95th percentile, and the bulk keeps the link, fairly shared', async ({ rate, oneWay }) => {
    const { ends, arrived, cross, until, now } = joined(rate, oneWay);
    for (const end of ends) for (const flow of ['a', 'b', 'c']) endless(end, flow, 'bulk', 4_000_000);
    const waits: number[] = [];
    for (let ms = 1_000; ms < 30_000; ms += 97) {
      await until(ms);
      cross(0, 100, () => cross(1, 100, () => waits.push(now() - ms - 2 * oneWay)));
    }
    waits.sort((x, y) => x - y);
    expect(waits[Math.floor(waits.length * 0.95)]).toBeLessThan(100);
    for (const came of arrived) {
      const by = new Map<string, number>();
      for (const { flow, bytes } of came) by.set(flow, (by.get(flow) ?? 0) + bytes.length);
      expect([...by.values()].reduce((sum, n) => sum + n, 0) / (rate * 30_000)).toBeGreaterThan(0.75);
      expect(Math.min(...by.values()) / Math.max(...by.values())).toBeGreaterThan(0.8);
    }
  });

  it('lets what is live pass the bulk that waits, and bulk move while live never ends', async () => {
    const { ends: [scheduler], arrived: [arrived], until } = joined(1_250, 20);
    endless(scheduler, 'diff', 'bulk', 4_000_000);
    await until(1_000);
    const from = arrived.length;
    endless(scheduler, 'flood', 'live', 64 * 1024);
    await until(10_000);
    const after = arrived.slice(from + 20).map((p) => p.flow);
    const bulk = after.filter((flow) => flow === 'diff').length / after.length;
    expect(bulk).toBeGreaterThan(0.1);
    expect(bulk).toBeLessThan(0.3);
  });

  it('holds back a flood of small messages too, once the route can’t take it', async () => {
    const { ends: [scheduler], cross, until, now } = joined(625, 20);
    for (let i = 0; i < 200; i++) endless(scheduler, 'flood', 'live', 3_000);
    const waits: number[] = [];
    for (let ms = 2_000; ms < 20_000; ms += 97) {
      await until(ms);
      cross(0, 100, () => waits.push(now() - ms - 20));
    }
    waits.sort((x, y) => x - y);
    expect(waits[Math.floor(waits.length * 0.95)]).toBeLessThan(60);
  });

  it('drops what waits of a flow let go, and carries on with the message part sent and the other flows', async () => {
    const { ends: [scheduler], arrived: [arrived], until } = joined(1_250, 20);
    const push = (n: number, flow: string, as: 'live' | 'bulk') => scheduler.push(new Uint8Array(300_000).fill(n), flow, as).then(() => 'went', (error: Error) => error.message);
    const ends = [push(1, 'view', 'live'), push(2, 'view', 'live'), push(3, 'other', 'live'), push(4, 'unbegun', 'bulk')];
    for (const flow of ['view', 'unbegun']) scheduler.drop(flow);
    expect(scheduler.held).toBeLessThan(600_000);
    await until(5_000);
    const came = (n: number) => arrived.filter((p) => p.bytes[0] === n).reduce((sum, p) => sum + p.bytes.length, 0);
    expect([1, 2, 3, 4].map(came)).toEqual([300_000, 0, 300_000, 0]);
    expect(await Promise.all(ends)).toEqual(['went', 'dropped', 'went', 'dropped']);
    expect(scheduler.held).toBe(0);
  });

  it('checks each message at its first piece, dropping just the one whose permission expired in the queue', async () => {
    const { ends: [scheduler], arrived: [arrived], until } = joined(1_250, 20);
    let allowed = true;
    const push = (n: number, size: number, guard?: () => boolean) => scheduler.push(new Uint8Array(size).fill(n), 'answers', 'bulk', guard).then(() => 'went', (error: Error) => error.message);
    const ends = [push(1, 300_000, () => allowed), push(2, 100_000, () => allowed), push(3, 20)];
    allowed = false;
    await until(5_000);
    expect(await Promise.all(ends)).toEqual(['went', 'dropped', 'went']);
    expect(arrived.some((p) => p.bytes[0] === 2)).toBe(false);
    expect(scheduler.held).toBe(0);
    expect(scheduler.waits('answers')).toBe(false);
  });

  it('keeps a flow’s order whatever the classes in it, each message’s parts in place', async () => {
    const { ends: [scheduler], arrived: [arrived], until } = joined(1_250, 20);
    const message = (n: number, size: number) => new Uint8Array(size).fill(n);
    endless(scheduler, 'other', 'bulk', 500_000);
    void scheduler.push(message(1, 300_000), 'sub', 'bulk');
    void scheduler.push(message(2, 10), 'sub', 'live');
    void scheduler.push(message(3, 200_000), 'sub', 'live');
    void scheduler.push(message(4, 10), 'sub', 'bulk');
    await until(5_000);
    const mine = arrived.filter((p) => p.flow === 'sub');
    expect(mine.map((p) => p.bytes[0]).filter((n, i, all) => n !== all[i - 1])).toEqual([1, 2, 3, 4]);
    for (const n of [1, 3]) expect(mine.filter((p) => p.bytes[0] === n).reduce((at, p) => (expect(p.at).toBe(at), at + p.bytes.length), 0)).toBe(n === 1 ? 300_000 : 200_000);
  });

  it('sends an end that takes nothing no more than its first window, and begins no more messages than it may hold', () => {
    const { scheduler, sent, woken } = unread();
    for (let i = 0; i < 40; i++) void scheduler.push(new Uint8Array(1_000_000), `f${i}`, 'bulk').catch(() => {});
    expect(sent.reduce((sum, p) => sum + p.bytes.length, 0)).toBeLessThanOrEqual(WINDOW_START + PART_MIN);
    let taken = 0;
    const begun = new Map<number, number>();
    for (let i = 0; i < 2_000 && sent.length > 0; i++) {
      const piece = sent.shift()!;
      begun.set(piece.id, piece.total - piece.at - piece.bytes.length);
      if (begun.get(piece.id) === 0) begun.delete(piece.id);
      expect(begun.size).toBeLessThanOrEqual(BEGUN_MAX);
      scheduler.took((taken += piece.bytes.length), i);
      woken();
    }
    expect(taken).toBeGreaterThan(10_000_000);
  });
});
