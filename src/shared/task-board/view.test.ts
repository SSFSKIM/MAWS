// The list's view (the Task Board's B6, M4; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §27,
// W15 to W18, K20 to K25): each sort's order and its ties under the class headings, the search, the three filters, what a
// view hides, the options a filter offers, the last-changed time a row may draw, and the view as each surface keeps it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BoardSnapshotSchema, type BoardTask } from './model';
import { boardOrder } from './order';
import { changedAt, closedRows, CLOSED_SORTS, DEFAULT_BOARD_VIEW, laterRows, OPEN_SORTS, openRows, optionsOf, pageKept, readBoardView, readPageView, type BoardFilters, type BoardView } from './view';

const LIST = BoardSnapshotSchema.parse(JSON.parse(readFileSync(join(__dirname, '../../../test/fixtures/task-board/set/examples/list.json'), 'utf8')));
const T1 = LIST.tasks.find((task) => task.id === 't1')!;
const at = (minute: number) => `2026-11-27T16:${String(minute).padStart(2, '0')}:00.000Z`;
const task = (id: string, changes: Partial<BoardTask> = {}): BoardTask => ({ ...T1, id, title: `Task ${id}`, body: '', tags: [], due: null, project_name: null, createdAt: at(0), updatedAt: at(0), ...changes });
const closed = (id: string, seq: number, changes: Partial<BoardTask> = {}): BoardTask => task(id, { state: 'done', closed: { how: 'done', seq, at: at(seq), text: '' }, ...changes });
const NO_FILTER: BoardFilters = { project: null, class: null, tag: null };
const open = (changes: Partial<BoardView['open']> = {}): BoardView['open'] => ({ filters: NO_FILTER, sort: 'board', ...changes });
const shut = (changes: Partial<BoardView['closed']> = {}): BoardView['closed'] => ({ filters: NO_FILTER, sort: 'closed', ...changes });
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
  it('lists the Open tab’s five and the Closed tab’s three, the board’s own first', () => {
    expect(OPEN_SORTS).toEqual(['board', 'updated', 'newest', 'oldest', 'due']);
    expect(CLOSED_SORTS).toEqual(['closed', 'newest', 'oldest']);
    expect(DEFAULT_BOARD_VIEW).toEqual({ open: { filters: NO_FILTER, sort: 'board' }, closed: { filters: NO_FILTER, sort: 'closed' } });
  });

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

  it('breaks a due date’s tie, and orders the undated, by the id’s number', () => {
    const tasks = [task('t12', { class: 'optional', due: '2027-01-05' }), task('t8', { class: 'optional', due: '2027-01-05' }), task('t30', { class: 'optional' }), task('t7', { class: 'optional' })];
    expect(grouped(openRows(tasks, open({ sort: 'due' }), '', 6))).toEqual([['optional', ['t8', 't12', 't7', 't30']]]);
  });

  it('compares ids by their number, not their text', () => {
    const tasks = ['t10', 't9', 't100'].map((id) => task(id, { class: 'needed' }));
    expect(grouped(openRows(tasks, open({ sort: 'newest' }), '', 6))).toEqual([['needed', ['t100', 't10', 't9']]]);
    expect(grouped(openRows(tasks, open({ sort: 'oldest' }), '', 6))).toEqual([['needed', ['t9', 't10', 't100']]]);
  });

  it('reads "Recently updated" as the board’s order over a sminos older than the set’s version 6, whatever its tasks carry (W18)', () => {
    for (const set of [undefined, 5]) expect(grouped(openRows(OPEN, open({ sort: 'updated' }), '', set))).toEqual(grouped(openRows(OPEN, open(), '', 6)));
  });

  it('orders the Closed tab: most recently closed first (the closing’s seq), or by the id’s number', () => {
    const tasks = [closed('t2', 7), closed('t5', 9), closed('t12', 8)];
    expect(ids(closedRows(tasks, shut(), '').rows)).toEqual(['t5', 't12', 't2']);
    expect(ids(closedRows(tasks, shut({ sort: 'newest' }), '').rows)).toEqual(['t12', 't5', 't2']);
    expect(ids(closedRows(tasks, shut({ sort: 'oldest' }), '').rows)).toEqual(['t2', 't5', 't12']);
  });

  it('leaves the tasks it was given as they were', () => {
    const given = [...OPEN];
    openRows(given, open({ sort: 'newest' }), '', 6);
    expect(ids(given)).toEqual(ids(OPEN));
  });
});

