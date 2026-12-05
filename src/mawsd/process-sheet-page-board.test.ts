// The Task Board through the page server, in a running `mawsd` (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md
// M2's Proves; §9 to §11): the daemon in this process with the product's options (test/support/mawsd-scene.ts), the
// real spine loaded from the services entry with the real board's service, over a scratch profile and a scratch sminos
// home seeded from the Task Board's pin, and the board's stand-in (test/support/fake-sminos-board.mjs) named in
// MAWS_SMINOS_CLI, so a read and an act go through the command the service runs. The service runs it with the login
// shell's environment, so the shell's capture is this suite's (the stand-in's knobs ride on it, and its PATH finds the
// `node` of its `#!/usr/bin/env node`), never this machine's. Every request a rule refuses is sent and seen refused, and
// the store is read after it, byte for byte, with what the stand-in was handed. Last, the built `mawsd` as a process of
// its own, stopped and killed, for the registration (skipped without a build; class 1a builds first).
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { VIDEO_MAX } from '@shared/attached-files/kinds';
import { PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import { exitOf } from '../../test/support/host-exit';
import { MawsdScene, until } from '../../test/support/mawsd-scene';
import { BOARD_READS, HOST, JSON_BODY, ORIGIN, bearer, boardAct, boardRead, exchangeBytes, framesOf, jsonOf, pairedTab, request, type Answer, type Headers } from '../../test/support/sheet-page-client';
import { surfaceSchemaErrors } from '../../test/support/surface-schema';
import { FAKE_SMINOS_BOARD, TASK_BOARD_SET, boardStep, heardCalls, seedStore, stageStep } from '../../test/support/task-board-records';
import { isAlive } from '../engine-host/supervisor-files';
import type { DaemonOptions, RunningDaemon } from './daemon';
import { registrationName } from './sheet-page/registration';
import type { SpineEntry } from './spine-seam';

let loginShell: Record<string, string> = {};
vi.mock('@shared/host/shell-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/host/shell-env')>();
  return { ...actual, captureShellEnvironment: async () => ({ ...loginShell }) };
});

const REPO = resolve(__dirname, '../..');
const FIXTURE = join(REPO, 'test/fixtures/sheet-page/bundle');
const SHEET_RECORD = join(REPO, 'test/fixtures/sheet/set/fixtures/references/before/sheet/5eed0000-0000-4000-8000-000000000019');
const S = '5eed0000-0000-4000-8000-000000000019';
const OUT = join(REPO, 'out/main');
const MAWSD = join(OUT, 'mawsd.js');
const SESSION_VARIABLE = { CLAUDE_CODE_SESSION_ID: '5eed0000-0000-4000-8000-0000000000ee' }; // a stand-in id: the parent session MAWS must not hand on
vi.setConfig({ testTimeout: 60_000 });

let scene: MawsdScene;
let home: string;
let heard: string;
let types: string[];

