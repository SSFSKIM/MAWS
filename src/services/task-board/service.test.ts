// The board's service (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §8, M1; acceptance B.i and B.j at
// the service): it runs the `sminos` MAWS finds without the parent session's variables, hands the door each line as the
// text it was given, refuses a line the pin's door refuses before anything runs, reads every exit as §8's table says,
// and answers a read only from a run started after it was asked. The board's stand-in
// (test/support/fake-sminos-board.mjs) replays the pin's door; small shell stand-ins exit as a row of the table needs.
// No test here reaches an installed sminos.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureConsole } from '../../../test/support/console-capture';
import { FAKE_SMINOS_BOARD, TASK_BOARD_SET, boardStep, heardCalls, installedStandIn, seedStore, stageStep, storeOf } from '../../../test/support/task-board-records';
import { ATTACHED_PAGE_BYTES } from '@shared/attached-files/kinds';
import { BoardWaitingSchema } from '@shared/task-board/model';
import { BOARD_OUTPUT_MAX, boardEnvironment } from './cli';
import { namelessFile } from './files';
import { createTaskBoardService, type TaskBoardServiceDeps } from './service';
import { knownShell } from '../../../test/support/known-shell';

const scratch: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-task-board-'));
  scratch.push(dir);
  return dir;
};

const SESSION = '5eed0000-0000-4000-8000-0000000000a1';
const KEY = '0b0a0d00-0000-4000-8000-000000000001';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The service over a scratch sminos home, with `cli` named in MAWS_SMINOS_CLI. The parent session's variables are in
// MAWS's own environment and in the login shell's, as in a daemon started from a session's shell.
function service(cli: string, { shell = {}, timing, wakes }: { shell?: Record<string, string>; timing?: TaskBoardServiceDeps['timing']; wakes?: TaskBoardServiceDeps['wakes'] } = {}) {
  const home = tempDir();
  const parent = { CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_PID: '4242', CLAUDECODE: '1' };
  const board = createTaskBoardService({
    home: Promise.resolve(home),
    shell: knownShell({ PATH: process.env.PATH ?? '', MAWS_SMINOS_CLI: cli, ...parent, ...shell }),
    env: { ...parent },
    configHome: Promise.resolve(join(home, 'no-config')),
    copies: join(tempDir(), 'copies'),
    locate: { underTest: true },
    ...(timing === undefined ? {} : { timing }),
    ...(wakes === undefined ? {} : { wakes }),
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

const EMPTY_BOARD = '{"v":1,"seq":0,"tasks":[]}';
const lineOf = (name: string): string => boardStep(name).stdin!.trimEnd();

describe('the board’s service', { timeout: 30_000 }, () => {
  it('runs nothing when it is made, and nothing until a board is asked for', async () => {
    const log = join(tempDir(), 'ran');
    const { board } = service(shellStandIn(`echo "$@" >> "${log}"; echo '${EMPTY_BOARD}'`));
    await sleep(200);
    expect(existsSync(log)).toBe(false);
    expect(await board.board()).toMatchObject({ ok: true });
    expect(readFileSync(log, 'utf8')).toBe('task list --json\n');
    board.stop();
  });

  it('answers the board, the closed tasks and one task from the command’s own answers', async () => {
    const targets = join(tempDir(), 'targets.json');
    writeFileSync(targets, JSON.stringify({ [SESSION]: { state: 'running', project_name: 'web-console' } }));
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_TARGETS: targets } });
    seedStore(home, 'done-current', 'after'); // t1 done, t2 open
    const open = await board.board();
    expect(open).toMatchObject({ ok: true, board: { v: 1, seq: 4, tasks: [{ id: 't2', project_name: 'web-console', target: { state: 'running', project_name: 'web-console' } }] } });
    expect(open).not.toHaveProperty('wakesMaws'); // B3's to fill
    expect(await board.closed()).toMatchObject({ ok: true, board: { tasks: [{ id: 't1', state: 'done' }] } });
    expect(await board.task('t1')).toMatchObject({ ok: true, seq: 4, task: { id: 't1', updated: true } });
    expect(await board.task('t99')).toEqual({ ok: true, task: null }); // exit 3: the store holds no such task
  });

  it('runs nothing for an id that is not whole t[1-9][0-9]*', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    for (const id of ['t0', 't07', 'T1', 't1 ', '1', '', 't1/../t2', '--json']) expect(await board.task(id), id).toEqual({ ok: true, task: null });
    expect(heardCalls(heard)).toEqual([]);
  });

  it('starts the probe and every command without the parent session’s variables, from MAWS’s environment and the login shell’s alike', async () => {
    const log = join(tempDir(), 'env');
    const cli = join(tempDir(), 'sminos');
    writeFileSync(cli, `#!/bin/sh\necho "$1 \${CLAUDE_CODE_SESSION_ID-unset} \${CLAUDE_PID-unset} \${CLAUDECODE-unset} \${KEPT-unset}" >> "${log}"\nif [ "$1" = sheet ]; then exit 3; fi\necho '${EMPTY_BOARD}'\n`);
    chmodSync(cli, 0o755);
    const { board } = service(cli, { shell: { KEPT: 'yes' } });
    await board.board();
    await board.task('t1');
    expect(readFileSync(log, 'utf8')).toBe('sheet unset unset unset yes\ntask unset unset unset yes\ntask unset unset unset yes\n');
    expect(boardEnvironment({ CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CODE_CHILD_SESSION: '1', MAWS_SMINOS_CLI: '/x', PATH: '/bin', GONE: undefined })).toEqual({ MAWS_SMINOS_CLI: '/x', PATH: '/bin' });
  });

  it('applies the human’s act though MAWS runs inside a session, where the door refuses a session (B.j)', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD);
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    expect(await board.act([lineOf('done-current')])).toEqual({ ok: true, verdicts: [JSON.parse(boardStep('done-current').stdout)] });
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(storeOf('done-current', 'after'));
  });

  it('hands the door each line as the text it was given, and a line sent twice as the same bytes twice (B.i)', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    stageStep(home, 'same-line-twice');
    const line = lineOf('done-current').replace('5eed0000-0000-4000-8000-00000000c001', KEY).replace('"wake":null', '"wake":true');
    const first = await board.act([line]);
    expect(first).toMatchObject({ ok: true, verdicts: [{ key: KEY, verdict: 'applied', outcome: 't1.1' }] });
    const applied = readFileSync(join(home, 'tasks', 'state.json'), 'utf8');
    expect(await board.act([line])).toEqual(first);
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(applied);
    // A compact, well-formed line whose members stand in another order than lineText's reaches the door as it was given
    const reordered = `{"key":"0b0a0d00-0000-4000-8000-000000000009","v":1,"task":"t2","act":"seen","seq":0}`;
    expect(await board.act([reordered])).toMatchObject({ ok: true, verdicts: [{ act: 'seen', verdict: 'applied', task: 't2' }] });
    expect(heardCalls(heard).filter((call) => call.argv.join(' ') === 'task act')).toEqual([
      { argv: ['task', 'act'], stdin: `${line}\n` },
      { argv: ['task', 'act'], stdin: `${line}\n` },
      { argv: ['task', 'act'], stdin: `${reordered}\n` },
    ]);
  });

  it('matches the door’s verdicts to the lines by key and returns them in the lines’ order', async () => {
    const one = `{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`;
    const two = one.replace(KEY, '0b0a0d00-0000-4000-8000-000000000002').replace('"t1"', '"t2"');
    const verdict = (key: string, task: string) => `{"v":1,"key":"${key}","act":"seen","verdict":"applied","task":"${task}","revision":1,"state":"open"}`;
    const reversed = shellStandIn(`cat > /dev/null; echo '${verdict('0b0a0d00-0000-4000-8000-000000000002', 't2')}'; echo '${verdict(KEY, 't1')}'`);
    expect(await service(reversed).board.act([one, two])).toMatchObject({ ok: true, verdicts: [{ key: KEY, task: 't1' }, { task: 't2' }] });
    for (const printed of [`echo '${verdict(KEY, 't1')}'`, `echo '${verdict(KEY, 't1')}'; echo '${verdict(KEY, 't1')}'`, `echo '${verdict(KEY, 't1')}'; echo 'not json'`, 'echo "{}"; echo "{}"']) {
      expect(await service(shellStandIn(`cat > /dev/null; ${printed}`)).board.act([one, two]), printed).toMatchObject({ ok: false, why: 'failed' });
    }
  });

  it('refuses, and runs nothing for, each line the pin’s door refuses, a `shown` and a `tell`, a line not in its own compact form, and a call past fifty lines', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    seedStore(home, 'revise', 'after');
    const before = readFileSync(join(home, 'tasks', 'state.json'), 'utf8');
    const rejected = (JSON.parse(readFileSync(join(TASK_BOARD_SET, 'examples/rejected.json'), 'utf8')) as { line: string }[]).map(({ line }) => line);
    const invalid = (JSON.parse(readFileSync(join(TASK_BOARD_SET, 'examples/invalid.json'), 'utf8')) as { line: string }[]).map(({ line }) => line); // B6: a reopen the schema refuses
    const seen = `{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`;
    const refused = [
      ...rejected.map((line) => [line]),
      ...invalid.map((line) => [line]),
      [lineOf('shown-by-a-deliverer')],
      [lineOf('tell-sends-now')],
      [seen.replace('"seq":1', '"seq":0,"seq":1')], // a repeated member
      [seen.replace('"act":"seen"', '"act": "seen"')], // white space outside a string
      [`${seen}\n${seen}`], // one line a line
      [seen, '{"v":1}'], // one good line does not carry a bad one
      [`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1,"x":${'['.repeat(100_000)}${']'.repeat(100_000)}}`], // deep enough to overflow a recursive walk
      [`${'['.repeat(100_000)}${']'.repeat(100_000)}`],
      [],
      Array.from({ length: 51 }, () => seen),
    ];
    for (const lines of refused) expect(await board.act(lines), lines.join(' | ')).toMatchObject({ ok: false, why: 'refused' });
    expect(heardCalls(heard)).toEqual([]);
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(before);
    expect(await board.act(Array.from({ length: 50 }, () => seen))).toMatchObject({ ok: true }); // fifty is the door's bound, not past it
  });
});