describe('the search (W15)', () => {
  it('finds a word in the id, the title or the body, whatever its case', () => {
    expect(openRows(OPEN, open(), 'T10', 6).groups.flatMap((group) => ids(group.rows))).toEqual(['t10']);
    expect(openRows(OPEN, open(), 'signing', 6).groups.flatMap((group) => ids(group.rows))).toEqual(['t3']);
    expect(openRows(OPEN, open(), 'PAPER', 6).groups.flatMap((group) => ids(group.rows))).toEqual(['t4']);
  });

  it('cuts its text into words at white space, each word found in one of the three', () => {
    expect(openRows(OPEN, open(), '  harbour\tt4 ', 6).groups.flatMap((group) => ids(group.rows)), 'the body’s word and the id’s').toEqual(['t4']);
    expect(openRows(OPEN, open(), 'harbour nowhere', 6).shown, 'every word must be found').toBe(0);
    expect(openRows(OPEN, open(), '   ', 6).shown, 'white space alone searches nothing').toBe(OPEN.length);
  });

  it('searches no comment’s text, no project’s name and no tag', () => {
    const commented = task('t5', { class: 'needed', comments: [{ n: 1, seq: 4, by: 'human', at: at(30), text: 'invoice', outcome: null }] });
    expect(openRows([commented], open(), 'invoice', 6).shown).toBe(0);
    expect(openRows(OPEN, open(), 'quayside', 6).shown).toBe(0);
    expect(openRows(OPEN, open(), 'fare', 6).shown).toBe(0);
  });

  it('narrows the Closed tab alike', () => {
    expect(ids(closedRows([closed('t2', 7, { title: 'Pay the proof' }), closed('t5', 9)], shut(), 'proof').rows)).toEqual(['t2']);
  });
});

describe('the filters (W15)', () => {
  const only = (filters: Partial<BoardFilters>, search = '') => openRows(OPEN, open({ filters: { ...NO_FILTER, ...filters } }), search, 6).groups.flatMap((group) => ids(group.rows));

  it('each narrows to its one value: a project by the name a row draws, a class, a tag', () => {
    expect(only({ project: 'quayside' })).toEqual(['t2', 't3']);
    expect(only({ class: 'optional' })).toEqual(['t4', 't11']);
    expect(only({ tag: 'keys' })).toEqual(['t2', 't10']);
  });

  it('together, and with the search', () => {
    expect(only({ project: 'quayside', tag: 'keys' })).toEqual(['t2']);
    expect(only({ class: 'needed', tag: 'keys' })).toEqual(['t10']);
    expect(only({ project: 'harbour' }, 'task')).toEqual(['t9', 't11']);
    expect(only({ project: 'harbour' }, 't11')).toEqual(['t11']);
  });

  it('finds a task whose project has no name only with the project filter clear', () => {
    expect(only({ project: 'web-console' })).toEqual([]);
    expect(only({})).toContain('t10');
  });

  it('a filter naming what no task has leaves nothing, and is kept as it is', () => {
    expect(only({ tag: 'gone' })).toEqual([]);
    expect(ids(closedRows([closed('t2', 7, { tags: ['keys'] })], shut({ filters: { ...NO_FILTER, project: 'elsewhere' } }), '').rows)).toEqual([]);
  });

  it('a heading with no row under it is not drawn, and each heading counts its own rows', () => {
    expect(openRows(OPEN, open({ filters: { ...NO_FILTER, tag: 'fare' } }), '', 6).groups.map((group) => [group.class, group.rows.length])).toEqual([
      ['needed', 1],
      ['optional', 1],
    ]);
  });
});

