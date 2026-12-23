// X2 `taskBoard.*` (the Task Board's B3, M1; docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §16): the
// machine's namespace, eight commands (B7 added two, B9 one) and one event; what crosses is what B2's service answers; a window's lines are any
// strings, the service's reading being the only one; each command is graded by effect at its floor; and the event is the
// machine host's (src/main/machines/link-surface.test.ts holds it to this machine's own app).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gradeOf } from '../grades';
import { MACHINE_EVENTS } from '../schema';
import { validateCommandInput, validateCommandOutput, validateEventPayload } from '../validate';
import { classifyWireChange, type WireManifest } from '../wire';
import { commands, events } from './task-board';

const FIXTURES = join(__dirname, '../../../../test/fixtures/task-board/set/fixtures');
const EXAMPLES = join(__dirname, '../../../../test/fixtures/task-board/set/examples');
const example = (name: string): unknown => JSON.parse(readFileSync(join(EXAMPLES, name), 'utf8'));
const stepOut = (name: string) => (JSON.parse(readFileSync(join(FIXTURES, name, 'case.json'), 'utf8')) as { stdout: string }).stdout.trim().split('\n').map((line) => JSON.parse(line) as unknown);

describe('the taskBoard namespace on the wire', () => {
  it('is the machine’s, eight commands and one event, and the event is among the machine host’s', () => {
    expect(Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, spec.owner]))).toEqual({
      'taskBoard.state': 'machine', 'taskBoard.board': 'machine', 'taskBoard.closed': 'machine', 'taskBoard.task': 'machine', 'taskBoard.act': 'machine',
      'taskBoard.file': 'machine', 'taskBoard.stage': 'machine', 'taskBoard.linked': 'machine',
    });
    expect(Object.keys(events)).toEqual(['taskBoard.changed']);
    expect(MACHINE_EVENTS).toContain('taskBoard.changed');
  });

  it('grades the four reads `view` and an act `approve`, each by effect', () => {
    for (const name of ['taskBoard.state', 'taskBoard.board', 'taskBoard.closed', 'taskBoard.task']) expect(gradeOf(name), name).toEqual({ floor: 'view', byEffect: true });
    expect(gradeOf('taskBoard.act')).toEqual({ floor: 'approve', byEffect: true });
  });

  it('takes any strings as an act’s lines, any count of them, and nothing beside them', () => {
    expect(validateCommandInput('taskBoard.act', { lines: Array.from({ length: 51 }, () => 'not a line') }).ok).toBe(true);
    expect(validateCommandInput('taskBoard.act', { lines: [] }).ok).toBe(true);
    expect(validateCommandInput('taskBoard.act', { lines: [{ v: 1 }] }).ok, 'a line is the text a window wrote').toBe(false);
    expect(validateCommandInput('taskBoard.act', { lines: [], wake: true }).ok).toBe(false);
    expect(validateCommandInput('taskBoard.task', { task: 't7' }).ok).toBe(true);
    expect(validateCommandInput('taskBoard.task', { task: 7 }).ok).toBe(false);
    for (const name of ['taskBoard.state', 'taskBoard.board', 'taskBoard.closed'] as const) {
      expect(validateCommandInput(name, {}).ok, name).toBe(true);
      expect(validateCommandInput(name, { closed: true }).ok, name).toBe(false);
    }
  });

  it('carries the board’s state, off or on, read or not, readable or not', () => {
    const states = [
      { on: false },
      { on: true, seq: null, counts: null, why: null, wakesMaws: false },
      { on: true, seq: 31, counts: { open: 9, blocking: 3 }, why: null, wakesMaws: false },
      { on: true, seq: 0, counts: { open: 0, blocking: 0 }, why: null, wakesMaws: true },
      { on: true, seq: 4, counts: null, why: 'old-sminos', wakesMaws: false },
    ];
    for (const state of states) {
      expect(validateCommandOutput('taskBoard.state', state).ok, JSON.stringify(state)).toBe(true);
      expect(validateEventPayload('taskBoard.changed', state).ok, JSON.stringify(state)).toBe(true);
    }
    for (const state of [{ on: false, seq: 1 }, { on: true, seq: 1, counts: null, why: null }, { on: true, seq: -1, counts: null, why: null, wakesMaws: false }, { on: true, seq: 1, counts: null, why: 'gone', wakesMaws: false }]) {
      expect(validateEventPayload('taskBoard.changed', state).ok, JSON.stringify(state)).toBe(false);
    }
  });

  it('answers the service’s reads and the door’s verdicts as B2’s model reads them', () => {
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: { v: 1, seq: 0, tasks: [] } }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.closed', { ok: false, why: 'not-installed', detail: 'No sminos is installed.' }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.task', { ok: true, task: null }).ok).toBe(true);
    for (const step of ['done-current', 'seen-older', 'done-stale', 'key-reused']) expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: stepOut(step) }).ok, step).toBe(true);
    expect(validateCommandOutput('taskBoard.act', { ok: false, why: 'refused', message: 'Line 1 is not a line the board sends; nothing was applied.' }).ok).toBe(true);
  });
});