describe('the board’s service reads each exit as §8’s table says', { timeout: 30_000 }, () => {
  it('a reader: 0 under the model, 2 an older sminos, 1 an unreadable store, an answer that does not parse unreadable', async () => {
    expect(await service(shellStandIn('exit 2')).board.board()).toMatchObject({ ok: false, why: 'old-sminos' });
    expect(await service(shellStandIn('exit 2')).board.task('t1')).toMatchObject({ ok: false, why: 'old-sminos' });
    expect(await service(shellStandIn('exit 1')).board.closed()).toMatchObject({ ok: false, why: 'unreadable' });
    expect(await service(shellStandIn('exit 1')).board.task('t1')).toMatchObject({ ok: false, why: 'unreadable' });
    expect(await service(shellStandIn(`echo '{"v":2,"seq":0,"tasks":[]}'`)).board.board()).toMatchObject({ ok: false, why: 'unreadable' });
    expect(await service(shellStandIn('echo "not json"')).board.board()).toMatchObject({ ok: false, why: 'unreadable' });
    expect(await service(shellStandIn(`echo '{"v":1,"seq":0,"task":{"id":"t1"}}'`)).board.task('t1')).toMatchObject({ ok: false, why: 'unreadable' });
    expect(await service(shellStandIn('exit 9')).board.board()).toMatchObject({ ok: false, why: 'failed' });
  });

  it('a reader’s answer past 32 MiB is unreadable, and says the board is too large to read', async () => {
    const big = shellStandIn(`head -c ${BOARD_OUTPUT_MAX + 1024} /dev/zero | tr '\\000' ' '`);
    expect(await service(big).board.board()).toEqual({ ok: false, why: 'unreadable', detail: 'The board is too large to read here.' });
  });

  it('a command with no answer in its bound is failed', async () => {
    const slow = shellStandIn('sleep 5');
    expect(await service(slow, { timing: { readMs: 400 } }).board.board()).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(slow, { timing: { actMs: 400 } }).board.act([`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`])).toMatchObject({ ok: false, why: 'failed' });
  });

  it('the door: 2 refused, 75 busy, 1 and any other failed, and 3, which P6 makes unreachable, failed and logged', async () => {
    const seen = `{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`;
    expect(await service(shellStandIn('exit 2')).board.act([seen])).toMatchObject({ ok: false, why: 'refused' });
    expect(await service(shellStandIn('exit 75')).board.act([seen])).toMatchObject({ ok: false, why: 'busy' });
    expect(await service(shellStandIn('exit 1')).board.act([seen])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(shellStandIn('exit 9')).board.act([seen])).toMatchObject({ ok: false, why: 'failed' });
    const warned = captureConsole('warn', /^\[task-board\] sminos task act refused MAWS as a session/);
    expect(await service(shellStandIn('exit 3')).board.act([seen])).toMatchObject({ ok: false, why: 'failed' });
    expect(warned.lines()).toHaveLength(1);
  });

  it('the door’s exit through the board’s stand-in: the next act told to fail is busy, and the same line then goes', async () => {
    const knob = join(tempDir(), 'exit');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_EXIT: knob } });
    seedStore(home, 'done-current');
    stageStep(home, 'done-current');
    writeFileSync(knob, '75');
    expect(await board.act([lineOf('done-current')])).toMatchObject({ ok: false, why: 'busy' });
    expect(await board.act([lineOf('done-current')])).toMatchObject({ ok: true, verdicts: [{ verdict: 'applied' }] });
  });

  it('no sminos, one named by a relative path, one older than the sheet, one gone after it was proven', async () => {
    const home = tempDir();
    const none = createTaskBoardService({ home: Promise.resolve(home), shell: knownShell({}), env: {}, configHome: Promise.resolve(home), copies: join(home, 'copies'), locate: { underTest: true } });
    expect(await none.board()).toMatchObject({ ok: false, why: 'not-installed' });
    expect(await none.act([`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`])).toMatchObject({ ok: false, why: 'not-installed' });
    expect(await service('sminos').board.board()).toMatchObject({ ok: false, why: 'not-runnable' });
    const old = join(tempDir(), 'sminos');
    writeFileSync(old, '#!/bin/sh\nexit 2\n'); // its parser knows no `sheet`: older than the sheet, so older than the board
    chmodSync(old, 0o755);
    expect(await service(old).board.board()).toEqual({ ok: false, why: 'old-sminos', detail: 'The installed sminos is older than the Task Board.' });
    // Proven, then not startable (as a plugin update that removed it leaves it): the proof is dropped and the command
    // found again, which fails to start too, so not runnable; startable once more, it is proven afresh.
    const log = join(tempDir(), 'ran');
    const later = join(tempDir(), 'sminos');
    writeFileSync(later, `#!/bin/sh\necho "$1" >> "${log}"\nif [ "$1" = sheet ]; then exit 3; fi\necho '${EMPTY_BOARD}'\n`);
    chmodSync(later, 0o755);
    const { board } = service(later);
    expect(await board.board()).toMatchObject({ ok: true });
    chmodSync(later, 0o644); // its modification time, which the proof is kept by, unchanged
    expect(await board.board()).toMatchObject({ ok: false, why: 'not-runnable' });
    chmodSync(later, 0o755);
    expect(await board.board()).toMatchObject({ ok: true });
    expect(readFileSync(log, 'utf8')).toBe('sheet\ntask\nsheet\ntask\n');
  });
});

describe('the board’s service reads one list at a time (P9)', { timeout: 30_000 }, () => {
  it('answers a read asked while one is out from a run started after it was asked, shared by everyone who asked meanwhile', async () => {
    const count = join(tempDir(), 'count');
    writeFileSync(count, '0');
    // Each run counts itself and prints its number as the store's seq, after a pause that holds it out.
    const slow = shellStandIn(`n=$(($(cat "${count}") + 1)); echo $n > "${count}"; sleep 0.5; echo "{\\"v\\":1,\\"seq\\":$n,\\"tasks\\":[]}"`);
    const { board } = service(slow);
    const first = board.board();
    await expect.poll(() => readFileSync(count, 'utf8').trim(), { timeout: 5000 }).toBe('1');
    const second = board.board();
    const third = board.board();
    const seqs = (await Promise.all([first, second, third])).map((read) => (read.ok ? read.board.seq : null));
    expect(seqs).toEqual([1, 2, 2]);
    expect(readFileSync(count, 'utf8').trim()).toBe('2');
    // The closed tasks are a run of their own
    expect(await board.closed()).toMatchObject({ ok: true, board: { seq: 3 } });
  });

  it('answers a home or a login shell that cannot be had as a board that cannot be read, and leaves no rejection unhandled', async () => {
    const log = join(tempDir(), 'ran');
    const cli = shellStandIn(`echo "$@" >> "${log}"; echo '${EMPTY_BOARD}'`);
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => void unhandled.push(reason);
    process.on('unhandledRejection', record);
    try {
      const noHome = createTaskBoardService({ home: Promise.reject(new Error('a home under the real ~/.claude')), shell: knownShell({ PATH: process.env.PATH ?? '', MAWS_SMINOS_CLI: cli }), env: {}, configHome: Promise.resolve(tempDir()), copies: join(tempDir(), 'copies'), locate: { underTest: true } });
      const noShell = createTaskBoardService({ home: Promise.resolve(tempDir()), shell: knownShell(() => { throw new Error('the capture failed'); }), env: { MAWS_SMINOS_CLI: cli }, configHome: Promise.resolve(tempDir()), copies: join(tempDir(), 'copies'), locate: { underTest: true } });
      await sleep(50); // a rejection nobody handles is reported by now
      expect(unhandled).toEqual([]);
      expect(await noHome.board()).toMatchObject({ ok: false, why: 'failed' });
      expect(await noShell.task('t1')).toMatchObject({ ok: false, why: 'failed' });
      expect(await noShell.act([`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`])).toMatchObject({ ok: false, why: 'failed' });
      expect(existsSync(log)).toBe(false);
    } finally {
      process.off('unhandledRejection', record);
    }
  });

  it('bounds the whole call: an input that stalls past the bound answers failed, and the command never runs once it comes', async () => {
    const log = join(tempDir(), 'ran');
    const cli = shellStandIn(`echo "$@" >> "${log}"; echo '${EMPTY_BOARD}'`);
    let give: (shell: Record<string, string>) => void = () => {};
    const shell = new Promise<Record<string, string>>((resolve) => (give = resolve));
    const board = createTaskBoardService({ home: Promise.resolve(tempDir()), shell: knownShell(shell), env: {}, configHome: Promise.resolve(tempDir()), copies: join(tempDir(), 'copies'), timing: { readMs: 300, actMs: 300 }, locate: { underTest: true } });
    const started = Date.now();
    const acted = await board.act([`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`]);
    expect(acted).toMatchObject({ ok: false, why: 'failed' });
    expect(await board.board()).toMatchObject({ ok: false, why: 'failed' });
    expect(Date.now() - started).toBeLessThan(2_000);
    give({ PATH: process.env.PATH ?? '', MAWS_SMINOS_CLI: cli }); // the input comes after both bounds
    await sleep(500);
    expect(existsSync(log)).toBe(false);
  });

  it('bounds the whole call: a probe that stalls past the bound answers failed, and the door never runs after it', async () => {
    const log = join(tempDir(), 'ran');
    const cli = join(tempDir(), 'sminos');
    writeFileSync(cli, `#!/bin/sh\necho "$1" >> "${log}"\nif [ "$1" = sheet ]; then sleep 2; exit 3; fi\necho '${EMPTY_BOARD}'\n`);
    chmodSync(cli, 0o755);
    const { board } = service(cli, { timing: { actMs: 400 } });
    const started = Date.now();
    expect(await board.act([`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`])).toMatchObject({ ok: false, why: 'failed' });
    expect(Date.now() - started).toBeLessThan(1_800); // well before the probe would have answered
    await sleep(2_500);
    expect(readFileSync(log, 'utf8')).toBe('sheet\n'); // the probe, and no `task act`
  });

  it('asks `allowed` immediately before the door: a browser unpaired while the probe is held starts nothing', async () => {
    const log = join(tempDir(), 'ran');
    const cli = join(tempDir(), 'sminos');
    writeFileSync(cli, `#!/bin/sh\necho "$1" >> "$BOARD_LOG"\nif [ "$1" = sheet ]; then sleep 1; exit 3; fi\necho '${EMPTY_BOARD}'\n`);
    chmodSync(cli, 0o755);
    const { board } = service(cli, { shell: { BOARD_LOG: log } }); // the log's path reaches the stand-in as a variable, never as shell text
    let paired = true;
    const asked: boolean[] = [];
    setTimeout(() => (paired = false), 300); // the unpair, while the probe is out
    const answer = await board.act([`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`], () => (asked.push(paired), paired));
    expect(answer).toMatchObject({ ok: false, why: 'refused' });
    expect(asked).toEqual([false]); // asked once, after the probe and before the door
    expect(readFileSync(log, 'utf8')).toBe('sheet\n'); // the probe, and no `task act`
  });

  it('answers nothing from a stopped service, and runs nothing for it', async () => {
    const log = join(tempDir(), 'ran');
    const { board } = service(shellStandIn(`echo "$@" >> "${log}"; echo '${EMPTY_BOARD}'`));
    board.stop();
    expect(await board.board()).toMatchObject({ ok: false, why: 'failed' });
    expect(await board.act([`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`])).toMatchObject({ ok: false, why: 'failed' });
    expect(existsSync(log)).toBe(false);
  });
});

