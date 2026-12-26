// The wake case's reading (test/support/remote-wake.ts) over made-up logs and pipe records in the forms the writers give
// them: the readings and verdicts a green run of the wake case can't show wrong, and the constants it copies from the source.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PipeRequest } from './loopback-pipe';
import type { LogLine } from './main-log';
import { CHECKPOINT_ROWS as STREAM_CHECKPOINT_ROWS } from '../../src/engine-host/session-stream';
import { PAGE_EVENTS } from '../../src/shared/host/stream-catchup';
import { besideOutcome, CHANNEL_CLOSED_WITHIN_MS, historySeen, historyReadsBeside, CHECKPOINT_ROWS, INJECT_AFTER_STALL_MS, PAST_RESUME_MARGIN_MS, PING_MS, RESUME_MS, RESUME_PAGE_EVENTS, readWake, wakeSubscriptions, VOID_LOAD, wakeVerdict, type LoadRead, type WakeInput, type WakeRecord } from './remote-wake';

const REF = 'Bref0123456789abcdef';
const APPS = ['app-1', 'app-2'];
const T0 = Date.parse('2026-11-10T08:00:00.000Z');
const at = (s: number) => T0 + Math.round(s * 1_000);
const line = (s: number, text: string): LogLine => ({ at: at(s), text });
const m = (s: number, text: string) => line(s, `[machines] ${REF}: ${text}`);