// The Task Board's B6 (M2; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md W12, W13): what crosses
// gains the readers' `set`, a task's `updatedAt` and `reopens`, an outcome's `form` and the door's answer to a reopen in
// `reopened`, each an optional property; the verdicts' union is not changed.
describe('the taskBoard namespace at the set’s version 6', () => {
  it('answers a reader of version 6, and one of version 5, and the door’s answer to a reopen beside the verdicts', () => {
    const list = example('list.json') as { set: number; seq: number; tasks: unknown[] };
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: list }).ok).toBe(true);
    const { set: pinned, ...five } = list;
    expect(pinned).toBe(12); // the pin's example is of version 12 since H8's T7
    expect(validateCommandOutput('taskBoard.closed', { ok: true, board: { ...five, set: 6 } }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.closed', { ok: true, board: five }).ok).toBe(true);
    const shown = example('show.json') as { set: number; seq: number; task: unknown };
    expect(validateCommandOutput('taskBoard.task', { ok: true, seq: shown.seq, set: shown.set, task: shown.task }).ok).toBe(true);
    for (const step of ['reopen-a-done', 'reopen-open', 'reopen-stale', 'reopen-unknown']) expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: [], reopened: stepOut(step) }).ok, step).toBe(true);
    expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: stepOut('done-current'), reopened: stepOut('reopen-a-done') }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: stepOut('reopen-a-done') }).ok, 'a reopen’s verdict is not among the verdicts').toBe(false);
  });

  // The wire's additivity as a whole is wire.test.ts's (the committed manifest against this build's wire); this case
  // reads only B6's own fields, and `previous` is built from `current`, so it cannot see a change elsewhere
  it('adds the readers’ set, a task’s updatedAt and reopens, an outcome’s form and act’s reopened as optional properties, none required', () => {
    const current = JSON.parse(readFileSync(join(__dirname, '../wire-manifest.json'), 'utf8')) as WireManifest;
    const previous = structuredClone(current);
    previous.minor = current.minor - 1;
    type Props = { properties: Record<string, Props & { items: Props }> };
    const answered = (name: string) => ((previous.entries[`commands.taskBoard.${name}`] as { output: { anyOf: Props[] } }).output.anyOf[0]!);
    const dropTask = (task: Props) => {
      delete task.properties.updatedAt;
      delete task.properties.reopens;
      delete task.properties.outcomes!.items.properties.form;
    };
    for (const name of ['board', 'closed']) {
      const board = answered(name).properties.board!;
      delete board.properties.set;
      dropTask(board.properties.tasks!.items);
    }
    delete answered('task').properties.set;
    dropTask(answered('task').properties.task!);
    delete answered('act').properties.reopened;
    const board = (name: string) => `commands.taskBoard.${name}.output.anyOf.0.properties.board.properties`;
    const task = (at: string) => [`${at}.properties.outcomes.items.properties.form`, `${at}.properties.reopens`, `${at}.properties.updatedAt`];
    const change = classifyWireChange(previous, current);
    expect({ additive: [...change.additive].sort(), breaking: change.breaking }).toEqual({
      additive: [
        'commands.taskBoard.act.output.anyOf.0.properties.reopened',
        `${board('board')}.set`,
        ...task(`${board('board')}.tasks.items`),
        `${board('closed')}.set`,
        ...task(`${board('closed')}.tasks.items`),
        'commands.taskBoard.task.output.anyOf.0.properties.set',
        ...task('commands.taskBoard.task.output.anyOf.0.properties.task'),
      ].sort(),
      breaking: [],
    });
  });
});


