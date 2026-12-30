// What a launch's pages do with what came of it while nobody could be told of it, against a host that answers any range
// (the whole reader is played over made-up launches in src/shared/host/light-launch.test.ts, which has no live events
// between two tellings).
import type { SessionEvent } from '@shared/graph/events';
import type { EventId } from '@shared/graph/ids';
import type { OpeningAnswer } from '@shared/ipc/schema/session';
import { expect, it, vi } from 'vitest';
import { isHead } from '../model/cut';
import { builder, tool } from '../model/test-events';
import { CONTENT_STEP } from '@shared/graph/light-event';
import { basisOf } from '@shared/graph/opening-basis';
import type { Opening, Seam } from '../../lane-b/open-launch';
import { launchPages, LaunchPages, type ReadContent, type ReadRecent } from './launch';
import { HistoryPager } from './older';

const at = (event: SessionEvent, seq: number): SessionEvent => ({ ...event, seq, id: `app:l:${seq}:0` as EventId });
const b = builder();
const made = (make: () => void, seq: number) => (make(), at(b.events.at(-1)!, seq));
const text = (seq: number) => made(() => b.text(`m${seq}`, 0, `Answer ${seq}`), seq);
const told = (events: SessionEvent[], cut: string, over: Partial<OpeningAnswer>): OpeningAnswer => ({ launchId: 'l', events, light: events.map((_, i) => ({ at: i, cuts: [[cut, 5_000]] })), lastSeq: events.at(-1)!.seq!, lightThrough: events.at(-1)!.seq!, ...over });
const newest = text(2);
function opened(recent: ReadRecent | null = null, launch: SessionEvent[] = [text(1)], step = CONTENT_STEP) {
  const events = new Map<number, SessionEvent>();
  const read = vi.fn<ReadContent>(async ({ after, through }) => ({ events: [...events].filter(([seq]) => seq > after && seq <= through).map(([, event]) => event), lastSeq: through, complete: true }));
  const pages = new LaunchPages(new HistoryPager(() => Promise.reject(new Error('no transcript')), (page) => page, () => {}), read, step, recent);
  const known = (event: SessionEvent) => (events.set(event.seq!, event), event);
  const opening = told(launch.map(known), 'block.text', {});
  pages.opened({ opening, rows: [], of: basisOf('app', { launchId: opening.launchId }), revision: 1 });
  return { pages, known, reading: read, whole: () => [...events.values()], ranges: () => read.mock.calls.map(([{ after, through }]) => [after, through]) };
}

it('reads what was missed unasked, and no more: what was unread before waits, and no read runs through what came live between', async () => {
  const { pages, known, ranges } = opened();
  pages.goesOn(told([known(text(50))], 'block.text', { after: { seq: 45, idx: 0 } }));
  await vi.waitFor(() => expect(pages.state.getState().loadingOlder).toBe(false));
  expect(ranges()).toEqual([[49, 50]]);
  pages.goesOn(told([known(text(90))], 'block.text', { after: { seq: 80, idx: 0 } }));
  await pages.whole(['app:l:1:0' as EventId]); // asked for by the reader, after it
  expect(ranges()).toEqual([[49, 50], [89, 90], [0, 1]]);
});

it('recovers a remote launch result from its exact disk call when even a one-row page leaves it out', async () => {
  const source = made(() => b.result('t1', 'the beginning'), 50);
  const content = 'the beginning'.padEnd(5000, 'a');
  const whole = JSON.stringify({ ...source, id: 'on-disk', seq: null, content });
  const invoke = vi.fn(async (name: string) => name === 'session.content'
    ? { ok: true, value: { page: { events: [], lastSeq: 50, complete: true } } }
    : { ok: true, value: { is: 'part', length: whole.length, content: whole, offset: 0, bytes: whole.length, version: 'v', truncated: false } });
  const pages = launchPages(new HistoryPager(() => Promise.reject(new Error('no transcript')), (page) => page, () => {}), { invoke, localMachine: 'LocalMachine00000000' } as never, 'OtherMachineRef0000000/app' as never);
  pages.opened({ opening: told([text(1)], 'block.text', {}), rows: [], of: basisOf('app', { launchId: 'l' }), revision: 1 });
  pages.heard([made(() => b.toolUse('t1', 'Bash', { command: 'pnpm test' }), 40)]);
  pages.goesOn(told([source], 'content', { after: { seq: 45, idx: 0 }, lightThrough: null }));
  const now: SessionEvent[] = [];
  pages.onContent(events => now.push(...events));
  expect(await pages.whole([source.id])).toBe('whole');
  expect(now).toMatchObject([{ id: source.id, seq: 50, content }]);
  expect(invoke).toHaveBeenCalledWith('history.result', expect.objectContaining({ of: { conversation: source.sessionId }, item: { is: 'call', kind: 'tool.result', toolUseId: 't1' } }), { machine: 'OtherMachineRef0000000' });
});