// launch at 0 s, the subscriptions answered at 5 s, the stall at 10 s, the inject at 80 s, the restore at 82 s (the hub's at 84 s
// on the direct launch); ids s1/s2 the streams, c1/c2 the checkout feeds, at/ar/sh the machine's feeds
const IDS: Record<string, string> = { 'session B:app-1': 's1', 'session B:app-2': 's2', 'feed checkout B:app-1': 'c1', 'feed checkout B:app-2': 'c2', 'feed attention': 'at', 'feed artifacts': 'ar', 'feed sheet': 'sh' };
const FEEDS = ['feed checkout B:app-1', 'feed checkout B:app-2', 'feed attention', 'feed artifacts', 'feed sheet'];
function passing(carrier: 'direct' | 'relay'): WakeInput {
  const restored = 82;
  const hub = carrier === 'direct' ? 84 : restored;
  const main: LogLine[] = [
    m(4, `up over the ${carrier} carrier`),
    m(5, 'subscription s1 session B:app-1: subbed snapshot at L1:310:-, asked from none'),
    m(5, 'subscription s2 session B:app-2: subbed snapshot at L2:312:-, asked from none'),
    ...FEEDS.map((what) => m(5, `subscription ${IDS[what]} ${what}: subbed snapshot at e:1:-, asked from none`)),
    m(30, `the ${carrier} channel was lost (timeout); reconnecting`),
    line(80.01, '[wake] slept 3600000 ms (clock)'),
    m(80.01, 'wake after 3600000 ms: dropped no channel, 1 attempt(s) in flight'),
    line(80.01, '[org-feed] wake after 3600000 ms: no socket'),
    m(82.2, `up over the ${carrier} carrier`),
    m(82.25, 'subscription s1 session B:app-1: subbed replay at L1:310:4, asked from L1:310:4'),
    m(82.3, 'subscription s2 session B:app-2: subbed replay at L2:312:2, asked from L2:312:2'),
    ...FEEDS.map((what) => m(82.21, `subscription ${IDS[what]} ${what}: subbed snapshot at e:2:-, asked from none`)),
    m(82.4, 'subscription s1 session B:app-1: first event after subbed, at L1:311:0'),
    m(82.45, 'subscription s2 session B:app-2: first event after subbed, at L2:313:0'),
    line(hub + 0.4, '[org-feed] connected to 127.0.0.1:5000'),
    line(hub + 0.6, '[org-feed] listings: last page, 2 records in 1 pages'),
  ];
  const endpoint: LogLine[] = [
    line(5, '[endpoint] endpoint: channel k1 sub s1 session B:app-1: subbed snapshot at L1:310:-, asked from none, after 2 ms'),
    line(82.24, '[endpoint] endpoint: channel k2 sub s1 session B:app-1: subbed replay at L1:310:4, asked from L1:310:4, after 21 ms'),
    line(82.29, '[endpoint] endpoint: channel k2 sub s2 session B:app-2: subbed replay at L2:312:2, asked from L2:312:2, after 33 ms'),
    ...FEEDS.map((what) => line(82.2, `[endpoint] endpoint: channel k2 sub ${IDS[what]} ${what}: subbed snapshot at e:2:-, asked from none, after 0 ms`)),
  ];
  const host: LogLine[] = [
    line(3, 'warn: [engine-host] session.events app-1 after start: from the journal, 310 rows read in 1 ms'),
    line(82.23, 'warn: [engine-host] session.events app-1 after 309: from the journal, 6900 rows read in 20 ms'),
    line(82.27, 'warn: [engine-host] session.events app-2 after 311: from the journal, 6950 rows read in 30 ms'),
  ];
  const probe = (s: number): PipeRequest => ({ at: at(s), firstLine: null });
  const request = (s: number, target: string): PipeRequest => ({ at: at(s), firstLine: `GET ${target} HTTP/1.1` });
  const relaySocket = `/api/machines/${REF}/socket`;
  const requests =
    carrier === 'direct'
      ? { direct: [request(1, '/'), probe(82.05), request(82.1, '/')], hub: [request(1, '/api/registry/socket?app=1'), request(1, relaySocket), probe(84.05), request(84.1, '/api/registry/socket?app=1'), request(84.1, `/api/machines/${REF}/endpoint`)] }
      : { direct: [request(1, '/'), probe(82.05), request(82.1, '/'), request(84.3, '/')], hub: [request(1, relaySocket), probe(82.05), request(82.1, relaySocket), request(82.1, '/api/registry/socket?app=1')] };
  const held = { 'app-1': 'L1:310:4', 'app-2': 'L2:312:2' };
  // each resume page's rows on B past its cursor, through its look-ahead row: 6,591 after 309, 6,639 after 311
  const pageRows = { 'app-1': 6_591, 'app-2': 6_639 };
  return { carrier, ref: REF, expected: wakeSubscriptions(APPS), held, pageRows, main, endpoint, host, launchedAt: at(0), stalledAt: at(10), injectedAt: at(80), restoredAt: at(restored), hubRestoredAt: at(hub), requests };
}
const failuresOf = (input: WakeInput) => readWake(input).failures;