// The Task Board's B7 (M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32, Y18 to Y22): a page of a
// file's bytes, a staging in pieces, the files on what the readers give, `files: true` from the service, and the keys of
// the lines refused `file-missing` beside the verdicts, every one an optional property or a new command.
describe('the taskBoard namespace at the set’s version 7', () => {
  const ID = 'a'.repeat(64);
  const MiB = 2 ** 20;
  const base64Of = (bytes: number) => Buffer.alloc(bytes, 7).toString('base64');

  it('grades a file’s read `view` and a staging `approve`, each by effect', () => {
    expect(gradeOf('taskBoard.file')).toEqual({ floor: 'view', byEffect: true });
    expect(gradeOf('taskBoard.stage')).toEqual({ floor: 'approve', byEffect: true });
  });

  it('takes a file’s read as an id that is any string, an offset from 0, and a length of 1 byte to 1 MiB', () => {
    expect(validateCommandInput('taskBoard.file', { id: ID, offset: 0, length: MiB }).ok).toBe(true);
    expect(validateCommandInput('taskBoard.file', { id: '../x', offset: 3 * MiB, length: 1 }).ok, 'an id of no file’s form is answered `gone`').toBe(true);
    for (const input of [{ id: ID, offset: 0, length: 0 }, { id: ID, offset: 0, length: MiB + 1 }, { id: ID, offset: -1, length: 1 }, { id: ID, offset: 0.5, length: 1 }, { id: ID, offset: 0 }, { id: ID, offset: 0, length: 1, kind: 'image/png' }]) {
      expect(validateCommandInput('taskBoard.file', input).ok, JSON.stringify(input)).toBe(false);
    }
  });

  it('takes a staging’s four steps, each piece base64 of 1 byte to 1 MiB in whole quads, and nothing beside them', () => {
    for (const step of [{ step: 'begin' }, { step: 'append', upload: 'u1', content: base64Of(MiB) }, { step: 'append', upload: 'u1', content: 'AA==' }, { step: 'commit', upload: 'u1' }, { step: 'drop', upload: 'u1' }]) {
      expect(validateCommandInput('taskBoard.stage', step).ok, JSON.stringify(step).slice(0, 80)).toBe(true);
    }
    for (const step of [
      { step: 'append', upload: 'u1', content: base64Of(MiB + 1) },
      { step: 'append', upload: 'u1', content: '' },
      { step: 'append', upload: 'u1', content: 'AAA' },
      { step: 'append', upload: 'u1', content: 'AA=A' },
      { step: 'append', upload: 'u1', content: 'AA-_' },
      { step: 'append', upload: 'x'.repeat(65), content: 'AAAA' },
      { step: 'begin', upload: 'u1' },
      { step: 'commit' },
      { step: 'stage', upload: 'u1' },
      { step: 'commit', upload: 'u1', path: '/tmp/x' },
    ]) {
      expect(validateCommandInput('taskBoard.stage', step).ok, JSON.stringify(step).slice(0, 80)).toBe(false);
    }
  });

  it('answers a page, a staging’s steps and their refusals', () => {
    expect(validateCommandOutput('taskBoard.file', { ok: true, kind: 'video/mp4', bytes: 3 * MiB, content: 'AAAA' }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.file', { ok: false, why: 'gone' }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.file', { ok: true, kind: 'image/svg+xml', bytes: 4, content: 'AAAA' }).ok).toBe(false);
    for (const answer of [{ ok: true, upload: 'u1' }, { ok: true }, { ok: true, file: { id: ID, kind: 'image/png', bytes: 28 } }, ...['busy', 'gone', 'too-large', 'kind', 'full', 'old-sminos', 'failed'].map((why) => ({ ok: false, why, message: 'A sentence.' }))]) {
      expect(validateCommandOutput('taskBoard.stage', answer).ok, JSON.stringify(answer)).toBe(true);
    }
    expect(validateCommandOutput('taskBoard.stage', { ok: false, why: 'locked', message: 'A sentence.' }).ok).toBe(false);
    for (const answer of [{ ok: true, file: { id: 'x', kind: 'image/png', bytes: 1 } }, { ok: true, upload: 7 }]) expect(validateCommandOutput('taskBoard.stage', answer).ok, JSON.stringify(answer)).toBe(false);
  });

  it('answers a reader of version 7 with `files: true`, its files on a task, a comment and an outcome, and `fileMissing` beside the verdicts', () => {
    const list = { ...(example('list.json') as { set: number }), set: 7 };
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: list, wakesMaws: false, files: true }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: list, files: false }).ok, '`files` is said only as true').toBe(false);
    const shown = example('show.json') as { set: number; seq: number; task: unknown };
    expect(validateCommandOutput('taskBoard.task', { ok: true, seq: shown.seq, set: shown.set, task: shown.task, files: true }).ok).toBe(true);
    const key = '5eed0000-0000-4000-8000-0000000000f1';
    expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: [], fileMissing: [key] }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: stepOut('file-missing') }).ok, 'a file-missing verdict is not among the verdicts').toBe(false);
  });

  // As B6's case above: only B7's own fields, `previous` built from `current` by removing them
  it('adds the two commands, the readers’ files, `files: true` and act’s fileMissing, none of them required', () => {
    const current = JSON.parse(readFileSync(join(__dirname, '../wire-manifest.json'), 'utf8')) as WireManifest;
    const previous = structuredClone(current);
    previous.minor = current.minor - 1;
    delete previous.entries['commands.taskBoard.file'];
    delete previous.entries['commands.taskBoard.stage'];
    type Props = { properties: Record<string, Props & { items: Props }> };
    const answered = (name: string) => ((previous.entries[`commands.taskBoard.${name}`] as { output: { anyOf: Props[] } }).output.anyOf[0]!);
    const dropTask = (task: Props) => {
      delete task.properties.files;
      delete task.properties.outcomes!.items.properties.files;
      delete task.properties.comments!.items.properties.files;
      delete task.properties.comments!.items.properties.wordless;
    };
    for (const name of ['board', 'closed']) {
      delete answered(name).properties.files;
      dropTask(answered(name).properties.board!.properties.tasks!.items);
    }
    delete answered('task').properties.files;
    dropTask(answered('task').properties.task!);
    delete answered('act').properties.fileMissing;
    const task = (at: string) => [`${at}.properties.comments.items.properties.files`, `${at}.properties.comments.items.properties.wordless`, `${at}.properties.files`, `${at}.properties.outcomes.items.properties.files`];
    const answer = (name: string) => `commands.taskBoard.${name}.output.anyOf.0.properties`;
    const change = classifyWireChange(previous, current);
    expect({ additive: [...change.additive].sort(), breaking: change.breaking }).toEqual({
      additive: [
        `${answer('act')}.fileMissing`,
        `${answer('board')}.files`,
        ...task(`${answer('board')}.board.properties.tasks.items`),
        `${answer('closed')}.files`,
        ...task(`${answer('closed')}.board.properties.tasks.items`),
        'commands.taskBoard.file',
        'commands.taskBoard.stage',
        `${answer('task')}.files`,
        ...task(`${answer('task')}.task`),
      ].sort(),
      breaking: [],
    });
  });
});