it('draws a missed result too large to come by what its call was, which came live', () => {
  const { pages } = opened();
  pages.heard([made(() => b.toolUse('t1', 'Bash', { command: 'pnpm test' }), 40)]);
  const result = made(() => b.result('t1', 'the beginning'), 50);
  const [drawn] = pages.goesOn(told([result], 'content', { after: { seq: 45, idx: 0 }, lightThrough: null }))!;
  expect(drawn!.kind === 'tool.result' && drawn!.toolUseId === tool('t1') && isHead(drawn!)).toBe(true);
});

it('takes what was asked with the opening before it asks for any range, once; another launch’s, or none, leaves the range to be asked', async () => {
  const over = async (answer: (whole: SessionEvent[]) => Awaited<ReturnType<ReadRecent>>) => {
    const recent = vi.fn<ReadRecent>(async () => answer(launch.whole()));
    const launch = opened(recent);
    const brought: string[] = [];
    launch.pages.onContent((events) => brought.push(...events.map(({ id }) => id)));
    launch.pages.ahead(new Set()); // the first paint is over, and no turn runs
    launch.pages.loadOlder(); // the pane is short
    await vi.waitFor(() => expect(launch.pages.state.getState().loadingOlder).toBe(false));
    launch.pages.loadOlder();
    await vi.waitFor(() => expect(brought).toEqual(['app:l:1:0']));
    expect(recent).toHaveBeenCalledTimes(1);
    return launch.ranges();
  };
  expect(await over((whole) => ({ launchId: 'l', page: { events: whole, lastSeq: 1, complete: true } }))).toEqual([]);
  expect(await over((whole) => ({ launchId: 'another', page: { events: whole, lastSeq: 1, complete: true } }))).toEqual([[0, 1]]);
  expect(await over(() => null)).toEqual([[0, 1]]);
});

it('leaves what was asked with the opening alone until that is on screen, though the pane is short and it is here already; and counts it in what it reads ahead', async () => {
  const older = text(1);
  const recent = vi.fn<ReadRecent>(async () => ({ launchId: 'l', page: { events: [newest], lastSeq: 2, complete: true } }));
  const { pages, ranges } = opened(recent, [older, newest], 8_000); // each about 5,000
  const brought: string[] = [];
  pages.onContent((events) => brought.push(...events.map(({ id }) => id)));
  pages.loadOlder();
  await new Promise((done) => setTimeout(done, 20));
  expect(recent).not.toHaveBeenCalled();
  pages.ahead(new Set([older.id, newest.id]));
  await vi.waitFor(() => expect(brought).toEqual([newest.id]));
  await vi.waitFor(() => expect(pages.state.getState().loadingOlder).toBe(false));
  expect(ranges()).toEqual([]);
});

it('gives what was asked with the opening before it reads on ahead of the reader', async () => {
  const older = text(1);
  const { pages, whole, reading } = opened(async () => ({ launchId: 'l', page: { events: [newest], lastSeq: 2, complete: true } }), [older, newest]);
  reading.mockReturnValue(new Promise(() => {})); // the rest of the running turn is long on its way
  const brought: string[] = [];
  pages.onContent((events) => brought.push(...events.map(({ id }) => id)));
  pages.ahead(new Set(whole().map(({ id }) => id)));
  await vi.waitFor(() => expect(reading).toHaveBeenCalled());
  expect(brought).toEqual([newest.id]);
});

// RW10 G13: where the transcript before a launch ends is read once it is on screen
it('says that there is more until the transcript before the launch was read, whatever became of the first try, and takes no other launch’s answer', async () => {
  const asked: { of: Opening; answer(seam: Seam): void }[] = [];
  const pager = new HistoryPager(async () => ({ events: [], earlier: null }) as never, (page) => page, () => {});
  const pages = new LaunchPages(pager, async () => null, CONTENT_STEP, null, { earlier: async () => 'none', seam: (of) => new Promise((answer) => asked.push({ of, answer })) });
  const open = (launchId: string) => {
    const events = [at(newest, 2)];
    pages.forget();
    pages.opened({ opening: { launchId, build: 'b', events, light: [], lastSeq: 2, lightThrough: null }, rows: [], of: basisOf('app', { launchId, build: 'b' }), revision: 1 });
    pager.started(events, null, [], false, pages.behind);
    pages.ahead(new Set()); // painted
  };
  const more = () => pages.state.getState().more;
  open('one');
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  asked[0]!.answer({ is: 'unread', why: 'no link' });
  await new Promise((done) => setTimeout(done));
  expect(more()).toBe(true);
  pages.loadOlder(); // the reader gets there
  await vi.waitFor(() => expect(asked).toHaveLength(2));

  open('two');
  await vi.waitFor(() => expect(asked).toHaveLength(3));
  expect(asked[2]!.of.launchId).toBe('two');
  asked[1]!.answer({ is: 'read', earlier: null, olderMessage: false, rows: [] }); // the first launch's, late
  await new Promise((done) => setTimeout(done));
  expect(more()).toBe(true);
  asked[2]!.answer({ is: 'read', earlier: 'cursor' as EventId, olderMessage: true, rows: [] });
  await vi.waitFor(() => expect(pager.cursor).toBe('cursor'));
  expect(pages.state.getState()).toMatchObject({ more: true, olderMessage: true });
});