// B3's M4 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20): what the waker asks of the service
describe('the board’s service for the waker (B3’s §20)', { timeout: 30_000 }, () => {
  const A3 = '5eed0000-0000-4000-8000-0000000000a3';
  const TELL = lineOf('tell-sends-now');
  const tellWith = (key: string, keys = '["t1.1"]') => `{"v":1,"key":"${key}","act":"tell","task":"t1","session":"${A3}","keys":${keys}}`;

  it('reads `waiting --json` as the pin prints it: a shown outcome still owed among the rows, the no-wake one left out', async () => {
    const targets = join(tempDir(), 'targets.json');
    writeFileSync(targets, JSON.stringify({ [A3]: { state: 'gone', runner: 'maws', project: null, project_name: null } }));
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_TARGETS: targets } });
    seedStore(home, 'waiting-owed-after-shown');
    expect(await board.waiting()).toEqual({ ok: true, waiting: BoardWaitingSchema.parse(JSON.parse(boardStep('waiting-owed-after-shown').stdout)) });
    expect(await service(shellStandIn('exit 2')).board.waiting()).toMatchObject({ ok: false, why: 'old-sminos' });
  });

  it('hands the door the waker’s `tell` lines as their text and reads the door’s verdict', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    seedStore(home, 'tell-sends-now');
    stageStep(home, 'tell-sends-now');
    expect(await board.tell([TELL])).toEqual({ ok: true, verdicts: [JSON.parse(boardStep('tell-sends-now').stdout)] });
    expect(heardCalls(heard).filter((call) => call.argv.join(' ') === 'task act')).toEqual([{ argv: ['task', 'act'], stdin: `${TELL}\n` }]);
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(storeOf('tell-sends-now', 'after'));
  });

  it('refuses, and runs nothing for, none, more than fifty lines, a line of more than a thousand keys, a line not in its own compact form, and a line that is no `tell`', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    const keys = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => `t1.${i + 1}`));
    for (const lines of [[], Array.from({ length: 51 }, () => TELL), [tellWith(KEY, keys(1_001))], [TELL.replace('"act":"tell"', '"act": "tell"')], [`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`], [lineOf('shown-by-a-deliverer')]]) {
      expect(await board.tell(lines), lines.join(' | ').slice(0, 200)).toMatchObject({ ok: false, why: 'refused' });
    }
    expect(heardCalls(heard)).toEqual([]);
    expect(await board.act([TELL])).toMatchObject({ ok: false, why: 'refused' }); // and a window's `act` takes none
  });

  it('sends a call the door did not answer again as the same bytes: an applied call whose answer was lost is answered with the first verdict', async () => {
    const dir = tempDir();
    const heard = join(dir, 'heard.jsonl');
    const slow = join(dir, 'slow');
    const cli = join(dir, 'sminos');
    // The door applies, then its answer is lost: the first `task act` prints nothing and outlives the call's bound
    writeFileSync(cli, `#!/bin/sh\nif [ "$1" = task ] && [ "$2" = act ] && [ -f "$SLOW" ]; then rm "$SLOW"; "$NODE" "$BOARD" "$@" > /dev/null; sleep 3; exit 0; fi\nexec "$NODE" "$BOARD" "$@"\n`);
    chmodSync(cli, 0o755);
    writeFileSync(slow, '');
    const { home, board } = service(cli, { shell: { FAKE_SMINOS_BOARD_HEARD: heard, SLOW: slow, NODE: process.execPath, BOARD: FAKE_SMINOS_BOARD }, timing: { actMs: 1_500, doorAgainMs: 20 } });
    seedStore(home, 'tell-sends-now');
    stageStep(home, 'tell-sends-now');
    stageStep(home, 'tell-sends-now'); // the same line again: the door answers it with its kept verdict
    const line = tellWith(KEY);
    expect(await board.tell([line])).toMatchObject({ ok: true, verdicts: [{ key: KEY, act: 'tell', verdict: 'applied', keys: ['t1.1'] }] });
    expect(heardCalls(heard).filter((call) => call.argv.join(' ') === 'task act').map((call) => call.stdin)).toEqual([`${line}\n`, `${line}\n`]);
  });

  it('keeps each line’s own result: a reply cut short answers the line it holds a verdict for, sends the other again within the call, and leaves it unknown after the last, where a window’s `act` is failed whole', async () => {
    const second = tellWith('0b0a0d00-0000-4000-8000-000000000002', '["t2.1"]').replace('"task":"t1"', '"task":"t2"');
    const heardFirst = `{"v":1,"key":"${KEY}","act":"tell","verdict":"applied","task":"t1","revision":1,"state":"done","told":"now","keys":["t1.1"]}`;
    for (const end of ['exit 1', 'exit 0']) {
      const log = join(tempDir(), 'acts');
      const cut = shellStandIn(`cat >> "${log}"; echo '${heardFirst}'; ${end}`);
      const { board } = service(cut, { timing: { doorAgainMs: 20 } });
      expect(await board.tell([tellWith(KEY), second]), end).toEqual({ ok: true, verdicts: [JSON.parse(heardFirst), null], failure: expect.objectContaining({ ok: false, why: 'failed' }) });
      // three sendings: both lines, then the one still unknown, twice, as its own bytes
      expect(readFileSync(log, 'utf8'), end).toBe(`${tellWith(KEY)}\n${second}\n${second}\n${second}\n`);
    }
    const one = `{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`;
    const seenVerdict = `{"v":1,"key":"${KEY}","act":"seen","verdict":"applied","task":"t1","revision":1,"state":"open"}`;
    const cutAct = shellStandIn(`cat > /dev/null; echo '${seenVerdict}'; exit 1`);
    expect(await service(cutAct).board.act([one, one.replace(KEY, '0b0a0d00-0000-4000-8000-000000000002')])).toMatchObject({ ok: false, why: 'failed' });
  });

  it('keeps the verdicts of a reply cut short when the next sending cannot start the command, and carries that failure beside them', async () => {
    const second = tellWith('0b0a0d00-0000-4000-8000-000000000002', '["t2.1"]').replace('"task":"t1"', '"task":"t2"');
    const heardFirst = `{"v":1,"key":"${KEY}","act":"tell","verdict":"applied","task":"t1","revision":1,"state":"done","told":"now","keys":["t1.1"]}`;
    const gone = shellStandIn(`cat > /dev/null; rm -f "$0"; echo '${heardFirst}'; exit 1`); // the launcher removes itself: a plugin update
    const { board } = service(gone, { timing: { doorAgainMs: 20 } });
    expect(await board.tell([tellWith(KEY), second])).toMatchObject({ ok: true, verdicts: [JSON.parse(heardFirst), null], failure: { ok: false, why: 'not-runnable' } });
  });

  it('sends a call answered busy or failed three times in all, the same bytes, and answers what it last heard', async () => {
    const log = join(tempDir(), 'acts');
    const busy = shellStandIn(`cat >> "${log}"; exit 75`);
    expect(await service(busy, { timing: { doorAgainMs: 20 } }).board.tell([TELL])).toMatchObject({ ok: false, why: 'busy' });
    expect(readFileSync(log, 'utf8')).toBe(`${TELL}\n`.repeat(3));
  });

  it('reads the set’s version from the manifest beside the installed command, which it finds and never runs', async () => {
    for (const [version, expected] of [[5, 5], [4, 4], ['absent', null], ['unreadable', null]] as const) {
      const heard = join(tempDir(), 'heard.jsonl');
      const { board } = service(installedStandIn(tempDir(), version), { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
      expect(await board.setVersion(), String(version)).toBe(expected);
      expect(heardCalls(heard), String(version)).toEqual([]); // not the locator's proof either: no process at all
    }
    expect(await service(join(tempDir(), 'no-sminos')).board.setVersion()).toBeNull();
  });

  it('carries `wakesMaws` on a board read where the spine gives the waker’s answer, and none where it gives none', async () => {
    const at = (wakes: TaskBoardServiceDeps['wakes']) => service(shellStandIn(`echo '${EMPTY_BOARD}'`), { wakes }).board.board();
    expect(await at(() => true)).toEqual({ ok: true, board: { v: 1, seq: 0, tasks: [] }, files: true, defers: true, dismisses: true, links: true, namesDeferral: true, wakesMaws: true });
    expect(await at(() => false)).toEqual({ ok: true, board: { v: 1, seq: 0, tasks: [] }, files: true, defers: true, dismisses: true, links: true, namesDeferral: true, wakesMaws: false });
    expect(await at(() => null)).toEqual({ ok: true, board: { v: 1, seq: 0, tasks: [] }, files: true, defers: true, dismisses: true, links: true, namesDeferral: true });
  });
});

