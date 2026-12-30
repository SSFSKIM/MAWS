// The discovery wake (P5 O3-D M6 fix round 2): its joins, its freshness, and its end, heard or given up, on fake
// timers with the spine's signal and the host's park as fakes. The clocks' side of the park (admission, interest, an
// ask not sent) is clocks.test.ts's; process-sheet-page-built.test.ts runs a wake over the real daemon and host.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINK_TIMING } from '../main/machines/socket-link';
import { REMOTE_TIMING } from '../main/machines/remote/timing';
import { DISCOVERY_FRESH_MS, DISCOVERY_WAKE_BOUND_MS, DISCOVERY_WAKE_GIVE_UP_MS, DISCOVERY_ANSWER_MARGIN_MS, DISCOVERY_READS, discoveryWake } from './discovery-wake';
import { REQUEST_TIMEOUT_MS as CLI_REQUEST_TIMEOUT_MS } from './machine-client';

let parked: boolean;
let listeners: Set<() => void>;
let folds: Set<(ok: boolean) => void>;
let generation: number; // the index's: a host transition moves it
let wakes: number;
let parks: number;
let waking: number;
let lines: string[];
let before: ReturnType<typeof discoveryWake>;

const applied = () => {
  for (const listener of [...listeners]) listener();
};
const folded = (ok = true) => {
  for (const listener of [...folds]) listener(ok);
};
const pass = () => (applied(), folded()); // the scan's discoveries applied, then the registry's holders folded
const signal = () => ({
  generation: () => generation,
  onApplied: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
  onHoldersFolded: (listener: (ok: boolean) => void) => (folds.add(listener), () => void folds.delete(listener)),
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-10-30T08:00:00.000Z') });
  parked = true;
  listeners = new Set();
  folds = new Set();
  generation = 1;
  wakes = 0;
  parks = 0;
  waking = 0;
  lines = [];
  before = discoveryWake({
    discovery: signal,
    parked: () => parked,
    wake: () => void ((wakes += 1), (parked = false)),
    waking: () => void (waking += 1),
    parkNow: () => void (parks += 1),
    log: (line) => void lines.push(line),
  });
});
afterEach(() => vi.useRealTimers());

