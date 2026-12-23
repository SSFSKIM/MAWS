// The list's view (the Task Board's B6, M4; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §27,
// K20): each sort's order and its ties under the class headings.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BoardSnapshotSchema, type BoardTask } from './model';
import { boardOrder } from './order';
import { laterRows, openRows, type BoardFilters, type BoardView } from './view';

const LIST = BoardSnapshotSchema.parse(JSON.parse(readFileSync(join(__dirname, '../../../test/fixtures/task-board/set/examples/list.json'), 'utf8')));
const T1 = LIST.tasks.find((task) => task.id === 't1')!;
const at = (minute: number) => `2026-11-27T16:${String(minute).padStart(2, '0')}:00.000Z`;
const task = (id: string, changes: Partial<BoardTask> = {}): BoardTask => ({ ...T1, id, title: `Task ${id}`, body: '', tags: [], due: null, project_name: null, createdAt: at(0), updatedAt: at(0), ...changes });
const closed = (id: string, seq: number, changes: Partial<BoardTask> = {}): BoardTask => task(id, { state: 'done', closed: { how: 'done', seq, at: at(seq), text: '' }, ...changes });
const NO_FILTER: BoardFilters = { project: null, class: null, tag: null };
const open = (changes: Partial<BoardView['open']> = {}): BoardView['open'] => ({ filters: NO_FILTER, sort: 'board', ...changes });
const ids = (rows: readonly BoardTask[]) => rows.map((row) => row.id);
const grouped = (result: ReturnType<typeof openRows>) => result.groups.map((group) => [group.class, ids(group.rows)]);

// Six open tasks, two of each class, created and changed at different minutes, with dates, projects, tags and words
const OPEN = [
  task('t2', { class: 'blocking', createdAt: at(2), updatedAt: at(40), project_name: 'quayside', tags: ['keys'] }),
  task('t9', { class: 'blocking', createdAt: at(9), updatedAt: at(9), project_name: 'harbour' }),
  task('t3', { class: 'needed', createdAt: at(3), updatedAt: at(50), due: '2027-02-01', project_name: 'quayside', title: 'Rotate the Signing key' }),
  task('t10', { class: 'needed', createdAt: at(10), updatedAt: at(10), due: '2027-01-05', tags: ['keys', 'fare'] }),
  task('t4', { class: 'optional', createdAt: at(4), updatedAt: at(20), due: '2026-12-01', body: 'Order a paper proof of the harbour map.' }),
  task('t11', { class: 'optional', createdAt: at(11), updatedAt: at(20), project_name: 'harbour', tags: ['fare'] }),
];

describe('the sorts (K20, §27)', () => {
  it('orders the rows within each class, every heading standing in its order, by the sort chosen', () => {
    expect(grouped(openRows(OPEN, open(), '', 6)), 'board: the board’s own order').toEqual([
      ['blocking', ['t2', 't9']],
      ['needed', ['t10', 't3']],
      ['optional', ['t4', 't11']],
    ]);
    expect(openRows(OPEN, open(), '', 6).groups.flatMap((group) => ids(group.rows))).toEqual(ids(boardOrder(OPEN)));
    expect(grouped(openRows(OPEN, open({ sort: 'updated' }), '', 6)), 'updated: latest first; a tie by the id’s number, highest first').toEqual([
      ['blocking', ['t2', 't9']],
      ['needed', ['t3', 't10']],
      ['optional', ['t11', 't4']],
    ]);
    expect(grouped(openRows(OPEN, open({ sort: 'newest' }), '', 6)), 'newest: the id’s number, highest first').toEqual([
      ['blocking', ['t9', 't2']],
      ['needed', ['t10', 't3']],
      ['optional', ['t11', 't4']],
    ]);
    expect(grouped(openRows(OPEN, open({ sort: 'oldest' }), '', 6)), 'oldest: the id’s number, lowest first').toEqual([
      ['blocking', ['t2', 't9']],
      ['needed', ['t3', 't10']],
      ['optional', ['t4', 't11']],
    ]);
    expect(grouped(openRows(OPEN, open({ sort: 'due' }), '', 6)), 'due: earliest first in every class, the undated last').toEqual([
      ['blocking', ['t2', 't9']],
      ['needed', ['t10', 't3']],
      ['optional', ['t4', 't11']],
    ]);
  });
});

// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, L18): Later is the Open tab's other
// half, the deferred open tasks, drawn by the same rule with the Open tab's filters, search and sort; under the board's
// own order a class's rows stand by their day, the soonest first, no date last, then by the id's number.
describe('Later (B8’s L18)', () => {
  const deferral = (until: string | null) => ({ seq: 30, at: at(30), until, text: '', outcome: 't1.1' });
  const LATER = [
    task('t21', { class: 'blocking', createdAt: at(21), updatedAt: at(45), deferred: deferral('2099-12-10'), project_name: 'quayside' }),
    task('t5', { class: 'blocking', createdAt: at(5), updatedAt: at(5), deferred: deferral(null) }),
    task('t22', { class: 'blocking', createdAt: at(22), updatedAt: at(22), deferred: deferral('2099-01-02'), tags: ['keys'] }),
    task('t6', { class: 'blocking', createdAt: at(6), updatedAt: at(6), deferred: deferral('2099-01-02') }),
    task('t23', { class: 'needed', createdAt: at(23), updatedAt: at(23), due: '2027-03-01', deferred: deferral(null), title: 'Renew the Harbour lease' }),
    task('t7', { class: 'needed', createdAt: at(7), updatedAt: at(55), due: '2027-01-01', deferred: deferral('2099-06-01') }),
  ];
  const ALL = [...OPEN, ...LATER, closed('t30', 31, { deferred: null })];

  it('under the board’s order a class’s rows stand by their day, the soonest first, no date last, then by the id’s number', () => {
    expect(grouped(laterRows(ALL, open(), '', 8))).toEqual([
      ['blocking', ['t6', 't22', 't21', 't5']],
      ['needed', ['t7', 't23']],
    ]);
  });
});
