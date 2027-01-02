// A part's presses as the copy keeps them (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7a; the
// hosted store's H7, Z7's table "What Z7 asks of Fleet Web's store layer"): every press of the member's the index shows
// for a kind, an open one another page made read once with its lines, each press this page sent from the moment its
// sending settled, one of unknown arrival never drawn as not sent, and nothing of any of it kept past the session. The
// hub here is a stand-in; the real one's answers are test/hosts.test.ts's.
import { describe, expect, it } from 'vitest';
import type { PressFate, StoreIndex, StorePressSummary, StorePressView, StoreRead } from 'org-protocol';
import { StoreRefused, type FeedSocket, type StoreClient } from './client';
import { LiveCopy } from './copy';

const M = 'm-0123456789abcdef';
const AT = '2026-12-05T10:00:00.000Z';
const line = (key: string) => ({ v: 1, key, act: 'done', task: 't1' });

/** A hub whose index the test sets, and which answers a press read by its key from `views`. */
function stand() {
  const state = { kinds: [] as StoreIndex['kinds'], presses: [] as StorePressSummary[], views: new Map<string, StorePressView>(), asked: [] as string[], linesAsked: [] as string[], failLines: new Set<string>(), holdIndex: Promise.resolve() as Promise<unknown>, holdLines: Promise.resolve() as Promise<unknown> };
  const index = (): StoreIndex => ({ v: 1, machine: M, heard: AT, silent: false, kinds: state.kinds, presses: state.presses });
  let hear: ((text: string) => void) | null = null;
  const quiet: FeedSocket = { send: () => {}, close: () => {}, listen: (on) => void (hear = on.message) };
  const client = {
    machines: async () => ({ v: 1, machines: [{ ref: M, name: 'studio', store: true }] }),
    index: async () => {
      const answer = index();
      await state.holdIndex;
      return answer;
    },
    fate: async (_ref: string, key: string) => (state.asked.push(key), state.views.get(key)!),
    pressLines: async (_ref: string, key: string) => {
      state.linesAsked.push(key);
      if (state.failLines.has(key)) throw new Error('the read failed');
      const answer = state.views.get(key)!;
      await state.holdLines;
      return answer;
    },
    feed: async () => quiet,
  } as unknown as StoreClient;
  const copy = new LiveCopy(client, { reReadMs: 3_600_000, log: () => {} });
  return { state, copy, told: (key: string) => hear!(JSON.stringify({ t: 'press', machine: M, key })) };
}

const summary = (key: string, state: StorePressSummary['state'], kind = 'task', parts = 0): StorePressSummary => ({ key, kind, record: 't1', recorded: AT, state, parts });
const view = (fate: PressFate, lines?: ReturnType<typeof line>[]): StorePressView => ({ fate, kind: 'task', record: 't1', recorded: AT, ...(lines ? { lines } : {}) });