// The Task Board's B8 (M2; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §41, L14 to L16): a task's and an
// outcome's `deferred` on what the readers give, `defers: true` from the service, and the verdicts of a defer and an
// undefer in `deferred` beside the others, every one an optional property.
describe('the taskBoard namespace at the set’s version 8', () => {
  it('answers a reader of version 8 with `defers: true`, a task’s and an outcome’s `deferred`, and `deferred` beside the verdicts', () => {
    const list = example('list.json') as { set: number; tasks: { deferred: unknown }[] };
    expect([list.set, list.tasks.some((task) => task.deferred !== null)]).toEqual([12, true]);
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: list, wakesMaws: false, files: true, defers: true }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: list, defers: false }).ok, '`defers` is said only as true').toBe(false);
    const shown = example('show.json') as { set: number; seq: number; task: unknown };
    expect(validateCommandOutput('taskBoard.task', { ok: true, seq: shown.seq, set: shown.set, task: shown.task, files: true, defers: true }).ok).toBe(true);
    for (const step of ['defer-to-a-day', 'defer-until-past', 'defer-stale', 'undefer', 'undefer-never-deferred', 'undefer-closed']) expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: [], deferred: stepOut(step) }).ok, step).toBe(true);
    expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: stepOut('done-current'), reopened: stepOut('reopen-a-done'), deferred: stepOut('defer-no-date') }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: stepOut('defer-to-a-day') }).ok, 'a defer’s verdict is not among the verdicts').toBe(false);
  });

  // As B6's and B7's cases above: only B8's own fields, `previous` built from `current` by removing them
  it('adds a task’s and an outcome’s `deferred`, `defers: true` and act’s `deferred`, none of them required', () => {
    const current = JSON.parse(readFileSync(join(__dirname, '../wire-manifest.json'), 'utf8')) as WireManifest;
    const previous = structuredClone(current);
    previous.minor = current.minor - 1;
    type Props = { properties: Record<string, Props & { items: Props }> };
    const answered = (name: string) => ((previous.entries[`commands.taskBoard.${name}`] as { output: { anyOf: Props[] } }).output.anyOf[0]!);
    const dropTask = (task: Props) => {
      delete task.properties.deferred;
      delete task.properties.outcomes!.items.properties.deferred;
    };
    for (const name of ['board', 'closed']) {
      delete answered(name).properties.defers;
      dropTask(answered(name).properties.board!.properties.tasks!.items);
    }
    delete answered('task').properties.defers;
    dropTask(answered('task').properties.task!);
    delete answered('act').properties.deferred;
    const task = (at: string) => [`${at}.properties.deferred`, `${at}.properties.outcomes.items.properties.deferred`];
    const answer = (name: string) => `commands.taskBoard.${name}.output.anyOf.0.properties`;
    const change = classifyWireChange(previous, current);
    expect({ additive: [...change.additive].sort(), breaking: change.breaking }).toEqual({
      additive: [
        `${answer('act')}.deferred`,
        `${answer('board')}.defers`,
        ...task(`${answer('board')}.board.properties.tasks.items`),
        `${answer('closed')}.defers`,
        ...task(`${answer('closed')}.board.properties.tasks.items`),
        `${answer('task')}.defers`,
        ...task(`${answer('task')}.task`),
      ].sort(),
      breaking: [],
    });
  });
});

