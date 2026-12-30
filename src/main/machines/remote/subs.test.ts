// The link's subscriptions (P5 O7 M1, "Subscriptions"): the cursor's rules, paging, repeats, credit and endings, against
// a channel the test plays.
import { SUB_CREDIT_MAX, type Cursor, type DeviceMessage, type EndpointMessage } from 'org-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SubTable, UNREADABLE, type SubscriptionSink } from './subs';
import { timingOf } from './timing';

function harness() {
  const sent: DeviceMessage[] = [];
  const channel = { current: true, peer: [] as string[] };
  const table = new SubTable({ send: (m) => (channel.current ? (sent.push(m), true) : false), current: () => channel.current, peerCapabilities: () => (channel.current ? channel.peer : null), timing: timingOf(), log: () => {} });
  const heard: Array<[string, ...unknown[]]> = [];
  const sink: SubscriptionSink = {
    subbed: (mode, at) => void heard.push(['subbed', mode, at]),
    snapshot: (at, value) => void heard.push(['snapshot', at, value]),
    event: (at, body) => void heard.push(['event', at, body]),
    paused: (reason) => void heard.push(['paused', reason]),
    resumed: () => void heard.push(['resumed']),
    ended: (reason) => void heard.push(['ended', reason]),
    ready: (at, missing) => void heard.push(['ready', at, missing]),
  };
  return { table, sent, channel, heard, sink, subs: () => sent.filter((m) => m.t === 'sub') as Array<Extract<DeviceMessage, { t: 'sub' }>> };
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

  it('goes on from the cursor after a snapshot in its own epoch that a lost channel cut', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, cursor: { epoch: 'L1', seq: 10, idx: 0 } }, h.sink, null);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'L1', seq: 100, idx: 0 });
    h.table.receive(pages(s.id, { epoch: 'L1', seq: 100, idx: 0 }, { status: { process: 'ready' } }, 10)[0]!);
    h.table.onCurrent();
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'replay', epoch: 'L1', seq: 10, idx: 0 });
    h.table.receive(ev(s.id, 11, 0));
    expect(h.heard.filter((x) => x[0] === 'event')).toEqual([['event', { epoch: 'L1', seq: 11, idx: 0 }, { seq: 11, idx: 0 }]]);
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
  it('sends unsub on close', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' } }, h.sink, null);
    s.close();
    expect(h.sent.at(-1)).toEqual({ t: 'unsub', sub: s.id });
    expect(h.table.size).toBe(0);
  });
});

