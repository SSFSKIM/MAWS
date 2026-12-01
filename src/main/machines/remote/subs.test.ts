// The link's subscriptions (P5 O7 M1, "Subscriptions"): the cursor's rules, paging, repeats, credit and endings, against
// a channel the test plays.
import { SUB_CREDIT_MAX, type Cursor, type DeviceMessage, type EndpointMessage } from 'org-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SubTable, type SubscriptionSink } from './subs';
import { MAX_SUBS, timingOf } from './timing';

function harness() {
  const sent: DeviceMessage[] = [];
  const channel = { current: true, peer: [] as string[] };
  const logs: string[] = [];
  const table = new SubTable({ send: (m) => (channel.current ? (sent.push(m), true) : false), current: () => channel.current, peerCapabilities: () => (channel.current ? channel.peer : null), timing: timingOf(), log: (l) => void logs.push(l) });
  const heard: Array<[string, ...unknown[]]> = [];
  const sink: SubscriptionSink = {
    subbed: (mode, at) => void heard.push(['subbed', mode, at]),
    snapshot: (at, value) => void heard.push(['snapshot', at, value]),
    event: (at, body) => void heard.push(['event', at, body]),
    paused: (reason) => void heard.push(['paused', reason]),
    resumed: () => void heard.push(['resumed']),
    ended: (reason) => void heard.push(['ended', reason]),
  };
  return { table, sent, channel, heard, sink, logs, subs: () => sent.filter((m) => m.t === 'sub') as Array<Extract<DeviceMessage, { t: 'sub' }>> };
}

const ev = (sub: string, seq: number, idx: number, epoch = 'L1'): EndpointMessage => ({ t: 'ev', sub, epoch, seq, idx, body: { seq, idx } });
const pages = (sub: string, at: Cursor, value: unknown, size: number): EndpointMessage[] => {
  const text = JSON.stringify(value);
  const out: EndpointMessage[] = [];
  for (let i = 0; i * size < text.length; i++) out.push({ t: 'snap', sub, ...at, page: i, last: (i + 1) * size >= text.length, body: text.slice(i * size, (i + 1) * size) });
  return out;
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('the cursor', () => {
  it('stays on a replay and moves with each delivered event', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, cursor: { epoch: 'L1', seq: 3, idx: 1 } }, h.sink, null);
    expect(h.subs()[0]).toEqual({ t: 'sub', sub: s.id, session: { lane: 'B', id: 'app-1' }, cursor: { epoch: 'L1', seq: 3, idx: 1 }, credit: 1024 * 1024 });
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'replay', epoch: 'L1', seq: 3, idx: 1 });
    expect(s.cursor()).toEqual({ epoch: 'L1', seq: 3, idx: 1 });
    h.table.receive(ev(s.id, 3, 2));
    h.table.receive(ev(s.id, 4, 0));
    expect(s.cursor()).toEqual({ epoch: 'L1', seq: 4, idx: 0 });
  });

  it('moves to a snapshot’s position only once its last page arrives', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, cursor: { epoch: 'L1', seq: 9, idx: 0 } }, h.sink, null);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'L2', seq: 0 });
    const [first, ...rest] = pages(s.id, { epoch: 'L2', seq: 0 }, { status: { process: 'ready' }, queue: [] }, 10);
    h.table.receive(first);
    expect(s.cursor()).toEqual({ epoch: 'L1', seq: 9, idx: 0 });
    // a drop now resubscribes from where the sink stood
    h.channel.current = false;
    h.channel.current = true;
    h.table.onCurrent();
    expect(h.subs().at(-1)?.cursor).toEqual({ epoch: 'L1', seq: 9, idx: 0 });
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'L2', seq: 0 });
    for (const page of [first, ...rest]) h.table.receive(page);
    expect(s.cursor()).toEqual({ epoch: 'L2', seq: 0 });
    expect(h.heard.filter((x) => x[0] === 'snapshot')).toEqual([['snapshot', { epoch: 'L2', seq: 0 }, { status: { process: 'ready' }, queue: [] }]]);
    // a later replace-whole part doesn't move it
    h.table.receive(ev(s.id, 1, 0, 'L2'));
    for (const page of pages(s.id, { epoch: 'L2', seq: 1, idx: 0 }, { queue: [1] }, 100)) h.table.receive(page);
    expect(s.cursor()).toEqual({ epoch: 'L2', seq: 1, idx: 0 });
  });

  it('delivers events after a snapshot in the cursor’s own epoch (lane A’s snapshot at n 0)', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'A', id: 'la-1' }, cursor: { epoch: 'E', seq: 7 } }, h.sink, null);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'E', seq: 0 });
    for (const page of pages(s.id, { epoch: 'E', seq: 0 }, { rows: [] }, 100)) h.table.receive(page);
    h.table.receive({ t: 'ev', sub: s.id, epoch: 'E', seq: 1, body: 'one' });
    expect(h.heard.filter((x) => x[0] === 'event')).toEqual([['event', { epoch: 'E', seq: 1 }, 'one']]);
  });
});