describe('a run', () => {
  it('names a stream that is not a replay from the cursor it held', () => {
    const input = passing('direct');
    const swap = (from: string, to: string, logs: ('main' | 'endpoint' | 'host')[] = ['main']) => {
      const out = { ...input };
      for (const log of logs) out[log] = input[log].map((l) => (l.text.includes(from) ? { ...l, text: l.text.replace(from, to) } : l));
      return out;
    };
    expect(failuresOf(swap('subbed replay at L1:310:4, asked from L1:310:4', 'subbed snapshot at L1:310:4, asked from L1:310:4'))).toEqual([
      'direct: subscription s1 (session B:app-1) answered snapshot, not replay',
      'direct: B answered subscription s1 replay where A read snapshot',
    ]);
    expect(failuresOf(swap('asked from L1:310:4', 'asked from none'))).toEqual(['direct: subscription s1 (session B:app-1) asked from none, not from L1:310:4, the cursor it held', 'direct: B was asked for subscription s1 from L1:310:4, where A asked from none']);
    expect(failuresOf(swap('asked from L1:310:4', 'asked from L9:310:4'))[0]).toBe('direct: subscription s1 (session B:app-1) asked from L9:310:4, not from L1:310:4, the cursor it held');
  });

  it('holds the rows each resume read took to CHECKPOINT_ROWS plus the page B’s journal holds (§L), naming the rows and the bound', () => {
    expect(CHECKPOINT_ROWS, 'the engine host’s interval').toBe(STREAM_CHECKPOINT_ROWS);
    expect(RESUME_PAGE_EVENTS, 'the resume’s page, as B’s endpoint reads it').toBe(PAGE_EVENTS);
    // the logged rows alone raised, the page B's journal holds unchanged: over the bound
    const input = passing('direct');
    const raised = input.host.map((l) => (l.text.includes('app-1 after 309') ? { ...l, text: l.text.replace('6900 rows', '1000000 rows') } : l));
    expect(failuresOf({ ...input, host: raised })).toEqual(["direct: B's read of session.events app-1 after 309 took 1000000 rows, over its bound of 16591: 10000 rows (CHECKPOINT_ROWS) plus the page's 6591, the rows B's journal holds from the cursor through the page's look-ahead row, read from the first row"]);
    expect(failuresOf({ ...input, host: raised.map((l) => (l.text.includes('app-1 after 309') ? { ...l, text: l.text.replace('1000000 rows', '16591 rows') } : l)) }), 'at its bound').toEqual([]);
    // a page whose rows on B were not established gives no bound, and says so
    expect(failuresOf({ ...input, pageRows: { 'app-2': 6_639 } })).toEqual(["direct: B's read of session.events app-1 after 309 took 6900 rows, and the page's rows on B past the cursor were not established: no bound to hold them to"]);
    // app-1's cursor past the first boundary: a read from the checkpoint at 10,000 holds the bound, one from the first row
    // (today's scan, or a failed checkpoint read's fallback, which counts both attempts) does not
    const resumedAt = (host: string): WakeInput => {
      const moved = (lines: readonly LogLine[]) => lines.map((l) => ({ ...l, text: l.text.replaceAll('L1:310:4', 'L1:12000:4').replaceAll('L1:311:0', 'L1:12001:0') }));
      return { ...input, held: { ...input.held, 'app-1': 'L1:12000:4' }, pageRows: { ...input.pageRows, 'app-1': 101 }, main: moved(input.main), endpoint: moved(input.endpoint), host: input.host.map((l) => (l.text.includes('app-1 after 309') ? { ...l, text: host } : l)) };
    };
    const { record, failures } = readWake(resumedAt('warn: [engine-host] session.events app-1 after 11999: from the journal, 2100 rows read in 9 ms, from the checkpoint at seq 10000'));
    expect(failures).toEqual([]);
    expect(record.subscriptions.find((s) => s.id === 's1')!.journal).toEqual({ after: 11_999, rows: 2_100, ms: 9, checkpoint: 10_000, bound: 10_101 });
    expect(failuresOf(resumedAt('warn: [engine-host] session.events app-1 after 11999: from the journal, 12100 rows read in 80 ms'))).toEqual(["direct: B's read of session.events app-1 after 11999 took 12100 rows, over its bound of 10101: 10000 rows (CHECKPOINT_ROWS) plus the page's 101, the rows B's journal holds from the cursor through the page's look-ahead row, read from the first row"]);
  });

  // Decision Log 39 (b): A's panes hold their sessions through the stall, so none reads its session's whole launch on B
  // (`after start`, the pane's hydration) between the restore and that session's `subbed`, where it contends with the
  // stream's own opening. B's line is written at the read's end; the read began its `ms` before.
  it('names a whole-launch read of a session that landed on B between the restore and that session’s subbed, in both modes', () => {
    const whole = (s: number, app: string, ms: number) => line(s, `warn: [engine-host] session.events ${app} after start: from the journal, 6843 rows read in ${ms} ms`);
    for (const carrier of ['direct', 'relay'] as const) {
      const input = passing(carrier);
      const withReads = (...reads: LogLine[]) => failuresOf({ ...input, host: [...input.host, ...reads] });
      // app-1's sub answered on B at +240 ms, app-2's at +290 ms
      expect(withReads(whole(82.1, 'app-1', 40))).toEqual([`${carrier}: subscription s1 (session B:app-1): B read its session's whole launch (session.events app-1 after start, 6843 rows in 40 ms, from +60 ms to +100 ms) before B's subbed at +240 ms`]);
      expect(withReads(whole(82.5, 'app-1', 400)), 'begun before the subbed, ended after it').toEqual([`${carrier}: subscription s1 (session B:app-1): B read its session's whole launch (session.events app-1 after start, 6843 rows in 400 ms, from +100 ms to +500 ms) before B's subbed at +240 ms`]);
      expect(withReads(whole(82.28, 'app-2', 5)), 'each session against its own subbed').toEqual([`${carrier}: subscription s2 (session B:app-2): B read its session's whole launch (session.events app-2 after start, 6843 rows in 5 ms, from +275 ms to +280 ms) before B's subbed at +290 ms`]);
      // after the session's own subbed, or before the restore (the launch's hydration, at 3 s): none
      expect(withReads(whole(82.5, 'app-1', 100), whole(82.4, 'app-2', 50), whole(81.9, 'app-2', 30))).toEqual([]);
    }
  });
});