// P5 O7 M4 (§R): a session's checkout feed, behind `rl2.feeds`.
describe('feeds', () => {
  it('keeps room for each machine report even when tabs fill the table between an ending and its retry', () => {
    const h = harness();
    h.channel.peer = ['rl2.feeds', 'rl2.summaries', 'rl2.machine-says'];
    const first = h.table.subscribe({ feed: 'attention' }, h.sink, null);
    h.table.receive({ t: 'ended', sub: first.id, reason: 'behind' });
    for (let i = 0; i < 64; i++) h.table.subscribe({ session: { lane: 'B', id: String(i) } }, h.sink, null);
    const feeds = ['summaries', 'machine', 'attention'] as const;
    for (const feed of feeds) h.table.subscribe({ feed }, h.sink, null);
    expect(h.subs().slice(-3).map((m) => m.feed)).toEqual(feeds);
    expect(h.table.size).toBe(64);
  });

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

  // RW10 G1: a request it could show and neither draw nor answer is not asked for
  it('asks for terminal sessions’ items only of an endpoint that can also be asked what each of them asks', () => {
    for (const [peers, terminal] of [[['rl2.whose-session', 'rl2.terminal-requests'], true], [['rl2.whose-session'], undefined], [['rl2.terminal-requests'], undefined], [[], undefined]] as const) {
      const h = harness();
      h.channel.peer = ['rl2.feeds', ...peers];
      const s = h.table.subscribe({ feed: 'attention' }, h.sink, null);
      expect([peers, h.subs()]).toEqual([peers, [{ t: 'sub', sub: s.id, feed: 'attention', ...(terminal && { terminal }), cursor: null, credit: 1024 * 1024 }]]);
    }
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

// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, §Q2, Z3): the machine's
// `sheet` feed goes only on a channel whose endpoint listed `rl2.sheet`, judged here at its subscribe and at every resend,
// since an endpoint older than the name reads its `sub` malformed and closes the channel.
describe('the sheet feed', () => {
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

// RW4: what is on screen first, everything else once it was served.
describe('the order at a channel', () => {
  const onScreen = { first: () => true };
  const asked = (h: ReturnType<typeof harness>) => h.subs().map((m) => (m.feed === undefined ? m.session.id : m.feed));

  it('sends what is on screen and the attention feed, and the rest once each of those is ready, first whole, or ended', async () => {
    const h = harness();
    h.channel.current = false;
    h.table.subscribe({ session: { lane: 'B', id: 'behind' } }, h.sink, null);
    const shown = h.table.subscribe({ session: { lane: 'B', id: 'shown' } }, h.sink, null, onScreen);
    const feed = h.table.subscribe({ feed: 'attention' }, h.sink, null);
    h.channel.current = true;
    h.channel.peer = ['rl2.feeds', 'rl2.ready-mark'];
    let late: ReturnType<typeof h.table.subscribe> | null = null;
    h.table.onCurrent(() => (late = h.table.subscribe({ session: { lane: 'A', id: 'late' } }, h.sink, null, onScreen))); // asked again as the channel came
    let turned = false;
    void h.table.turn().then(() => (turned = true));
    expect(asked(h)).toEqual(['shown', 'attention', 'late']);
    h.table.receive({ t: 'subbed', sub: feed.id, mode: 'snapshot', epoch: 'F', seq: 0 });
    for (const page of pages(feed.id, { epoch: 'F', seq: 0 }, [], 100)) h.table.receive(page);
    h.table.receive({ t: 'ended', sub: late!.id, reason: 'unavailable', why: 'service' });
    // answered is not served: its ready is
    h.table.receive({ t: 'subbed', sub: shown.id, mode: 'replay', epoch: 'L1', seq: 3, idx: 0 });
    await Promise.resolve();
    expect([asked(h), turned]).toEqual([['shown', 'attention', 'late'], false]);
    h.table.receive({ t: 'ready', sub: shown.id, epoch: 'L1', seq: 3, idx: 0 });
    await Promise.resolve();
    expect([asked(h), turned]).toEqual([['shown', 'attention', 'late', 'behind'], true]);
    expect(h.heard.at(-1)).toEqual(['ready', { epoch: 'L1', seq: 3, idx: 0 }, []]);
  });

  it('holds the rest no longer than its bound for one that is slow, and not at all with nothing on screen', () => {
    const h = harness();
    h.table.subscribe({ session: { lane: 'B', id: 'behind' } }, h.sink, null);
    const shown = h.table.subscribe({ session: { lane: 'B', id: 'shown' } }, h.sink, null, onScreen);
    h.sent.length = 0;
    h.table.onCurrent();
    expect(asked(h)).toEqual(['shown']);
    vi.advanceTimersByTime(timingOf().BACKGROUND_WAIT_MS);
    expect(asked(h)).toEqual(['shown', 'behind']);
    shown.close();
    h.sent.length = 0;
    h.table.onCurrent();
    expect(asked(h)).toEqual(['behind']);
  });
});

describe('a ready mark', () => {
  it('vouches for nothing when the snapshot before it was not whole', () => {
    const h = harness();
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' } }, h.sink, null);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'L1', seq: 0 });
    h.table.receive({ t: 'snap', sub: s.id, epoch: 'L1', seq: 0, page: 1, last: true, body: '}' });
    h.table.receive({ t: 'ready', sub: s.id, epoch: 'L1', seq: 0 });
    expect(h.heard.map((x) => x[0])).toEqual(['subbed']);
  });

  it('ends a light opening that can’t be read, so its reader opens the session another way, and hears no more of it', () => {
    const h = harness();
    h.channel.peer = ['rl2.light-opening'];
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, light: true }, h.sink, null);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'snapshot', epoch: 'L1', seq: 5 });
    h.table.receive({ t: 'snap', sub: s.id, epoch: 'L1', seq: 5, page: 1, last: true, body: '}' });
    h.table.receive(ev(s.id, 6, 0));
    h.table.receive({ t: 'ready', sub: s.id, epoch: 'L1', seq: 6 });
    expect(h.heard.map((x) => x[0])).toEqual(['subbed', 'ended']);
    expect(h.heard.at(-1)).toEqual(['ended', UNREADABLE]);
    expect(h.sent.at(-1)).toEqual({ t: 'unsub', sub: s.id });
  });

  it('is not taken over a light session’s state whose last page never came, on a resume too', () => {
    const h = harness();
    h.channel.peer = ['rl2.light-opening'];
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, light: true }, h.sink, null);
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'replay', epoch: 'L1', seq: 5 });
    h.table.receive({ t: 'snap', sub: s.id, epoch: 'L1', seq: 5, page: 0, last: false, body: '{' });
    h.table.receive({ t: 'ready', sub: s.id, epoch: 'L1', seq: 5 });
    expect(h.heard.map((x) => x[0])).toEqual(['subbed', 'ended']);
  });
});