// The Task Board's B6 (M2; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §25, W11 to W13): the
// human's reopen goes to the door as the bytes it was given and its verdict comes back in `reopened`, beside the others;
// each reader's `set` is passed on, by which a surface knows whether the door beside it takes a reopen.
describe('the board’s service, a reopen and the reader’s set', { timeout: 30_000 }, () => {
  const COMMENT = '0b0a0d00-0000-4000-8000-000000000003';
  const REOPEN = '0b0a0d00-0000-4000-8000-000000000004';
  const commentText = `{"v":1,"key":"${COMMENT}","act":"comment","task":"t2","text":"which one?","wake":null}`;
  const reopenText = `{"v":1,"key":"${REOPEN}","act":"reopen","task":"t1","revision":2,"text":""}`;
  const commentVerdict = { v: 1, key: COMMENT, act: 'comment', verdict: 'applied', task: 't2', revision: 1, state: 'open', outcome: 't2.1', told: 'next-start' };
  const reopenVerdict = { v: 1, key: REOPEN, act: 'reopen', verdict: 'applied', task: 't1', revision: 3, state: 'open' };
  const printing = (...verdicts: object[]) => shellStandIn(`cat > /dev/null; ${verdicts.map((verdict) => `echo '${JSON.stringify(verdict)}'`).join('; ')}`);
  const playing = (version: number): Record<string, string> => {
    const file = join(tempDir(), 'set');
    writeFileSync(file, `${version}\n`);
    return { FAKE_SMINOS_BOARD_SET: file };
  };

  it('hands the door a reopen line as the bytes it was given, and answers its verdict in `reopened`, the verdicts empty', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    seedStore(home, 'reopen-a-done');
    stageStep(home, 'reopen-a-done');
    const line = lineOf('reopen-a-done');
    expect(await board.act([line])).toEqual({ ok: true, verdicts: [], reopened: [JSON.parse(boardStep('reopen-a-done').stdout)] });
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(storeOf('reopen-a-done', 'after'));
    expect(heardCalls(heard).filter((call) => call.argv.join(' ') === 'task act')).toEqual([{ argv: ['task', 'act'], stdin: `${line}\n` }]);
  });

  it('answers each answer the door gives a reopen the pin keeps a step of: open, stale, unknown, and the same line again', async () => {
    for (const name of ['reopen-open', 'reopen-stale', 'reopen-unknown', 'reopen-same-line-twice']) {
      const { home, board } = service(FAKE_SMINOS_BOARD);
      seedStore(home, name);
      stageStep(home, name);
      expect(await board.act([lineOf(name)]), name).toEqual({ ok: true, verdicts: [], reopened: [JSON.parse(boardStep(name).stdout)] });
      expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8'), name).toBe(storeOf(name, 'after'));
    }
  });

  it('answers a call of a comment and a reopen one verdict in each list, each matched to its line by its key, whatever order the door printed them in', async () => {
    const both = { ok: true, verdicts: [commentVerdict], reopened: [reopenVerdict] };
    expect(await service(printing(commentVerdict, reopenVerdict)).board.act([commentText, reopenText])).toEqual(both);
    expect(await service(printing(reopenVerdict, commentVerdict)).board.act([commentText, reopenText])).toEqual(both);
    const second = { ...reopenVerdict, key: KEY, task: 't2', verdict: 'open' };
    const twice = [reopenText, commentText, reopenText.replace(REOPEN, KEY).replace('"t1"', '"t2"')];
    expect(await service(printing(second, commentVerdict, reopenVerdict)).board.act(twice)).toEqual({ ok: true, verdicts: [commentVerdict], reopened: [reopenVerdict, second] });
  });

  it('leaves `reopened` out of an answer to a call that held no reopen', async () => {
    const answer = await service(printing(commentVerdict)).board.act([commentText]);
    expect(answer).toEqual({ ok: true, verdicts: [commentVerdict] });
    expect(answer).not.toHaveProperty('reopened');
  });

  it('reads a reopen’s verdict only under the reopen’s schema, and another act’s only under the others’: a verdict of the wrong kind is no answer', async () => {
    const doneLike = { ...commentVerdict, key: REOPEN, act: 'done' };
    expect(await service(printing(doneLike)).board.act([reopenText])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(printing({ ...reopenVerdict, key: COMMENT, act: 'comment' })).board.act([commentText])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(printing({ ...reopenVerdict, state: 'done' })).board.act([reopenText])).toMatchObject({ ok: false, why: 'failed' });
  });

  it('with the stand-in playing a sminos of version 5, a reopen line is refused whole and the store’s bytes do not move', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: playing(5) });
    seedStore(home, 'reopen-a-done');
    stageStep(home, 'reopen-a-done');
    const before = readFileSync(join(home, 'tasks', 'state.json'), 'utf8');
    expect(await board.act([lineOf('reopen-a-done')])).toMatchObject({ ok: false, why: 'refused' });
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(before);
  });

  it('passes the reader’s `set` on, on the board, the closed tasks and one task, and none from a reader that gives none', async () => {
    for (const [version, set] of [[6, 6], [5, undefined]] as const) {
      const { home, board } = service(FAKE_SMINOS_BOARD, { shell: playing(version) });
      seedStore(home, 'reopen-a-done', 'after'); // t1 reopened, open; t2 open
      const open = await board.board();
      const closed = await board.closed();
      const one = await board.task('t1');
      expect([open.ok && open.board.set, closed.ok && closed.board.set, one.ok && one.task !== null && one.set], String(version)).toEqual([set, set, set]);
    }
  });
});