// A5 (UX wave U9 M5, #565): beside the live session's resume, a cold or idle tab's pane reads nothing; it reads at
// main's settled word, which follows that resume's answer. Here app-1 is the live session (A heard its subbed at +250 ms,
// B answered it at +240 ms) and app-2 the tab beside it. A's own start line of each history read (`asked`) is the read
// whatever B answers it from (its ring, its journal or disk) and whether or not it has ended.
describe('the reads beside a resume', () => {
  const asked = (s: number, app: string) => line(s, `[lane-b] lane B: timing history B/${app}: asked`);
  const read = (s: number, app: string, ms: number) => line(s, `[lane-b] lane B: timing history B/${app}: budgeted launch, 1 pages, 5469 bytes, ${ms} ms`);
  // each pane's first read, at the launch: the start and end lines the check stands on
  const opened = [asked(3, 'app-1'), read(3.1, 'app-1', 100), asked(3, 'app-2'), read(3.2, 'app-2', 200)];
  const inputOf = (a: readonly LogLine[], first: readonly LogLine[] = opened) => {
    const input = passing('direct');
    return { carrier: 'direct' as const, ref: REF, live: 'app-1', sessions: APPS, main: [...input.main, ...first, ...a], endpoint: input.endpoint, host: input.host, launchedAt: input.launchedAt, stalledAt: input.stalledAt, restoredAt: input.restoredAt };
  };

  // M5's re-review, finding 1: with no start line to read the check would pass whatever was read, so it stands only on
  // each pane's first read shown before the stall, its start paired with its end
  it('fail without each session’s first read before the stall, its start and its end, whatever came after', () => {
    expect(historyReadsBeside(inputOf([], [])).failures).toEqual([
      "direct: main.log has no history read of session app-1 between the launch and the stall (an asked line and its end): the check would see no read",
      "direct: main.log has no history read of session app-2 between the launch and the stall (an asked line and its end): the check would see no read",
    ]);
    expect(historyReadsBeside(inputOf([], [asked(3, 'app-1'), read(3.1, 'app-1', 100), asked(3, 'app-2')])).failures, 'a start with no end').toEqual(["direct: main.log has no history read of session app-2 between the launch and the stall (an asked line and its end): the check would see no read"]);
    expect(historyReadsBeside(inputOf([], [read(3.1, 'app-1', 100), read(3.2, 'app-2', 200)])).failures, 'ends with no start (an older build)').toHaveLength(2);
    expect(historySeen(opened, APPS, at(0), at(10))).toEqual([]);
    expect(historySeen([], APPS, at(0), at(10))).toEqual(['app-1', 'app-2']);
  });

  // M5's re-review, finding 2: the case's bounded wait returns the last answered read when it gives up; that read may be
  // an early empty one while every later read failed, and the observation never completed
  it('stand only on a reading that completed: an early empty read, then failures until the wait gave up, fails', () => {
    expect(besideOutcome({ done: true, last: { failures: [], inFlight: [] }, error: null }, 30_000)).toEqual([]);
    expect(besideOutcome({ done: true, last: { failures: ['direct: a failure'], inFlight: [] }, error: null }, 30_000)).toEqual(['direct: a failure']);
    expect(besideOutcome({ done: false, last: { failures: [], inFlight: [] }, error: 'ENOENT: no such file, main.log' }, 30_000)).toEqual(["the reading did not complete within 30000 ms: ENOENT: no such file, main.log"]);
    expect(besideOutcome({ done: false, last: { failures: [], inFlight: ['app-2 (asked at +300 ms)'] }, error: null }, 30_000)).toEqual(['the reading did not complete within 30000 ms: still in flight: app-2 (asked at +300 ms)']);
    expect(besideOutcome({ done: false, last: null, error: null }, 30_000)).toEqual(['the reading did not complete within 30000 ms: no answer']);
  });

  it('name a history read A asked before it heard the live session’s subbed, whatever B answered it from', () => {
    // B answered from its ring: no journal line on B at all
    expect(historyReadsBeside(inputOf([asked(82.1, 'app-2'), read(82.12, 'app-2', 20)])).failures).toEqual(["direct: A asked B for session app-2's history at +100 ms, before it heard B's subbed of the live session app-1 at +250 ms"]);
  });
});

