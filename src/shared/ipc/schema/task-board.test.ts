// X2 `taskBoard.*` (the Task Board's B3, M1; docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §16): the
// machine's namespace, five commands and one event; what crosses is what B2's service answers; a window's lines are any
// strings, the service's reading being the only one; each command is graded by effect at its floor; and the event is the
// machine host's (src/main/machines/link-surface.test.ts holds it to this machine's own app).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gradeOf } from '../grades';
import { MACHINE_EVENTS } from '../schema';
import { validateCommandInput, validateCommandOutput, validateEventPayload } from '../validate';
import { commands, events } from './task-board';

const FIXTURES = join(__dirname, '../../../../test/fixtures/task-board/set/fixtures');
const stepOut = (name: string) => (JSON.parse(readFileSync(join(FIXTURES, name, 'case.json'), 'utf8')) as { stdout: string }).stdout.trim().split('\n').map((line) => JSON.parse(line) as unknown);

describe('the taskBoard namespace on the wire', () => {
  it('is the machine’s, five commands and one event, and the event is among the machine host’s', () => {
    expect(Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, spec.owner]))).toEqual({
      'taskBoard.state': 'machine', 'taskBoard.board': 'machine', 'taskBoard.closed': 'machine', 'taskBoard.task': 'machine', 'taskBoard.act': 'machine',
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