describe('what a view hides (K24)', () => {
  it('counts the open tasks the filters and the search hide, and the blocking ones among them apart', () => {
    expect(openRows(OPEN, open(), '', 6)).toMatchObject({ shown: 6, hidden: { open: 0, blocking: 0 } });
    expect(openRows(OPEN, open({ filters: { ...NO_FILTER, project: 'quayside' } }), '', 6)).toMatchObject({ shown: 2, hidden: { open: 4, blocking: 1 } });
    expect(openRows(OPEN, open({ filters: { ...NO_FILTER, class: 'needed' } }), '', 6)).toMatchObject({ shown: 2, hidden: { open: 4, blocking: 2 } });
    expect(openRows(OPEN, open(), 'paper', 6)).toMatchObject({ shown: 1, hidden: { open: 5, blocking: 2 } });
  });

  it('counts only open tasks on the Open tab, and the closed ones the Closed tab hides', () => {
    const tasks = [...OPEN, closed('t20', 7)];
    expect(openRows(tasks, open(), '', 6)).toMatchObject({ shown: 6, hidden: { open: 0, blocking: 0 } });
    const both = [closed('t2', 7, { tags: ['keys'] }), closed('t5', 9), OPEN[0]!];
    expect(closedRows(both, shut({ filters: { ...NO_FILTER, tag: 'keys' } }), '')).toMatchObject({ shown: 1, hidden: 1 });
    expect(ids(closedRows(both, shut(), '').rows), 'an open task is no closed row').toEqual(['t5', 't2']);
  });
});

describe('optionsOf (K21)', () => {
  it('gives the names the rows draw and the tags, each once and sorted, from the tasks before any filter', () => {
    expect(optionsOf(OPEN)).toEqual({ projects: ['harbour', 'quayside'], tags: ['fare', 'keys'] });
    expect(optionsOf([])).toEqual({ projects: [], tags: [] });
  });
});

describe('changedAt (K22, W18)', () => {
  it('is the task’s updatedAt where the read’s set is 6 or more and the task changed after it was created', () => {
    expect(changedAt(task('t1', { createdAt: at(0), updatedAt: at(10) }), 6)).toBe(at(10));
    expect(changedAt(task('t1', { createdAt: at(0), updatedAt: at(10) }), 7)).toBe(at(10));
  });

  it('is null for a task unchanged since its creation, for one with no updatedAt, and over an older sminos', () => {
    expect(changedAt(task('t1', { createdAt: at(10), updatedAt: at(10) }), 6)).toBeNull();
    expect(changedAt(task('t1', { createdAt: at(10), updatedAt: undefined }), 6)).toBeNull();
    expect(changedAt(task('t1', { createdAt: at(0), updatedAt: at(10) }), 5)).toBeNull();
    expect(changedAt(task('t1', { createdAt: at(0), updatedAt: at(10) }), undefined)).toBeNull();
  });
});