// Decision Log 33 (d): `conditions` holds only what §F lists, from the inject, where §F's window opens; the fourth
// condition is about the lane that was adopted, so the other lane's failed attempts and its spent line are kept apart
describe('the conditions', () => {
  const conditionsOf = (input: WakeInput, ...extra: LogLine[]) => {
    const { conditions, otherLane, windowContext, beforeInject } = readWake({ ...input, main: input.main.concat(extra) }).record;
    return { conditions, otherLane, windowContext, beforeInject };
  };

  it('on the relay’s launch, keep the direct lane’s failed attempt on the held pipe and its spent line as the other lane’s, not conditions (the early run’s line)', () => {
    const input = passing('relay');
    expect(conditionsOf(input, m(83.052, 'attempt failed (direct): ws://127.0.0.1:60706 did not open within 1000 ms; next in 99 ms'), m(90, 'lane direct: spent (6 attempts)'))).toEqual({
      conditions: [],
      otherLane: ['+1052 ms attempt failed (direct): ws://127.0.0.1:60706 did not open within 1000 ms; next in 99 ms', '+8000 ms lane direct: spent (6 attempts)'],
      windowContext: [],
      beforeInject: [],
    });
    expect(conditionsOf(input, m(82.15, 'attempt failed (relay): no handshake within 2000 ms; next in 100 ms'), m(83, 'lane relay: spent (6 attempts)')).conditions).toEqual(['+150 ms attempt failed (relay): no handshake within 2000 ms; next in 100 ms', '+1000 ms lane relay: spent (6 attempts)']);
  });
});