// The Task Board's B8 (M5; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §46, L35 and L36): who closed a task on
// what the readers give (a closing's `by` and `dismissed`, an outcome's `by`, a task's `closings`), `dismisses: true` from
// the service, and a dismiss's verdicts in `dismissed` beside the others, every one an optional property.
describe('the taskBoard namespace at the set’s version 9', () => {
  it('answers a reader of version 9 with `dismisses: true`, who closed each task, and `dismissed` beside the verdicts', () => {
    const list = example('list.json') as { set: number; tasks: { closings: unknown[] }[] };
    expect([list.set, list.tasks.every((task) => Array.isArray(task.closings))]).toEqual([12, true]);
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: list, wakesMaws: false, files: true, defers: true, dismisses: true }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: list, dismisses: false }).ok, '`dismisses` is said only as true').toBe(false);
    const closings = JSON.parse((JSON.parse(readFileSync(join(FIXTURES, 'list-closings', 'case.json'), 'utf8')) as { stdout: string }).stdout) as unknown;
    expect(validateCommandOutput('taskBoard.closed', { ok: true, board: closings, files: true, defers: true, dismisses: true }).ok).toBe(true);
    const shown = example('show.json') as { set: number; seq: number; task: unknown };
    expect(validateCommandOutput('taskBoard.task', { ok: true, seq: shown.seq, set: shown.set, task: shown.task, files: true, defers: true, dismisses: true }).ok).toBe(true);
    for (const step of ['dismiss', 'dismiss-stale', 'dismiss-closed', 'dismiss-unknown', 'dismiss-key-reused']) expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: [], dismissed: stepOut(step) }).ok, step).toBe(true);
    expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: stepOut('done-current'), deferred: stepOut('defer-no-date'), dismissed: stepOut('dismiss') }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: stepOut('dismiss') }).ok, 'a dismiss’s verdict is not among the verdicts').toBe(false);
  });

  // As B6's, B7's and B8's M2 cases above: only M5's own fields, `previous` built from `current` by removing them
  it('adds a closing’s `by` and `dismissed`, an outcome’s `by`, a task’s `closings`, `dismisses: true` and act’s `dismissed`, none of them required', () => {
    const current = JSON.parse(readFileSync(join(__dirname, '../wire-manifest.json'), 'utf8')) as WireManifest;
    const previous = structuredClone(current);
    previous.minor = current.minor - 1;
    type Props = { properties: Record<string, Props & { items: Props; anyOf: Props[] }> };
    const answered = (name: string) => ((previous.entries[`commands.taskBoard.${name}`] as { output: { anyOf: Props[] } }).output.anyOf[0]!);
    const dropClosing = (closing: Props) => {
      delete closing.properties.by;
      delete closing.properties.dismissed;
    };
    const dropTask = (task: Props) => {
      delete task.properties.closings;
      delete task.properties.outcomes!.items.properties.by;
      dropClosing(task.properties.closed!.anyOf[0]!);
      dropClosing(task.properties.reopens!.items.properties.was!);
    };
    for (const name of ['board', 'closed']) {
      delete answered(name).properties.dismisses;
      dropTask(answered(name).properties.board!.properties.tasks!.items);
    }
    delete answered('task').properties.dismisses;
    dropTask(answered('task').properties.task!);
    delete answered('act').properties.dismissed;
    const closing = (at: string) => [`${at}.properties.by`, `${at}.properties.dismissed`];
    const task = (at: string) => [`${at}.properties.closings`, `${at}.properties.outcomes.items.properties.by`, ...closing(`${at}.properties.closed.anyOf.0`), ...closing(`${at}.properties.reopens.items.properties.was`)];
    const answer = (name: string) => `commands.taskBoard.${name}.output.anyOf.0.properties`;
    const change = classifyWireChange(previous, current);
    expect({ additive: [...change.additive].sort(), breaking: change.breaking }).toEqual({
      additive: [
        `${answer('act')}.dismissed`,
        `${answer('board')}.dismisses`,
        ...task(`${answer('board')}.board.properties.tasks.items`),
        `${answer('closed')}.dismisses`,
        ...task(`${answer('closed')}.board.properties.tasks.items`),
        `${answer('task')}.dismisses`,
        ...task(`${answer('task')}.task`),
      ].sort(),
      breaking: [],
    });
  });
});