describe('delivery', () => {
  it('joins pages and discards an assembly with a page out of order', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' } }, h.sink, null);
    const ps = pages(s.id, { epoch: 'L1', seq: 0 }, { a: 'x'.repeat(30) }, 8);
    h.table.receive(ps[0]);
    h.table.receive(ps[2]);
    h.table.receive(ps[1]);
    expect(h.heard.filter((x) => x[0] === 'snapshot')).toEqual([]);
    expect(h.logs.some((l) => l.includes('out of order'))).toBe(true);
    for (const page of ps) h.table.receive(page);
    expect(h.heard.filter((x) => x[0] === 'snapshot')).toEqual([['snapshot', { epoch: 'L1', seq: 0 }, { a: 'x'.repeat(30) }]]);
  });

  it('drops an event at or before the cursor within its epoch', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, cursor: { epoch: 'L1', seq: 2, idx: 1 } }, h.sink, null);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'replay', epoch: 'L1', seq: 2, idx: 1 });
    for (const [seq, idx] of [[2, 0], [2, 1], [2, 2], [2, 2], [3, 0]]) h.table.receive(ev(s.id, seq, idx));
    expect(h.heard.filter((x) => x[0] === 'event').map((x) => x[1])).toEqual([
      { epoch: 'L1', seq: 2, idx: 2 },
      { epoch: 'L1', seq: 3, idx: 0 },
    ]);
  });

  it('returns credit in batches of 256 KiB, or after 250 ms', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' } }, h.sink, null);
    const small = ev(s.id, 1, 0);
    h.table.receive(small);
    expect(h.sent.filter((m) => m.t === 'credit')).toEqual([]);
    vi.advanceTimersByTime(250);
    expect(h.sent.filter((m) => m.t === 'credit')).toEqual([{ t: 'credit', sub: s.id, bytes: Buffer.byteLength(JSON.stringify(small)) }]);
    const big: EndpointMessage = { t: 'ev', sub: s.id, epoch: 'L1', seq: 2, idx: 0, body: 'x'.repeat(300 * 1024) };
    h.table.receive(big);
    expect(h.sent.filter((m) => m.t === 'credit').at(-1)).toEqual({ t: 'credit', sub: s.id, bytes: Buffer.byteLength(JSON.stringify(big)) });
  });

  it('splits a refund over SUB_CREDIT_MAX into messages that keep the exact total (an overdrawn credit)', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' } }, h.sink, null);
    const small: EndpointMessage = { t: 'ev', sub: s.id, epoch: 'L1', seq: 1, idx: 0, body: 'x'.repeat(100 * 1024) };
    const large: EndpointMessage = { t: 'ev', sub: s.id, epoch: 'L1', seq: 2, idx: 0, body: 'y'.repeat(4 * 1024 * 1024 - 200) };
    h.table.receive(small);
    h.table.receive(large);
    const credits = h.sent.filter((m) => m.t === 'credit') as Array<{ bytes: number }>;
    const total = Buffer.byteLength(JSON.stringify(small)) + Buffer.byteLength(JSON.stringify(large));
    expect(total).toBeGreaterThan(SUB_CREDIT_MAX);
    expect(credits.length).toBeGreaterThan(1);
    expect(credits.every((c) => c.bytes >= 1 && c.bytes <= SUB_CREDIT_MAX)).toBe(true);
    expect(credits.reduce((sum, c) => sum + c.bytes, 0)).toBe(total);
  });
});