describe('the discovery wake', () => {
  it('waits for the index on a cold terminal draft read, sharing discovery with the folder', async () => {
    let answered = false;
    const draft = before('session.terminalDraft.get', false, Date.now()).then(() => void (answered = true));
    const folder = before('session.terminalRecord', false, Date.now());
    await vi.advanceTimersByTimeAsync(100);
    expect([wakes, answered]).toEqual([1, false]);
    pass();
    await Promise.all([draft, folder]);
    expect([wakes, answered]).toEqual([1, true]);
  });

  it('wakes once for concurrent reads, answers them at the pass, asks the park, and a fresh read wakes nothing', async () => {
    let answered = 0;
    const reads = [before('session.list', false, Date.now()), before('session.projects.list', false, Date.now())].map((read) => read.then(() => void (answered += 1)));
    await vi.advanceTimersByTimeAsync(1_000);
    expect([wakes, waking, answered], 'the clocks told a wake is out, before the host is woken').toEqual([1, 1, 0]);
    pass();
    await Promise.all(reads);
    expect([answered, parks, listeners.size]).toEqual([2, 1, 0]);
    parked = true; // it parked
    for (const read of ['session.list', 'session.search', 'session.get', 'session.search', 'library.list']) await before(read, false, Date.now());
    expect(wakes, 'the palette’s narrowing, read and recheck within DISCOVERY_FRESH_MS').toBe(1);
    await vi.advanceTimersByTimeAsync(DISCOVERY_FRESH_MS);
    void before('session.list', false, Date.now());
    expect(wakes).toBe(2);
  });

  // C4 M3 (T29): `applied` comes at the scan's answer, before the registry's holders are folded; a read the wake answers
  // at its pass sees a session a terminal holds as held, so the pass is both, in either order.
  it('hears the pass only once the discoveries are applied and the holders folded, in either order', async () => {
    let answered = 0;
    void before('session.list', false, Date.now()).then(() => void (answered += 1));
    await vi.advanceTimersByTimeAsync(100);
    applied();
    await vi.advanceTimersByTimeAsync(0);
    expect([answered, parks], 'applied, the holders not yet folded').toEqual([0, 0]);
    folded();
    await vi.advanceTimersByTimeAsync(0);
    expect([answered, parks, listeners.size, folds.size]).toEqual([1, 1, 0, 0]);

    parked = true;
    await vi.advanceTimersByTimeAsync(DISCOVERY_FRESH_MS);
    void before('session.list', false, Date.now()).then(() => void (answered += 1));
    expect(wakes).toBe(2);
    folded();
    await vi.advanceTimersByTimeAsync(0);
    expect(answered, 'folded, the discoveries still draining').toBe(1);
    applied();
    await vi.advanceTimersByTimeAsync(0);
    expect([answered, parks]).toEqual([2, 2]);
  });

  // Fix round 1: a fold of the host before a transition, with a scan of the host after it, is no pass: the new registry
  // is not read yet
  it('hears the pass only when both signals come in one generation of the index', async () => {
    let answered = 0;
    void before('session.list', false, Date.now()).then(() => void (answered += 1));
    folded(); // the host before its transition
    generation += 1;
    applied();
    await vi.advanceTimersByTimeAsync(0);
    expect([answered, parks], 'an old fold and a new scan').toEqual([0, 0]);
    folded();
    await vi.advanceTimersByTimeAsync(0);
    expect([answered, parks]).toEqual([1, 1]);
  });

  it('a failed registry read ends the wait, but no pass is heard: the host is asked to park, and the next read wakes it again', async () => {
    let answered = 0;
    void before('session.list', false, Date.now()).then(() => void (answered += 1));
    applied();
    folded(false);
    await vi.advanceTimersByTimeAsync(0);
    expect([answered, parks, listeners.size, folds.size]).toEqual([1, 1, 0, 0]);
    expect(lines.at(-1)).toContain('the registry could not be read');
    parked = true;
    void before('session.list', false, Date.now()); // within DISCOVERY_FRESH_MS of it
    expect(wakes, 'a failed pass is not a fresh one').toBe(2);
  });

  it('the app, and reads that need no discovery, never wait', async () => {
    await before('session.list', true, Date.now());
    await before('session.rename', false, Date.now());
    expect(wakes).toBe(0);
  });

  it('a failed discovery: the reads answer at their bound, and the give-up asks the park so a later read wakes again', async () => {
    const read = before('session.list', false, Date.now());
    await vi.advanceTimersByTimeAsync(DISCOVERY_WAKE_BOUND_MS);
    await read;
    expect(lines.at(-1)).toContain('answers what the index holds');
    expect(parks, 'still waiting for its pass').toBe(0);
    const joined = before('session.list', false, Date.now()); // joins the wake still out
    await vi.advanceTimersByTimeAsync(DISCOVERY_WAKE_GIVE_UP_MS);
    await joined;
    expect(parks, 'the host the failed wake left up is asked to park').toBe(1);
    expect(listeners.size).toBe(0);
    await before('session.list', false, Date.now());
    expect(wakes, 'not parked yet: nothing to wake, and no pass is waited for').toBe(1);
    parked = true;
    void before('session.list', false, Date.now());
    expect(wakes, 'parked again: the next read wakes it').toBe(2);
  });

  // The panel's sweep#4 (amending D54): a read answers with what the index holds before its caller's link deadline,
  // counted from the request's arrival with the spine's load included; the wake goes on for the next read.
  it('a read answers within the bound of its arrival, the spine’s load counted, and the wake goes on for the next read', async () => {
    const arrived = Date.now() - 5_000; // the spine's load took 5 s of it
    let settled = false;
    void before('session.list', false, arrived).then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(DISCOVERY_WAKE_BOUND_MS - 5_000 - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled, 'answered at its arrival plus the bound').toBe(true);
    expect([wakes, parks, listeners.size], 'the wake still out, waiting for its pass').toEqual([1, 0, 1]);
    pass();
    expect(parks).toBe(1);
    parked = true;
    await before('session.list', false, Date.now());
    expect(wakes, 'the pass the slow read missed makes the next read fresh').toBe(1);
  });

  it('the bound leaves the margin under every caller deadline that reaches these reads', () => {
    // another profile's link (socket-link), the CLI (machine-client), and a remote machine's call through the endpoint
    const tightest = Math.min(LINK_TIMING.requestTimeoutMs, CLI_REQUEST_TIMEOUT_MS, REMOTE_TIMING.CALL_TIMEOUT_MS);
    expect(DISCOVERY_ANSWER_MARGIN_MS).toBeGreaterThanOrEqual(1_500);
    expect(DISCOVERY_WAKE_BOUND_MS + DISCOVERY_ANSWER_MARGIN_MS).toBeLessThanOrEqual(tightest);
  });
});

// RW10 G3: another machine's window asks it again and again; it is made from what the services hold
it('is no part of what a session says of itself', () => {
  expect(DISCOVERY_READS.has('session.summaries')).toBe(false);
});
