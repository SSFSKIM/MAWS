// A press's line (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T7; M2's "What it proves"): the kind
// takes each act of its table and reads little more of a line, which the door reads all of. Lines are the pinned set's
// examples (test/fixtures/task-board/set/examples/lines.json), and a `defer` and an `undefer` that name the deferral they
// were drawn over, as a press of either must (the hosted store's H8, T7).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PressLine } from 'org-protocol';
import { TASK_BOARD_SET } from '../../../test/support/task-board-records';
import { readPressLine, TASK_PRESS_ACTS } from './acts';

const LINES = JSON.parse(readFileSync(join(TASK_BOARD_SET, 'examples', 'lines.json'), 'utf8')) as PressLine[];
const lineOf = (act: string, files = false): PressLine => LINES.find((line) => line.act === act && (line.files !== undefined) === files)!;
const filesOf = (line: PressLine) => ((line.files as Array<{ id: string }> | undefined) ?? []).map((file) => file.id);
/** The press a page makes of one line: the task as its record, no bound, the files its line names. */
const pressOf = (line: PressLine) => ({ record: line.task as string, bound: null, lines: [line], bytes: filesOf(line) });

const DEFER = { v: 1, key: '0b0a0d00-0000-4000-8000-000000000001', act: 'defer', task: 't1', revision: 2, until: '2027-01-05', deferral: null };
const UNDEFER = { v: 1, key: '0b0a0d00-0000-4000-8000-000000000002', act: 'undefer', task: 't1', deferral: 't1.2' };

describe('readPressLine (T7)', () => {
  it('takes each act of the table, with the door’s version it needs', () => {
    expect(Object.keys(TASK_PRESS_ACTS).sort()).toEqual(['comment', 'decline', 'defer', 'done', 'reopen', 'seen', 'undefer']);
    for (const line of [lineOf('done'), lineOf('decline'), lineOf('comment'), lineOf('seen'), lineOf('reopen'), DEFER, UNDEFER]) {
      const act = line.act as keyof typeof TASK_PRESS_ACTS;
      expect(readPressLine(pressOf(line))).toEqual({ key: line.key, act, task: line.task, files: [], needs: TASK_PRESS_ACTS[act] });
    }
    expect(TASK_PRESS_ACTS).toMatchObject({ done: 1, reopen: 6, defer: 12, undefer: 12 });
  });

  it('takes a line that names files the press brings, in any order, and reads each as its id and name', () => {
    for (const act of ['done', 'decline', 'comment']) {
      const line = lineOf(act, true);
      expect(readPressLine(pressOf(line))).toMatchObject({ act, files: line.files });
    }
    const two = LINES.find((line) => Array.isArray(line.files) && line.files.length === 2)!;
    expect(readPressLine({ ...pressOf(two), bytes: filesOf(two).reverse() })).toMatchObject({ act: 'done', files: two.files });
  });

  it('leaves everything else of a line to the door: a member it does not know, a text past the pin’s bound', () => {
    expect(readPressLine(pressOf({ ...lineOf('done'), by: 'page', text: 'x'.repeat(20_000) }))).toMatchObject({ act: 'done' });
  });

  it('refuses a defer and an undefer that name no deferral, or none that reads, and any line that says when it was pressed (H8)', () => {
    for (const line of [DEFER, UNDEFER]) {
      const { deferral: _none, ...naming } = line;
      expect(_none).toBe(line.deferral);
      expect(readPressLine(pressOf(naming))).toBeNull();
      for (const deferral of ['t1', 't1.0', '', 2, { outcome: 't1.2' }]) expect([deferral, readPressLine(pressOf({ ...line, deferral }))]).toEqual([deferral, null]);
      for (const deferral of [null, 't1.2']) expect(readPressLine(pressOf({ ...line, deferral }))).toMatchObject({ act: line.act, needs: 12 });
    }
    // the time is the hub's to say and the machine's to give: a signed line that carries one could say any
    for (const line of [lineOf('done'), DEFER]) expect(readPressLine(pressOf({ ...line, press: { at: '2026-12-05T10:00:00.000Z' } }))).toBeNull();
  });

  it('refuses a deliverer’s act, a line for another task, a key that is no UUID, and files that are not the press’s bytes', () => {
    const done = lineOf('done');
    const withFile = lineOf('done', true);
    const [id] = filesOf(withFile);
    const other = 'e4e7ae067dd38a3ebdd3a3174713615992010da6f0a52c10e124048ec00fd858';
    const refused: Array<[string, Parameters<typeof readPressLine>[0]]> = [
      ['shown', pressOf(lineOf('shown'))],
      ['tell', pressOf(lineOf('tell'))],
      ['an act of no table', pressOf({ ...done, act: 'withdraw' })],
      ['an act named by an inherited key', pressOf({ ...done, act: 'toString' })],
      ['a line for another task', { ...pressOf(done), record: 't2' }],
      ['a key that is no UUID', pressOf({ ...done, key: 'not-a-uuid-at-all' })],
      ['a key in capitals', pressOf({ ...done, key: done.key.toUpperCase() })],
      ['no v', pressOf({ ...done, v: 2 })],
      ['files the press does not bring', { ...pressOf(withFile), bytes: [] }],
      ['bytes the line does not name', { ...pressOf(done), bytes: [other] }],
      ['bytes other than the files', { ...pressOf(withFile), bytes: [other] }],
      ['a file named twice', { ...pressOf({ ...withFile, files: [{ id, name: 'a.png' }, { id, name: 'b.png' }] }), bytes: [id!] }],
      ['a file brought twice', { ...pressOf(withFile), bytes: [id!, id!] }],
      ['no files at all', pressOf({ ...done, files: [] })],
      ['nine files', pressOf({ ...done, files: Array.from({ length: 9 }, (_, i) => ({ id: i.toString(16).padStart(64, '0'), name: `${i}.png` })) })],
      ['a file of no name', { ...pressOf({ ...withFile, files: [{ id }] }), bytes: [id!] }],
      ['two lines', { ...pressOf(done), lines: [done, lineOf('comment')] }],
      ['a bound', { ...pressOf(done), bound: { revision: 2 } }],
      ['no record', { ...pressOf(done), record: null }],
      ['a record that is no task’s', { ...pressOf({ ...done, task: 't01' }), record: 't01' }],
    ];
    for (const [what, press] of refused) expect([what, readPressLine(press)]).toEqual([what, null]);
  });
});
