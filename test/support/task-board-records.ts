// Task Board stores for tests (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §14): a step of the pinned
// set seeded under a scratch sminos home, and a step staged for the board's stand-in (./fake-sminos-board.mjs) to
// replay. The fixtures are read in place and never edited.
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const TASK_BOARD_SET = join(__dirname, '../fixtures/task-board/set');
export const TASK_BOARD_FIXTURES = join(TASK_BOARD_SET, 'fixtures');
export const FAKE_SMINOS_BOARD = join(__dirname, 'fake-sminos-board.mjs');

/** A step of the pin, as its `case.json` states it. */
export interface BoardStep {
  name: string;
  covers: string;
  now: string;
  session: string | null;
  argv: string[];
  stdin: string | null;
  exit: number;
  stdout: string;
  stderr: string;
  /** From the set's version 4: the sessions and notices the step's door saw, which the stand-in does not read. */
  world?: unknown;
}

export const boardSteps = (): string[] => readdirSync(TASK_BOARD_FIXTURES).sort();
export const boardStep = (name: string): BoardStep => JSON.parse(readFileSync(join(TASK_BOARD_FIXTURES, name, 'case.json'), 'utf8')) as BoardStep;
/** The steps of the door, `sminos task act`, which the stand-in replays. */
export const doorSteps = (): string[] => boardSteps().filter((name) => boardStep(name).argv.join(' ') === 'task act');
/** A step's store, as the bytes the pin holds; null on a side with no store. */
export const storeOf = (name: string, side: 'before' | 'after'): string | null => {
  const path = join(TASK_BOARD_FIXTURES, name, side, 'tasks', 'state.json');
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
};

/** A step's side seeded as the sminos home `home`: its `tasks/state.json` and the thread records it reads. */
export function seedStore(home: string, name: string, side: 'before' | 'after' = 'before'): void {
  const from = join(TASK_BOARD_FIXTURES, name, side);
  mkdirSync(home, { recursive: true });
  if (existsSync(from)) cpSync(from, home, { recursive: true });
}

/**
 * A step staged for the stand-in's door, after any staged before it: its `case.json`, its `after` store, and its `before`
 * store where it has one, by which the stand-in knows a step that writes nothing.
 */
export function stageStep(home: string, name: string): void {
  const next = join(home, 'tasks.next');
  mkdirSync(next, { recursive: true });
  const taken = readdirSync(next).filter((entry) => /^[0-9]+$/.test(entry)).map(Number);
  const dir = join(next, String(taken.length === 0 ? 1 : Math.max(...taken) + 1));
  mkdirSync(join(dir, 'after', 'tasks'), { recursive: true });
  cpSync(join(TASK_BOARD_FIXTURES, name, 'case.json'), join(dir, 'case.json'));
  cpSync(join(TASK_BOARD_FIXTURES, name, 'after', 'tasks', 'state.json'), join(dir, 'after', 'tasks', 'state.json'));
  const before = join(TASK_BOARD_FIXTURES, name, 'before', 'tasks', 'state.json');
  if (existsSync(before)) {
    mkdirSync(join(dir, 'before', 'tasks'), { recursive: true });
    cpSync(before, join(dir, 'before', 'tasks', 'state.json'));
  }
}

/**
 * A step of the pin staged as `stageStep` stages it, then its line and its `after` store changed by `change`: an act the
 * pin holds no step for, made from the nearest one that has (the Task Board's B7, M7: a done with a video and no note,
 * from `done-with-a-staged-file`). The stand-in replays it as any staged step, and decides nothing of it.
 */
export function stageChangedStep(home: string, name: string, change: (step: BoardStep, after: { tasks: Record<string, Record<string, unknown>> }) => void): void {
  stageStep(home, name);
  const next = join(home, 'tasks.next');
  const dir = join(next, String(Math.max(...readdirSync(next).filter((entry) => /^[0-9]+$/.test(entry)).map(Number))));
  const step = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as BoardStep;
  const after = JSON.parse(readFileSync(join(dir, 'after', 'tasks', 'state.json'), 'utf8')) as { tasks: Record<string, Record<string, unknown>> };
  change(step, after);
  writeFileSync(join(dir, 'case.json'), JSON.stringify(step, null, 1));
  writeFileSync(join(dir, 'after', 'tasks', 'state.json'), JSON.stringify(after, null, 1));
}

/** What the stand-in was handed, one entry a call, from the file FAKE_SMINOS_BOARD_HEARD names. */
export const heardCalls = (file: string): { argv: string[]; stdin: string }[] =>
  existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as { argv: string[]; stdin: string }) : [];

/**
 * The stand-in as an installed command (B3's M4, docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20): a
 * launcher `<dir>/bin/sminos` that runs it, with the published set's manifest where a plugin ships it, two directories
 * up from the launcher (`<dir>/types/tasks/MANIFEST.json`). `version` is the knob: the manifest's `version`, none at
 * all, or a file that does not parse. Answers the launcher's path, for MAWS_SMINOS_CLI.
 */
export function installedStandIn(dir: string, version: number | 'absent' | 'unreadable'): string {
  const launcher = join(dir, 'bin', 'sminos');
  mkdirSync(join(dir, 'bin'), { recursive: true });
  writeFileSync(launcher, `#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' '${FAKE_SMINOS_BOARD.replaceAll("'", "'\\''")}' "$@"\n`);
  chmodSync(launcher, 0o755);
  const manifest = join(dir, 'types', 'tasks', 'MANIFEST.json');
  mkdirSync(join(dir, 'types', 'tasks'), { recursive: true });
  if (version === 'unreadable') writeFileSync(manifest, '{"version":');
  else if (version !== 'absent') writeFileSync(manifest, `${JSON.stringify({ v: 1, version, digest: '0'.repeat(64), files: {} }, null, 1)}\n`);
  return launcher;
}
