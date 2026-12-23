// A part's presses as the copy keeps them (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7a; the
// hosted store's H7, Z7's table "What Z7 asks of Fleet Web's store layer"): every press of the member's the index shows
// for a kind, an open one another page made read once with its lines, each press this page sent from the moment its
// sending settled, one of unknown arrival never drawn as not sent, and nothing of any of it kept past the session. The
// hub here is a stand-in; the real one's answers are test/hosts.test.ts's.
import { describe, expect, it } from 'vitest';
import type { PressFate, StoreIndex, StorePressSummary, StorePressView } from 'org-protocol';
import type { FeedSocket, StoreClient } from './client';
import { LiveCopy } from './copy';

const M = 'm-0123456789abcdef';
const AT = '2026-12-05T10:00:00.000Z';
const line = (key: string) => ({ v: 1, key, act: 'done', task: 't1' });

/** A hub whose index the test sets, and which answers a press read by its key from `views`. */
function stand() {
  const state = { presses: [] as StorePressSummary[], views: new Map<string, StorePressView>(), asked: [] as string[], linesAsked: [] as string[], failLines: new Set<string>(), holdLines: Promise.resolve() as Promise<unknown> };
  const index = (): StoreIndex => ({ v: 1, machine: M, heard: AT, silent: false, kinds: [], presses: state.presses });
  const quiet: FeedSocket = { send: () => {}, close: () => {}, listen: () => {} };
  const client = {
    machines: async () => ({ v: 1, machines: [{ ref: M, name: 'studio', store: true }] }),
    index: async () => index(),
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
  return { state, copy };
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

  it('keep a press that names no record, of the index’s and of this page’s, by its machine and key (a channel’s act, Fleet View FV4’s G1)', async () => {
    const { state, copy } = stand();
    state.presses = [{ ...summary('press-0021', 'waiting', 'channel'), record: null }];
    state.views.set('press-0021', { ...view({ key: 'press-0021', state: 'waiting' }, [line('line-0021')]), kind: 'channel', record: null });
    copy.start();
    await copy.refresh();
    copy.noteSent(M, { key: 'press-0022', kind: 'channel', record: null, lines: [line('line-0022')], arrival: 'unknown' });
    expect(copy.presses(M, 'channel')).toEqual([
      { key: 'press-0021', record: null, recorded: AT, lines: [line('line-0021')], standing: { state: 'waiting' } },
      { key: 'press-0022', record: null, recorded: null, lines: [line('line-0022')], standing: { state: 'unknown' } },
    ]);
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

  it('take the index’s word that a press arrived where it showed before its sending settled as unknown', async () => {
    const { state, copy } = stand();
    copy.start();
    state.presses = [summary('press-0012', 'waiting')];
    state.failLines.add('press-0012');
    await copy.refresh();
    copy.noteSent(M, { key: 'press-0012', kind: 'task', record: 't1', lines: [line('line-0012')], arrival: 'unknown' });
    state.presses = [];
    await copy.refresh();
    expect(copy.presses(M, 'task')).toEqual([]);
    copy.stop();
  });
});