describe('the view as it is kept (W16, W17)', () => {
  const chosen: BoardView = { open: { filters: { project: 'quayside', class: 'needed', tag: 'keys' }, sort: 'newest' }, closed: { filters: { project: 'harbour', class: 'blocking', tag: 'fare' }, sort: 'oldest' } };

  it('the app keeps the whole view, and reads back what it kept', () => {
    expect(readBoardView({ version: 1, ...chosen })).toEqual(chosen);
    expect(readBoardView({ version: 1, ...DEFAULT_BOARD_VIEW })).toEqual(DEFAULT_BOARD_VIEW);
  });

  it('reads anything that is not the schema’s as the default view', () => {
    const bad: unknown[] = [
      null,
      undefined,
      'text',
      { ...chosen },
      { version: 2, ...chosen },
      { version: 1, ...chosen, search: 'proof' },
      { version: 1, ...chosen, open: { ...chosen.open, sort: 'closed' } },
      { version: 1, ...chosen, closed: { ...chosen.closed, sort: 'updated' } },
      { version: 1, ...chosen, open: { ...chosen.open, filters: { ...chosen.open.filters, class: 'urgent' } } },
      { version: 1, ...chosen, open: { ...chosen.open, filters: { ...chosen.open.filters, tag: 'Not A Tag' } } },
      { version: 1, ...chosen, open: { ...chosen.open, filters: { project: null, class: null } } },
    ];
    for (const value of bad) expect(readBoardView(value), JSON.stringify(value) ?? String(value)).toEqual(DEFAULT_BOARD_VIEW);
  });

  it('the page keeps a version, each tab’s class and sort, and nothing the board sent: no project, no tag (W17)', () => {
    const kept = pageKept(chosen);
    expect(kept).toEqual({ version: 1, open: { class: 'needed', sort: 'newest' }, closed: { class: 'blocking', sort: 'oldest' } });
    const text = JSON.stringify(kept);
    for (const sent of ['quayside', 'harbour', 'keys', 'fare']) expect(text).not.toContain(sent);
  });

  it('the page reads back its classes and sorts with no project or tag, and anything else as the default view', () => {
    expect(readPageView(pageKept(chosen))).toEqual({ open: { filters: { project: null, class: 'needed', tag: null }, sort: 'newest' }, closed: { filters: { project: null, class: 'blocking', tag: null }, sort: 'oldest' } });
    for (const value of [null, '{', { version: 1, ...chosen }, { ...pageKept(chosen), version: 2 }, { ...pageKept(chosen), tag: 'keys' }, { version: 1, open: { class: null, sort: 'updated' } }]) {
      expect(readPageView(value), JSON.stringify(value)).toEqual(DEFAULT_BOARD_VIEW);
    }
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

  it('Open lists no deferred task, and Later lists them alone, in the same shape', () => {
    expect(openRows(ALL, open(), '', 8).groups.flatMap((group) => ids(group.rows))).toEqual(ids(boardOrder(OPEN)));
    expect(laterRows(ALL, open(), '', 8).shown).toBe(6);
    expect(laterRows(OPEN, open(), '', 8)).toEqual({ groups: [], shown: 0, hidden: { open: 0, blocking: 0 } });
  });

  it('under the board’s order a class’s rows stand by their day, the soonest first, no date last, then by the id’s number', () => {
    expect(grouped(laterRows(ALL, open(), '', 8))).toEqual([
      ['blocking', ['t6', 't22', 't21', 't5']],
      ['needed', ['t7', 't23']],
    ]);
  });

  it('every other sort orders Later as it orders Open, the class headings standing', () => {
    expect(grouped(laterRows(ALL, open({ sort: 'newest' }), '', 8))).toEqual([
      ['blocking', ['t22', 't21', 't6', 't5']],
      ['needed', ['t23', 't7']],
    ]);
    expect(grouped(laterRows(ALL, open({ sort: 'oldest' }), '', 8))).toEqual([
      ['blocking', ['t5', 't6', 't21', 't22']],
      ['needed', ['t7', 't23']],
    ]);
    expect(grouped(laterRows(ALL, open({ sort: 'updated' }), '', 8))).toEqual([
      ['blocking', ['t21', 't22', 't6', 't5']],
      ['needed', ['t7', 't23']],
    ]);
    expect(grouped(laterRows(ALL, open({ sort: 'due' }), '', 8)), 'by due date, no date last, then the id').toEqual([
      ['blocking', ['t5', 't6', 't21', 't22']],
      ['needed', ['t7', 't23']],
    ]);
  });

  it('a filter and the search narrow Later as they narrow Open, and what they hide is counted among the deferred, the blocking ones apart', () => {
    const narrowed = laterRows(ALL, open({ filters: { ...NO_FILTER, project: 'quayside' } }), '', 8);
    expect(grouped(narrowed)).toEqual([['blocking', ['t21']]]);
    expect(narrowed.hidden).toEqual({ open: 5, blocking: 3 });
    expect(grouped(laterRows(ALL, open({ filters: { ...NO_FILTER, tag: 'keys' } }), '', 8))).toEqual([['blocking', ['t22']]]);
    expect(grouped(laterRows(ALL, open({ filters: { ...NO_FILTER, class: 'needed' } }), '', 8))).toEqual([['needed', ['t7', 't23']]]);
    const searched = laterRows(ALL, open(), 'harbour LEASE', 8);
    expect(grouped(searched)).toEqual([['needed', ['t23']]]);
    expect(searched.hidden).toEqual({ open: 5, blocking: 4 });
    expect(openRows(ALL, open(), 'harbour lease', 8).shown, 'Open finds no deferred task').toBe(0);
  });
});
