// A window's keeping of what main tells it (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 2, "Main to
// window"): the whole once, then changes by number, the whole again where one was missed, and objects that stay the ones
// they were where nothing of them moved.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreRead } from 'org-protocol';
import { WHOLE_RETRY_MS, WindowCopy, type StoreChange, type StoreHeld, type StoreUntold, type WindowMachine } from './window';

const A = 'm-000000000000000a';
const B = 'm-000000000000000b';

const read = (id: string, digest = '1'): StoreRead => ({ envelope: { v: 1, kind: 'task', id, whose: { of: 'machine' }, lapses: null, bytes: [] }, body: {}, digest: digest.repeat(64) });
const mac = (ref: string, fields: Record<string, unknown> = {}): WindowMachine =>
  ({ ref, name: ref.slice(-1), store: true, heard: null, silent: false, indexed: true, kinds: [{ kind: 'task', listed: null, status: { on: true, readOnly: false, set: 11 }, loading: false, presses: [], ...fields }] }) as unknown as WindowMachine;
const whole = (n: number, records: StoreRead[] = [read('t1'), read('t2')], machines = [mac(A)]): StoreHeld => ({ n, connection: { state: 'up' }, machines, records: machines.map((m) => ({ machine: m.ref, kind: 'task', records })), untold: [] });

