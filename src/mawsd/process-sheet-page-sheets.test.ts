// Sheets through the page server, in a running `mawsd` (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md,
// M3's Proves; §N): the daemon in this process with the product's options (test/support/mawsd-scene.ts), the real spine
// loaded from the services entry with C3's real sheet service, over a scratch profile and a scratch sminos home seeded
// from the pin, and C3's stand-in door named in MAWS_SMINOS_CLI. The service runs the command with the login shell's
// environment, so the shell's capture is this suite's (a stand-in's knobs ride on it), never this machine's. Every write
// a rule refuses is sent and seen refused, and the record's files are read after it: the inbox and `uploads/`, and
// whether the door ran at all; a line it takes is appended as the page's, whoever it says wrote it. The rest of the page
// over a real daemon (a Send, an upload, a reference's type, a change drawn live) is apps/sheet-page/e2e's; the routes and
// the live connection's messages are ./sheet-page/sheets.test.ts's.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { MawsdScene, until } from '../../test/support/mawsd-scene';
import { HOST, JSON_BODY, ORIGIN, jsonOf, request, type Headers } from '../../test/support/sheet-page-client';
import type { RunningDaemon } from './daemon';

// The login shell, as the spine captures it at each load: this suite's, so no test reads this machine's
let loginShell: Record<string, string> = {};
vi.mock('@shared/host/shell-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/host/shell-env')>();
  const { knownShell } = await import('../../test/support/known-shell');
  return { ...actual, shellEnvironment: () => knownShell(() => ({ ...loginShell })) };
});

const REPO = resolve(__dirname, '../..');
const FIXTURE = join(REPO, 'test/fixtures/sheet-page/bundle');
const PIN = join(REPO, 'test/fixtures/sheet/set/fixtures');
const DOOR = join(REPO, 'test/support/fake-sminos-cli.mjs');
const S = '5eed0000-0000-4000-8000-000000000019'; // the pin's `references` record
const NONE = '5eed0000-0000-4000-8000-0000000000c4'; // a session with no record
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); // one pixel
vi.setConfig({ testTimeout: 60_000 });

let scene: MawsdScene;
let home: string;
let ran: string; // the file the stand-in door appends its path to at every start