// The Task Board's B7 (M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32, Y19 to Y23): every read says
// the service takes files; a file's bytes come from one run of `sminos task file` into the service's own copy, answered
// in pages; a staging is an upload handed whole to `sminos task stage -`; a line's files go to the door as their bytes,
// and a `file-missing` comes back by its key.
describe('the board’s service and files', { timeout: 30_000 }, () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('\0fixture: a picture')]);
  const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const playing = (version: number): Record<string, string> => {
    const file = join(tempDir(), 'set');
    writeFileSync(file, `${version}\n`);
    return { FAKE_SMINOS_BOARD_SET: file };
  };
  // a file the stand-in's store holds, as `sminos task stage` would have copied it
  const hold = (home: string, bytes: Buffer, extension = 'png'): string => {
    const id = sha(bytes);
    mkdirSync(join(home, 'tasks', 'files'), { recursive: true });
    writeFileSync(join(home, 'tasks', 'files', `${id}.${extension}`), bytes);
    return id;
  };
  const fileRuns = (heard: string) => heardCalls(heard).filter((call) => call.argv[1] === 'file');

  it('says on every board read and task read that it reads and stages files', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD);
    seedStore(home, 'done-with-a-staged-file', 'after');
    for (const read of [await board.board(), await board.closed(), await board.task('t1')]) expect(read).toMatchObject({ ok: true, files: true });
    expect(await board.task('t9')).toEqual({ ok: true, task: null }); // no task: nothing to say
  });

  it('answers a file’s pages in order from one run of `sminos task file`, each with its size and kind; a later read within the idle time runs nothing, one after it runs again', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard }, timing: { heldIdleMs: 300 } });
    const bytes = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024 + 17, 7)]);
    const id = hold(home, bytes);
    const pages: Buffer[] = [];
    for (let offset = 0; offset < bytes.length; offset += ATTACHED_PAGE_BYTES) {
      const page = await board.file(id, offset, ATTACHED_PAGE_BYTES);
      expect(page).toMatchObject({ ok: true, kind: 'image/png', bytes: bytes.length });
      if (page.ok) pages.push(Buffer.from(page.content, 'base64'));
    }
    expect(Buffer.concat(pages).equals(bytes)).toBe(true);
    expect(pages.map((page) => page.length)).toEqual([ATTACHED_PAGE_BYTES, ATTACHED_PAGE_BYTES, ATTACHED_PAGE_BYTES, 17 + PNG.length]);
    expect(await board.file(id, bytes.length, 10)).toEqual({ ok: true, kind: 'image/png', bytes: bytes.length, content: '' }); // past its end: none
    expect(fileRuns(heard).map((call) => call.argv)).toEqual([['task', 'file', id]]);
    await sleep(500);
    expect(await board.file(id, 0, 8)).toMatchObject({ ok: true, content: PNG.subarray(0, 8).toString('base64') });
    expect(fileRuns(heard)).toHaveLength(2);
    board.stop();
  });

  it('runs one `sminos task file` for reads asked together', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    const id = hold(home, PNG);
    const answers = await Promise.all([board.file(id, 0, 4), board.file(id, 4, 4), board.file(id, 0, 64)]);
    expect(answers.map((answer) => answer.ok && Buffer.from(answer.content, 'base64').length)).toEqual([4, 4, PNG.length]);
    expect(fileRuns(heard)).toHaveLength(1);
    board.stop();
  });

  it('answers `gone` for an id the store holds none of, for bytes of no kind and for bytes past their bound; an id that is not 64 hex runs nothing', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const odd = shellStandIn(`echo "$@" >> "${heard}.odd"; if [ "$3" = "${'a'.repeat(64)}" ]; then printf 'not a picture'; else head -c ${16 * 1024 * 1024 + 1} /dev/zero | tr '\\0' 'x' | sed '1s/^/GIF89a/'; fi`);
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    expect(await board.file('0'.repeat(64), 0, 10)).toEqual({ ok: false, why: 'gone' }); // exit 3
    for (const id of ['../etc', 'A'.repeat(64), '', `${'0'.repeat(64)} `]) expect(await board.file(id, 0, 10), id).toEqual({ ok: false, why: 'gone' });
    expect(fileRuns(heard).map((call) => call.argv[2])).toEqual(['0'.repeat(64)]);
    expect(home).toBeTruthy();
    const other = service(odd).board;
    expect(await other.file('a'.repeat(64), 0, 10)).toEqual({ ok: false, why: 'gone' }); // printed, but of no kind
    expect(await other.file('b'.repeat(64), 0, 10)).toEqual({ ok: false, why: 'gone' }); // a GIF a byte past 16 MiB
    expect(await other.file('a'.repeat(64), 0, ATTACHED_PAGE_BYTES + 1)).toEqual({ ok: false, why: 'failed' }); // a page past the bound is never asked
    board.stop();
    other.stop();
  });

  it('answers `gone` from a sminos older than the set’s version 7, which knows no `file`', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: playing(6) });
    const id = hold(home, PNG);
    expect(await board.file(id, 0, 10)).toEqual({ ok: false, why: 'gone' });
  });

  it('opens no path under the sminos home: its code reaches the store through `sminos` alone', () => {
    // Every line of code that names the home only hands it on to the locator, which sets SMINOS_HOME for the command
    const code = (file: string) => readFileSync(join(__dirname, file), 'utf8').split('\n').map((line) => line.replace(/\/\/.*$/, '')).filter((line) => !/^\s*\*/.test(line));
    const handsOn = [/home: Promise<string>;/, /noHome: '/, /\[deps\.home, deps\.configHome\]/, /Promise\.all\(\[deps\.shell\.read\(\), deps\.configHome, deps\.home\]\)/, /const \[shell, configHome, home\] = inputs/, /locateSminos\(\{[^}]*\bhome\b/];
    for (const file of ['service.ts', 'files.ts', 'cli.ts']) {
      const naming = code(file).filter((line) => /\bhome\b/.test(line));
      expect(naming.filter((line) => !handsOn.some((pattern) => pattern.test(line))), file).toEqual([]);
      expect(code(file).join('\n'), file).not.toMatch(/tasks\/files|state\.json|['"`]files['"`]/); // the store's own names
    }
  });

  it('stages an upload of three pieces: `sminos task stage -` is handed the bytes in order, and answers the file’s id', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    const bytes = Buffer.concat([PNG, Buffer.alloc(2 * ATTACHED_PAGE_BYTES + 5, 1)]);
    const begun = await board.stageBegin();
    if (!begun.ok) throw new Error(JSON.stringify(begun));
    for (const at of [0, ATTACHED_PAGE_BYTES, 2 * ATTACHED_PAGE_BYTES]) expect(await board.stageAppend(begun.upload, bytes.subarray(at, at + ATTACHED_PAGE_BYTES))).toEqual({ ok: true });
    expect(await board.stageCommit(begun.upload)).toEqual({ ok: true, file: { id: sha(bytes), kind: 'image/png', bytes: bytes.length } });
    expect(readFileSync(join(home, 'tasks', 'files', `${sha(bytes)}.png`)).equals(bytes)).toBe(true);
    expect(heardCalls(heard).filter((call) => call.argv[1] === 'stage').map((call) => call.argv)).toEqual([['task', 'stage', '-']]);
    expect(await board.stageCommit(begun.upload)).toMatchObject({ ok: false, why: 'gone' }); // a commit takes the upload
    board.stop();
  });

  it('stages the page’s whole body, and the stand-in’s `stage` fixture to its own id', async () => {
    const { board } = service(FAKE_SMINOS_BOARD);
    const input = readFileSync(join(TASK_BOARD_SET, 'fixtures', 'stage', 'stdin.bin'));
    expect(await board.stageBytes(input)).toEqual({ ok: true, file: (JSON.parse(boardStep('stage').stdout) as { file: unknown }).file });
    board.stop();
  });

  it('refuses a fifth open upload, and one past the bound, which it drops', async () => {
    const { board } = service(FAKE_SMINOS_BOARD);
    const open = await Promise.all([1, 2, 3, 4].map(() => board.stageBegin()));
    expect(open.every((answer) => answer.ok)).toBe(true);
    expect(await board.stageBegin()).toMatchObject({ ok: false, why: 'busy' });
    const first = open[0] as { upload: string };
    board.stageDrop(first.upload);
    await sleep(50); // its place is free once its file is closed
    const again = await board.stageBegin();
    expect(again.ok).toBe(true);
    const big = (open[1] as { upload: string }).upload;
    const piece = Buffer.alloc(ATTACHED_PAGE_BYTES);
    for (let i = 0; i < 64; i += 1) expect(await board.stageAppend(big, piece)).toEqual({ ok: true });
    expect(await board.stageAppend(big, Buffer.alloc(1))).toMatchObject({ ok: false, why: 'too-large' });
    expect(await board.stageCommit(big)).toMatchObject({ ok: false, why: 'gone' });
    expect(await board.stageBytes(Buffer.alloc(64 * ATTACHED_PAGE_BYTES + 1))).toMatchObject({ ok: false, why: 'too-large' });
    board.stop();
  });

  it('counts a staging under way, the page’s whole body among them, against the four places until its file is closed', async () => {
    const slow = shellStandIn(`cat > /dev/null; sleep 1; echo '{"v":1,"set":7,"file":{"id":"${sha(PNG)}","kind":"image/png","bytes":${PNG.length}}}'`);
    const { board } = service(slow);
    const commits = [1, 2, 3].map(async () => {
      const begun = (await board.stageBegin()) as { upload: string };
      await board.stageAppend(begun.upload, PNG);
      return board.stageCommit(begun.upload);
    });
    const whole = board.stageBytes(PNG);
    await sleep(300); // all four under way in the command
    expect(await board.stageBegin()).toMatchObject({ ok: false, why: 'busy' });
    expect(await board.stageBytes(PNG)).toMatchObject({ ok: false, why: 'busy' });
    expect((await Promise.all([...commits, whole])).every((answer) => answer.ok)).toBe(true);
    expect(await board.stageBegin()).toMatchObject({ ok: true });
    board.stop();
  });

  it('starts nothing for a commit whose piece’s write failed under it, nor for a body whose write took no bytes', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const failing: { fail?: () => void } = {}; // the write under way, failed by the test
    const openCopy = async (dir: string) => {
      const real = await namelessFile(dir);
      return new Proxy(real, {
        get(target, key) {
          if (key === 'write') {
            return () =>
              new Promise((_resolve, reject) => {
                failing.fail = () => reject(new Error('the disk is full'));
              });
          }
          const value = Reflect.get(target, key, target) as unknown;
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
    };
    const board = createTaskBoardService({
      home: Promise.resolve(tempDir()),
      shell: knownShell({ PATH: process.env.PATH ?? '', MAWS_SMINOS_CLI: FAKE_SMINOS_BOARD, FAKE_SMINOS_BOARD_HEARD: heard }),
      env: {},
      configHome: Promise.resolve(join(tempDir(), 'no-config')),
      copies: join(tempDir(), 'copies'),
      locate: { underTest: true },
      openCopy,
    });
    const begun = (await board.stageBegin()) as { upload: string };
    const appended = board.stageAppend(begun.upload, PNG);
    await sleep(10);
    const committed = board.stageCommit(begun.upload); // taken while the write is under way
    await sleep(10);
    failing.fail!();
    expect(await committed).toMatchObject({ ok: false, why: 'failed' });
    expect(await appended).toMatchObject({ ok: false, why: 'failed' });
    const whole = board.stageBytes(PNG);
    await sleep(10);
    failing.fail!();
    expect(await whole).toMatchObject({ ok: false, why: 'failed' });
    expect(heardCalls(heard).filter((call) => call.argv[1] === 'stage')).toEqual([]);
    board.stop();
  });

  it('starts nothing where `allowed` answers false at the commit, and drops the upload', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    const begun = (await board.stageBegin()) as { upload: string };
    await board.stageAppend(begun.upload, PNG);
    expect(await board.stageCommit(begun.upload, () => false)).toMatchObject({ ok: false, why: 'failed' });
    expect(await board.stageBytes(PNG, () => false)).toMatchObject({ ok: false, why: 'failed' });
    expect(heardCalls(heard).filter((call) => call.argv[0] === 'task')).toEqual([]);
    expect(await board.stageCommit(begun.upload)).toMatchObject({ ok: false, why: 'gone' });
    board.stop();
  });

  it('reads `stage`’s exits: 2 naming the bound too large, any other 2 no kind, 3 full, and a sminos older than 7 an older sminos', async () => {
    const { board } = service(FAKE_SMINOS_BOARD);
    expect(await board.stageBytes(Buffer.from('notes, not a picture'))).toMatchObject({ ok: false, why: 'kind' });
    const tooLarge = Buffer.concat([PNG, Buffer.alloc(16 * 1024 * 1024)]);
    expect(await board.stageBytes(tooLarge)).toMatchObject({ ok: false, why: 'too-large' });
    const full = shellStandIn(`cat > /dev/null; echo "sminos: task stage: the board's files are full" >&2; exit 3`);
    expect(await service(full).board.stageBytes(PNG)).toMatchObject({ ok: false, why: 'full' });
    expect(await service(FAKE_SMINOS_BOARD, { shell: playing(6) }).board.stageBytes(PNG)).toMatchObject({ ok: false, why: 'old-sminos' });
    board.stop();
  });

  it('hands the door a line with files as the bytes it was given, and answers a `file-missing` by its key beside the others’ verdicts', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    seedStore(home, 'done-with-a-staged-file');
    stageStep(home, 'done-with-a-staged-file');
    const line = lineOf('done-with-a-staged-file');
    expect(await board.act([line])).toEqual({ ok: true, verdicts: [JSON.parse(boardStep('done-with-a-staged-file').stdout)] });
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(storeOf('done-with-a-staged-file', 'after'));
    expect(heardCalls(heard).filter((call) => call.argv[1] === 'act').map((call) => call.stdin)).toEqual([`${line}\n`]);

    const missing = service(FAKE_SMINOS_BOARD);
    seedStore(missing.home, 'file-missing');
    stageStep(missing.home, 'file-missing');
    const key = (JSON.parse(lineOf('file-missing')) as { key: string }).key;
    expect(await missing.board.act([lineOf('file-missing')])).toEqual({ ok: true, verdicts: [], fileMissing: [key] });
    expect(readFileSync(join(missing.home, 'tasks', 'state.json'), 'utf8')).toBe(storeOf('file-missing', 'after')); // the refusal kept by its key, no task changed
  });

  it('answers a `file-missing` among other verdicts, each by its key, and reads one only for a line that named files', async () => {
    const MISSING = '0b0a0d00-0000-4000-8000-000000000005';
    const SEEN = '0b0a0d00-0000-4000-8000-000000000006';
    const withFiles = `{"v":1,"key":"${MISSING}","act":"comment","task":"t1","text":"","wake":null,"files":[{"id":"${sha(PNG)}","name":"shot.png"}]}`;
    const seen = `{"v":1,"key":"${SEEN}","act":"seen","task":"t1","seq":1}`;
    const seenVerdict = { v: 1, key: SEEN, act: 'seen', verdict: 'applied', task: 't1', revision: 1, state: 'open' };
    const missingVerdict = { v: 1, key: MISSING, act: 'comment', verdict: 'refused', reason: 'file-missing' };
    const printing = shellStandIn(`cat > /dev/null; echo '${JSON.stringify(missingVerdict)}'; echo '${JSON.stringify(seenVerdict)}'`);
    expect(await service(printing).board.act([seen, withFiles])).toEqual({ ok: true, verdicts: [seenVerdict], fileMissing: [MISSING] });
    const wrong = shellStandIn(`cat > /dev/null; echo '${JSON.stringify({ ...missingVerdict, key: SEEN, act: 'seen' })}'`);
    expect(await service(wrong).board.act([seen])).toMatchObject({ ok: false, why: 'failed' }); // a line with no files is never answered so
  });

  it('with the stand-in playing a sminos of version 6, a line with files is refused whole and the store’s bytes do not move', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: playing(6) });
    seedStore(home, 'done-with-a-staged-file');
    stageStep(home, 'done-with-a-staged-file');
    const before = readFileSync(join(home, 'tasks', 'state.json'), 'utf8');
    expect(await board.act([lineOf('done-with-a-staged-file')])).toMatchObject({ ok: false, why: 'refused' });
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(before);
  });

  it('passes the reader’s files on at version 7, and at version 6 hands on what the store holds with `set` 6, which gives a surface none', async () => {
    for (const [version, set] of [[7, 7], [6, 6]] as const) {
      const { home, board } = service(FAKE_SMINOS_BOARD, { shell: playing(version) });
      seedStore(home, 'comment-by-the-human-with-a-file', 'after');
      const one = await board.task('t1');
      if (!one.ok || one.task === null) throw new Error(JSON.stringify(one));
      expect([one.set, one.files, one.task.files?.length], String(version)).toEqual([set, true, 2]); // the task's two, as the store holds them
      expect(one.task.comments.find((comment) => comment.by === 'human')?.files, String(version)).toEqual(version === 7 ? one.task.outcomes[0]!.files : undefined);
    }
  });
});

