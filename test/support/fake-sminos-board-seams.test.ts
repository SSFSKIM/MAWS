// The board's stand-in, its two seams for the hosted store's acceptance (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md,
// M5): FAKE_SMINOS_BOARD_SHIFT moves every time its readers print by the milliseconds a file holds, so a pinned step's
// store reads as of today (a closed task's lapse counts from its closing); FAKE_SMINOS_BOARD_HOLD keeps a door's run
// that met its step between writing the store and printing the verdict, so a suite ends MAWS's daemon in exactly that
// moment. Beside the stand-in's own suite, which this milestone leaves as it is.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_SMINOS_BOARD, boardStep, seedStore, stageStep, storeOf } from './task-board-records';

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-board-seams-'));
  scratch.push(dir);
  return dir;
};

const DAY_MS = 86_400_000;
const KEY = '0b0a0d00-0000-4000-8000-000000000003';

function reader(home: string, args: string[], knobs: Record<string, string> = {}): Record<string, unknown> {
  const ran = spawnSync(FAKE_SMINOS_BOARD, ['task', ...args, '--json'], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, ...knobs } });
  expect({ code: ran.status, stderr: ran.stderr }).toEqual({ code: 0, stderr: '' });
  return JSON.parse(ran.stdout) as Record<string, unknown>;
}

/** Every string of `value` that is one of the set's times, by its path, the same paths in `other` beside it. */
function timesOf(value: unknown, at = ''): Map<string, string> {
  const found = new Map<string, string>();
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) found.set(at, value);
  else if (value !== null && typeof value === 'object') for (const [name, inner] of Object.entries(value)) for (const [path, time] of timesOf(inner, `${at}/${name}`)) found.set(path, time);
  return found;
}

describe('the board’s stand-in, FAKE_SMINOS_BOARD_SHIFT', { timeout: 30_000 }, () => {
  it('moves every time its readers print by the milliseconds the file holds, read at each call, and nothing else', () => {
    const home = tempDir();
    seedStore(home, 'reopen-a-done', 'after'); // t1 open, an outcome, a reopen; t2 open with a day due
    const shift = join(tempDir(), 'shift');
    const plain = { list: reader(home, ['list', '--all']), show: reader(home, ['show', 't1']), waiting: reader(home, ['waiting']) };
    writeFileSync(shift, String(29 * DAY_MS + 1));
    const moved = { list: reader(home, ['list', '--all'], { FAKE_SMINOS_BOARD_SHIFT: shift }), show: reader(home, ['show', 't1'], { FAKE_SMINOS_BOARD_SHIFT: shift }), waiting: reader(home, ['waiting'], { FAKE_SMINOS_BOARD_SHIFT: shift }) };
    const times = timesOf(plain);
    expect([...times.keys()]).toEqual(expect.arrayContaining(['/list/tasks/0/createdAt', '/list/tasks/0/updatedAt', '/list/tasks/0/outcomes/0/at', '/list/tasks/0/reopens/0/at', '/show/task/createdAt']));
    const shifted = timesOf(moved);
    expect([...shifted.keys()]).toEqual([...times.keys()]);
    for (const [path, time] of times) expect(shifted.get(path), path).toBe(new Date(Date.parse(time) + 29 * DAY_MS + 1).toISOString());
    // what is not a time is as it was: a day due among it
    const strip = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_, inner: unknown) => (typeof inner === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(inner) ? 'time' : inner)));
    expect(strip(moved)).toEqual(strip(plain));
    expect((moved.list.tasks as Array<{ due: string | null }>).map((task) => task.due)).toEqual((plain.list.tasks as Array<{ due: string | null }>).map((task) => task.due));
    // read at each call: the file changed, the next read follows it; no file, no shift
    writeFileSync(shift, String(-DAY_MS));
    expect(timesOf(reader(home, ['show', 't1'], { FAKE_SMINOS_BOARD_SHIFT: shift })).get('/task/createdAt')).toBe(new Date(Date.parse(times.get('/show/task/createdAt')!) - DAY_MS).toISOString());
    rmSync(shift);
    expect(reader(home, ['show', 't1'], { FAKE_SMINOS_BOARD_SHIFT: shift })).toEqual(plain.show);
  });
});

describe('the board’s stand-in, FAKE_SMINOS_BOARD_HOLD', { timeout: 30_000 }, () => {
  it('holds a door’s run that met its step after the store is written and before the verdict is printed, saying which key waits, until the file is removed', async () => {
    const home = tempDir();
    seedStore(home, 'done-current', 'before');
    stageStep(home, 'done-current');
    const hold = join(tempDir(), 'hold');
    writeFileSync(hold, '');
    const line = { ...(JSON.parse(boardStep('done-current').stdin!) as Record<string, unknown>), key: KEY };
    const child = spawn(FAKE_SMINOS_BOARD, ['task', 'act'], { env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, FAKE_SMINOS_BOARD_HOLD: hold }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => void (stdout += chunk.toString()));
    const exited = new Promise<number | null>((done) => child.once('exit', (code) => done(code)));
    child.stdin.end(`${JSON.stringify(line)}\n`);
    const deadline = Date.now() + 10_000;
    while (!existsSync(`${hold}.at`) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
    expect(readFileSync(`${hold}.at`, 'utf8')).toBe(KEY);
    // applied: the step's store, its key bound; nothing printed yet, and the run waits
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(storeOf('done-current', 'after')!.replaceAll('5eed0000-0000-4000-8000-00000000c001', KEY));
    await new Promise((done) => setTimeout(done, 300));
    expect({ stdout, exit: child.exitCode }).toEqual({ stdout: '', exit: null });
    rmSync(hold);
    expect(await exited).toBe(0);
    expect(stdout).toBe(boardStep('done-current').stdout.replaceAll('5eed0000-0000-4000-8000-00000000c001', KEY));
  });

  it('holds nothing where the file does not exist, nor a line the staged step does not meet', () => {
    const home = tempDir();
    seedStore(home, 'done-current', 'before');
    stageStep(home, 'done-current');
    const hold = join(tempDir(), 'hold');
    writeFileSync(hold, '');
    const refused = spawnSync(FAKE_SMINOS_BOARD, ['task', 'act'], { input: '{"v":1,"key":"x","act":"done","task":"t9"}\n', encoding: 'utf8', env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, FAKE_SMINOS_BOARD_HOLD: hold }, timeout: 10_000 });
    expect(refused.status).toBe(1);
    expect(existsSync(`${hold}.at`)).toBe(false);
    rmSync(hold);
    const ran = spawnSync(FAKE_SMINOS_BOARD, ['task', 'act'], { input: boardStep('done-current').stdin!, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, FAKE_SMINOS_BOARD_HOLD: hold }, timeout: 10_000 });
    expect({ code: ran.status, stdout: ran.stdout }).toEqual({ code: 0, stdout: boardStep('done-current').stdout });
  });
});