beforeEach(() => {
  scene = new MawsdScene('maws-sps-');
  home = join(scene.root, 'sminos');
  ran = join(scene.root, 'door-ran');
  mkdirSync(join(home, 'sheet'), { recursive: true });
  mkdirSync(join(scene.root, 'home'), { recursive: true });
  loginShell = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: join(scene.root, 'home'), FAKE_SMINOS_RAN: ran };
  // the pin's `references` record (its `before`, the inbox cut to the offset its state records)
  cpSync(join(PIN, 'references/before/sheet', S), join(home, 'sheet', S), { recursive: true });
  writeFileSync(join(home, 'sheet', S, 'inbox.jsonl'), '');
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  for (const method of ['error', 'warn', 'info', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

const inbox = () => readFileSync(join(home, 'sheet', S, 'inbox.jsonl'));
const uploads = () => (existsSync(join(home, 'sheet', S, 'uploads')) ? readdirSync(join(home, 'sheet', S, 'uploads')) : []);
const doorRan = () => (existsSync(ran) ? readFileSync(ran, 'utf8').split('\n').filter(Boolean).length : 0);

async function served(): Promise<{ daemon: RunningDaemon; port: number }> {
  const daemon = await scene.start({
    env: { MAWS_USER_DATA: scene.root, MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: '0', SMINOS_HOME: home, HOME: join(scene.root, 'home'), CLAUDE_CONFIG_DIR: join(scene.root, 'claude'), MAWS_SMINOS_CLI: DOOR },
    permanentClient: true,
    claimSpine: true,
    spine: { wakeOnEvents: true },
    sheetPage: { bundleDir: FIXTURE, shell: async () => ({ ...loginShell }) },
  });
  await until(() => daemon.sheetPage.status().state === 'listening', 5_000, 'the sheet page listening');
  return { daemon, port: Number(new URL(daemon.sheetPage.status().url!).port) };
}

async function pairBrowser(daemon: RunningDaemon, port: number): Promise<{ id: string; credential: string }> {
  const minted = await daemon.sheetPage.pair();
  if (!minted.ok) throw new Error(minted.why);
  const answer = await request(port, 'POST', '/api/pair', [HOST(port), ORIGIN(port), JSON_BODY], JSON.stringify({ code: minted.code }));
  expect(answer.status).toBe(200);
  return jsonOf(answer) as { id: string; credential: string };
}

const bearer = (credential: string): [string, string] => ['Authorization', `Bearer ${credential}`];
const LINE = { v: 1, key: 'page-0000000001', kind: 'answer', id: 'q2', revision: 1, picks: ['Yes'], by: 'maws' };
const read = (port: number, session: string, headers: Headers) => request(port, 'GET', `/api/sheets/${session}`, [HOST(port), ...headers]);

// The two writes to a sheet, each as the page makes it, with the headers given
const writes = (port: number, headers: Headers) => [
  () => request(port, 'POST', `/api/sheets/${S}/put`, [HOST(port), ...headers, JSON_BODY], JSON.stringify({ lines: [LINE] })),
  () => request(port, 'POST', `/api/sheets/${S}/uploads`, [HOST(port), ...headers, ['Content-Type', 'image/png']], PNG),
];

describe('another Origin on a write (Acceptance 11; rule 2)', () => {
  it('refuses the put and the upload with each foreign Origin and with none, 403, the record untouched and the door never run; a read refuses only another’s', async () => {
    const { daemon, port } = await served();
    const browser = await pairBrowser(daemon, port);
    const before = inbox();
    const foreign: [string, string][][] = [[], [['Origin', `http://localhost:${port}`]], [['Origin', `http://sheet.localhost:${port + 1}`]], [['Origin', `https://sheet.localhost:${port}`]], [['Origin', 'null']], [ORIGIN(port), ['Origin', `http://localhost:${port}`]]];
    for (const origin of foreign) for (const make of writes(port, [...origin, bearer(browser.credential)])) expect((await make()).status, JSON.stringify(origin)).toBe(403);
    expect(inbox().equals(before)).toBe(true);
    expect(uploads()).toEqual([]);
    expect(doorRan()).toBe(0);

    const credential = bearer(browser.credential);
    expect((await read(port, S, [['Origin', `http://localhost:${port}`], credential])).status).toBe(403);
    const own = await read(port, S, [credential]);
    expect(own.status).toBe(200);
    expect(own.headers['cache-control']).toEqual(['no-store']);
    expect(jsonOf(own)).toMatchObject({ model: { v: 1, session: S, open: [{ id: 'q1' }, { id: 'q2' }] }, door: expect.any(Object) });
    // a session with no record and a name that leads out of the records are a null model, never a file
    for (const session of [NONE, '..%2F..%2Fetc']) expect(jsonOf(await read(port, session, [credential])), session).toMatchObject({ model: null });
  });
});

describe('the line’s author', () => {
  it('appends a line sent as by maws as by page, through the door, and answers the door’s own entries', async () => {
    const { daemon, port } = await served();
    const browser = await pairBrowser(daemon, port);
    const [put] = writes(port, [ORIGIN(port), bearer(browser.credential)]);
    const answer = await put!();
    expect(answer.status).toBe(200);
    expect(jsonOf(answer)).toEqual({ ok: true, results: [{ key: LINE.key, state: 'queued' }] });
    const appended = inbox().toString('utf8').trim().split('\n').map((text) => JSON.parse(text) as Record<string, unknown>);
    expect(appended).toEqual([{ ...LINE, by: 'page', at: expect.any(String) }]);
  });
});