describe('a part’s presses', () => {
  it('are the index’s of the kind, an open one read once by its key with its lines, which stay once the hub erased them at its answer', async () => {
    const { state, copy } = stand();
    state.presses = [summary('press-0001', 'waiting'), summary('press-0002', 'waiting', 'question')];
    state.views.set('press-0001', view({ key: 'press-0001', state: 'waiting' }, [line('line-0001')]));
    state.views.set('press-0002', { ...view({ key: 'press-0002', state: 'waiting' }), kind: 'question' });
    copy.start();
    await copy.refresh();
    expect(copy.presses(M, 'task')).toEqual([{ key: 'press-0001', record: 't1', recorded: AT, lines: [line('line-0001')], standing: { state: 'waiting' } }]);
    await copy.refresh();
    expect(state.linesAsked).toEqual(['press-0001', 'press-0002']);
    // Answered: read by its key, the lines kept from when it waited.
    const answered: PressFate = { key: 'press-0001', state: 'answered', at: AT, receipt: { applied: true }, verdicts: {} };
    state.presses = [summary('press-0001', 'answered', 'task', 1)];
    state.views.set('press-0001', view(answered));
    await copy.refresh();
    expect(copy.presses(M, 'task')).toEqual([{ key: 'press-0001', record: 't1', recorded: AT, lines: [line('line-0001')], standing: answered }]);
    copy.stop();
  });

  it('hold one another page makes meanwhile, with its lines, from the moment the feed tells of it', async () => {
    const { state, copy, told } = stand();
    copy.start();
    await copy.refresh();
    state.views.set('press-0013', view({ key: 'press-0013', state: 'waiting' }, [line('line-0013')]));
    told('press-0013');
    await expect.poll(() => copy.presses(M, 'task')).toMatchObject([{ key: 'press-0013', lines: [line('line-0013')], standing: { state: 'waiting' } }]);
    copy.stop();
  });

  it('are read, and each answer told, whatever press of another kind is still being read', async () => {
    const { state, copy } = stand();
    let release!: () => void;
    state.holdLines = new Promise<void>((resolve) => (release = resolve));
    const answered: PressFate = { key: 'press-0014', state: 'answered', at: AT, receipt: { applied: true }, verdicts: {} };
    state.presses = [summary('press-0014', 'answered', 'task', 1), summary('press-0015', 'waiting', 'question')];
    state.views.set('press-0014', view(answered));
    state.views.set('press-0015', { ...view({ key: 'press-0015', state: 'waiting' }), kind: 'question' });
    const told: unknown[] = [];
    copy.subscribe(() => told.push(copy.presses(M, 'task')[0]?.standing));
    copy.start();
    await expect.poll(() => told.at(-1)).toEqual(answered);
    expect([copy.pressed(M, 'task'), copy.pressed(M, 'question')]).toEqual([true, false]);
    release();
    await expect.poll(() => copy.pressed(M, 'question')).toBe(true);
    copy.stop();
  });

  it('hold back nothing else while they are read: the machine’s index is read again at once, and each press once', async () => {
    const { state, copy } = stand();
    let release!: () => void;
    state.holdLines = new Promise<void>((resolve) => (release = resolve));
    state.presses = Array.from({ length: 20 }, (_, n) => summary(`press-10${n + 10}`, 'waiting'));
    for (const { key } of state.presses) state.views.set(key, view({ key, state: 'waiting' }, [line(key)]));
    copy.start();
    await expect.poll(() => state.linesAsked.length).toBe(8);
    state.kinds = [{ kind: 'question', form: 'whole', records: [], listed: AT, status: { on: true, readOnly: false, set: 4 }, private: 0 }];
    const again = copy.readMachine(M);
    await expect.poll(() => copy.read(M, 'question')).toBe(true); // what the index names now, with the presses still out
    release();
    await again;
    expect(copy.presses(M, 'task').every((press) => press.lines !== null)).toBe(true);
    expect(state.linesAsked.toSorted()).toEqual(state.presses.map(({ key }) => key));
    copy.stop();
  });

  it('let nothing still being read land once the machine is no longer the member’s', async () => {
    const { state, copy } = stand();
    let release!: () => void;
    state.holdLines = new Promise<void>((resolve) => (release = resolve));
    state.presses = [summary('press-0016', 'waiting')];
    state.views.set('press-0016', view({ key: 'press-0016', state: 'waiting' }, [line('line-0016')]));
    copy.start();
    await expect.poll(() => state.linesAsked).toEqual(['press-0016']);
    state.holdIndex = Promise.reject(new StoreRefused(404, 'not-found', undefined));
    const first = copy.refresh();
    await expect.poll(() => copy.machines()[0]!.indexed).toBe(false);
    release();
    await first;
    expect(copy.presses(M, 'task')).toEqual([]);
    copy.stop();
  });

  it('hold one this page sent from the moment its sending settled, before the index names it, and the same list until something changed', async () => {
    const { state, copy } = stand();
    copy.start();
    await copy.refresh();
    copy.noteFate(M, view({ key: 'press-0003', state: 'waiting' }));
    copy.noteSent(M, { key: 'press-0003', kind: 'task', record: 't1', lines: [line('line-0003')], arrival: 'recorded' });
    const first = copy.presses(M, 'task');
    expect(first).toEqual([{ key: 'press-0003', record: 't1', recorded: AT, lines: [line('line-0003')], standing: { state: 'waiting' } }]);
    expect(copy.presses(M, 'task')).toBe(first);
    state.presses = [summary('press-0003', 'handed')];
    await copy.refresh();
    expect(copy.presses(M, 'task')).toEqual([{ key: 'press-0003', record: 't1', recorded: AT, lines: [line('line-0003')], standing: { state: 'handed' } }]);
    expect(state.linesAsked).toEqual([]); // its lines are this page's own
    copy.stop();
  });

  it('keep one sent while an index from before it was being read', async () => {
    const { state, copy } = stand();
    copy.start();
    await copy.refresh();
    let release!: () => void;
    state.holdIndex = new Promise<void>((resolve) => (release = resolve));
    const reading = copy.readMachine(M);
    copy.noteFate(M, view({ key: 'press-0012', state: 'waiting' }));
    release();
    await reading;
    expect(copy.presses(M, 'task')).toMatchObject([{ key: 'press-0012', standing: { state: 'waiting' } }]);
    copy.stop();
  });

  it('show one of unknown arrival as unknown, with no time, until the copy shows it arrived', async () => {
    const { state, copy } = stand();
    copy.start();
    await copy.refresh();
    copy.noteSent(M, { key: 'press-0004', kind: 'task', record: 't1', lines: [line('line-0004')], arrival: 'unknown' });
    expect(copy.presses(M, 'task')).toEqual([{ key: 'press-0004', record: 't1', recorded: null, lines: [line('line-0004')], standing: { state: 'unknown' } }]);
    state.presses = [summary('press-0004', 'waiting')];
    await copy.refresh();
    expect(copy.presses(M, 'task')).toMatchObject([{ key: 'press-0004', recorded: AT, standing: { state: 'waiting' } }]);
    copy.stop();
  });

  it('keep nothing past the session: after `stop` no press and no line is held, and an open press’s lines are asked again', async () => {
    const { state, copy } = stand();
    state.presses = [summary('press-0005', 'waiting')];
    state.views.set('press-0005', view({ key: 'press-0005', state: 'waiting' }, [line('line-0005')]));
    copy.start();
    expect(copy.rostered()).toBe(false); // no machine read yet: none is said to be missing
    await copy.refresh();
    expect(copy.rostered()).toBe(true);
    copy.noteSent(M, { key: 'press-0006', kind: 'task', record: 't1', lines: [line('line-0006')], arrival: 'unknown' });
    copy.stop();
    expect(copy.rostered()).toBe(false);
    expect(copy.presses(M, 'task')).toEqual([]);
    copy.noteSent(M, { key: 'press-0007', kind: 'task', record: 't1', lines: [line('line-0007')], arrival: 'unknown' });
    expect(copy.presses(M, 'task')).toEqual([]); // a stopped copy takes nothing
    state.presses = [];
    copy.start();
    await copy.refresh();
    expect(copy.presses(M, 'task')).toEqual([]);
    state.presses = [summary('press-0005', 'waiting')];
    await copy.refresh();
    expect(state.linesAsked).toEqual(['press-0005', 'press-0005']);
    copy.stop();
  });

  it('never take a fate back: a read with lines that left before a cancel was noted keeps its lines and leaves the press cancelled', async () => {
    const { state, copy } = stand();
    copy.start();
    await copy.refresh();
    state.presses = [summary('press-0008', 'waiting')];
    state.views.set('press-0008', view({ key: 'press-0008', state: 'waiting' }, [line('line-0008')]));
    let release!: () => void;
    state.holdLines = new Promise<void>((resolve) => (release = resolve));
    const reading = copy.refresh();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const cancelled: PressFate = { key: 'press-0008', state: 'answered', at: AT, end: 'cancelled' };
    copy.noteFate(M, view(cancelled));
    release();
    await reading;
    expect(copy.presses(M, 'task')).toMatchObject([{ key: 'press-0008', lines: [line('line-0008')], standing: cancelled }]);
    copy.stop();
  });

  it('never draw a press known to have arrived as unknown again, once the hub forgets it', async () => {
    const { state, copy } = stand();
    copy.start();
    await copy.refresh();
    copy.noteSent(M, { key: 'press-0009', kind: 'task', record: 't1', lines: [line('line-0009')], arrival: 'unknown' });
    state.presses = [summary('press-0009', 'waiting')];
    await copy.refresh();
    state.presses = [];
    await copy.refresh();
    expect(copy.presses(M, 'task')).toEqual([]);
    copy.stop();
  });

  it('read every other open press’s lines where one read fails, and ask that one again at the next read', async () => {
    const { state, copy } = stand();
    copy.start();
    await copy.refresh();
    state.presses = [summary('press-0010', 'waiting'), summary('press-0011', 'waiting')];
    state.views.set('press-0010', view({ key: 'press-0010', state: 'waiting' }, [line('line-0010')]));
    state.views.set('press-0011', view({ key: 'press-0011', state: 'waiting' }, [line('line-0011')]));
    state.failLines.add('press-0010');
    await copy.refresh();
    expect(copy.presses(M, 'task').map((p) => p.lines)).toEqual([null, [line('line-0011')]]);
    state.failLines.clear();
    await copy.refresh();
    expect(copy.presses(M, 'task').map((p) => p.lines)).toEqual([[line('line-0010')], [line('line-0011')]]);
    copy.stop();
  });
});

