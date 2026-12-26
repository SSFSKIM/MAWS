// The board's service (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §8, M1; acceptance B.i and B.j at
// the service): it runs the `sminos` MAWS finds without the parent session's variables, hands the door each line as the
// text it was given, refuses a line the pin's door refuses before anything runs, reads every exit as §8's table says,
// and answers a read only from a run started after it was asked. The board's stand-in
// (test/support/fake-sminos-board.mjs) replays the pin's door; small shell stand-ins exit as a row of the table needs.
// No test here reaches an installed sminos.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FAKE_SMINOS_BOARD, TASK_BOARD_SET, boardStep, heardCalls, installedStandIn, seedStore, stageStep, storeOf } from '../../../test/support/task-board-records';
import { ATTACHED_PAGE_BYTES } from '@shared/attached-files/kinds';
import { boardEnvironment } from './cli';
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
  it('answers the board, the closed tasks and one task from the command’s own answers', async () => {
    const targets = join(tempDir(), 'targets.json');
    writeFileSync(targets, JSON.stringify({ [SESSION]: { state: 'running', project_name: 'web-console' } }));
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_TARGETS: targets } });
    seedStore(home, 'done-current', 'after'); // t1 done, t2 open
    const open = await board.board();
    expect(open).toMatchObject({ ok: true, board: { v: 1, seq: 4, tasks: [{ id: 't2', project_name: 'web-console', target: { state: 'running', project_name: 'web-console' } }] } });
    expect(open).not.toHaveProperty('wakesMaws'); // B3's to fill
    expect(await board.closed()).toMatchObject({ ok: true, board: { tasks: [{ id: 't1', state: 'done' }] } });
    expect(await board.task('t1')).toMatchObject({ ok: true, seq: 4, task: { id: 't1', updated: true }, files: true, defers: true, dismisses: true, links: true, namesDeferral: true });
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

  it('the door: 2 refused, 75 busy, 1 and any other failed', async () => {
    const seen = `{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`;
    expect(await service(shellStandIn('exit 2')).board.act([seen])).toMatchObject({ ok: false, why: 'refused' });
    expect(await service(shellStandIn('exit 75')).board.act([seen])).toMatchObject({ ok: false, why: 'busy' });
    expect(await service(shellStandIn('exit 1')).board.act([seen])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(shellStandIn('exit 9')).board.act([seen])).toMatchObject({ ok: false, why: 'failed' });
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

  it('bounds the whole call: a probe that stalls past the bound answers failed, and the door never runs after it', async () => {
    const log = join(tempDir(), 'ran');
    const cli = join(tempDir(), 'sminos');
    writeFileSync(cli, `#!/bin/sh\necho "$1" >> "${log}"\nif [ "$1" = sheet ]; then sleep 1.5; exit 3; fi\necho '${EMPTY_BOARD}'\n`);
    chmodSync(cli, 0o755);
    const { board } = service(cli, { timing: { actMs: 400 } });
    const started = Date.now();
    expect(await board.act([`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`])).toMatchObject({ ok: false, why: 'failed' });
    expect(Date.now() - started).toBeLessThan(1_400); // before the probe would have answered
    await sleep(1_500); // past its answer
    expect(readFileSync(log, 'utf8')).toBe('sheet\n'); // the probe, and no `task act`
  });

  it('asks `allowed` immediately before the door: a browser unpaired while the command is being found starts nothing', async () => {
    const log = join(tempDir(), 'ran');
    const cli = join(tempDir(), 'sminos');
    writeFileSync(cli, `#!/bin/sh\necho "$1" >> "$BOARD_LOG"\nif [ "$1" = sheet ]; then exit 3; fi\necho '${EMPTY_BOARD}'\n`);
    chmodSync(cli, 0o755);
    const { board } = service(cli, { shell: { BOARD_LOG: log } }); // the log's path reaches the stand-in as a variable, never as shell text
    let paired = true;
    const asked: boolean[] = [];
    const answer = board.act([`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":1}`], () => (asked.push(paired), paired));
    paired = false; // the unpair, while the command is still being found
    expect(await answer).toMatchObject({ ok: false, why: 'refused' });
    expect(asked).toEqual([false]); // asked once, after the probe and before the door
    expect(readFileSync(log, 'utf8')).toBe('sheet\n'); // the probe, and no `task act`
  });
});