// The Task Board's B10 (M2, docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54): an outcome's `delivery`,
// what became of its notice as the reader judged it, on the three reads that carry outcomes, an optional property
describe('the taskBoard namespace at the set’s version 10', () => {
  it('answers a reader of version 10 or more: the pin’s `show-delivery`, each outcome with its delivery or null', () => {
    const shown = JSON.parse((JSON.parse(readFileSync(join(FIXTURES, 'show-delivery', 'case.json'), 'utf8')) as { stdout: string }).stdout) as { set: number; seq: number; task: { outcomes: { delivery: unknown }[] } };
    expect([shown.set, shown.task.outcomes.every((outcome) => 'delivery' in outcome)]).toEqual([12, true]);
    expect(validateCommandOutput('taskBoard.task', { ok: true, seq: shown.seq, set: shown.set, task: shown.task, files: true, defers: true, dismisses: true }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: example('list.json') }).ok).toBe(true);
  });

  // As the cases above: only M2's own field, `previous` built from `current` by removing it
  it('adds an outcome’s `delivery`, not required', () => {
    const current = JSON.parse(readFileSync(join(__dirname, '../wire-manifest.json'), 'utf8')) as WireManifest;
    const previous = structuredClone(current);
    previous.minor = current.minor - 1;
    type Props = { properties: Record<string, Props & { items: Props }> };
    const answered = (name: string) => ((previous.entries[`commands.taskBoard.${name}`] as { output: { anyOf: Props[] } }).output.anyOf[0]!);
    const dropTask = (task: Props) => void delete task.properties.outcomes!.items.properties.delivery;
    for (const name of ['board', 'closed']) dropTask(answered(name).properties.board!.properties.tasks!.items);
    dropTask(answered('task').properties.task!);
    const answer = (name: string) => `commands.taskBoard.${name}.output.anyOf.0.properties`;
    const change = classifyWireChange(previous, current);
    expect({ additive: [...change.additive].sort(), breaking: change.breaking }).toEqual({
      additive: [
        `${answer('board')}.board.properties.tasks.items.properties.outcomes.items.properties.delivery`,
        `${answer('closed')}.board.properties.tasks.items.properties.outcomes.items.properties.delivery`,
        `${answer('task')}.task.properties.outcomes.items.properties.delivery`,
      ].sort(),
      breaking: [],
    });
  });
});