// The Task Board's B8 (M2; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §41, L14 to L16): a `defer` and an
// `undefer` go to the door as their bytes and come back in `deferred`; every read says the service judges and sends
// deferrals, and a read whose reader is older than the set's version 8 reaches no one with a `deferred`.
describe('the board’s service and deferrals', { timeout: 30_000 }, () => {
  const COMMENT = '0b0a0d00-0000-4000-8000-000000000003';
  const REOPEN = '0b0a0d00-0000-4000-8000-000000000004';
  const DEFER = '0b0a0d00-0000-4000-8000-000000000007';
  const UNDEFER = '0b0a0d00-0000-4000-8000-000000000008';
  const commentText = `{"v":1,"key":"${COMMENT}","act":"comment","task":"t2","text":"which one?","wake":null}`;
  const reopenText = `{"v":1,"key":"${REOPEN}","act":"reopen","task":"t1","revision":2,"text":""}`;
  const deferText = `{"v":1,"key":"${DEFER}","act":"defer","task":"t3","revision":1,"text":"after the release","until":"2099-12-10","wake":null}`;
  const undeferText = `{"v":1,"key":"${UNDEFER}","act":"undefer","task":"t4"}`;
  const commentVerdict = { v: 1, key: COMMENT, act: 'comment', verdict: 'applied', task: 't2', revision: 1, state: 'open', outcome: 't2.1', told: 'next-start' };
  const reopenVerdict = { v: 1, key: REOPEN, act: 'reopen', verdict: 'applied', task: 't1', revision: 3, state: 'open' };
  const deferVerdict = { v: 1, key: DEFER, act: 'defer', verdict: 'applied', task: 't3', revision: 1, state: 'open', outcome: 't3.1', told: 'now' };
  const undeferVerdict = { v: 1, key: UNDEFER, act: 'undefer', verdict: 'applied', task: 't4', revision: 1, state: 'open' };
  const printing = (...verdicts: object[]) => shellStandIn(`cat > /dev/null; ${verdicts.map((verdict) => `echo '${JSON.stringify(verdict)}'`).join('; ')}`);
  const knob = (name: string, value: string): Record<string, string> => {
    const file = join(tempDir(), name);
    writeFileSync(file, `${value}\n`);
    return { [name === 'set' ? 'FAKE_SMINOS_BOARD_SET' : 'FAKE_SMINOS_BOARD_TODAY']: file };
  };
  const deferSteps = ['defer-again', 'defer-blocking-wake-null', 'defer-closed', 'defer-no-date', 'defer-same-line-twice', 'defer-stale', 'defer-to-a-day', 'defer-unknown', 'defer-until-past', 'defer-wake-maws', 'undefer', 'undefer-closed', 'undefer-day-come', 'undefer-never-deferred'];
  const verdictsOf = (name: string) => boardStep(name).stdout.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as unknown);

  it('hands the door a defer line as the bytes it was given, and answers its verdict in `deferred`, the verdicts empty', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    seedStore(home, 'defer-to-a-day');
    stageStep(home, 'defer-to-a-day');
    const line = lineOf('defer-to-a-day');
    expect(await board.act([line])).toEqual({ ok: true, verdicts: [], deferred: verdictsOf('defer-to-a-day') });
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(storeOf('defer-to-a-day', 'after'));
    expect(heardCalls(heard).filter((call) => call.argv.join(' ') === 'task act')).toEqual([{ argv: ['task', 'act'], stdin: `${line}\n` }]);
  });

  it('answers each answer the door gives a defer and an undefer the pin keeps a step of, each in `deferred`, the store the pin’s after', async () => {
    for (const name of deferSteps) {
      const { home, board } = service(FAKE_SMINOS_BOARD);
      seedStore(home, name);
      stageStep(home, name);
      const lines = boardStep(name).stdin!.split('\n').filter((line) => line !== '');
      expect(await board.act(lines), name).toEqual({ ok: true, verdicts: [], deferred: verdictsOf(name) });
      expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8'), name).toBe(storeOf(name, 'after'));
    }
  });

  it('answers a call of a comment, a reopen, a defer and an undefer each in its own list, in its lines’ order, whatever order the door printed them in', async () => {
    const lines = [undeferText, commentText, deferText, reopenText];
    const want = { ok: true, verdicts: [commentVerdict], reopened: [reopenVerdict], deferred: [undeferVerdict, deferVerdict] };
    expect(await service(printing(commentVerdict, reopenVerdict, deferVerdict, undeferVerdict)).board.act(lines)).toEqual(want);
    expect(await service(printing(deferVerdict, reopenVerdict, undeferVerdict, commentVerdict)).board.act(lines)).toEqual(want);
  });

  it('leaves `deferred` out of an answer to a call that held neither act', async () => {
    const answer = await service(printing(commentVerdict, reopenVerdict)).board.act([commentText, reopenText]);
    expect(answer).toEqual({ ok: true, verdicts: [commentVerdict], reopened: [reopenVerdict] });
    expect(answer).not.toHaveProperty('deferred');
  });

  it('reads a defer’s and an undefer’s verdict only under their own schema, and another act’s never under it: a verdict of the wrong kind is no answer', async () => {
    expect(await service(printing({ ...commentVerdict, key: DEFER })).board.act([deferText])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(printing({ ...reopenVerdict, key: UNDEFER })).board.act([undeferText])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(printing({ ...deferVerdict, key: COMMENT })).board.act([commentText])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(printing({ ...undeferVerdict, key: REOPEN, act: 'reopen' })).board.act([undeferText.replace(UNDEFER, REOPEN)])).toMatchObject({ ok: false, why: 'failed' });
  });

  it('reads a defer’s verdict only as a defer’s and an undefer’s only as an undefer’s: the other act’s verdict under the same key is no answer', async () => {
    expect(await service(printing({ ...undeferVerdict, key: DEFER, task: 't3' })).board.act([deferText])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(printing({ ...deferVerdict, key: UNDEFER, task: 't4' })).board.act([undeferText])).toMatchObject({ ok: false, why: 'failed' });
    for (const verdict of [{ verdict: 'unknown', task: 't3' }, { verdict: 'refused', reason: 'key-reused' }]) {
      expect(await service(printing({ v: 1, key: DEFER, act: 'undefer', ...verdict })).board.act([deferText]), verdict.verdict).toMatchObject({ ok: false, why: 'failed' });
      expect(await service(printing({ v: 1, key: DEFER, act: 'defer', ...verdict })).board.act([deferText]), verdict.verdict).toMatchObject({ ok: true, deferred: [{ act: 'defer', ...verdict }] });
    }
  });

  it('refuses, and runs nothing for, a defer whose day the calendar does not have, and hands the door one whose day is long past', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const refusing = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    expect(await refusing.board.act([deferText.replace('2099-12-10', '2026-02-30')])).toMatchObject({ ok: false, why: 'refused' });
    expect(heardCalls(heard)).toEqual([]);
    const past = { ...deferVerdict, verdict: 'refused', reason: 'until-past' } as Record<string, unknown>;
    for (const name of ['task', 'revision', 'state', 'outcome', 'told']) delete past[name];
    expect(await service(printing(past)).board.act([deferText.replace('2099-12-10', '2020-01-01')])).toEqual({ ok: true, verdicts: [], deferred: [past] });
  });

  // The hosted store's H8 (T7; docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 4)
  it('hands on a defer and an undefer that name the deferral shown, an undefer’s `stale` in `undeferStale` and a defer’s in `deferred`', async () => {
    for (const [name, list] of [['defer-over-the-one-named', 'deferred'], ['defer-over-another-deferral', 'deferred'], ['undefer-named-twice', 'deferred'], ['undefer-none-shown', 'deferred'], ['undefer-another-deferral', 'undeferStale'], ['undefer-deferral-gone', 'undeferStale']] as const) {
      const { home, board } = service(FAKE_SMINOS_BOARD);
      seedStore(home, name);
      stageStep(home, name);
      expect(await board.act([lineOf(name)]), name).toEqual({ ok: true, verdicts: [], [list]: [JSON.parse(boardStep(name).stdout)] });
      expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8'), name).toBe(storeOf(name, 'after'));
    }
    const stale = { v: 1, key: DEFER, act: 'undefer', verdict: 'stale', task: 't3', revision: 1, state: 'open' };
    expect(await service(printing(stale)).board.act([deferText]), 'an undefer’s verdict on a defer’s line').toMatchObject({ ok: false, why: 'failed' });
  });

  it('refuses a line that says when it was pressed, which is no surface’s to say, and runs nothing', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD);
    seedStore(home, 'press-done');
    stageStep(home, 'press-done');
    expect(await board.act([lineOf('press-done')])).toMatchObject({ ok: false, why: 'refused' });
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(storeOf('press-done', 'before'));
  });

  it('with the stand-in playing a sminos of version 7, a defer and an undefer are each refused whole and the store’s bytes do not move', async () => {
    for (const name of ['defer-to-a-day', 'undefer']) {
      const { home, board } = service(FAKE_SMINOS_BOARD, { shell: knob('set', '7') });
      seedStore(home, name);
      stageStep(home, name);
      const before = readFileSync(join(home, 'tasks', 'state.json'), 'utf8');
      expect(await board.act([lineOf(name)]), name).toMatchObject({ ok: false, why: 'refused' });
      expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8'), name).toBe(before);
    }
  });

  it('says on every read it answers that it judges and sends deferrals, over a sminos of version 8 and an older one alike', async () => {
    for (const version of ['8', '7', '5']) {
      const { home, board } = service(FAKE_SMINOS_BOARD, { shell: knob('set', version) });
      seedStore(home, 'list-deferrals');
      for (const read of [await board.board(), await board.closed(), await board.task('t2')]) expect(read, version).toMatchObject({ ok: true, defers: true });
      expect(await board.task('t9'), version).toEqual({ ok: true, task: null });
    }
  });

  it('keeps a task’s and an outcome’s `deferred` from a reader of version 8, as it judged them by its date', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: knob('today', '2026-11-27') });
    seedStore(home, 'list-deferrals'); // t1's day has come, t2's stands, t3's an older door left on a task it closed and the human reopened
    const read = await board.board();
    if (!read.ok) throw new Error(JSON.stringify(read));
    expect(read.board.set).toBe(12); // the stand-in plays the pin's version, which keeps version 8's deferrals
    expect(read.board.tasks.map((task) => [task.id, task.deferred?.until ?? null, task.outcomes.map((outcome) => outcome.deferred)])).toEqual([
      ['t1', null, [{ until: '2026-11-20' }]],
      ['t2', '2099-12-10', [{ until: '2099-12-10' }]],
      ['t3', null, [{ until: '2099-12-10' }, null]],
    ]);
    const one = await board.task('t2');
    expect(one.ok && one.task !== null && [one.set, one.task.deferred?.text]).toEqual([12, 'after the release']);
  });

  it('drops every `deferred` of a reader older than the set’s version 8, on each task and each outcome, which it hands on unjudged (L14)', async () => {
    const stored = JSON.parse(storeOf('list-deferrals', 'before')!) as { tasks: Record<string, { deferred?: unknown }> };
    expect(Object.values(stored.tasks).filter((task) => task.deferred !== undefined && task.deferred !== null)).toHaveLength(3); // what an older reader would hand on
    for (const version of ['7', '6', '5']) {
      const { home, board } = service(FAKE_SMINOS_BOARD, { shell: knob('set', version) });
      seedStore(home, 'list-deferrals');
      const open = await board.board();
      const one = await board.task('t2');
      if (!open.ok || !one.ok || one.task === null) throw new Error(`${version}: ${JSON.stringify([open, one])}`);
      expect(open.board.set, version).toBe(version === '5' ? undefined : Number(version));
      for (const task of [...open.board.tasks, one.task]) {
        expect('deferred' in task, `${version} ${task.id}`).toBe(false);
        expect(task.outcomes.map((outcome) => 'deferred' in outcome), `${version} ${task.id}`).toEqual(task.outcomes.map(() => false));
      }
      expect(open.board.tasks.map((task) => task.id), version).toEqual(['t1', 't2', 't3']); // nothing else of the read moves
    }
  });

  it('drops them before it reads the answer, so a deferral damaged in the store leaves an older reader’s board and task readable (L14)', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: knob('set', '7') });
    seedStore(home, 'list-deferrals');
    const path = join(home, 'tasks', 'state.json');
    const store = JSON.parse(readFileSync(path, 'utf8')) as { tasks: Record<string, { deferred?: Record<string, unknown>; outcomes: { deferred?: unknown }[] }> };
    delete store.tasks.t2!.deferred!.outcome; // a record no reader of version 8 would hand on
    store.tasks.t3!.outcomes[0]!.deferred = { until: 7 };
    writeFileSync(path, JSON.stringify(store));
    const open = await board.board();
    if (!open.ok) throw new Error(JSON.stringify(open));
    expect(open.board.tasks.map((task) => [task.id, 'deferred' in task, task.outcomes.some((outcome) => 'deferred' in outcome)])).toEqual([['t1', false, false], ['t2', false, false], ['t3', false, false]]);
    for (const id of ['t2', 't3']) {
      const one = await board.task(id);
      expect(one.ok && one.task !== null && [one.task.id, 'deferred' in one.task, one.task.outcomes.some((outcome) => 'deferred' in outcome)], id).toEqual([id, false, false]);
    }
  });

  it('drops them from the closed tasks of an older reader too', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: knob('set', '7') });
    seedStore(home, 'done-on-a-deferred', 'after'); // an older door's done would have left the record on the closed task
    const path = join(home, 'tasks', 'state.json');
    const store = JSON.parse(readFileSync(path, 'utf8')) as { tasks: Record<string, Record<string, unknown>> };
    store.tasks.t2!.deferred = { seq: 3, at: '2026-11-27T16:05:00.000Z', until: '2099-12-10', text: '', outcome: 't2.1' };
    writeFileSync(path, JSON.stringify(store));
    const closed = await board.closed();
    if (!closed.ok) throw new Error(JSON.stringify(closed));
    expect(closed.board.tasks.map((task) => [task.id, 'deferred' in task, task.outcomes.some((outcome) => 'deferred' in outcome)])).toEqual([['t2', false, false]]);
  });
});