describe('endings', () => {
  it('removes a subscription the endpoint ends', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' } }, h.sink, null);
    h.table.receive({ t: 'ended', sub: s.id, reason: 'removed' });
    expect(h.table.size).toBe(0);
    h.table.onCurrent();
    expect(h.subs()).toHaveLength(1);
    expect(h.heard).toEqual([['ended', 'removed']]);
  });

  it('ends a 65th subscription `busy` without a round trip', async () => {
    const h = harness();
    for (let i = 0; i < MAX_SUBS; i++) h.table.subscribe({ session: { lane: 'B', id: `s${i}` } }, h.sink, null);
    h.table.subscribe({ session: { lane: 'B', id: 'one-more' } }, h.sink, null);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.subs()).toHaveLength(MAX_SUBS);
    expect(h.heard).toEqual([['ended', 'busy']]);
  });

  it('sends unsub on close', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' } }, h.sink, null);
    s.close();
    expect(h.sent.at(-1)).toEqual({ t: 'unsub', sub: s.id });
    expect(h.table.size).toBe(0);
  });

  it('pauses each sink `offline` once past the grace, and the next subbed resumes it', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' } }, h.sink, null);
    h.table.onOffline();
    h.table.onOffline();
    expect(h.heard).toEqual([['paused', 'offline']]);
    h.table.onCurrent();
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'L1', seq: 0 });
    h.table.onOffline();
    expect(h.heard.filter((x) => x[0] === 'paused')).toHaveLength(2);
  });

  it('keeps one id across channels', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'A', id: 'la-1' } }, h.sink, null);
    h.table.onCurrent();
    expect(h.subs().map((m) => m.sub)).toEqual([s.id, s.id]);
  });
});

