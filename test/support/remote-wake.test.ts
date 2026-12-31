// The wake case's reading (test/support/remote-wake.ts) over made-up logs and pipe records in the forms the writers give
// them: the readings and verdicts a green run of the wake case can't show wrong, and the constants it copies from the source.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PipeRequest } from './loopback-pipe';
import type { LogLine } from './main-log';
import { CHANNEL_CLOSED_WITHIN_MS, INJECT_AFTER_STALL_MS, PAST_RESUME_MARGIN_MS, PING_MS, RESUME_MS, readWake, wakeSubscriptions, VOID_LOAD, wakeVerdict, type LoadRead, type WakeInput, type WakeRecord } from './remote-wake';

const REF = 'Bref0123456789abcdef';
const APPS = ['app-1', 'app-2'];
const T0 = Date.parse('2026-11-10T08:00:00.000Z');
const at = (s: number) => T0 + Math.round(s * 1_000);
const line = (s: number, text: string): LogLine => ({ at: at(s), text });
const m = (s: number, text: string) => line(s, `[machines] ${REF}: ${text}`);

// launch at 0 s, the subscriptions answered at 5 s, the stall at 10 s, the inject at 80 s, the restore at 82 s (the hub's at 84 s
// on the direct launch); ids s1/s2 the streams, c1/c2 the checkout feeds, at/ar/sh the machine's feeds
const IDS: Record<string, string> = { 'session B:app-1': 's1', 'session B:app-2': 's2', 'feed checkout B:app-1': 'c1', 'feed checkout B:app-2': 'c2', 'feed attention': 'at', 'feed artifacts': 'ar', 'feed sheet': 'sh', 'feed machine': 'ma', 'feed summaries': 'su' };
const FEEDS = ['feed checkout B:app-1', 'feed checkout B:app-2', 'feed attention', 'feed artifacts', 'feed sheet', 'feed machine', 'feed summaries'];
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
    m(82.25, 'subscription s1 session B:app-1: subbed snapshot at L1:6910:0, asked from L1:310:4'),
    m(82.3, 'subscription s2 session B:app-2: subbed snapshot at L2:6950:0, asked from L2:312:2'),
    ...FEEDS.map((what) => m(82.21, `subscription ${IDS[what]} ${what}: subbed snapshot at e:2:-, asked from none`)),
    m(82.4, 'subscription s1 session B:app-1: first snapshot after subbed, at L1:6910:0'),
    m(82.45, 'subscription s2 session B:app-2: first snapshot after subbed, at L2:6950:0'),
    line(hub + 0.4, '[org-feed] connected to 127.0.0.1:5000'),
    line(hub + 0.6, '[org-feed] listings: last page, 2 records in 1 pages'),
  ];
  const endpoint: LogLine[] = [
    line(5, '[endpoint] endpoint: channel k1 sub s1 session B:app-1: subbed snapshot at L1:310:-, asked from none, after 2 ms'),
    line(82.24, '[endpoint] endpoint: channel k2 sub s1 session B:app-1: subbed snapshot at L1:6910:0, asked from L1:310:4, after 21 ms'),
    line(82.29, '[endpoint] endpoint: channel k2 sub s2 session B:app-2: subbed snapshot at L2:6950:0, asked from L2:312:2, after 33 ms'),
    ...FEEDS.map((what) => line(82.2, `[endpoint] endpoint: channel k2 sub ${IDS[what]} ${what}: subbed snapshot at e:2:-, asked from none, after 0 ms`)),
  ];
  const host: LogLine[] = [
    line(3, 'warn: [engine-host] session.events app-1 after start: from the journal, 310 rows read in 1 ms'),
  ];
  const probe = (s: number): PipeRequest => ({ at: at(s), firstLine: null });
  const request = (s: number, target: string): PipeRequest => ({ at: at(s), firstLine: `GET ${target} HTTP/1.1` });
  const relaySocket = `/api/machines/${REF}/socket`;
  const requests =
    carrier === 'direct'
      ? { direct: [request(1, '/'), probe(82.05), request(82.1, '/')], hub: [request(1, '/api/registry/socket?app=1'), request(1, relaySocket), probe(84.05), request(84.1, '/api/registry/socket?app=1'), request(84.1, `/api/machines/${REF}/endpoint`)] }
      : { direct: [request(1, '/'), probe(82.05), request(82.1, '/'), request(84.3, '/')], hub: [request(1, relaySocket), probe(82.05), request(82.1, relaySocket), request(82.1, '/api/registry/socket?app=1')] };
  const held = { 'app-1': 'L1:310:4', 'app-2': 'L2:312:2' };
  return { carrier, ref: REF, expected: wakeSubscriptions(APPS), held, main, endpoint, host, launchedAt: at(0), stalledAt: at(10), injectedAt: at(80), restoredAt: at(restored), hubRestoredAt: at(hub), requests };
}
const failuresOf = (input: WakeInput) => readWake(input).failures;

describe('a run', () => {
  it('names a stream that was not told in one what came after the cursor it held', () => {
    const input = passing('direct');
    const swap = (from: string, to: string) => ({ ...input, main: input.main.map((l) => ({ ...l, text: l.text.replace(from, to) })) });
    expect(failuresOf(input)).toEqual([]);
    expect(failuresOf(swap('subbed snapshot at L1:6910:0', 'subbed replay at L1:310:4'))).toEqual([
      'direct: subscription s1 (session B:app-1) answered replay, not snapshot',
      'direct: subscription s1 (session B:app-1) was told a first snapshot at L1:6910:0, not the snapshot at L1:310:4 it was answered with',
      'direct: B answered subscription s1 snapshot where A read replay',
    ]);
    expect(failuresOf(swap('asked from L1:310:4', 'asked from none'))).toEqual(['direct: subscription s1 (session B:app-1) asked from none, not from L1:310:4, the cursor it held', 'direct: B was asked for subscription s1 from L1:310:4, where A asked from none']);
    expect(failuresOf(swap('first snapshot after subbed, at L1:6910:0', 'first snapshot after subbed, at L1:310:4'))).toEqual([
      'direct: subscription s1 (session B:app-1) was told a first snapshot at L1:310:4, not the snapshot at L1:6910:0 it was answered with',
      'direct: subscription s1 (session B:app-1) was told what came up to L1:310:4, not past L1:310:4, the cursor it held',
    ]);
    expect(failuresOf({ ...input, main: input.main.map((l) => ({ ...l, text: l.text.replaceAll('L1:6910:0', 'L7:6910:0') })) })[0]).toBe('direct: subscription s1 (session B:app-1) was told what came up to L7:6910:0, not past L1:310:4, the cursor it held');
    const again = input.main.find((l) => l.text.includes('s1 session B:app-1: subbed snapshot at L1:6910:0'))!;
    expect(failuresOf({ ...input, main: [...input.main, { ...again, at: again.at + 500 }] })).toEqual(['direct: subscription s1 (session B:app-1) was answered 2 times after the restore']);
    expect(failuresOf({ ...input, main: input.main.filter((l) => !l.text.includes('s1 session B:app-1: first')) })).toEqual(['direct: subscription s1 (session B:app-1) was told nothing after its subbed']);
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