/** A window over a main whose reads are answered as the test settles them. */
function stand() {
  const reads: Array<{ resolve(held: StoreHeld): void; reject(error: Error): void }> = [];
  let hear: ((change: StoreChange) => void) | null = null;
  const copy = new WindowCopy({
    read: () => new Promise((resolve, reject) => void reads.push({ resolve, reject })),
    onChange: (listener) => ((hear = listener), () => void (hear = null)),
    log: () => {},
  });
  let told = 0;
  copy.subscribe(() => void told++);
  /** Main's answer, as it crosses: structured clones, never the objects a window holds. */
  const answer = async (held: StoreHeld) => {
    reads.shift()!.resolve(structuredClone(held));
    await vi.advanceTimersByTimeAsync(0);
  };
  return { copy, reads, answer, hear: (change: StoreChange) => hear?.(structuredClone(change)), told: () => told, listening: () => hear !== null };
}
const ids = (copy: WindowCopy, machine = A) => copy.records(machine, 'task').map((r) => r.envelope.id);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('a window’s copy', () => {
  it('is the whole once, then each change by its number, one heard twice taken once', async () => {
    const { copy, answer, hear, told, reads } = stand();
    copy.start();
    expect(copy.connection()).toEqual({ state: 'connecting' });
    await answer(whole(4));
    expect([ids(copy), copy.connection()]).toEqual([['t1', 't2'], { state: 'up' }]);
    hear({ n: 5, records: [{ machine: A, kind: 'task', put: [read('t2', '2'), read('t3')], drop: ['t1'] }] });
    expect(copy.records(A, 'task')).toEqual([read('t2', '2'), read('t3')]);
    const untold: StoreUntold[] = [{ press: 'press-0001', machine: A, name: 'a', kind: 'task', record: 't2', title: 'T', lines: [], at: '', fate: null }];
    hear({ n: 6, connection: { state: 'down', cause: 'clock', since: null }, untold });
    expect([copy.connection(), copy.untold()]).toEqual([{ state: 'down', cause: 'clock', since: null }, untold]);
    const before = told();
    hear({ n: 6, untold: [] });
    expect([copy.untold(), told(), reads.length]).toEqual([untold, before, 0]);
  });

  it('lays what it heard while the whole was read over it, and nothing the whole already held', async () => {
    const { copy, answer, hear } = stand();
    copy.start();
    hear({ n: 4, records: [{ machine: A, kind: 'task', put: [read('t9')], drop: [] }] });
    hear({ n: 5, records: [{ machine: A, kind: 'task', put: [read('t3')], drop: [] }] });
    await answer(whole(4));
    expect(ids(copy)).toEqual(['t1', 't2', 't3']);
  });

  it('asks for the whole again where it missed a number, also one missed while it asked', async () => {
    const { copy, answer, hear, reads } = stand();
    copy.start();
    await answer(whole(1));
    hear({ n: 3, records: [{ machine: A, kind: 'task', put: [read('t4')], drop: [] }] });
    expect([ids(copy), reads.length]).toEqual([['t1', 't2'], 1]);
    hear({ n: 6, records: [{ machine: A, kind: 'task', put: [read('t6')], drop: [] }] });
    await answer(whole(3, [read('t1'), read('t4')])); // 4 and 5 are missing still
    expect(reads).toHaveLength(1);
    await answer(whole(5, [read('t1'), read('t5')]));
    expect([ids(copy), reads.length]).toEqual([['t1', 't5', 't6'], 0]);
  });

  it('asks again a second after a whole that could not be read, with what it heard meanwhile', async () => {
    const { copy, answer, hear, reads } = stand();
    copy.start();
    reads.shift()!.reject(new Error('main is restarting'));
    await vi.advanceTimersByTimeAsync(0);
    hear({ n: 2, records: [{ machine: A, kind: 'task', put: [read('t3')], drop: [] }] });
    expect(reads).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(WHOLE_RETRY_MS);
    await answer(whole(1));
    expect(ids(copy)).toEqual(['t1', 't2', 't3']);
  });

  it('keeps every object of which nothing moved, over a change and over a whole read again', async () => {
    const { copy, answer, hear } = stand();
    copy.start();
    const machines = [mac(A), mac(B)];
    await answer(whole(1, undefined, machines));
    const [records, others, presses, all] = [copy.records(A, 'task'), copy.records(B, 'task'), copy.presses(A, 'task'), copy.machines()];
    hear({ n: 2, records: [{ machine: B, kind: 'task', put: [read('t2', '2')], drop: [] }] });
    expect(copy.records(A, 'task')).toBe(records);
    expect(copy.records(B, 'task')).not.toBe(others);
    expect(copy.records(B, 'task')[0]).toBe(others[0]);
    hear({ n: 3, machines: [mac(A), mac(B, { loading: true })] });
    expect(copy.machines()).not.toBe(all);
    expect([copy.machines()[0], copy.presses(A, 'task')]).toEqual([all[0], presses]);
    expect(copy.machines()[0]).toBe(all[0]);
    expect(copy.presses(A, 'task')).toBe(presses);
    const now = [copy.machines(), copy.records(B, 'task')];
    hear({ n: 9 });
    await answer({ ...whole(9, undefined, [mac(A), mac(B, { loading: true })]), records: [{ machine: A, kind: 'task', records: [read('t1'), read('t2')] }, { machine: B, kind: 'task', records: [read('t1'), read('t2', '2')] }] });
    expect(copy.machines()).toBe(now[0]);
    expect(copy.records(A, 'task')).toBe(records);
    expect(copy.records(B, 'task')).toBe(now[1]);
  });

  it('drops a machine’s records with the machine, and at a sign-out everything', async () => {
    const { copy, answer, hear } = stand();
    copy.start();
    await answer(whole(1, undefined, [mac(A), mac(B)]));
    hear({ n: 2, machines: [mac(B)] });
    expect([ids(copy, A), ids(copy, B)]).toEqual([[], ['t1', 't2']]);
    hear({ n: 3, connection: { state: 'off' }, machines: [] });
    expect([copy.machines(), ids(copy, B), copy.connection()]).toEqual([[], [], { state: 'off' }]);
  });

  it('begun again takes no whole asked for before it stopped', async () => {
    const { copy, answer, reads } = stand();
    copy.start();
    copy.stop();
    copy.start();
    expect(reads).toHaveLength(2);
    await answer(whole(1)); // of the session that has ended since
    expect([copy.machines(), copy.connection()]).toEqual([[], { state: 'connecting' }]);
    await answer({ n: 2, connection: { state: 'off' }, machines: [], records: [], untold: [] });
    expect([copy.machines(), copy.connection()]).toEqual([[], { state: 'off' }]);
  });

  it('begun again after a stop shows nothing of before until main has answered', async () => {
    const { copy, answer, reads } = stand();
    copy.start();
    await answer(whole(7));
    copy.stop();
    copy.start();
    expect([copy.machines(), ids(copy), copy.presses(A, 'task'), copy.connection(), copy.untold()]).toEqual([[], [], [], { state: 'connecting' }, []]);
    reads.shift()!.reject(new Error('main is restarting'));
    await vi.advanceTimersByTimeAsync(WHOLE_RETRY_MS);
    await answer(whole(1)); // main began again, its numbers too
    expect(ids(copy)).toEqual(['t1', 't2']);
  });

  it('stopped hears nothing and asks for nothing', async () => {
    const { copy, reads, listening } = stand();
    copy.start();
    copy.stop();
    expect(listening()).toBe(false);
    reads.shift()!.reject(new Error('gone'));
    await vi.advanceTimersByTimeAsync(2 * WHOLE_RETRY_MS);
    expect(reads).toHaveLength(0);
  });
});
