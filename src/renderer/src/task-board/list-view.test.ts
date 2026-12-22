// The list's three tabs computed once from its parts (the hosted store's H7, S2, S6, S8, S13): keyed rows, each tab's
// shown and hidden rows, and the counts, with one predicate for what needs the owner.
import { describe, expect, it } from 'vitest';
import { boardCounts } from '@shared/task-board/counts';
import type { BoardRead, BoardTask } from '@shared/task-board/model';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import { listView, type ViewPart } from './list-view';
import type { BoardStub } from './parts';
import { pinTask } from './test-support/pin';

const STUDIO = { ref: 'studio-0000000000a1', name: 'studio' };
const LOFT = { ref: 'loft-00000000000000b2', name: 'loft' };
const read = (tasks: BoardTask[], set = 9): BoardRead => ({ ok: true, board: { v: 1, seq: 3, tasks, set }, defers: true });
const deferral = { seq: 7, at: '2026-11-27T16:20:00.000Z', until: null, text: '', outcome: 't4.1' };
const part = (machine: typeof STUDIO | null, tasks: BoardTask[], changes: Partial<ViewPart> = {}): ViewPart => ({ machine, board: read(tasks), closed: null, stubs: [], awaiting: new Map(), ...changes });
const keys = (rows: readonly { key: string }[]) => rows.map((row) => row.key);

describe('listView', () => {
  it('keys each row by its task’s key, so two machines’ t7 are two rows; a board of one by its ids', () => {
    const shown = listView([part(STUDIO, [pinTask({ id: 't7' })]), part(LOFT, [pinTask({ id: 't7' })])], DEFAULT_BOARD_VIEW, '', null);
    expect(shown.open.headings.flatMap((heading) => keys(heading.rows))).toEqual([`${STUDIO.ref}/t7`, `${LOFT.ref}/t7`]);
    expect(shown.open.total).toBe(2);
    const one = listView([part(null, [pinTask({ id: 't7' })])], DEFAULT_BOARD_VIEW, '', null);
    expect(one.open.headings.flatMap((heading) => keys(heading.rows))).toEqual(['t7']);
  });

  it('counts what needs the owner by one predicate: an awaited task is a row, and in no tab’s, heading’s or hidden tally', () => {
    const tasks = [pinTask({ id: 't7', class: 'blocking' }), pinTask({ id: 't8', class: 'blocking', deferred: deferral }), pinTask({ id: 't9', class: 'blocking' })];
    const awaiting = new Map([
      ['t7', 'waiting' as const],
      ['t8', 'waiting' as const],
    ]);
    const parts = [part(STUDIO, tasks, { awaiting }), part(LOFT, [pinTask({ id: 't3', class: 'needed' })])];
    const shown = listView(parts, DEFAULT_BOARD_VIEW, '', null);
    expect(keys(shown.open.headings[0]!.rows)).toEqual([`${STUDIO.ref}/t7`, `${STUDIO.ref}/t9`]); // drawn, waiting among them
    expect(shown.open.headings.map((heading) => [heading.class, heading.count])).toEqual([
      ['blocking', 1],
      ['needed', 1],
    ]);
    expect(shown.open.count).toBe(2);
    expect(shown.open.count).toBe(parts.reduce((sum, entry) => sum + (entry.board?.ok ? boardCounts(entry.board.board.tasks, new Set(entry.awaiting.keys())).open : 0), 0));
    // Later: a deferred task with a waiting Done is a row under Blocking, which counts it nowhere
    expect(shown.later).toBe(true);
    expect(keys(shown.laterTab.headings[0]!.rows)).toEqual([`${STUDIO.ref}/t8`]);
    expect(shown.laterTab.headings[0]!.count).toBe(0);
    expect(shown.laterTab.count).toBe(0);
    // the Mac filter hides studio's: of its blocking tasks only the one that needs the owner is tallied hidden
    const narrowed = listView(parts, DEFAULT_BOARD_VIEW, '', LOFT.ref);
    expect([narrowed.open.shown, narrowed.open.total, narrowed.open.blockingHidden]).toEqual([1, 3, 1]);
  });

  it('places stubs by their state, filters them, counts them, and draws Closed’s with no closed read', () => {
    const blocking: BoardStub = { id: 't12', title: 'A very large brief', state: 'open', blocking: true };
    const plain: BoardStub = { id: 't14', title: 'A large note', state: 'open', blocking: false };
    const closed: BoardStub = { id: 't15', title: 'A large closed one', state: 'done', blocking: false };
    const parts = [part(STUDIO, [pinTask({ id: 't3', class: 'needed' })], { stubs: [blocking, plain, closed] })];
    const shown = listView(parts, DEFAULT_BOARD_VIEW, '', null);
    expect(shown.open.headings.map((heading) => [heading.class, keys(heading.stubs), heading.count])).toEqual([
      ['blocking', [`${STUDIO.ref}/t12`], 1],
      ['needed', [], 1],
    ]);
    expect(keys(shown.open.loose)).toEqual([`${STUDIO.ref}/t14`]);
    expect([shown.open.count, shown.open.total]).toEqual([3, 3]);
    expect([shown.closed.read, keys(shown.closed.loose), shown.closed.total]).toEqual([false, [`${STUDIO.ref}/t15`], 1]);
    const view: BoardView = { ...DEFAULT_BOARD_VIEW, open: { ...DEFAULT_BOARD_VIEW.open, filters: { project: null, class: 'blocking', tag: null } } };
    const filtered = listView(parts, view, '', null);
    expect(keys(filtered.open.headings.flatMap((heading) => heading.stubs))).toEqual([`${STUDIO.ref}/t12`]);
    expect(filtered.open.loose).toEqual([]);
    expect(keys(listView(parts, DEFAULT_BOARD_VIEW, 'brief', null).open.headings.flatMap((heading) => heading.stubs))).toEqual([`${STUDIO.ref}/t12`]);
  });

  it('sorts and reads the set by the lowest of the parts’ reads', () => {
    const parts = [part(STUDIO, [pinTask({ id: 't2', class: 'needed' })]), { ...part(LOFT, [pinTask({ id: 't9', class: 'needed' })]), board: read([pinTask({ id: 't9', class: 'needed' })], 5) }];
    const view: BoardView = { ...DEFAULT_BOARD_VIEW, open: { ...DEFAULT_BOARD_VIEW.open, sort: 'newest' } };
    const shown = listView(parts, view, '', null);
    expect(shown.open.set).toBe(5);
    expect(keys(shown.open.headings[0]!.rows)).toEqual([`${LOFT.ref}/t9`, `${STUDIO.ref}/t2`]);
  });
});