describe('a session asked for a first answer (RW10 G13)', () => {
  const FIRST = ['rl2.light-opening', 'rl2.first-answer'];
  const sub = (h: ReturnType<typeof harness>) => h.sent.filter((m) => m.t === 'sub').at(-1) as Record<string, unknown>;
  const opened = (h: ReturnType<typeof harness>, id: string, opening: unknown) => {
    h.table.receive({ t: 'subbed', sub: id, mode: 'snapshot', epoch: 'L1', seq: 5, idx: 0 });
    h.table.receive({ t: 'snap', sub: id, epoch: 'L1', seq: 5, idx: 0, page: 0, last: true, body: JSON.stringify({ status: {}, ...(opening === null ? {} : { opening }) }) });
  };

  it('says whose places it stands at on every channel, and asks an endpoint that can’t read that for all of it', () => {
    const h = harness();
    h.channel.peer = FIRST;
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, light: true, first: true }, h.sink, null);
    expect(sub(h)).toMatchObject({ light: true, first: true, cursor: null });
    expect(sub(h)).not.toHaveProperty('build');
    opened(h, s.id, { launchId: 'L1', build: 'b1' });
    h.table.receive(ev(s.id, 6, 0));
    h.table.onCurrent();
    expect(sub(h)).toMatchObject({ first: true, build: 'b1', cursor: { epoch: 'L1', seq: 6, idx: 0 } });
    // what goes on from there keeps the build; what starts over is of the one it names
    h.table.receive({ t: 'subbed', sub: s.id, mode: 'replay', epoch: 'L1', seq: 6, idx: 0 });
    h.table.receive({ t: 'snap', sub: s.id, epoch: 'L1', seq: 6, idx: 0, page: 0, last: true, body: '{"status":{}}' });
    h.table.onCurrent();
    expect(sub(h)).toMatchObject({ build: 'b1' });

    h.channel.peer = ['rl2.light-opening']; // the machine went back a version
    h.table.onCurrent();
    expect(sub(h)).toMatchObject({ light: true, cursor: null });
    expect(sub(h)).not.toHaveProperty('first');
    expect(sub(h)).not.toHaveProperty('build');
    expect(s.cursor()).toBeNull();
    opened(h, s.id, { launchId: 'L1' });
    h.table.onCurrent();
    expect(sub(h)).toMatchObject({ cursor: { epoch: 'L1', seq: 5, idx: 0 } }); // and goes on as before there
  });

  it('never presents a cursor from a journal fallback as one from an older opening, or the reverse', () => {
    const h = harness();
    h.channel.peer = FIRST;
    const s = h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, light: true, first: true }, h.sink, null);
    opened(h, s.id, null);
    h.table.receive(ev(s.id, 6, 0));
    h.channel.peer = ['rl2.light-opening'];
    h.table.onCurrent();
    expect(sub(h).cursor).toBeNull();
    opened(h, s.id, { launchId: 'L1' });
    h.channel.peer = FIRST;
    h.table.onCurrent();
    expect(sub(h).cursor).toBeNull();
  });

  it('goes on from a place kept with its build, and from one of no build as before', () => {
    const cursor = { epoch: 'L1', seq: 6, idx: 0 };
    for (const [peer, build, asks] of [[FIRST, 'b1', cursor], [['rl2.light-opening'], 'b1', null], [['rl2.light-opening'], null, cursor]] as const) {
      const h = harness();
      h.channel.peer = [...peer];
      h.table.subscribe({ session: { lane: 'B', id: 'app-1' }, light: true, first: true, cursor, build }, h.sink, null);
      expect(sub(h).cursor).toEqual(asks);
    }
  });
});
