// The Task Board through the page server, in a running `mawsd` (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md
// M2's Proves; §9 to §11): the daemon in this process with the product's options (test/support/mawsd-scene.ts), the
// real spine loaded from the services entry with the real board's service, over a scratch profile and a scratch sminos
// home seeded from the Task Board's pin, and the board's stand-in (test/support/fake-sminos-board.mjs) named in
// MAWS_SMINOS_CLI, so a read and an act go through the command the service runs. The service runs it with the login
// shell's environment, so the shell's capture is this suite's (the stand-in's knobs ride on it, and its PATH finds the
// `node` of its `#!/usr/bin/env node`), never this machine's. The page's own rules (Host, Origin, credential, bounds,
// the switch) are held in-process by src/mawsd/sheet-page/board.test.ts and board-checks.test.ts; what is here is what
// needs the real service, its store and the stand-in.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import { MawsdScene, until } from '../../test/support/mawsd-scene';
import { HOST, JSON_BODY, ORIGIN, bearer, boardAct, boardRead, jsonOf, request, type Answer } from '../../test/support/sheet-page-client';
import { surfaceSchemaErrors } from '../../test/support/surface-schema';
import { FAKE_SMINOS_BOARD, boardStep, heardCalls, seedStore, stageStep } from '../../test/support/task-board-records';
import type { DaemonOptions, RunningDaemon } from './daemon';
import { registrationName } from './sheet-page/registration';

let loginShell: Record<string, string> = {};
vi.mock('@shared/host/shell-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/host/shell-env')>();
  return { ...actual, captureShellEnvironment: async () => ({ ...loginShell }) };
});

const REPO = resolve(__dirname, '../..');
const FIXTURE = join(REPO, 'test/fixtures/sheet-page/bundle');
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
});

// B7's file routes through the real service and the stand-in (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §33, M3's Proves; J1): a staging the stand-in copies into the store, read back through `sminos task file` in pages.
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
});