function prepare(at: MawsdScene): void {
  home = join(at.root, 'sminos');
  heard = join(at.root, 'heard.jsonl');
  mkdirSync(home, { recursive: true });
  mkdirSync(join(at.root, 'home'), { recursive: true });
  loginShell = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: join(at.root, 'home'), FAKE_SMINOS_BOARD_HEARD: heard };
}
beforeEach(() => {
  scene = new MawsdScene('maws-spbd-');
  prepare(scene);
  types = [];
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  for (const method of ['error', 'warn', 'info', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

function options(env: Record<string, string> = {}, extra: Partial<DaemonOptions> = {}, at = scene): Partial<DaemonOptions> {
  return {
    env: { MAWS_USER_DATA: at.root, MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: '0', MAWS_TASK_BOARD: '1', SMINOS_HOME: home, HOME: join(at.root, 'home'), CLAUDE_CONFIG_DIR: join(at.root, 'claude'), MAWS_SMINOS_CLI: FAKE_SMINOS_BOARD, ...env },
    permanentClient: true,
    claimSpine: true,
    spine: { wakeOnEvents: true },
    sheetPage: { bundleDir: FIXTURE, shell: async () => ({ ...loginShell }), timing: { heartbeatMs: 100 } },
    ...extra,
  };
}

async function served(env: Record<string, string> = {}, extra: Partial<DaemonOptions> = {}, at = scene): Promise<{ daemon: RunningDaemon; port: number }> {
  const daemon = await at.start(options(env, extra, at));
  await until(() => daemon.sheetPage.status().state === 'listening', 5_000, 'the sheet page listening');
  await until(() => at.logs.some((line) => line.includes('[sheet page] the task board: ')), 5_000, 'the board’s switch decided'); // asked once the page listens (§11)
  return { daemon, port: Number(new URL(daemon.sheetPage.status().url!).port) };
}

async function pairBrowser(daemon: RunningDaemon, port: number): Promise<{ id: string; credential: string }> {
  const minted = await daemon.sheetPage.pair();
  if (!minted.ok) throw new Error(minted.why);
  const answer = await request(port, 'POST', '/api/pair', [HOST(port), ORIGIN(port), JSON_BODY], JSON.stringify({ code: minted.code }));
  expect(answer.status).toBe(200);
  return jsonOf(answer) as { id: string; credential: string };
}

const kept = async (answer: Promise<Answer>) => {
  const got = await answer;
  types.push(...(got.headers['content-type'] ?? []));
  return got;
};
const store = () => (existsSync(join(home, 'tasks', 'state.json')) ? readFileSync(join(home, 'tasks', 'state.json')) : null);
const acts = () => heardCalls(heard).filter((call) => call.argv.join(' ') === 'task act');
const outcomes = (bytes: Buffer | null) => Object.values((JSON.parse(String(bytes)) as { tasks: Record<string, { outcomes: unknown[] }> }).tasks).reduce((sum, task) => sum + task.outcomes.length, 0);
const stdoutOf = (name: string) => boardStep(name).stdout.trim().split('\n').map((line) => JSON.parse(line) as unknown);
const replaceStore = (from: string) => {
  const next = join(home, 'tasks', 'state.json.next');
  cpSync(join(TASK_BOARD_SET, 'fixtures', from, 'after', 'tasks', 'state.json'), next);
  renameSync(next, join(home, 'tasks', 'state.json'));
};

describe('the board’s data, as the command gives it (B.a)', () => {
  it('answers the snapshot, the closed tasks and one task the stand-in prints for the seeded store', async () => {
    seedStore(home, 'done-current', 'after'); // t1 done, t2 open
    const { daemon, port } = await served();
    // The spine's watch (B3's §17) lists the board once the spine loads while the board is on: the spine is loaded first,
    // and its read waited for, so that what the page's reads ran is counted alone after it
    const app = await scene.app('machine', { capabilities: [...PEER_CAPABILITIES.app] });
    await vi.waitFor(
      async () => {
        const state = (await app.request('taskBoard.state', {}, 5_000)) as { ok: boolean; value?: { on: boolean; seq?: number | null } };
        if (state.value?.on !== true || state.value.seq !== 4) throw new Error(`the watch has not read the store: ${JSON.stringify(state)}`);
      },
      { timeout: 20_000, interval: 100 },
    );
    const runs = () => heardCalls(heard).filter((call) => call.argv[0] === 'task').map((call) => call.argv.join(' '));
    expect(runs()).toEqual(['task list --json']); // the watch's
    const browser = await pairBrowser(daemon, port);
    const open = await kept(boardRead(port, '/api/tasks', [bearer(browser.credential)]));
    expect(open.status).toBe(200);
    expect(jsonOf(open)).toMatchObject({ ok: true, board: { v: 1, seq: 4, tasks: [{ id: 't2', state: 'open', target: { state: 'gone' } }] } });
    const closed = await kept(boardRead(port, '/api/tasks/closed', [bearer(browser.credential)]));
    expect(jsonOf(closed)).toMatchObject({ ok: true, board: { v: 1, seq: 4, tasks: [{ id: 't1', state: 'done' }] } });
    expect(jsonOf(await kept(boardRead(port, '/api/tasks/t1', [bearer(browser.credential)])))).toMatchObject({ ok: true, seq: 4, task: { id: 't1', state: 'done' } });
    expect(jsonOf(await kept(boardRead(port, '/api/tasks/t9', [bearer(browser.credential)])))).toEqual({ ok: true, task: null });
    expect(runs().slice(1)).toEqual(['task list --json', 'task list --closed --json', 'task show t1 --json', 'task show t9 --json']); // each read the page made, one run each
    expect(new Set(types)).toEqual(new Set(['application/json; charset=utf-8']));
  });
});

describe('the live message, in the daemon (B.b; H2)', () => {
  it('tells a paired connection within a second of a replace of the store, with a stamp that differs from the last', async () => {
    seedStore(home, 'done-current', 'before');
    const { daemon, port } = await served();
    const tab = await pairedTab(port, await pairBrowser(daemon, port));
    await until(() => framesOf(tab, 'board').length === 1, 5_000, 'the first board message');
    const replaced = Date.now();
    replaceStore('done-current');
    await until(() => framesOf(tab, 'board').length === 2, 1_000, 'a board message after the replace');
    expect(Date.now() - replaced).toBeLessThan(1_000);
    const [first, second] = framesOf(tab, 'board') as { stamp: string }[];
    expect(second!.stamp).not.toBe(first!.stamp);
    tab.ws.close();
  });

  it('leaves the sheet’s snapshot and its changes exactly as a daemon without the board sends them', async () => {
    // One run of the sheets' scene: a record, a paired tab's snapshot, a change of the record, and the board's store
    // replaced beside it; what the tab was sent, the board's messages apart
    async function run(board: '0' | '1'): Promise<{ kinds: string[]; ready: unknown; changed: unknown; boards: number }> {
      const at = board === '1' ? scene : new MawsdScene('maws-spbd-off-');
      prepare(at);
      try {
        const record = join(home, 'sheet', S);
        cpSync(SHEET_RECORD, record, { recursive: true });
        writeFileSync(join(record, 'inbox.jsonl'), '');
        seedStore(home, 'done-current', 'before');
        const { daemon, port } = await served({ MAWS_TASK_BOARD: board }, {}, at);
        const tab = await pairedTab(port, await pairBrowser(daemon, port));
        await until(() => framesOf(tab, 'ready').length === 1, 30_000, 'the snapshot');
        replaceStore('done-current');
        const file = join(record, 'state.json');
        const state = JSON.parse(readFileSync(file, 'utf8')) as { seq: number; questions: { id: string }[]; closed: Record<string, unknown> };
        state.seq += 1;
        state.questions = state.questions.filter((question) => question.id !== 'q2');
        state.closed.q2 = { asker: 'main', at: '2026-11-24T10:00:00.000Z', header: 'Migration', how: 'withdrawn', question: 'Ship the migration today?', revision: 1 };
        writeFileSync(`${file}.next`, JSON.stringify(state));
        renameSync(`${file}.next`, file);
        await until(() => framesOf(tab, 'changed').length === 1, 5_000, 'the change');
        await new Promise((done) => setTimeout(done, 1_200));
        tab.ws.close();
        const kinds = tab.frames.map((frame) => frame.t as string).filter((kind) => kind !== 'board');
        return { kinds, ready: (framesOf(tab, 'ready')[0] as { sessions: unknown }).sessions, changed: framesOf(tab, 'changed')[0], boards: framesOf(tab, 'board').length };
      } finally {
        if (at !== scene) await at.dispose();
      }
    }
    const off = await run('0');
    const on = await run('1');
    expect(off.boards).toBe(0);
    expect(on.boards).toBe(2); // at paired, and at the replace
    expect(on.kinds).toEqual(off.kinds);
    expect(on.kinds).toEqual(['proof', 'paired', 'ready', 'changed']);
    expect(on.ready).toEqual(off.ready);
    expect(on.changed).toEqual(off.changed);
  });
});

describe('every refusal of the page’s rules holds for the board’s five routes (B.d)', () => {
  it('refuses a wrong, repeated or missing Host with 421, the shell at /tasks among them', async () => {
    seedStore(home, 'revise', 'after');
    const { daemon, port } = await served();
    const browser = await pairBrowser(daemon, port);
    const before = store();
    const hosts: Headers[] = [[['Host', `127.0.0.1:${port}`]], [['Host', `localhost:${port}`]], [HOST(port), HOST(port)], []];
    for (const host of hosts) {
      for (const target of ['/tasks', '/tasks/t1', ...BOARD_READS]) expect((await request(port, 'GET', target, [...host, bearer(browser.credential)])).status, `${JSON.stringify(host)} ${target}`).toBe(421);
      expect((await request(port, 'POST', '/api/tasks/act', [...host, ORIGIN(port), bearer(browser.credential)], `${boardStep('done-current').stdin}`)).status).toBe(421);
    }
    expect(store()!.equals(before!)).toBe(true);
    expect(acts()).toEqual([]);
  });

  it('refuses the reads and the act with no credential, an unknown one and a revoked one: 401, and the command never ran', async () => {
    seedStore(home, 'revise', 'after');
    const { daemon, port } = await served();
    const revoked = await pairBrowser(daemon, port);
    expect((await daemon.sheetPage.unpair(revoked.id)).removed).toBe(1);
    const before = store();
    for (const credential of [[], [bearer('Q'.repeat(43))], [bearer(revoked.credential)]] as Headers[]) {
      for (const target of BOARD_READS) {
        const answer = await kept(boardRead(port, target, credential));
        expect(answer.status, `${JSON.stringify(credential)} ${target}`).toBe(401);
        expect(answer.body.toString('utf8')).not.toMatch(/t1|seq|Log in/);
      }
      expect((await kept(boardAct(port, boardStep('done-current').stdin!, [ORIGIN(port), ...credential]))).status).toBe(401);
    }
    expect(store()!.equals(before!)).toBe(true);
    expect(heardCalls(heard).filter((call) => call.argv[0] === 'task')).toEqual([]);
    expect(new Set(types)).toEqual(new Set(['text/plain; charset=utf-8'])); // a refusal is plain text
  });

  it('refuses an act whose Origin is absent or another’s, and a read whose Origin is another’s, with 403', async () => {
    seedStore(home, 'revise', 'after');
    const { daemon, port } = await served();
    const browser = await pairBrowser(daemon, port);
    const before = store();
    const foreign: Headers[] = [[], [['Origin', `http://localhost:${port}`]], [['Origin', `http://sheet.localhost:${port + 1}`]], [['Origin', `https://sheet.localhost:${port}`]], [['Origin', 'null']], [ORIGIN(port), ['Origin', `http://localhost:${port}`]]];
    for (const origin of foreign) expect((await boardAct(port, boardStep('done-current').stdin!, [...origin, bearer(browser.credential)])).status, JSON.stringify(origin)).toBe(403);
    for (const target of BOARD_READS) for (const origin of foreign.slice(1)) expect((await boardRead(port, target, [...origin, bearer(browser.credential)])).status, `${JSON.stringify(origin)} ${target}`).toBe(403);
    expect(store()!.equals(before!)).toBe(true);
    expect(heardCalls(heard).filter((call) => call.argv[0] === 'task')).toEqual([]);
  });

  it('refuses more than 64 headers with 431, OPTIONS with 405, and an act past its bound with 413', async () => {
    seedStore(home, 'revise', 'after');
    const { daemon, port } = await served();
    const browser = await pairBrowser(daemon, port);
    const filler: Headers = Array.from({ length: 64 }, (_, i) => [`X-Filler-${i}`, 'x']);
    for (const target of ['/tasks', ...BOARD_READS]) expect((await request(port, 'GET', target, [HOST(port), bearer(browser.credential), ...filler])).status, target).toBe(431);
    expect((await request(port, 'POST', '/api/tasks/act', [HOST(port), ORIGIN(port), bearer(browser.credential), ...filler], '{}')).status).toBe(431);
    for (const target of ['/tasks', '/tasks/t1', ...BOARD_READS, '/api/tasks/act']) expect((await request(port, 'OPTIONS', target, [HOST(port), ORIGIN(port), ['Access-Control-Request-Method', 'POST']])).status, target).toBe(405);
    const head = ['POST /api/tasks/act HTTP/1.1', `Host: sheet.localhost:${port}`, `Origin: http://sheet.localhost:${port}`, `Authorization: Bearer ${browser.credential}`, `Content-Length: ${4 * 1024 * 1024 + 1}`, 'Connection: close'];
    expect((await exchangeBytes(port, `${head.join('\r\n')}\r\n\r\n${'x'.repeat(16)}`)).status).toBe(413);
    expect(acts()).toEqual([]);
  });

  it('answers /tasks and /tasks/<id> with the bytes of / as text/html, and a 200 of the data routes as JSON alone', async () => {
    seedStore(home, 'revise', 'after');
    const { daemon, port } = await served();
    const browser = await pairBrowser(daemon, port);
    const shell = await request(port, 'GET', '/', [HOST(port)]);
    expect(shell.headers['content-type']).toEqual(['text/html; charset=utf-8']);
    for (const target of ['/tasks', '/tasks/t1', '/tasks/t1?x=1']) {
      const answer = await request(port, 'GET', target, [HOST(port)]);
      expect(answer.headers['content-type'], target).toEqual(['text/html; charset=utf-8']);
      expect(answer.body.equals(shell.body), target).toBe(true);
    }
    for (const target of BOARD_READS) expect((await boardRead(port, target, [bearer(browser.credential)])).headers['content-type']).toEqual(['application/json; charset=utf-8']);
  });
});

describe('an act sent twice under one key is applied once (B.i)', () => {
  it('applies the pin’s line once, answers the same bytes again with the same verdict over a store it leaves as it was, and hands the command both as the bytes posted', async () => {
    seedStore(home, 'done-current', 'before');
    stageStep(home, 'done-current');
    stageStep(home, 'same-line-twice');
    const { daemon, port } = await served();
    const browser = await pairBrowser(daemon, port);
    const line = boardStep('done-current').stdin!;
    expect(line).toBe(boardStep('same-line-twice').stdin);
    const before = store();
    const first = await boardAct(port, line, [ORIGIN(port), bearer(browser.credential)]);
    expect(first.status).toBe(200);
    expect(jsonOf(first)).toEqual({ ok: true, verdicts: stdoutOf('done-current') });
    expect(jsonOf(first)).toMatchObject({ verdicts: [{ verdict: 'applied' }] });
    const after = store();
    expect(outcomes(after) - outcomes(before)).toBe(1);
    const second = await boardAct(port, line, [ORIGIN(port), bearer(browser.credential)]);
    expect(jsonOf(second)).toEqual(jsonOf(first));
    expect(store()!.equals(after!)).toBe(true);
    expect(acts().map((call) => call.stdin)).toEqual([line, line]);
  });
});

describe('the door reads what the tab wrote (P10)', () => {
  it('refuses each line of the pin’s rejected.json, and a `shown` and a `tell`, posted as its own bytes: no act is run and the store is byte for byte as it was', async () => {
    const rejected = JSON.parse(readFileSync(join(TASK_BOARD_SET, 'examples', 'rejected.json'), 'utf8')) as { home: string; line: string; why: string }[];
    // A deliverer's lines, in the door's own form, so that only their act refuses them: a browser is no deliverer
    const deliverers = ['shown-by-a-deliverer', 'tell-sends-now'].map((name) => ({ line: boardStep(name).stdin!.trimEnd(), why: name }));
    const homes = new Set(rejected.map((entry) => entry.home));
    expect([...homes]).toEqual(['fixtures/revise/after']); // one store for every line, as the pin has them
    seedStore(home, 'revise', 'after');
    const { daemon, port } = await served();
    const browser = await pairBrowser(daemon, port);
    const before = store();
    for (const { line, why } of [...rejected, ...deliverers]) {
      const answer = await boardAct(port, Buffer.from(`${line}\n`, 'utf8'), [ORIGIN(port), bearer(browser.credential)]);
      expect(answer.status, why).toBe(200);
      expect(jsonOf(answer), why).toMatchObject({ ok: false, why: 'refused' });
    }
    expect(acts()).toEqual([]);
    expect(store()!.equals(before!)).toBe(true);
  });
});

describe('the page’s acts from a daemon started inside a session (B.j)', () => {
  it('applies an act where the daemon’s own environment and its login shell both carry CLAUDE_CODE_SESSION_ID, which the stand-in exits 3 on', async () => {
    seedStore(home, 'done-current', 'before');
    stageStep(home, 'done-current');
    loginShell = { ...loginShell, ...SESSION_VARIABLE };
    const { daemon, port } = await served(SESSION_VARIABLE);
    const browser = await pairBrowser(daemon, port);
    const answer = await boardAct(port, boardStep('done-current').stdin!, [ORIGIN(port), bearer(browser.credential)]);
    expect(jsonOf(answer)).toEqual({ ok: true, verdicts: stdoutOf('done-current') });
    expect(acts()).toHaveLength(1);
  });
});

describe('the board, off, and a spine that cannot be had', () => {
  it('answers 404 on each route for a paired browser, sends no board message and makes no tasks/, with MAWS_TASK_BOARD=0', async () => {
    const { daemon, port } = await served({ MAWS_TASK_BOARD: '0' });
    const browser = await pairBrowser(daemon, port);
    const tab = await pairedTab(port, browser);
    for (const target of ['/tasks', '/tasks/t1']) expect((await request(port, 'GET', target, [HOST(port)])).status).toBe(404);
    for (const target of BOARD_READS) expect((await boardRead(port, target, [bearer(browser.credential)])).status).toBe(404);
    expect((await boardAct(port, '{}\n', [ORIGIN(port), bearer(browser.credential)])).status).toBe(404);
    await new Promise((done) => setTimeout(done, 1_000));
    expect(framesOf(tab, 'board')).toEqual([]);
    expect(existsSync(join(home, 'tasks'))).toBe(false);
    expect(heardCalls(heard)).toEqual([]);
    tab.ws.close();
  });

  it('answers each data route 503 with the reason while /tasks still loads, when the spine is refused', async () => {
    const load = async (): Promise<SpineEntry> => ({ ...((await import('../services/entry')) as SpineEntry), takeSpineLock: async () => ({ refused: 'another process holds the spine’s lock' }) as never });
    const { daemon, port } = await served({}, { spine: { wakeOnEvents: true, load } });
    expect((await request(port, 'GET', '/tasks', [HOST(port)])).status).toBe(200);
    const browser = await pairBrowser(daemon, port);
    for (const answer of [...(await Promise.all(BOARD_READS.map((target) => boardRead(port, target, [bearer(browser.credential)])))), await boardAct(port, '{}\n', [ORIGIN(port), bearer(browser.credential)])]) {
      expect(answer.status).toBe(503);
      expect(jsonOf(answer)).toEqual({ why: 'refused' });
    }
  });
});

describe('the registration while the page listens (B.k; X4)', () => {
  const fileIn = (at: string, daemonRoot: string) => join(at, 'tasks', 'surfaces', `${registrationName(false, daemonRoot)}.json`);

  it('appears at the first tick, holds to the sheet pin’s surface schema with the board’s address, beats, and is removed by a clean stop', async () => {
    let clock = Date.parse('2026-11-28T10:00:00.000Z');
    const { daemon, port } = await served({}, { sheetPage: { bundleDir: FIXTURE, shell: async () => ({ ...loginShell }), timing: { heartbeatMs: 100 }, now: () => clock } });
    const file = fileIn(home, scene.root);
    await until(() => existsSync(file), 5_000, 'the board’s registration');
    const written = JSON.parse(readFileSync(file, 'utf8')) as { heartbeatAt: string };
    expect(surfaceSchemaErrors(written)).toEqual([]);
    expect(written).toEqual({ v: 1, name: registrationName(false, scene.root), pid: process.pid, url: `http://sheet.localhost:${port}/tasks`, reach: 'local', heartbeatAt: '2026-11-28T10:00:00.000Z' });
    expect((await daemon.status()).sheetPage).toMatchObject({ state: 'listening', registered: true }); // the sheet's, beside it
    clock += 10_000;
    await until(() => (JSON.parse(readFileSync(file, 'utf8')) as { heartbeatAt: string }).heartbeatAt === '2026-11-28T10:00:10.000Z', 5_000, 'a later heartbeat');
    await daemon.stop('test over');
    expect(existsSync(file)).toBe(false);
    expect(existsSync(join(home, 'sheet', 'surfaces', `${registrationName(false, scene.root)}.json`))).toBe(false);
  });

  it('writes nothing through a tasks/ that is a link, and makes nothing in a home that does not exist', async () => {
    const elsewhere = join(scene.root, 'elsewhere');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(home, 'tasks'));
    const { daemon } = await served();
    await until(() => existsSync(join(home, 'sheet', 'surfaces')), 5_000, 'the sheet’s registration');
    await new Promise((done) => setTimeout(done, 300));
    expect(existsSync(join(elsewhere, 'surfaces'))).toBe(false);
    expect(scene.logs).toContainEqual(expect.stringContaining('the board’s registration: refused'));
    await daemon.stop('test over');

    const absent = new MawsdScene('maws-spbd-nohome-');
    try {
      const missing = join(absent.root, 'no-sminos');
      await absent.start(options({ SMINOS_HOME: missing }, {}, absent));
      await new Promise((done) => setTimeout(done, 400));
      expect(existsSync(missing)).toBe(false);
    } finally {
      await absent.dispose();
    }
  });
});

// B7's file routes through the real service and the stand-in (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §33, M3's Proves; J1): a staging the stand-in copies into the store, read back through `sminos task file` in pages; and
// one body of VIDEO_MAX staged over loopback under the page server's own deadlines, its time recorded (J1 c).
describe('a file staged and read back through the command (J1)', () => {
  // A WebM by its signature, then filler: the stand-in tells its kind by these bytes, as sminos does
  const webm = (size: number) => {
    const bytes = Buffer.alloc(size, 0x5a);
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x84]).copy(bytes, 0);
    Buffer.from('webm', 'latin1').copy(bytes, 7);
    return bytes;
  };
  const stage = (port: number, credential: string, body: Buffer) => request(port, 'POST', '/api/tasks/files', [HOST(port), ORIGIN(port), bearer(credential), ['Content-Type', 'application/octet-stream']], body);

  it('stages a body the stand-in copies, and answers its bytes, in pages, under the kind read from them', async () => {
    seedStore(home, 'done-current', 'before');
    const { daemon, port } = await served();
    const browser = await pairBrowser(daemon, port);
    const bytes = webm(3 * 1024 * 1024 + 17); // four pages
    const staged = await stage(port, browser.credential, bytes);
    expect(staged.status).toBe(200);
    const { file } = jsonOf(staged) as { file: { id: string; kind: string; bytes: number } };
    expect(file).toEqual({ id: createHash('sha256').update(bytes).digest('hex'), kind: 'video/webm', bytes: bytes.length });
    expect(heardCalls(heard).filter((call) => call.argv.join(' ') === 'task stage -')).toHaveLength(1);
    const read = await request(port, 'GET', `/api/tasks/files/${file.id}`, [HOST(port), bearer(browser.credential), ['Accept', 'image/png']]);
    expect(read.status).toBe(200);
    expect(read.headers['content-type']).toEqual(['video/webm']);
    expect(read.body.equals(bytes)).toBe(true);
    expect(heardCalls(heard).filter((call) => call.argv[0] === 'task' && call.argv[1] === 'file')).toHaveLength(1); // one run for the whole file
    expect((await request(port, 'GET', `/api/tasks/files/${'0'.repeat(64)}`, [HOST(port), bearer(browser.credential)])).status).toBe(404);
    const refused = await stage(port, browser.credential, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    expect(refused.status).toBe(200);
    expect(jsonOf(refused)).toMatchObject({ ok: false, why: 'kind' });
  });

  it('stages a body of VIDEO_MAX over loopback within the page server’s 30 s deadline, and records how long it took', async ({ annotate }) => {
    const { daemon, port } = await served();
    const browser = await pairBrowser(daemon, port);
    const bytes = webm(VIDEO_MAX);
    const began = performance.now();
    const staged = await stage(port, browser.credential, bytes);
    const ms = Math.round(performance.now() - began);
    expect(staged.status).toBe(200);
    expect(jsonOf(staged)).toMatchObject({ ok: true, file: { kind: 'video/webm', bytes: VIDEO_MAX } });
    await annotate(`B7 J1 c: a VIDEO_MAX (64 MiB) body staged over loopback, sent, copied by the stand-in and answered in ${ms} ms (the page server's requestTimeout is 30000 ms)`, 'stage-time');
    expect(ms).toBeLessThan(30_000);
  });
});

describe.skipIf(!existsSync(MAWSD))('the registration across a stop and a kill of the built daemon (B.k)', () => {
  let scratch: string;
  const children: ChildProcess[] = [];
  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'maws-spbd-built-')));
  });
  // a built mawsd a failed case left running is killed and its exit waited for before its profile is removed
  afterEach(async () => {
    const left = children.splice(0);
    for (const child of left) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await Promise.all(left.map(exitOf));
    rmSync(scratch, { recursive: true, force: true });
  });

  it('stands while mawsd runs, is removed by a clean stop, and after a kill stays naming a pid that is gone', async () => {
    const root = join(scratch, 'release');
    cpSync(OUT, join(root, 'main'), { recursive: true });
    cpSync(FIXTURE, join(root, 'sheet-page'), { recursive: true });
    symlinkSync(join(REPO, 'node_modules'), join(root, 'node_modules'));
    const dirs = { profile: join(scratch, 'profile'), home: join(scratch, 'home'), sminos: join(scratch, 'sminos'), config: join(scratch, 'claude-config') };
    for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
    const file = join(dirs.sminos, 'tasks', 'surfaces', `${registrationName(false, dirs.profile)}.json`);
    const run = () => {
      const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', SHELL: '/bin/sh', HOME: dirs.home, MAWS_USER_DATA: dirs.profile, CLAUDE_CONFIG_DIR: dirs.config, SMINOS_HOME: dirs.sminos, MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: '0', MAWS_TASK_BOARD: '1', MAWS_E2E: '1', MAWS_ENGINE_REPLAY: '1' };
      const child = spawn(process.execPath, ['--disable-sigusr1', join(root, 'main', 'mawsd.js'), 'run', '--private', '--dir', join(dirs.profile, 'mawsd')], { env, stdio: ['ignore', 'ignore', 'ignore'] });
      children.push(child);
      return child;
    };
    const exited = (child: ChildProcess) => new Promise<void>((done) => (child.exitCode !== null || child.signalCode !== null ? done() : child.once('exit', () => done())));
    const named = (pid: number | undefined) => existsSync(file) && (JSON.parse(readFileSync(file, 'utf8')) as { pid: number }).pid === pid;
    const deadline = async (check: () => boolean, what: string) => {
      const until = Date.now() + 30_000;
      while (!check()) {
        if (Date.now() > until) throw new Error(`no ${what} in time`);
        await new Promise((done) => setTimeout(done, 50));
      }
    };

    const first = run();
    await deadline(() => named(first.pid), 'the board’s registration');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ v: 1, reach: 'local', url: expect.stringMatching(/^http:\/\/sheet\.localhost:\d+\/tasks$/) });
    first.kill('SIGTERM');
    await exited(first);
    expect(existsSync(file), 'a clean stop removed it').toBe(false);

    const second = run();
    await deadline(() => named(second.pid), 'the second registration');
    second.kill('SIGKILL');
    await exited(second);
    const left = JSON.parse(readFileSync(file, 'utf8')) as { pid: number };
    expect(left.pid).toBe(second.pid);
    expect(isAlive(left.pid), 'the pid it names is gone').toBe(false);
  });
});
