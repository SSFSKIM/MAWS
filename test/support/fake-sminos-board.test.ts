// The stand-in for the Task Board's verbs (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §14, M1), held
// where a fault in it would let the suites over it pass on something the real sminos does not do: its readers print the
// pin's reader steps as the pin's readers do, its door takes no line the staged step did not describe, and playing an
// older sminos it hands on what such a one hands on. What else a suite needs of it, that suite meets itself
// (src/services/task-board/service.test.ts first).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { boardStamp } from '../../src/services/task-board/stamp';
import { FAKE_SMINOS_BOARD, boardStep, seedStore, stageStep, storeOf } from './task-board-records';
import { DELIVERY_STEP, pinDeliveries } from './task-board-delivery';

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-board-stand-in-'));
  scratch.push(dir);
  return dir;
};

const KEY = '0b0a0d00-0000-4000-8000-000000000001';
const OTHER = '0b0a0d00-0000-4000-8000-000000000002';

function standIn(home: string, args: string[], input = '', knobs: Record<string, string> = {}) {
  const ran = spawnSync(FAKE_SMINOS_BOARD, args, { input, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, ...knobs } });
  return { code: ran.status, stdout: ran.stdout, stderr: ran.stderr };
}
/** A knob whose value the stand-in reads from a file. */
const knob = (name: string, value: unknown): Record<string, string> => {
  const file = join(tempDir(), name);
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  return { [name]: file };
};
const act = (home: string, input: string) => standIn(home, ['task', 'act'], input);
const store = (home: string): string => readFileSync(join(home, 'tasks', 'state.json'), 'utf8');
const json = (text: string): unknown => JSON.parse(text);
const lineOf = (name: string): string => boardStep(name).stdin!.trimEnd();

describe('the board’s stand-in', { timeout: 30_000 }, () => {
  it.each(['waiting-owed-after-shown', 'list-deferrals', 'list-closings', 'show-closings', DELIVERY_STEP, 'show-links', 'show-press'])('prints the pin’s reader step %s as the pin’s reader does, and writes nothing', (name) => {
    const home = tempDir();
    seedStore(home, name);
    const step = boardStep(name);
    const ran = standIn(home, step.argv, '', {
      // the pin's world: a1 in no project, a3 a MAWS-run session in none
      ...knob('FAKE_SMINOS_TARGETS', { '5eed0000-0000-4000-8000-0000000000a1': { project_name: null }, '5eed0000-0000-4000-8000-0000000000a3': { runner: 'maws', project: null, project_name: null } }),
      ...knob('FAKE_SMINOS_BOARD_TODAY', step.now.slice(0, 10)),
      ...(name === DELIVERY_STEP ? knob('FAKE_SMINOS_BOARD_RECEIPTS', pinDeliveries()) : {}),
    });
    expect(ran.code).toBe(step.exit);
    expect(json(ran.stdout)).toEqual(json(step.stdout));
    expect(store(home)).toBe(storeOf(name, 'after'));
  });

  it('plays version 7 as a sminos of before B8 reads: `set` 7, every stored `deferred` handed on unjudged', () => {
    const home = tempDir();
    seedStore(home, 'list-deferrals');
    const list = json(standIn(home, ['task', 'list', '--json'], '', knob('FAKE_SMINOS_BOARD_SET', '7\n')).stdout) as { set?: number; tasks: { id: string; deferred?: unknown; outcomes: { deferred?: unknown }[] }[] };
    const stored = json(store(home)) as { tasks: Record<string, { deferred: unknown; outcomes: { deferred?: unknown }[] }> };
    expect([list.set, list.tasks.map((task) => task.id)]).toEqual([7, ['t1', 't2', 't3']]);
    expect(list.tasks.map((task) => [task.deferred, task.outcomes.map((outcome) => outcome.deferred)])).toEqual(list.tasks.map((task) => [stored.tasks[task.id]!.deferred, stored.tasks[task.id]!.outcomes.map((outcome) => outcome.deferred)]));
  });

  it('refuses a line that differs from its staged step in anything but its key, its wake and its press, prints nothing and changes nothing', () => {
    const line = lineOf('done-current');
    const home = tempDir();
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    const before = store(home);
    for (const variant of [line.replace('"revision":2', '"revision":1'), line.replace('"wake":null', '"wake":null,"by":"page"'), `${line}\n${line}`]) {
      const ran = act(home, `${variant}\n`);
      expect({ variant, code: ran.code, stdout: ran.stdout }).toEqual({ variant, code: 1, stdout: '' });
      expect(store(home)).toBe(before);
      expect(existsSync(join(home, 'tasks.next', '1', 'case.json'))).toBe(true);
    }
  });

  it('binds a step’s key to the key it is handed, and holds every later step to that binding: an act, then the same line again', async () => {
    const home = tempDir();
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    stageStep(home, 'same-line-twice');
    stageStep(home, 'same-line-twice');
    const fixtureKey = (json(lineOf('done-current')) as { key: string }).key;
    const line = lineOf('done-current').replace(fixtureKey, KEY);
    const first = act(home, `${line}\n`);
    expect(first).toMatchObject({ code: 0, stdout: boardStep('done-current').stdout.replace(fixtureKey, KEY) });
    const applied = store(home);
    expect(applied).toBe(storeOf('done-current', 'after')!.replaceAll(fixtureKey, KEY));
    // The same line again answers the first verdict over a store it does not write: its stamp does not move
    const stamp = await boardStamp(home);
    expect(act(home, `${line}\n`)).toMatchObject({ code: 0, stdout: first.stdout });
    expect(store(home)).toBe(applied);
    expect(await boardStamp(home)).toBe(stamp);
    // Under another key it is not the step's line
    expect(act(home, `${line.replace(KEY, OTHER)}\n`)).toMatchObject({ code: 1, stdout: '' });
    expect(store(home)).toBe(applied);
  });
});