// P5 O7 M4 (§R): a session's checkout feed, behind `rl2.feeds`.
describe('feeds', () => {
  it('sends a checkout feed with no view and no cursor to a peer that lists `rl2.feeds`, again on each channel, deduping by (epoch, seq)', async () => {
    const h = harness();
    h.channel.peer = ['rl2.feeds'];
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, view: 'full', feed: 'checkout' }, h.sink, null);
    expect(h.subs()).toEqual([{ t: 'sub', sub: s.id, session: { lane: 'B', id: 'app-1' }, feed: 'checkout', cursor: null, credit: 1024 * 1024 }]);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'checkout:boot', seq: 0 });
    h.table.receive({ t: 'ev', sub: s.id, epoch: 'checkout:boot', seq: 1, body: { name: 'files.changed', payload: {} } });
    h.table.receive({ t: 'ev', sub: s.id, epoch: 'checkout:boot', seq: 1, body: { name: 'files.changed', payload: {} } });
    expect(h.heard.filter((x) => x[0] === 'event')).toHaveLength(1);
    h.table.onCurrent();
    expect(h.subs().at(-1)).toEqual({ t: 'sub', sub: s.id, session: { lane: 'B', id: 'app-1' }, feed: 'checkout', cursor: null, credit: 1024 * 1024 });
    // a new opening starts the count again
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'checkout:boot', seq: 0 });
    h.table.receive({ t: 'ev', sub: s.id, epoch: 'checkout:boot', seq: 1, body: { name: 'git.changed', payload: {} } });
    expect(h.heard.filter((x) => x[0] === 'event')).toHaveLength(2);
  });

  it('ends a feed `not-offered`, never sent, for a peer that lists no `rl2.feeds`, on its subscribe or on the next channel', async () => {
    const h = harness();
    h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, feed: 'checkout' }, h.sink, null);
    await Promise.resolve();
    expect(h.subs()).toEqual([]);
    expect(h.heard).toEqual([['ended', 'not-offered']]);
    expect(h.table.size).toBe(0);

    h.channel.peer = ['rl2.feeds'];
    const later = harness();
    later.channel.peer = ['rl2.feeds'];
    later.table.subscribe({ session: { lane: 'B', id: 'app-1' }, feed: 'checkout' }, later.sink, null);
    later.channel.peer = []; // the next channel's peer, an older build
    later.table.onCurrent();
    await Promise.resolve();
    expect(later.subs()).toHaveLength(1);
    expect(later.heard).toEqual([['ended', 'not-offered']]);
    expect(later.table.size).toBe(0);
  });

  // P5 O7 M6: the machine's attention feed names no session
  it('sends the machine’s attention feed with no session, view or cursor, again on each channel, and ends it `not-offered` for a peer without `rl2.feeds`', async () => {
    const h = harness();
    h.channel.peer = ['rl2.feeds'];
    const s = h.table.subscribe({ feed: 'attention' }, h.sink, null);
    expect(h.subs()).toEqual([{ t: 'sub', sub: s.id, feed: 'attention', cursor: null, credit: 1024 * 1024 }]);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'attention:boot', seq: 0 });
    h.table.receive({ t: 'ev', sub: s.id, epoch: 'attention:boot', seq: 1, body: { appSessionId: 'app-1', items: [] } });
    h.table.receive({ t: 'ev', sub: s.id, epoch: 'attention:boot', seq: 1, body: { appSessionId: 'app-1', items: [] } });
    expect(h.heard.filter((x) => x[0] === 'event')).toHaveLength(1);
    h.table.onCurrent();
    expect(h.subs().at(-1)).toEqual({ t: 'sub', sub: s.id, feed: 'attention', cursor: null, credit: 1024 * 1024 });
    h.channel.peer = [];
    h.table.onCurrent();
    await Promise.resolve();
    expect(h.subs()).toHaveLength(2);
    expect(h.heard.at(-1)).toEqual(['ended', 'not-offered']);
  });
});

// P5 O17 M9a (O17's Interfaces §K): a session's `browser.inventory` feed, sent with its session only to an endpoint that
// listed `rl2.browser-screencast` beside `rl2.feeds`; for any other it ends `not-offered`, never sent.
describe('the browser inventory feed', () => {
  it('sends the feed with its session and no cursor to an endpoint that listed the capability, and ends it `not-offered` for one that did not', async () => {
    const h = harness();
    h.channel.peer = ['rl2.feeds', 'rl2.browser-screencast'];
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, feed: 'browser.inventory' }, h.sink, null);
    expect(h.subs()).toEqual([{ t: 'sub', sub: s.id, session: { lane: 'B', id: 'app-1' }, feed: 'browser.inventory', cursor: null, credit: 1024 * 1024 }]);
    const older = harness();
    older.channel.peer = ['rl2.feeds'];
    older.table.subscribe({ session: { lane: 'B', id: 'app-1' }, feed: 'browser.inventory' }, older.sink, null);
    await vi.runAllTimersAsync();
    expect(older.subs()).toEqual([]);
    expect(older.heard).toEqual([['ended', 'not-offered']]);
  });
});

