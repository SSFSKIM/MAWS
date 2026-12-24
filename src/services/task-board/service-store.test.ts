// The board's service, what the hosted store's board kind reads and presses through (docs/doperpowers/plans/
// 2026-12-06-hosted-store-h3-tasks.md, M2; `TaskBoardStore`): `whole` hands on each task the reader printed, unread, and
// `set` as printed; `handLine` hands the door one line once, unless the kind's look says a thing moved while the command
// was found, and answers its exit and what it printed, unread. Beside the service's own suite, which this milestone
// leaves as it is. The board's stand-in (test/support/fake-sminos-board.mjs) replays the pin's door; small shell
// stand-ins exit as a case needs. No test here reaches an installed sminos.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SET_PRESSED } from '@shared/task-board/model';
import { FAKE_SMINOS_BOARD, boardStep, heardCalls, seedStore, stageStep } from '../../../test/support/task-board-records';
import { BOARD_OUTPUT_MAX } from './cli';
import { createTaskBoardService, type TaskBoardServiceDeps } from './service';
import { knownShell } from '../../../test/support/known-shell';

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-task-board-store-'));
  scratch.push(dir);
  return dir;
};

const KEY = '0b0a0d00-0000-4000-8000-000000000001';
const STANDS = () => true; // the kind's look, where nothing moved

// The service over a scratch sminos home, with `cli` named in MAWS_SMINOS_CLI.
function service(cli: string, { shell = {}, timing }: { shell?: Record<string, string>; timing?: TaskBoardServiceDeps['timing'] } = {}) {
  const home = tempDir();
  const board = createTaskBoardService({
    home: Promise.resolve(home),
    shell: knownShell({ PATH: process.env.PATH ?? '', MAWS_SMINOS_CLI: cli, ...shell }),
    env: {},
    configHome: Promise.resolve(join(home, 'no-config')),
    copies: join(tempDir(), 'copies'),
    locate: { underTest: true },
    ...(timing === undefined ? {} : { timing }),
  });
  return { home, board };
}

