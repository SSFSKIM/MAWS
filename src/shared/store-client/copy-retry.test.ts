// A failed read is made again without a hint (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 2):
// after two seconds, then doubling to a minute, for that machine alone, until it succeeds or the session ends. The
// re-read every two minutes is set far away here, so nothing but the retry reads.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PressFate, StoreFeedFrame, StoreIndex, StorePressSummary, StorePressView, StoreRead } from 'org-protocol';
import { AccessEnded, StoreRefused, StoreUnreachable, type FeedSocket, type StoreClient } from './client';
import { LiveCopy, READ_RETRY_MAX_MS, READ_RETRY_MS } from './copy';

const A = 'm-000000000000000a';
const B = 'm-000000000000000b';
const AT = '2026-12-05T10:00:00.000Z';
const down = () => new StoreUnreachable('the site did not answer');
const read = (id: string): StoreRead => ({ envelope: { v: 1, kind: 'task', id, whose: { of: 'machine' }, lapses: null, bytes: [] }, body: {}, digest: id.padEnd(64, '0') });

/** A hub of two machines, whose reads fail as `fail` says and are written down as they are asked. */
function stand() {
  const none = () => null;
  const state = { hold: none as (what: string) => Promise<unknown> | null, asked: [] as string[], fail: none as (what: string) => Error | null, refs: [A, B], tasks: ['t1'], presses: [] as StorePressSummary[], fate: { key: 'press-0001', state: 'handed' } as PressFate };
  let hear: ((text: string) => void) | null = null;
  const ask = async <T,>(what: string, answer: T): Promise<T> => {
    state.asked.push(what);
    const failure = state.fail(what);
    await state.hold(what);
    if (failure !== null) throw failure;
    return answer;
  };
  const view = (): StorePressView => ({ fate: state.fate, kind: 'task', record: 't1', recorded: AT });
  const index = (ref: string): StoreIndex => ({
    v: 1,
    machine: ref,
    heard: AT,
    silent: false,
    kinds: [{ kind: 'task', form: 'whole', records: state.tasks.map((id) => ({ id, digest: read(id).digest })), listed: AT, status: { on: true, readOnly: false, set: 9 }, private: 0 }],
    presses: state.presses,
  });
  const client = {
    machines: () => ask('machines', { v: 1, machines: state.refs.map((ref) => ({ ref, name: ref, store: true })) }),
    index: (ref: string) => ask(`index ${ref}`, index(ref)),
    records: (ref: string, _kind: string, ids: string[]) => ask(`records ${ref}`, { v: 1, records: ids.map(read), rest: [] }),
    fate: (ref: string) => ask(`fate ${ref}`, view()),
    pressLines: (ref: string) => ask(`lines ${ref}`, view()),
    feed: async (): Promise<FeedSocket> => ({ send: () => {}, close: () => {}, listen: (on) => void (hear = on.message) }),
  } as unknown as StoreClient;
  const copy = new LiveCopy(client, { reReadMs: 3_600_000, log: () => {} });
  const times = (what: string) => state.asked.filter((asked) => asked === what).length;
  return { state, copy, times, hint: (frame: StoreFeedFrame) => hear!(JSON.stringify(frame)) };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('a read that failed', () => {
  it('of a machine’s index is made again after two seconds, then doubling to a minute, until it succeeds, and the other machine is left alone', async () => {
    const { state, copy, times } = stand();
    state.fail = (what) => (what === `index ${A}` ? down() : null);
    copy.start();
    await pass(0);
    expect(times(`index ${A}`)).toBe(1);
    let wait = READ_RETRY_MS;
    for (let n = 2; n <= 8; n++) {
      await pass(wait - 1);
      expect(times(`index ${A}`)).toBe(n - 1);
      await pass(1);
      expect(times(`index ${A}`)).toBe(n);
      wait = Math.min(wait * 2, READ_RETRY_MAX_MS);
    }
    expect(wait).toBe(READ_RETRY_MAX_MS);
    state.fail = () => null;
    await pass(READ_RETRY_MAX_MS);
    expect(copy.records(A, 'task').map((r) => r.envelope.id)).toEqual(['t1']);
    const settled = state.asked.length;
    await pass(10 * READ_RETRY_MAX_MS);
    expect(state.asked).toHaveLength(settled);
    expect(times('machines')).toBe(1);
    expect(times(`index ${B}`)).toBe(1);
    // Begun again from two seconds at the next failure.
    state.fail = (what) => (what === `index ${A}` ? down() : null);
    await copy.readMachine(A);
    const before = times(`index ${A}`);
    await pass(READ_RETRY_MS);
    expect(times(`index ${A}`)).toBe(before + 1);
    copy.stop();
  });

  it('of the records an index names is made again, and nothing already held is read twice', async () => {
    const { state, copy, times } = stand();
    let failures = 1;
    state.fail = (what) => (what === `records ${A}` && failures-- > 0 ? down() : null);
    copy.start();
    await pass(0);
    expect(copy.records(A, 'task')).toEqual([]);
    await pass(READ_RETRY_MS);
    expect(copy.records(A, 'task').map((r) => r.envelope.id)).toEqual(['t1']);
    expect(times(`records ${A}`)).toBe(2);
    expect(times(`records ${B}`)).toBe(1);
    copy.stop();
  });

  it('of the machines is made again', async () => {
    const { state, copy, times } = stand();
    let failures = 2;
    state.fail = (what) => (what === 'machines' && failures-- > 0 ? down() : null);
    copy.start();
    await pass(0);
    expect(copy.rostered()).toBe(false);
    await pass(READ_RETRY_MS);
    await pass(2 * READ_RETRY_MS);
    expect(times('machines')).toBe(3);
    expect(copy.records(B, 'task')).toHaveLength(1);
    await pass(READ_RETRY_MAX_MS);
    expect(times('machines')).toBe(3);
    copy.stop();
  });

  it('of a press’s fate a hint named is made good by its machine’s index', async () => {
    const { state, copy, hint } = stand();
    state.presses = [{ key: 'press-0001', kind: 'task', record: 't1', recorded: AT, state: 'handed', parts: 0 }];
    copy.start();
    await pass(0);
    expect(copy.fate(A, 'press-0001')?.state).toBe('handed');
    const answered: PressFate = { key: 'press-0001', state: 'answered', at: AT, end: 'cancelled' };
    state.fate = answered;
    state.presses = [{ ...state.presses[0]!, state: 'answered', parts: 1 }];
    let failures = 1;
    state.fail = (what) => (what === `fate ${A}` && failures-- > 0 ? down() : null);
    hint({ t: 'press', machine: A, key: 'press-0001' });
    await pass(0);
    expect(copy.fate(A, 'press-0001')?.state).toBe('handed');
    await pass(READ_RETRY_MS);
    expect(copy.fate(A, 'press-0001')).toEqual(answered);
    copy.stop();
  });

  it('of an answered press only the index named is made again, and with a record that will not read beside it the press is still read', async () => {
    const { state, copy, times } = stand();
    state.presses = [{ key: 'press-0001', kind: 'task', record: 't1', recorded: AT, state: 'answered', parts: 1 }];
    state.fate = { key: 'press-0001', state: 'answered', at: AT, end: 'cancelled' } as PressFate;
    state.fail = (what) => (what === `fate ${A}` ? down() : null);
    copy.start();
    await pass(0);
    expect(times(`fate ${A}`)).toBe(1);
    expect(copy.fate(A, 'press-0001')).not.toMatchObject({ end: 'cancelled' });
    state.fail = () => null;
    await pass(READ_RETRY_MS);
    expect(times(`fate ${A}`)).toBe(2);
    expect(copy.fate(A, 'press-0001')).toEqual(state.fate);
    state.tasks = ['t1', 't2'];
    state.presses = [...state.presses, { ...state.presses[0]!, key: 'press-0002' }];
    state.fail = (what) => (what === `records ${A}` ? down() : null);
    await copy.readMachine(A);
    expect(times(`fate ${A}`)).toBe(3);
    const reads = times(`records ${A}`);
    await pass(READ_RETRY_MS);
    expect(times(`records ${A}`)).toBe(reads + 1);
    copy.stop();
  });

  it('of an open press’s lines is made again', async () => {
    const { state, copy, times } = stand();
    state.refs = [A];
    state.presses = [{ key: 'press-0001', kind: 'task', record: 't1', recorded: AT, state: 'handed', parts: 0 }];
    let failures = 1;
    state.fail = (what) => (what === `lines ${A}` && failures-- > 0 ? down() : null);
    copy.start();
    await pass(0);
    await pass(READ_RETRY_MS);
    expect(times(`lines ${A}`)).toBe(2);
    await pass(READ_RETRY_MAX_MS);
    expect(times(`lines ${A}`)).toBe(2);
    copy.stop();
  });

  it('is not made again once a read between succeeded, once its machine left the org, or once the session ended', async () => {
    const { state, copy, times } = stand();
    const failing = (what: string) => (what.startsWith('index') ? down() : null);
    state.fail = failing;
    copy.start();
    await pass(0);
    state.fail = (what) => (what === `index ${B}` ? down() : null);
    await copy.readMachine(A); // a hint's
    expect(times(`index ${A}`)).toBe(2);
    state.refs = [A];
    await copy.refresh();
    const [a, b] = [times(`index ${A}`), times(`index ${B}`)];
    await pass(READ_RETRY_MAX_MS);
    expect([times(`index ${A}`), times(`index ${B}`)]).toEqual([a, b]);
    state.fail = failing;
    await copy.readMachine(A);
    copy.stop();
    const stopped = state.asked.length;
    await pass(READ_RETRY_MAX_MS);
    expect(state.asked).toHaveLength(stopped);
  });

  it('of a fate stands when a read of the machine that began before it succeeds, whose index knew less', async () => {
    const { state, copy, times, hint } = stand();
    state.refs = [A];
    state.presses = [{ key: 'press-0001', kind: 'task', record: 't1', recorded: AT, state: 'handed', parts: 0 }];
    copy.start();
    await pass(0);
    // A read under way: its index says `handed`, and its records are still coming when the answer is hinted.
    state.tasks = ['t1', 't2'];
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    state.hold = (what) => (what === `records ${A}` ? held : null);
    const reading = copy.readMachine(A);
    await pass(0);
    const answered: PressFate = { key: 'press-0001', state: 'answered', at: AT, end: 'cancelled' };
    state.fate = answered;
    state.presses = [{ ...state.presses[0]!, state: 'answered', parts: 1 }];
    state.fail = (what) => (what === `fate ${A}` ? down() : null);
    hint({ t: 'press', machine: A, key: 'press-0001' });
    await pass(0);
    state.fail = () => null;
    release();
    await reading;
    expect(copy.fate(A, 'press-0001')?.state).toBe('handed');
    const before = times(`index ${A}`);
    await pass(READ_RETRY_MS);
    expect(copy.fate(A, 'press-0001')).toEqual(answered);
    await pass(READ_RETRY_MAX_MS);
    expect(times(`index ${A}`)).toBe(before + 1);
    copy.stop();
  });

  it('that comes back after its machine left the org is not made again', async () => {
    const { state, copy, times } = stand();
    copy.start();
    await pass(0);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    state.hold = (what) => (what === `index ${B}` ? held : null);
    state.fail = (what) => (what === `index ${B}` ? down() : null);
    const reading = copy.readMachine(B);
    state.refs = [A];
    await copy.refresh();
    release();
    await reading;
    const before = times(`index ${B}`);
    await pass(READ_RETRY_MAX_MS);
    expect(times(`index ${B}`)).toBe(before);
    copy.stop();
  });

  it('queued behind a read still out goes with the session: nothing is asked for it after a stop, nor beside a new start’s own read', async () => {
    const { state, copy, times } = stand();
    state.refs = [A];
    copy.start();
    await pass(0);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    state.hold = (what) => (what === `index ${A}` ? held : null);
    const reading = copy.readMachine(A);
    void copy.readMachine(A); // to be made once more after it
    copy.stop();
    state.hold = () => null;
    copy.start();
    await pass(0);
    const before = times(`index ${A}`);
    release();
    await reading;
    await pass(0);
    expect(times(`index ${A}`)).toBe(before);
    copy.stop();
  });

  it('that says the session is lost is not made again: whoever shows the store was told, and stops the copy', async () => {
    const { state, copy, times } = stand();
    state.fail = (what) => (what === `index ${A}` ? new StoreRefused(401, 'no-session', 'ended') : what === `index ${B}` ? new AccessEnded('ended') : null);
    copy.start();
    await pass(READ_RETRY_MAX_MS);
    expect([times(`index ${A}`), times(`index ${B}`)]).toEqual([1, 1]);
    copy.stop();
  });
});