// Decision Log 37: the inject waits until B is past its resume window, the state an hour asleep leaves B in
describe('the wait past B’s resume window', () => {
  // The endpoint module is reached only through its entries (eslint's no-restricted-imports), which export neither
  // constant, so each is read from its declaration in the source
  const declared = (file: string, pattern: RegExp): number[] => {
    const match = pattern.exec(readFileSync(resolve(__dirname, '../../src/endpoint', file), 'utf8'));
    expect(match, `src/endpoint/${file} declares ${pattern.source}`).not.toBeNull();
    return match!.slice(1).map((n) => Number(n.replaceAll('_', '')));
  };

  it('is B’s latest close of the silent channel, its resume window and a margin, from the endpoint’s own constants', () => {
    const [pingMin, pingMax] = declared('channels.ts', /^export const PING_MS: readonly \[number, number\] = \[([\d_]+), ([\d_]+)\];$/m);
    const [resumeMs] = declared('interest.ts', /^export const RESUME_MS = ([\d_]+);$/m);
    expect(PING_MS, 'B’s endpoint’s ping period').toEqual([pingMin, pingMax]);
    expect(RESUME_MS, 'B’s resume window').toBe(resumeMs);
    // the period running at the stall may have heard A just before it; three silent ones after it close the channel
    expect(CHANNEL_CLOSED_WITHIN_MS).toBe(4 * pingMax);
    expect(PAST_RESUME_MARGIN_MS).toBe(10_000);
    expect(INJECT_AFTER_STALL_MS).toBe(4 * pingMax + resumeMs + 10_000);
    expect(INJECT_AFTER_STALL_MS).toBe(158_000);
  });
});

// Decision Log 33 (c) and (d), Decision Log 31 (d): void by a window's load, outside §F's conditions, or a verdict
describe('the verdict', () => {
  const direct = readWake(passing('direct')).record;
  const relay = readWake(passing('relay')).record;
  const quiet = (...at: LoadRead['at'][]): LoadRead[] => at.map((instant) => ({ at: instant, load: 3.1 }));
  const loads = { direct: quiet('inject', 'last subbed', "hub's restore", 'last page'), relay: quiet('inject', 'last subbed', 'last page') };
  const late = (record: WakeRecord, conditions: string[] = []): WakeRecord => ({ ...record, upMs: 1_200, conditions });

  it('voids the run on any window read of 5 or more, naming every read of that carrier; no verdict, though a bound was missed', () => {
    expect(VOID_LOAD).toBe(5);
    const verdict = wakeVerdict([late(direct), relay], { ...loads, relay: [{ at: 'inject', load: 4.99 }, { at: 'last subbed', load: 5 }, { at: 'last page', load: 5.31 }] }, []);
    expect(verdict).toMatchObject({ void: true, outside: false, pass: null, boundMisses: ['direct: the link up 1200 ms after the restore, over 1000 ms'] });
    expect(verdict.voidReasons).toEqual(["relay: the 1-minute load read 5 or more after the last subbed and after the feed's last page (4.99 at the inject, 5.00 after the last subbed, 5.31 after the feed's last page)"]);
    expect(wakeVerdict([direct, relay], { ...loads, direct: [{ at: "hub's restore", load: 7.2 }] }, []).voidReasons).toEqual(["direct: the 1-minute load read 5 or more at the hub's restore (7.20 at the hub's restore)"]);
  });

  it('labels a miss on a carrier whose conditions are not empty as outside §F’s conditions: neither a breach nor a pass', () => {
    const conditions = ['+150 ms attempt failed (relay): no handshake within 2000 ms; next in 100 ms'];
    expect(wakeVerdict([direct, late(relay, conditions)], loads, [])).toEqual({
      void: false,
      outside: true,
      pass: null,
      voidReasons: [],
      boundMisses: [],
      outsideMisses: ['relay: the link up 1200 ms after the restore, over 1000 ms'],
      outsideConditions: ['relay: +150 ms attempt failed (relay): no handshake within 2000 ms; next in 100 ms'],
    });
    // conditions with no miss change nothing; a plain miss beside an outside one is still a fail
    expect(wakeVerdict([direct, { ...relay, conditions }], loads, [])).toMatchObject({ outside: false, pass: true, outsideConditions: [] });
    expect(wakeVerdict([late(direct), late(relay, conditions)], loads, [])).toMatchObject({ outside: true, pass: false });
  });
});