// The Task Board's B8 (M5; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §46, L35 and L36): a dismiss's line
// goes to the door as its bytes and its verdict rides `dismissed`; every read says the service sends a dismissal; and who
// closed a task passes as the model parsed it, from a reader of either side of the set's version 9.
describe('the board’s service and dismissals', { timeout: 30_000 }, () => {
  const COMMENT = '0b0a0d00-0000-4000-8000-000000000003';
  const REOPEN = '0b0a0d00-0000-4000-8000-000000000004';
  const DEFER = '0b0a0d00-0000-4000-8000-000000000007';
  const DISMISS = '0b0a0d00-0000-4000-8000-000000000009';
  const commentText = `{"v":1,"key":"${COMMENT}","act":"comment","task":"t2","text":"which one?","wake":null}`;
  const reopenText = `{"v":1,"key":"${REOPEN}","act":"reopen","task":"t1","revision":2,"text":""}`;
  const deferText = `{"v":1,"key":"${DEFER}","act":"defer","task":"t3","revision":1,"text":"after the release","until":"2099-12-10","wake":null}`;
  const dismissText = `{"v":1,"key":"${DISMISS}","act":"dismiss","task":"t4","revision":1,"text":"already merged"}`;
  const commentVerdict = { v: 1, key: COMMENT, act: 'comment', verdict: 'applied', task: 't2', revision: 1, state: 'open', outcome: 't2.1', told: 'next-start' };
  const reopenVerdict = { v: 1, key: REOPEN, act: 'reopen', verdict: 'applied', task: 't1', revision: 3, state: 'open' };
  const deferVerdict = { v: 1, key: DEFER, act: 'defer', verdict: 'applied', task: 't3', revision: 1, state: 'open', outcome: 't3.1', told: 'now' };
  const dismissVerdict = { v: 1, key: DISMISS, act: 'dismiss', verdict: 'applied', task: 't4', revision: 1, state: 'done' };
  const printing = (...verdicts: object[]) => shellStandIn(`cat > /dev/null; ${verdicts.map((verdict) => `echo '${JSON.stringify(verdict)}'`).join('; ')}`);
  const playing = (version: string): Record<string, string> => {
    const file = join(tempDir(), 'set');
    writeFileSync(file, `${version}\n`);
    return { FAKE_SMINOS_BOARD_SET: file };
  };
  const dismissSteps = ['dismiss', 'dismiss-closed', 'dismiss-deferred', 'dismiss-key-reused', 'dismiss-no-note', 'dismiss-same-line-twice', 'dismiss-stale', 'dismiss-unknown'];
  const verdictsOf = (name: string) => boardStep(name).stdout.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as unknown);
  const A1 = '5eed0000-0000-4000-8000-0000000000a1';
  const A2 = '5eed0000-0000-4000-8000-0000000000a2';

  it('hands the door a dismiss line as the bytes it was given, and answers its verdict in `dismissed`, the verdicts empty', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    seedStore(home, 'dismiss');
    stageStep(home, 'dismiss');
    const line = lineOf('dismiss');
    expect(await board.act([line])).toEqual({ ok: true, verdicts: [], dismissed: verdictsOf('dismiss') });
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(storeOf('dismiss', 'after'));
    expect(heardCalls(heard).filter((call) => call.argv.join(' ') === 'task act')).toEqual([{ argv: ['task', 'act'], stdin: `${line}\n` }]);
  });

  it('answers each answer the door gives a dismiss the pin keeps a step of, each in `dismissed`, the store the pin’s after', async () => {
    for (const name of dismissSteps) {
      const { home, board } = service(FAKE_SMINOS_BOARD);
      seedStore(home, name);
      stageStep(home, name);
      const lines = boardStep(name).stdin!.split('\n').filter((line) => line !== '');
      expect(await board.act(lines), name).toEqual({ ok: true, verdicts: [], dismissed: verdictsOf(name) });
      expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8'), name).toBe(storeOf(name, 'after'));
    }
  });

  it('answers a call of a comment, a reopen, a defer and a dismiss each in its own list, in its lines’ order, whatever order the door printed them in', async () => {
    const lines = [dismissText, commentText, deferText, reopenText];
    const want = { ok: true, verdicts: [commentVerdict], reopened: [reopenVerdict], deferred: [deferVerdict], dismissed: [dismissVerdict] };
    expect(await service(printing(commentVerdict, reopenVerdict, deferVerdict, dismissVerdict)).board.act(lines)).toEqual(want);
    expect(await service(printing(dismissVerdict, reopenVerdict, deferVerdict, commentVerdict)).board.act(lines)).toEqual(want);
  });

  it('leaves `dismissed` out of an answer to a call that held no dismiss', async () => {
    const answer = await service(printing(commentVerdict, deferVerdict)).board.act([commentText, deferText]);
    expect(answer).toEqual({ ok: true, verdicts: [commentVerdict], deferred: [deferVerdict] });
    expect(answer).not.toHaveProperty('dismissed');
  });

  it('reads a dismiss’s verdict only under its own schema, and another act’s never under it: a verdict of the wrong kind is no answer', async () => {
    expect(await service(printing({ ...commentVerdict, key: DISMISS })).board.act([dismissText])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(printing({ ...deferVerdict, key: DISMISS })).board.act([dismissText])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(printing({ v: 1, key: DISMISS, act: 'done', verdict: 'unknown', task: 't4' })).board.act([dismissText])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(printing({ ...dismissVerdict, key: COMMENT })).board.act([commentText])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(printing({ ...dismissVerdict, key: DEFER })).board.act([deferText])).toMatchObject({ ok: false, why: 'failed' });
  });

  it('with the stand-in playing a sminos of version 8, a dismiss line is refused whole and the store’s bytes do not move', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: playing('8') });
    seedStore(home, 'dismiss');
    stageStep(home, 'dismiss');
    const before = readFileSync(join(home, 'tasks', 'state.json'), 'utf8');
    expect(await board.act([lineOf('dismiss')])).toMatchObject({ ok: false, why: 'refused' });
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe(before);
  });

  it('says on every read it answers that it sends dismissals, over a sminos of version 9 and an older one alike', async () => {
    for (const version of ['9', '8', '5']) {
      const { home, board } = service(FAKE_SMINOS_BOARD, { shell: playing(version) });
      seedStore(home, 'list-closings');
      for (const read of [await board.board(), await board.closed(), await board.task('t2')]) expect(read, version).toMatchObject({ ok: true, defers: true, dismisses: true });
    }
  });

  it('passes who closed a task on from a reader of version 9: a closing’s `by` and `dismissed`, an outcome’s `by`, a task’s `closings`', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD);
    seedStore(home, 'list-closings');
    const closed = await board.closed();
    if (!closed.ok) throw new Error(JSON.stringify(closed));
    expect(closed.board.set).toBe(12); // the stand-in plays the pin's version, which keeps version 9's closers
    expect(closed.board.tasks.map((task) => [task.id, task.closed?.by?.session ?? null, task.closed?.dismissed ?? false, task.outcomes.map((outcome) => outcome.by?.session ?? null), task.closings?.map((entry) => ('by' in entry ? entry.by.session : 'dismissed'))])).toEqual([
      ['t1', A2, false, [A2], []],
      ['t2', null, true, [], [A1, 'dismissed']],
      ['t3', null, true, [], ['dismissed']],
    ]);
    const one = await board.task('t2');
    expect(one.ok && one.task !== null && one.task.closings).toEqual(closed.board.tasks.find((task) => task.id === 't2')!.closings);
  });

  it('passes them on from a reader of version 8 over a store a version 9 command wrote, as that reader hands them on (L35)', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: playing('8') });
    seedStore(home, 'list-closings');
    const closed = await board.closed();
    if (!closed.ok) throw new Error(JSON.stringify(closed));
    expect(closed.board.set).toBe(8);
    const t1 = closed.board.tasks.find((task) => task.id === 't1')!;
    expect([t1.closed?.how, t1.closed?.by?.session, t1.outcomes.map((outcome) => outcome.by?.session)]).toEqual(['done', A2, [A2]]);
    expect(closed.board.tasks.map((task) => [task.id, task.closed?.dismissed ?? false, task.closings?.map((entry) => ('by' in entry ? entry.by.session : 'dismissed')) ?? null])).toEqual([
      ['t1', false, null], // no `closings` stored, and a reader of version 8 gives none
      ['t2', true, [A1, 'dismissed']],
      ['t3', true, ['dismissed']],
    ]);
  });

  it('reads a store whose `by` and `closings` an older reader hands on damaged: the `by` as none, the entry left out, the board read', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: playing('8') });
    seedStore(home, 'list-closings');
    const path = join(home, 'tasks', 'state.json');
    const store = JSON.parse(readFileSync(path, 'utf8')) as { tasks: Record<string, { closed: Record<string, unknown>; closings?: unknown[]; outcomes: Record<string, unknown>[] }> };
    store.tasks.t1!.closed.by = { thread: 'not-an-id', session: A2, alias: null, project: null };
    store.tasks.t1!.outcomes[0]!.by = { session: A2 };
    store.tasks.t2!.closings = [...store.tasks.t2!.closings!, { how: 'withdrawn', seq: 9, at: '2026-11-27T16:21:00.000Z', text: '' }, { how: 'done', seq: 9, at: '2026-11-27T16:21:00.000Z', text: 'x', by: 7 }];
    writeFileSync(path, JSON.stringify(store));
    const closed = await board.closed();
    if (!closed.ok) throw new Error(JSON.stringify(closed));
    const [t1, t2] = closed.board.tasks;
    expect([t1!.closed?.by, t1!.outcomes[0]!.by, t2!.closings?.length]).toEqual([undefined, null, 2]);
  });
});