describe('a deferred record', () => {
  it('is not read until it is asked for, and is kept current from then on', async () => {
    const digests = new Map([['head', 'a'], ['text', 'a'], ['other text', 'a']]);
    const read: string[] = [];
    const client = {
      machines: async () => ({ v: 1, machines: [{ ref: M, name: 'studio', store: true }] }),
      index: async (): Promise<StoreIndex> => ({
        v: 1,
        machine: M,
        heard: AT,
        silent: false,
        kinds: [{ kind: 'inbox', form: 'whole', records: [...digests].map(([id, digest]) => ({ id, digest })), listed: AT, status: { on: true, readOnly: false, set: null }, private: 0 }],
        presses: [],
      }),
      records: async (_ref: string, kind: string, ids: string[]) => {
        read.push(...ids);
        const records = ids.map((id): StoreRead => ({ envelope: { v: 1, kind, id, whose: { of: 'machine' }, lapses: null, bytes: [] }, body: {}, digest: digests.get(id)! }));
        return { v: 1, records, rest: [] };
      },
      feed: async (): Promise<FeedSocket> => ({ send: () => {}, close: () => {}, listen: () => {} }),
    } as unknown as StoreClient;
    const copy = new LiveCopy(client, { reReadMs: 3_600_000, log: () => {}, deferred: (_kind, id) => id.endsWith('text') });
    copy.start();
    await copy.refresh();
    expect([copy.read(M, 'inbox'), read.splice(0)]).toEqual([true, ['head']]);
    copy.ask(M, 'inbox', ['text']);
    await expect.poll(() => copy.records(M, 'inbox').map((record) => record.envelope.id)).toEqual(['head', 'text']);
    copy.ask(M, 'inbox', ['text']);
    for (const id of digests.keys()) digests.set(id, 'b');
    read.length = 0;
    await copy.refresh();
    expect(read).toEqual(['head', 'text']);
    copy.stop();
  });
});