// P5 O8 M7b (Decision Log, "M7b's channel feed" 2 and 3): a project's `channel` feed, sent naming its project only to an
// endpoint that listed `rl2.channel` beside `rl2.feeds`, again on each channel; for any other (an older endpoint, which
// would close the channel on a feed it can't read) it ends `not-offered`, never sent.
describe('the channel feed', () => {
  it('names its project to an endpoint that listed `rl2.channel`, with no session or cursor, again on each channel', () => {
    const h = harness();
    h.channel.peer = ['rl2.feeds', 'rl2.channel'];
    const s = h.table.subscribe({ feed: 'channel', project: 'proj-1' }, h.sink, null);
    expect(h.subs()).toEqual([{ t: 'sub', sub: s.id, feed: 'channel', project: 'proj-1', cursor: null, credit: 1024 * 1024 }]);
    h.table.onCurrent();
    expect(h.subs().at(-1)).toEqual({ t: 'sub', sub: s.id, feed: 'channel', project: 'proj-1', cursor: null, credit: 1024 * 1024 });
  });

  it('ends `not-offered`, never sent, for an endpoint without `rl2.channel`, at its subscribe or on the next channel', async () => {
    const h = harness();
    h.channel.peer = ['rl2.feeds'];
    h.table.subscribe({ feed: 'channel', project: 'proj-1' }, h.sink, null);
    await Promise.resolve();
    expect(h.subs()).toEqual([]);
    expect(h.heard).toEqual([['ended', 'not-offered']]);

    const later = harness();
    later.channel.peer = ['rl2.feeds', 'rl2.channel'];
    later.table.subscribe({ feed: 'channel', project: 'proj-1' }, later.sink, null);
    later.channel.peer = ['rl2.feeds']; // the next channel's peer, an older build
    later.table.onCurrent();
    await Promise.resolve();
    expect(later.subs()).toHaveLength(1);
    expect(later.heard).toEqual([['ended', 'not-offered']]);
  });
});


// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, §Q2, Z3): the machine's
// `sheet` feed goes only on a channel whose endpoint listed `rl2.sheet`, judged here at its subscribe and at every resend,
// since an endpoint older than the name reads its `sub` malformed and closes the channel.
describe('the sheet feed', () => {
  it('names no session, project or cursor to an endpoint that listed `rl2.sheet`, again on each such channel', () => {
    const h = harness();
    h.channel.peer = ['rl2.feeds', 'rl2.sheet'];
    const s = h.table.subscribe({ feed: 'sheet' }, h.sink, null);
    expect(h.subs()).toEqual([{ t: 'sub', sub: s.id, feed: 'sheet', cursor: null, credit: 1024 * 1024 }]);
    h.table.onCurrent();
    expect(h.subs()).toHaveLength(2);
    expect(h.subs().at(-1)).toEqual({ t: 'sub', sub: s.id, feed: 'sheet', cursor: null, credit: 1024 * 1024 });
  });

  it('ends `not-offered`, never sent, on a channel whose endpoint lists no `rl2.sheet`, at its subscribe or at a resend', async () => {
    const h = harness();
    h.channel.peer = ['rl2.feeds'];
    h.table.subscribe({ feed: 'sheet' }, h.sink, null);
    await Promise.resolve();
    expect(h.subs()).toEqual([]);
    expect(h.heard).toEqual([['ended', 'not-offered']]);
    expect(h.table.size).toBe(0);

    // kept across channels: sent on the one that lists the name, and not on the next, an older build's, where it ends
    const kept = harness();
    kept.channel.peer = ['rl2.feeds', 'rl2.sheet'];
    kept.table.subscribe({ feed: 'sheet' }, kept.sink, null);
    expect(kept.subs()).toHaveLength(1);
    kept.channel.current = false;
    kept.channel.peer = ['rl2.feeds']; // the next channel's endpoint, which never heard the name
    kept.channel.current = true;
    kept.table.onCurrent();
    await Promise.resolve();
    expect(kept.subs()).toHaveLength(1);
    expect(kept.heard).toEqual([['ended', 'not-offered']]);
    expect(kept.table.size).toBe(0); // the table asks it of no later channel: the adapter subscribes again where the name is listed

    // a channel whose endpoint lists `rl2.sheet` and no `rl2.feeds` is asked for no feed at all
    const bare = harness();
    bare.channel.peer = ['rl2.sheet'];
    bare.table.subscribe({ feed: 'sheet' }, bare.sink, null);
    await Promise.resolve();
    expect(bare.subs()).toEqual([]);
    expect(bare.heard).toEqual([['ended', 'not-offered']]);
  });

  it('holds a subscription made with no channel current and judges it on the channel that comes', async () => {
    const h = harness();
    h.channel.current = false;
    h.table.subscribe({ feed: 'sheet' }, h.sink, null);
    expect(h.sent).toEqual([]);
    h.channel.peer = ['rl2.feeds'];
    h.channel.current = true;
    h.table.onCurrent();
    await Promise.resolve();
    expect(h.subs()).toEqual([]);
    expect(h.heard).toEqual([['ended', 'not-offered']]);
  });
});