// The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, N17, N18): a page of a
// linked copy's bytes (`taskBoard.linked`), a task's and a comment's `links` on what the readers give, and `links: true`
// from the service, every one an optional property or a command of its own.
describe('the taskBoard namespace at the set’s version 11', () => {
  const ID = 'a'.repeat(64);
  const MiB = 2 ** 20;

  it('grades a linked copy’s read `view`, by effect, as a file’s', () => {
    expect(gradeOf('taskBoard.linked')).toEqual({ floor: 'view', byEffect: true });
  });

  it('takes a linked copy’s read as a file’s is taken: an id that is any string, an offset from 0, a length of 1 byte to 1 MiB', () => {
    expect(validateCommandInput('taskBoard.linked', { id: ID, offset: 0, length: MiB }).ok).toBe(true);
    expect(validateCommandInput('taskBoard.linked', { id: '../x', offset: 3 * MiB, length: 1 }).ok, 'an id of no copy’s form is answered `gone`').toBe(true);
    for (const input of [{ id: ID, offset: 0, length: 0 }, { id: ID, offset: 0, length: MiB + 1 }, { id: ID, offset: -1, length: 1 }, { id: ID, offset: 0 }, { id: ID, offset: 0, length: 1, kind: 'text/plain' }]) {
      expect(validateCommandInput('taskBoard.linked', input).ok, JSON.stringify(input)).toBe(false);
    }
  });

  it('answers a page of any of the nine kinds, and why it has none', () => {
    for (const kind of ['image/png', 'video/webm', 'text/plain', 'application/octet-stream']) expect(validateCommandOutput('taskBoard.linked', { ok: true, kind, bytes: 3 * MiB, content: 'AAAA' }).ok, kind).toBe(true);
    for (const why of ['gone', 'failed']) expect(validateCommandOutput('taskBoard.linked', { ok: false, why }).ok, why).toBe(true);
    expect(validateCommandOutput('taskBoard.linked', { ok: true, kind: 'text/html', bytes: 4, content: 'AAAA' }).ok).toBe(false);
    expect(validateCommandOutput('taskBoard.file', { ok: true, kind: 'text/plain', bytes: 4, content: 'AAAA' }).ok, 'a file’s page keeps the seven').toBe(false);
  });

  it('answers a reader of version 11 with `links: true` and the records on a task and a comment', () => {
    const list = example('list.json');
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: list, files: true, defers: true, dismisses: true, links: true }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: list, links: false }).ok, '`links` is said only as true').toBe(false);
    const shown = example('show.json') as { set: number; seq: number; task: unknown };
    expect(validateCommandOutput('taskBoard.task', { ok: true, seq: shown.seq, set: shown.set, task: shown.task, files: true, defers: true, dismisses: true, links: true }).ok).toBe(true);
  });

  // As the earlier children's cases above: only B9's own fields, `previous` built from `current` by removing them
  it('adds the command, a task’s and a comment’s `links` and `links: true`, none of them required', () => {
    const current = JSON.parse(readFileSync(join(__dirname, '../wire-manifest.json'), 'utf8')) as WireManifest;
    const previous = structuredClone(current);
    previous.minor = current.minor - 1;
    delete previous.entries['commands.taskBoard.linked'];
    type Props = { properties: Record<string, Props & { items: Props }> };
    const answered = (name: string) => ((previous.entries[`commands.taskBoard.${name}`] as { output: { anyOf: Props[] } }).output.anyOf[0]!);
    const dropTask = (task: Props) => {
      delete task.properties.links;
      delete task.properties.comments!.items.properties.links;
    };
    for (const name of ['board', 'closed']) {
      delete answered(name).properties.links;
      dropTask(answered(name).properties.board!.properties.tasks!.items);
    }
    delete answered('task').properties.links;
    dropTask(answered('task').properties.task!);
    const task = (at: string) => [`${at}.properties.comments.items.properties.links`, `${at}.properties.links`];
    const answer = (name: string) => `commands.taskBoard.${name}.output.anyOf.0.properties`;
    const change = classifyWireChange(previous, current);
    expect({ additive: [...change.additive].sort(), breaking: change.breaking }).toEqual({
      additive: [
        `${answer('board')}.links`,
        ...task(`${answer('board')}.board.properties.tasks.items`),
        `${answer('closed')}.links`,
        ...task(`${answer('closed')}.board.properties.tasks.items`),
        'commands.taskBoard.linked',
        `${answer('task')}.links`,
        ...task(`${answer('task')}.task`),
      ].sort(),
      breaking: [],
    });
  });
});