// B3's M4 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20): what the waker asks of the service
describe('the board’s service for the waker (B3’s §20)', { timeout: 30_000 }, () => {
  const A3 = '5eed0000-0000-4000-8000-0000000000a3';
  const tellWith = (key: string, keys = '["t1.1"]') => `{"v":1,"key":"${key}","act":"tell","task":"t1","session":"${A3}","keys":${keys}}`;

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

  it('answers a file’s pages in order from where sminos keeps it, each with its size and kind, and runs no command', async () => {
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
    await sleep(500); // let go, and opened again
    expect(await board.file(id, 0, 8)).toMatchObject({ ok: true, content: PNG.subarray(0, 8).toString('base64') });
    expect(fileRuns(heard)).toEqual([]);
    board.stop();
  });

  it('has a file it does not find there from one run of `sminos task file` for reads asked together, and follows no link that stands in its place', async () => {
    const runs = join(tempDir(), 'runs');
    const { home, board } = service(shellStandIn(`echo "$3" >> "${runs}"; printf '\\211PNG\\r\\n\\032\\nfrom the command'`));
    const id = 'c'.repeat(64);
    mkdirSync(join(home, 'tasks', 'files'), { recursive: true });
    writeFileSync(join(home, 'elsewhere.png'), PNG);
    symlinkSync(join(home, 'elsewhere.png'), join(home, 'tasks', 'files', `${id}.png`));
    const answers = await Promise.all([board.file(id, 0, 4), board.file(id, 4, 4), board.file(id, 8, 64)]);
    expect(answers.map((answer) => answer.ok && Buffer.from(answer.content, 'base64').toString('latin1'))).toEqual(['\x89PNG', '\r\n\x1a\n', 'from the command']);
    expect(readFileSync(runs, 'utf8')).toBe(`${id}\n`);
    board.stop();
  });

  // A 60 MB video took the command twenty seconds on a loaded Mac, and a bound on the whole run lost it every time
  it('waits for a command that goes on printing for as long as it takes, and gives up on one that says nothing', async () => {
    const timing = { fileMs: 1_500 };
    const slow = service(shellStandIn(`printf '\\211PNG\\r\\n\\032\\n'; for i in 1 2 3 4 5 6; do sleep 0.4; printf x; done`), { timing }).board;
    expect(await slow.file('a'.repeat(64), 0, 64)).toMatchObject({ ok: true, bytes: 14 });
    slow.stop();
    const silent = service(shellStandIn('sleep 30'), { timing }).board;
    expect(await silent.file('a'.repeat(64), 0, 64)).toEqual({ ok: false, why: 'failed' });
    silent.stop();
  });

  it('answers `gone` for an id the store holds none of, for bytes of no kind and for bytes past their bound; an id that is not 64 hex runs nothing', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const odd = shellStandIn(`echo "$@" >> "${heard}.odd"; if [ "$3" = "${'a'.repeat(64)}" ]; then printf 'not a picture'; else head -c ${16 * 1024 * 1024 + 1} /dev/zero | tr '\\0' 'x' | sed '1s/^/GIF89a/'; fi`);
    const { board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    expect(await board.file('0'.repeat(64), 0, 10)).toEqual({ ok: false, why: 'gone' }); // exit 3
    for (const id of ['../etc', 'A'.repeat(64), '', `${'0'.repeat(64)} `]) expect(await board.file(id, 0, 10), id).toEqual({ ok: false, why: 'gone' });
    expect(fileRuns(heard).map((call) => call.argv[2])).toEqual(['0'.repeat(64)]);
    const other = service(odd).board;
    expect(await other.file('a'.repeat(64), 0, 10)).toEqual({ ok: false, why: 'gone' }); // printed, but of no kind
    expect(await other.file('b'.repeat(64), 0, 10)).toEqual({ ok: false, why: 'gone' }); // a GIF a byte past 16 MiB
    expect(await other.file('a'.repeat(64), 0, ATTACHED_PAGE_BYTES + 1)).toEqual({ ok: false, why: 'failed' }); // a page past the bound is never asked
    board.stop();
    other.stop();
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
    await vi.waitFor(async () => expect(await board.stageBegin()).toMatchObject({ ok: true })); // its place is free once its file is closed
    const big = (open[1] as { upload: string }).upload;
    const piece = Buffer.alloc(ATTACHED_PAGE_BYTES);
    for (let i = 0; i < 64; i += 1) expect(await board.stageAppend(big, piece)).toEqual({ ok: true });
    expect(await board.stageAppend(big, Buffer.alloc(1))).toMatchObject({ ok: false, why: 'too-large' });
    expect(await board.stageCommit(big)).toMatchObject({ ok: false, why: 'gone' });
    expect(await board.stageBytes(Buffer.alloc(64 * ATTACHED_PAGE_BYTES + 1))).toMatchObject({ ok: false, why: 'too-large' });
    board.stop();
  });

  it('counts a staging under way, the page’s whole body among them, against the four places until its file is closed', async () => {
    const dir = tempDir();
    const [started, go] = [join(dir, 'started'), join(dir, 'go')];
    // each run holds its place until `go` is there (or the case is over and its directory gone)
    const slow = shellStandIn(`cat > /dev/null; echo x >> "${started}"; while [ -f "${started}" ] && [ ! -f "${go}" ]; do sleep 0.05; done; echo '{"v":1,"set":7,"file":{"id":"${sha(PNG)}","kind":"image/png","bytes":${PNG.length}}}'`);
    const { board } = service(slow);
    const commits = [1, 2, 3].map(async () => {
      const begun = (await board.stageBegin()) as { upload: string };
      await board.stageAppend(begun.upload, PNG);
      return board.stageCommit(begun.upload);
    });
    const whole = board.stageBytes(PNG);
    await vi.waitFor(() => expect(readFileSync(started, 'utf8')).toBe('x\n'.repeat(4)), { timeout: 10_000 }); // all four under way in the command
    expect(await board.stageBegin()).toMatchObject({ ok: false, why: 'busy' });
    expect(await board.stageBytes(PNG)).toMatchObject({ ok: false, why: 'busy' });
    writeFileSync(go, '');
    expect((await Promise.all([...commits, whole])).every((answer) => answer.ok)).toBe(true);
    expect(await board.stageBegin()).toMatchObject({ ok: true });
    board.stop();
  });

  it('starts nothing for a commit whose piece’s write failed under it, nor for a body whose write took no bytes', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const failing: { fail?: () => void; writes: number } = { writes: 0 }; // the write under way, failed by the test
    const openCopy = async (dir: string) => {
      const real = await namelessFile(dir);
      return new Proxy(real, {
        get(target, key) {
          if (key === 'write') {
            return () =>
              new Promise((_resolve, reject) => {
                failing.fail = () => reject(new Error('the disk is full'));
                failing.writes += 1;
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
    await vi.waitFor(() => expect(failing.writes).toBe(1));
    const committed = board.stageCommit(begun.upload); // taken while the write is under way
    await sleep(10);
    failing.fail!();
    expect(await committed).toMatchObject({ ok: false, why: 'failed' });
    expect(await appended).toMatchObject({ ok: false, why: 'failed' });
    const whole = board.stageBytes(PNG);
    await vi.waitFor(() => expect(failing.writes).toBe(2));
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
});

// The Task Board's B8 (M2; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §41, L14 to L16): a `defer` and an
// `undefer` go to the door as their bytes and come back in `deferred`, and a read whose reader is older than the set's
// version 8 reaches no one with a `deferred`.
describe('the board’s service and deferrals', { timeout: 30_000 }, () => {
  const DEFER = '0b0a0d00-0000-4000-8000-000000000007';
  const UNDEFER = '0b0a0d00-0000-4000-8000-000000000008';
  const deferText = `{"v":1,"key":"${DEFER}","act":"defer","task":"t3","revision":1,"text":"after the release","until":"2099-12-10","wake":null}`;
  const undeferText = `{"v":1,"key":"${UNDEFER}","act":"undefer","task":"t4"}`;
  const deferVerdict = { v: 1, key: DEFER, act: 'defer', verdict: 'applied', task: 't3', revision: 1, state: 'open', outcome: 't3.1', told: 'now' };
  const undeferVerdict = { v: 1, key: UNDEFER, act: 'undefer', verdict: 'applied', task: 't4', revision: 1, state: 'open' };
  const printing = (...verdicts: object[]) => shellStandIn(`cat > /dev/null; ${verdicts.map((verdict) => `echo '${JSON.stringify(verdict)}'`).join('; ')}`);
  const knob = (name: string, value: string): Record<string, string> => {
    const file = join(tempDir(), name);
    writeFileSync(file, `${value}\n`);
    return { [name === 'set' ? 'FAKE_SMINOS_BOARD_SET' : 'FAKE_SMINOS_BOARD_TODAY']: file };
  };

  it('reads a defer’s verdict only as a defer’s and an undefer’s only as an undefer’s: the other act’s verdict under the same key is no answer', async () => {
    expect(await service(printing({ ...undeferVerdict, key: DEFER, task: 't3' })).board.act([deferText])).toMatchObject({ ok: false, why: 'failed' });
    expect(await service(printing({ ...deferVerdict, key: UNDEFER, task: 't4' })).board.act([undeferText])).toMatchObject({ ok: false, why: 'failed' });
    for (const verdict of [{ verdict: 'unknown', task: 't3' }, { verdict: 'refused', reason: 'key-reused' }]) {
      expect(await service(printing({ v: 1, key: DEFER, act: 'undefer', ...verdict })).board.act([deferText]), verdict.verdict).toMatchObject({ ok: false, why: 'failed' });
      expect(await service(printing({ v: 1, key: DEFER, act: 'defer', ...verdict })).board.act([deferText]), verdict.verdict).toMatchObject({ ok: true, deferred: [{ act: 'defer', ...verdict }] });
    }
  });

  // The hosted store's H8 (T7; docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 4)
  it('hands on a defer and an undefer that name the deferral shown, an undefer’s `stale` in `undeferStale` and a defer’s in `deferred`', async () => {
    for (const [name, list] of [['defer-over-another-deferral', 'deferred'], ['undefer-named-twice', 'deferred'], ['undefer-another-deferral', 'undeferStale']] as const) {
      const { home, board } = service(FAKE_SMINOS_BOARD);
      seedStore(home, name);
      stageStep(home, name);
      expect(await board.act([lineOf(name)]), name).toEqual({ ok: true, verdicts: [], [list]: [JSON.parse(boardStep(name).stdout)] });
      expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8'), name).toBe(storeOf(name, 'after'));
    }
    const stale = { v: 1, key: DEFER, act: 'undefer', verdict: 'stale', task: 't3', revision: 1, state: 'open' };
    expect(await service(printing(stale)).board.act([deferText]), 'an undefer’s verdict on a defer’s line').toMatchObject({ ok: false, why: 'failed' });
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
    for (const version of ['7', '5']) {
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
});

// The Task Board's B8 (M5; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §46, L35): a dismiss's verdict rides
// `dismissed`, beside each other act's own list.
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

  it('answers a call of a comment, a reopen, a defer and a dismiss each in its own list, in its lines’ order, whatever order the door printed them in', async () => {
    const lines = [dismissText, commentText, deferText, reopenText];
    const want = { ok: true, verdicts: [commentVerdict], reopened: [reopenVerdict], deferred: [deferVerdict], dismissed: [dismissVerdict] };
    expect(await service(printing(commentVerdict, reopenVerdict, deferVerdict, dismissVerdict)).board.act(lines)).toEqual(want);
    expect(await service(printing(dismissVerdict, reopenVerdict, deferVerdict, commentVerdict)).board.act(lines)).toEqual(want);
  });
});

// The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, N18): a linked copy's
// bytes come from one run of `sminos task file` into the same held copies a file's do, its kind any of the nine read from
// the bytes; `file` still answers the seven alone.
describe('the board’s service and linked copies', { timeout: 30_000 }, () => {
  const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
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

  it('answers a text copy’s pages in order from where sminos keeps it, its kind read from the whole of its bytes; `file` answers it `gone`', async () => {
    const heard = join(tempDir(), 'heard.jsonl');
    const { home, board } = service(FAKE_SMINOS_BOARD, { shell: { FAKE_SMINOS_BOARD_HEARD: heard } });
    // a log of more than two pages, with a character split across a page's edge, so the judge reads it piece by piece
    const text = Buffer.concat([Buffer.alloc(ATTACHED_PAGE_BYTES - 1, 'a'), Buffer.from('日本語\n'), Buffer.alloc(ATTACHED_PAGE_BYTES + 5, 'b')]);
    const id = link(home, text);
    const whole = await pagesOf((offset) => board.linked(id, offset, ATTACHED_PAGE_BYTES), text.length);
    expect(whole.equals(text)).toBe(true);
    expect(await board.linked(id, 0, 4)).toEqual({ ok: true, kind: 'text/plain', bytes: text.length, content: Buffer.from('aaaa').toString('base64') });
    expect(await board.file(id, 0, 4)).toEqual({ ok: false, why: 'gone' }); // no file's kind
    expect(fileRuns(heard)).toEqual([]);
    board.stop();
  });

  it('answers `gone` for text past LINKED_MAX', async () => {
    const past = service(shellStandIn(`head -c ${16 * 1024 * 1024 + 1} /dev/zero | tr '\\0' 'x'`)).board; // a byte past 16 MiB
    expect(await past.linked('a'.repeat(64), 0, 10)).toEqual({ ok: false, why: 'gone' });
    past.stop();
  });
});