// 2026-11-06 (`rl2.agent-scope`): a lane A stream of one subagent's transcript names its agent only to an endpoint that
// listed the capability, on each channel, its cursor resumed as any; to one that did not (an older endpoint, which would
// pass the field by and serve the main transcript) it is never sent and ends `not-offered`.
describe('a subagent’s transcript', () => {
  it('names its agent to an endpoint that listed `rl2.agent-scope`, again from its cursor on the next channel', () => {
    const h = harness();
    h.channel.peer = ['rl2.agent-scope'];
    const s = h.table.subscribe({ session: { lane: 'A', id: 'la-1' }, view: 'full', agentId: 'ab5e2e00000000001' }, h.sink, null);
    expect(h.subs()).toEqual([{ t: 'sub', sub: s.id, session: { lane: 'A', id: 'la-1' }, view: 'full', agentId: 'ab5e2e00000000001', cursor: null, credit: 1024 * 1024 }]);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'up-1', seq: 0 });
    h.table.receive({ t: 'snap', sub: s.id, epoch: 'up-1', seq: 0, page: 0, last: true, body: '{}' });
    h.table.receive({ t: 'ev', sub: s.id, epoch: 'up-1', seq: 1, body: { kind: 'row' } });
    h.table.onCurrent();
    expect(h.subs().at(-1)).toEqual({ t: 'sub', sub: s.id, session: { lane: 'A', id: 'la-1' }, view: 'full', agentId: 'ab5e2e00000000001', cursor: { epoch: 'up-1', seq: 1 }, credit: 1024 * 1024 });
  });

  it('ends `not-offered`, never sent, for an endpoint that did not list it, at its subscribe or on the next channel', async () => {
    const h = harness();
    h.table.subscribe({ session: { lane: 'A', id: 'la-1' }, view: 'full', agentId: 'a1' }, h.sink, null);
    await Promise.resolve();
    expect(h.subs()).toEqual([]);
    expect(h.heard).toEqual([['ended', 'not-offered']]);
    expect(h.table.size).toBe(0);

    const later = harness();
    later.channel.peer = ['rl2.agent-scope'];
    later.table.subscribe({ session: { lane: 'A', id: 'la-1' }, view: 'full', agentId: 'a1' }, later.sink, null);
    later.channel.peer = []; // the next channel's peer, an older build
    later.table.onCurrent();
    await Promise.resolve();
    expect(later.subs()).toHaveLength(1);
    expect(later.heard).toEqual([['ended', 'not-offered']]);
    expect(later.table.size).toBe(0);
  });
});