// The hosted store's H8 (T7; docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 4)
describe('the taskBoard namespace at the set’s version 12', () => {
  type Props = { properties: Record<string, Props & { items: Props }> };

  it('answers a reader of version 12 with `namesDeferral: true` and each record’s `press`, and an undefer’s `stale` in `undeferStale` alone', () => {
    const shown = (stepOut('show-press') as { set: number; seq: number; task: unknown }[])[0]!;
    expect(validateCommandOutput('taskBoard.task', { ok: true, ...shown, v: undefined, files: true, defers: true, dismisses: true, links: true, namesDeferral: true }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.board', { ok: true, board: example('list.json'), namesDeferral: false }).ok, 'said only as true').toBe(false);
    const stale = stepOut('undefer-another-deferral');
    expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: [], undeferStale: stale }).ok).toBe(true);
    expect(validateCommandOutput('taskBoard.act', { ok: true, verdicts: [], deferred: stale }).ok).toBe(false);
  });

  // As the earlier children's cases above: only T7's own fields, `previous` built from `current` by removing them
  it('adds `press` to each record of an act, `namesDeferral: true` and act’s `undeferStale`, none of them required', () => {
    const current = JSON.parse(readFileSync(join(__dirname, '../wire-manifest.json'), 'utf8')) as WireManifest;
    const previous = JSON.parse(JSON.stringify(current), (name, value: unknown) => {
      if (name === 'properties' && typeof value === 'object' && value !== null) {
        const kept = value as Record<string, unknown>;
        for (const added of ['namesDeferral', 'undeferStale', ...('at' in kept && 'seq' in kept ? ['press'] : [])]) delete kept[added];
      }
      return value;
    }) as WireManifest;
    previous.minor = current.minor - 1;
    const change = classifyWireChange(previous, current);
    expect(change.breaking).toEqual([]);
    const answered = (current.entries['commands.taskBoard.task'] as { output: { anyOf: Props[] } }).output.anyOf[0]!.properties;
    expect(Object.keys(answered)).toContain('namesDeferral');
    expect(change.additive.filter((at) => at.endsWith('.press') && at.startsWith('commands.taskBoard.task.')).length).toBeGreaterThanOrEqual(7); // an outcome, a comment, a closing, the two entries of `closings`, a reopen, a deferral
    expect(change.additive.every((at) => /^commands\.taskBoard\.(board|closed|task|act)\./.test(at))).toBe(true);
  });
});