// The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, N17 to N19): every read says
// the service hands on linked copies; a linked copy's bytes come from one run of `sminos task file` into the same held
// copies a file's do, its kind any of the nine read from the bytes; `file` still answers the seven alone.
describe('the board’s service and linked copies', { timeout: 30_000 }, () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('\0fixture: a linked picture')]);
  const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const playing = (version: number): Record<string, string> => {
    const file = join(tempDir(), 'set');
    writeFileSync(file, `${version}\n`);
    return { FAKE_SMINOS_BOARD_SET: file };
  };
  // a linked copy the stand-in's store holds, as sminos would have copied it
  const link = (home: string, bytes: Buffer): string => {
    const id = sha(bytes);
    mkdirSync(join(home, 'tasks', 'files'), { recursive: true });
    writeFileSync(join(home, 'tasks', 'files', `${id}.linked`), bytes);
    return id;
  };
  const fileRuns = (heard: string) => heardCalls(heard).filter((call) => call.argv[1] === 'file');
  const pagesOf = async (read: (offset: number) => Promise<{ ok: boolean; content?: string; bytes?: number }>, size: number): Promise<Buffer> => {
    const pages: Buffer[] = [];
    for (let offset = 0; offset < size; offset += ATTACHED_PAGE_BYTES) {
      const page = await read(offset);
      if (!page.ok) throw new Error(JSON.stringify(page));
      pages.push(Buffer.from(page.content!, 'base64'));
    }
    return Buffer.concat(pages);
  };

  it('says on every board read and task read that it hands on linked copies, and passes a task’s and a comment’s `links` as the model read them', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD);
    seedStore(home, 'show-links');
    const read = await board.board();
    if (!read.ok) throw new Error(JSON.stringify(read));
    expect(read).toMatchObject({ links: true, board: { set: 12 } });
    const stored = JSON.parse(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')) as { tasks: Record<string, { links: unknown[]; comments: { links?: unknown[] }[] }> };
    expect([read.board.tasks[0]!.links, read.board.tasks[0]!.comments.map((comment) => comment.links)]).toEqual([stored.tasks.t1!.links, stored.tasks.t1!.comments.map((comment) => comment.links)]);
    for (const answer of [await board.closed(), await board.task('t1')]) expect(answer).toMatchObject({ ok: true, links: true });
    expect(await board.task('t9')).toEqual({ ok: true, task: null }); // no task: nothing to say
    // over an older sminos too: the word is the service's, and the read's `set` says the rest
    const older = service(FAKE_SMINOS_BOARD, { shell: playing(10) });
    seedStore(older.home, 'show-links');
    const old = await older.board.task('t1');
    expect(old).toMatchObject({ ok: true, set: 10, links: true });
    board.stop();
    older.board.stop();
  });

  it('answers a text copy’s pages in order from one run of `sminos task file`, its kind read from the whole of its bytes; `file` answers it `gone`, from the same held copy', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    // a log of more than two pages, with a character split across a page's edge, so the judge reads it piece by piece
    const text = Buffer.concat([Buffer.alloc(ATTACHED_PAGE_BYTES - 1, 'a'), Buffer.from('日本語\n'), Buffer.alloc(ATTACHED_PAGE_BYTES + 5, 'b')]);
    const id = link(home, text);
    const whole = await pagesOf((offset) => board.linked(id, offset, ATTACHED_PAGE_BYTES), text.length);
    expect(whole.equals(text)).toBe(true);
    expect(await board.linked(id, 0, 4)).toEqual({ ok: true, kind: 'text/plain', bytes: text.length, content: Buffer.from('aaaa').toString('base64') });
    expect(await board.file(id, 0, 4)).toEqual({ ok: false, why: 'gone' }); // no file's kind
    expect(fileRuns(heard).map((call) => call.argv)).toEqual([['task', 'file', id]]); // one run, shared by both
    board.stop();
  });

  it('reads bytes that are no UTF-8, or hold a NUL, as other; an image’s copy as its kind, which `file` answers too from the one run', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    const other = link(home, Buffer.from([0x41, 0xff, 0xfe, 0x42]));
    const nul = link(home, Buffer.from('a\0b'));
    const picture = link(home, PNG);
    expect(await board.linked(other, 0, 64)).toMatchObject({ ok: true, kind: 'application/octet-stream', bytes: 4 });
    expect(await board.linked(nul, 0, 64)).toMatchObject({ ok: true, kind: 'application/octet-stream', bytes: 3 });
    expect(await board.file(picture, 0, 64)).toEqual({ ok: true, kind: 'image/png', bytes: PNG.length, content: PNG.toString('base64') });
    expect(await board.linked(picture, 0, 64)).toEqual({ ok: true, kind: 'image/png', bytes: PNG.length, content: PNG.toString('base64') });
    expect(fileRuns(heard).filter((call) => call.argv[2] === picture)).toHaveLength(1);
    board.stop();
  });

  it('answers `gone` for a copy the store holds none of, for text past LINKED_MAX and for an id that is not 64 hex, which runs nothing', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    expect(await board.linked('0'.repeat(64), 0, 10)).toEqual({ ok: false, why: 'gone' }); // exit 3
    for (const id of ['../etc', 'A'.repeat(64), '', `${'0'.repeat(64)} `]) expect(await board.linked(id, 0, 10), id).toEqual({ ok: false, why: 'gone' });
    expect(fileRuns(heard).map((call) => call.argv[2])).toEqual(['0'.repeat(64)]);
    expect(await board.linked('0'.repeat(64), 0, ATTACHED_PAGE_BYTES + 1)).toEqual({ ok: false, why: 'failed' }); // a page past the bound is never asked
    // a command that prints text a byte past 16 MiB, and a GIF a byte past it: each past its kind's bound
    const odd = shellStandIn(`if [ "$3" = "${'a'.repeat(64)}" ]; then head -c ${16 * 1024 * 1024 + 1} /dev/zero | tr '\\0' 'x'; else head -c ${16 * 1024 * 1024 + 1} /dev/zero | tr '\\0' 'x' | sed '1s/^/GIF89a/'; fi`);
    const past = service(odd).board;
    expect(await past.linked('a'.repeat(64), 0, 10)).toEqual({ ok: false, why: 'gone' });
    expect(await past.linked('b'.repeat(64), 0, 10)).toEqual({ ok: false, why: 'gone' });
    board.stop();
    past.stop();
  });

  it('answers `gone` from a sminos older than the set’s version 11, which prints no linked copy', async () => {
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: playing(10) });
    const id = link(home, Buffer.from('notes'));
    expect(await board.linked(id, 0, 10)).toEqual({ ok: false, why: 'gone' });
    board.stop();
  });
});