// P5 O15 M2b §H: the link's lines at each `subbed` and at the first delivery after it, which M4's 7e and §I's gate case read
describe('the subscription lines', () => {
  const lines = (h: ReturnType<typeof harness>) => h.logs.filter((l) => l.startsWith('subscription '));

  it('writes each `subbed` with its mode, its position and the cursor its `sub` asked from, and `none` for a feed', () => {
    const h = harness();
    h.channel.peer = ['rl2.feeds'];
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, cursor: { epoch: 'L1', seq: 3, idx: 1 } }, h.sink, null);
    const f = h.table.subscribe({ feed: 'attention' }, h.sink, null);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'replay', epoch: 'L1', seq: 3, idx: 1 });
    h.table.receive({ t: 'subbed', sub: f.id, mode: 'snapshot', epoch: 'A', seq: 7 });
    expect(lines(h)).toEqual([`subscription ${s.id} session B:app-1: subbed replay at L1:3:1, asked from L1:3:1`, `subscription ${f.id} feed attention: subbed snapshot at A:7:-, asked from none`]);
    // the next channel asks from where the stream stood then
    h.table.receive(ev(s.id, 4, 0));
    h.table.onCurrent();
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'replay', epoch: 'L1', seq: 4, idx: 0 });
    expect(lines(h).at(-1)).toBe(`subscription ${s.id} session B:app-1: subbed replay at L1:4:0, asked from L1:4:0`);
  });

  it('names a cards view, a subagent’s transcript, a session’s feed and a project’s channel', () => {
    const h = harness();
    h.channel.peer = ['rl2.feeds', 'rl2.agent-scope', 'rl2.channel'];
    const cards = h.table.subscribe({ session: { lane: 'A', id: 'la-1' }, view: 'cards' }, h.sink, null);
    const agent = h.table.subscribe({ session: { lane: 'A', id: 'la-1' }, agentId: 'agent-7' }, h.sink, null);
    const checkout = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, feed: 'checkout' }, h.sink, null);
    const channel = h.table.subscribe({ feed: 'channel', project: 'p0123456789abcdef' }, h.sink, null);
    for (const s of [cards, agent, checkout, channel]) h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'E', seq: 0 });
    expect(lines(h)).toEqual([
      `subscription ${cards.id} session A:la-1 cards: subbed snapshot at E:0:-, asked from none`,
      `subscription ${agent.id} session A:la-1 agent agent-7: subbed snapshot at E:0:-, asked from none`,
      `subscription ${checkout.id} feed checkout B:app-1: subbed snapshot at E:0:-, asked from none`,
      `subscription ${channel.id} feed channel p0123456: subbed snapshot at E:0:-, asked from none`,
    ]);
  });

  it('writes the first event after a replay and the first whole snapshot after a snapshot or a missing, once on a channel, and again on the next', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, cursor: { epoch: 'L1', seq: 3, idx: 1 } }, h.sink, null);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'replay', epoch: 'L1', seq: 3, idx: 1 });
    h.table.receive(ev(s.id, 3, 1)); // a repeat delivers nothing, so it is no first event
    h.table.receive(ev(s.id, 3, 2));
    h.table.receive(ev(s.id, 4, 0));
    const first = `subscription ${s.id} session B:app-1: first event after subbed, at L1:3:2`;
    expect(lines(h).filter((l) => l.includes('first'))).toEqual([first]);
    h.table.onCurrent();
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'L2', seq: 0 });
    const [head, ...rest] = pages(s.id, { epoch: 'L2', seq: 0 }, { status: { process: 'ready' } }, 10);
    h.table.receive(head);
    expect(lines(h).filter((l) => l.includes('first'))).toEqual([first]); // not before the snapshot is whole
    for (const page of rest) h.table.receive(page);
    h.table.receive(ev(s.id, 1, 0, 'L2'));
    h.table.onCurrent();
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'missing', epoch: 'L2', seq: 1 });
    for (const page of pages(s.id, { epoch: 'L2', seq: 1 }, { rows: [] }, 100)) h.table.receive(page);
    expect(lines(h).filter((l) => l.includes('first'))).toEqual([first, `subscription ${s.id} session B:app-1: first snapshot after subbed, at L2:0:-`, `subscription ${s.id} session B:app-1: first snapshot after subbed, at L2:1:-`]);
  });
});