// A shell stand-in: the locator's probe answers 3, as a sminos that knows the sheet does; `task` runs `body`.
function shellStandIn(body: string): string {
  const path = join(tempDir(), 'sminos');
  writeFileSync(path, `#!/bin/sh\nif [ "$1" = sheet ]; then exit 3; fi\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const lineOf = (name: string): string => boardStep(name).stdin!.trimEnd();
/** The `task` verbs the stand-in heard, the locator's probe passed over. */
const taskCalls = (heard: string) => heardCalls(heard).filter((call) => call.argv[0] === 'task').map((call) => call.argv);

describe('the board’s service, its whole read', { timeout: 30_000 }, () => {
  it('runs `sminos task list --all --json` once, and hands on each task as printed, a field MAWS does not know among it, and `set` as printed', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    seedStore(home, 'unknown-fields-kept', 'after'); // t1 carries `future`, which no version of MAWS's model knows
    const whole = await board.whole();
    expect(whole).toMatchObject({ ok: true, seq: 4, set: SET_PRESSED }); // the stand-in plays the pin's version, the pressed time's (H8)
    if (!whole.ok) throw new Error('unread');
    expect(whole.tasks.map((task) => task.id)).toEqual(['t1', 't2']);
    expect(whole.tasks[0]).toMatchObject({ future: ['kept'], title: 'Log in to the cloud console', target: { session: '5eed0000-0000-4000-8000-0000000000a1' } });
    expect(taskCalls(heard)).toEqual([['task', 'list', '--all', '--json']]); // the locator's probe aside
  });

  it('reads `set` as null where the reader printed none, and holds the answer to its shape', async () => {
    expect(await service(shellStandIn(`echo '{"v":1,"seq":3,"tasks":[{"id":"t1","what":1}]}'`)).board.whole()).toEqual({ ok: true, seq: 3, set: null, tasks: [{ id: 't1', what: 1 }] });
    expect(await service(shellStandIn(`echo '{"v":1,"set":8,"seq":0,"tasks":[]}'`)).board.whole()).toEqual({ ok: true, seq: 0, set: 8, tasks: [] });
    for (const printed of ['{"v":2,"seq":0,"tasks":[]}', '{"v":1,"tasks":[]}', '{"v":1,"seq":-1,"tasks":[]}', '{"v":1,"seq":0,"tasks":[1]}', '{"v":1,"seq":0,"tasks":[[]]}', '{"v":1,"seq":0}', '{"v":1,"set":0,"seq":0,"tasks":[]}', '{"v":1,"set":"7","seq":0,"tasks":[]}', 'not json']) {
      expect([printed, await service(shellStandIn(`echo '${printed}'`)).board.whole()]).toEqual([printed, { ok: false, why: 'unreadable', detail: expect.any(String) }]);
    }
  });

  it('reads its exits by the readers’ table: 2 an older sminos, 1 a store that cannot be read, an answer past 32 MiB too large', async () => {
    expect(await service(shellStandIn('exit 2')).board.whole()).toMatchObject({ ok: false, why: 'old-sminos' });
    expect(await service(shellStandIn('exit 1')).board.whole()).toMatchObject({ ok: false, why: 'unreadable' });
    expect(await service(shellStandIn('exit 3')).board.whole()).toMatchObject({ ok: false, why: 'failed' });
    const big = shellStandIn(`head -c ${BOARD_OUTPUT_MAX + 1024} /dev/zero | tr '\\000' ' '`);
    expect(await service(big).board.whole()).toEqual({ ok: false, why: 'unreadable', detail: 'The board is too large to read here.' });
  });

  it('coalesces as the other readers do: callers that ask while a read is out share the next', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    const reads = await Promise.all([board.whole(), board.whole(), board.whole()]);
    expect(reads.every((read) => read.ok)).toBe(true);
    expect(taskCalls(heard)).toHaveLength(2); // the first, and one shared by the two that asked while it was out
  });
});

describe('the board’s service, one line to the door', { timeout: 30_000 }, () => {
  it('hands the door the line once, as its own bytes, and answers the verdict object it printed, unchanged', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    const line = lineOf('done-current');
    expect(await board.handLine(line, STANDS)).toEqual({ ran: true, code: 0, printed: [JSON.parse(boardStep('done-current').stdout)] });
    expect(heardCalls(heard).filter((call) => call.argv.join(' ') === 'task act')).toEqual([{ argv: ['task', 'act'], stdin: `${line}\n` }]);
  });

  it('hands on a line the pinned model does not read, and a refused verdict, as the door printed them', async () => {
    const verdict = `{"v":1,"key":"${KEY}","act":"defer","verdict":"refused","task":"t1","revision":2,"state":"open","reason":"until-past","later":true}`;
    const { board } = service(shellStandIn(`cat > /dev/null; echo '${verdict}'`));
    expect(await board.handLine(`{"v":1,"key":"${KEY}","act":"defer","task":"t1","revision":2,"until":"2020-01-01"}`, STANDS)).toEqual({ ran: true, code: 0, printed: [JSON.parse(verdict)] });
  });

  it('answers an exit as it came, with what was printed: 2 as 2, 75 as 75, and nothing sent again', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const exit = join(tempDir(), 'exit');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard, FAKE_SMINOS_BOARD_EXIT: exit } });
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    writeFileSync(exit, '2');
    expect(await board.handLine(lineOf('done-current'), STANDS)).toEqual({ ran: true, code: 2, printed: [] });
    writeFileSync(exit, '75');
    expect(await board.handLine(lineOf('done-current'), STANDS)).toEqual({ ran: true, code: 75, printed: [] });
    expect(heardCalls(heard).filter((call) => call.argv.join(' ') === 'task act')).toHaveLength(2);
    const twice = service(shellStandIn(`cat > /dev/null; echo '{"key":"a"}'; echo 'a sentence'; echo '[1]'; echo '{"key":"b"}'; exit 1`)).board;
    expect(await twice.handLine(`{"v":1,"key":"${KEY}"}`, STANDS)).toEqual({ ran: true, code: 1, printed: [{ key: 'a' }, { key: 'b' }] });
  });

  it('asks `stands` once the command is found and before the door starts: a move while the command was found starts no `task act`', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    let moved = false;
    const asked: boolean[] = [];
    const handed = board.handLine(lineOf('done-current'), () => {
      asked.push(moved);
      return !moved;
    });
    moved = true; // while the command is still being found (the locator's probe runs first)
    expect(await handed).toEqual({ ran: false, why: 'moved' });
    expect(asked).toEqual([true]); // asked after the wait, not when the call was made
    expect(taskCalls(heard)).toEqual([]);
    // Nothing moved: the same line is handed over
    expect(await board.handLine(lineOf('done-current'), STANDS)).toMatchObject({ ran: true, code: 0 });
    expect(taskCalls(heard)).toEqual([['task', 'act']]);
  });

  it('runs nothing for a text of two lines', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    const line = lineOf('done-current');
    for (const text of [`${line}\n${line}`, `${line}\n`, `${line}\r`]) expect(await board.handLine(text, STANDS)).toEqual({ ran: false, why: 'not-one-line' });
    expect(heardCalls(heard)).toEqual([]);
  });

  it('answers no code for a door with no answer in its bound, and not run for a command that cannot be started', async () => {
    expect(await service(shellStandIn('sleep 5'), { timing: { actMs: 400 } }).board.handLine(`{"v":1,"key":"${KEY}"}`, STANDS)).toEqual({ ran: true, code: null, printed: [] });
    const { board } = service(join(tempDir(), 'no-such-sminos'));
    expect(await board.handLine(`{"v":1,"key":"${KEY}"}`, STANDS)).toMatchObject({ ran: false, why: expect.any(String) });
    board.stop();
    expect(await board.handLine(`{"v":1,"key":"${KEY}"}`, STANDS)).toEqual({ ran: false, why: 'stopped' });
  });
});
