// The page server in a running `mawsd` (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md, M1's Proves):
// who is let in. The daemon runs in this process with the product's options (src/mawsd/index.ts) over a scratch profile
// (test/support/mawsd-scene.ts), the fixture bundle as its page, MAWS_SHEET_PAGE=1 and port 0, in an environment this
// suite builds. Its clients are Node's `net` and `ws`, which write any header and any bytes: each request is made to a
// loopback address with its Host set by hand, so nothing depends on how the machine resolves a name. Every request a
// rule refuses is sent and seen refused, and every answer is seen to carry the standing headers.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createConnection, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import { remoteDaemonStatus } from '@shared/ipc/schema/daemon';
import { launchEnvironment } from '../../e2e/support/scratch-env';
import { MawsdScene, until } from '../../test/support/mawsd-scene';
import { exchangeBytes, type Headers, HOST, ORIGIN, JSON_BODY, request, jsonOf, macOf, nonce, Tab, pairedTab } from '../../test/support/sheet-page-client';
import { runCli, sheetPageLine, type CliDeps } from './cli';
import type { DaemonOptions, RunningDaemon } from './daemon';
import { NO_SHEETS } from './sheet-page/sheets';
import type { SheetPageTiming } from './sheet-page/timing';

const FIXTURE = resolve(__dirname, '../../test/fixtures/sheet-page/bundle');
const SHELL = readFileSync(join(FIXTURE, 'index.html'));
const TIMING: Partial<SheetPageTiming> = { headersMs: 400, requestMs: 800, keepAliveMs: 500, checkMs: 50, helloMs: 400, portRetryMs: 200, heartbeatMs: 100 };
const SESSION = '5eed0000-0000-4000-8000-000000000019';
const MINUTE = 60_000;
vi.setConfig({ testTimeout: 30_000 });

let scene: MawsdScene;
let clock: number;
let failWrites: boolean;

beforeEach(() => {
  scene = new MawsdScene('maws-sp-');
  clock = Date.parse('2026-11-24T10:00:00.000Z');
  failWrites = false;
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  for (const method of ['error', 'warn', 'info'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

// --- the daemon -------------------------------------------------------------------------------------------------------

function options(env: Record<string, string> = {}, sheetPage: DaemonOptions['sheetPage'] = {}): Partial<DaemonOptions> {
  return {
    env: { MAWS_USER_DATA: scene.root, MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: '0', ...env },
    // the product's options since M5b (src/mawsd/index.ts)
    permanentClient: true,
    claimSpine: true,
    spine: { wakeOnEvents: true },
    sheetPage: {
      bundleDir: FIXTURE,
      shell: async () => ({}),
      now: () => clock,
      write: (file, text) => {
        if (failWrites) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
        atomicWriteFileSync(file, text);
      },
      timing: TIMING,
      sheets: NO_SHEETS, // who is let in asks nothing of the spine: the sheets themselves are process-sheet-page-sheets.test.ts's
      ...sheetPage,
    },
  };
}

async function served(env: Record<string, string> = {}, sheetPage: DaemonOptions['sheetPage'] = {}): Promise<{ daemon: RunningDaemon; port: number }> {
  const daemon = await scene.start(options(env, sheetPage));
  await until(() => daemon.sheetPage.status().state === 'listening', 5_000, 'the sheet page listening');
  return { daemon, port: Number(new URL(daemon.sheetPage.status().url!).port) };
}

const decided = (daemon: RunningDaemon) => until(() => daemon.sheetPage.status().detail !== null, 5_000, 'the sheet page’s decision');

// --- pairing --------------------------------------------------------------------------------------------------------------

async function code(daemon: RunningDaemon): Promise<string> {
  const answer = await daemon.sheetPage.pair();
  if (!answer.ok) throw new Error(answer.why);
  return answer.code;
}

async function pairBrowser(daemon: RunningDaemon, port: number): Promise<{ id: string; credential: string }> {
  const answer = await request(port, 'POST', '/api/pair', [HOST(port), ORIGIN(port), JSON_BODY], JSON.stringify({ code: await code(daemon) }));
  expect(answer.status).toBe(200);
  clock += MINUTE / 10 + 1; // ten exchanges a minute
  return jsonOf(answer) as { id: string; credential: string };
}

// --- the command line, as cli.test.ts drives it -----------------------------------------------------------------------

async function cli(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const home = join(scene.root, 'home');
  mkdirSync(home, { recursive: true });
  const deps: CliDeps = {
    env: { MAWS_USER_DATA: scene.root },
    platform: 'linux',
    home,
    cwd: scene.root,
    uid: 501,
    user: 'u',
    out: (text) => void (out += text),
    err: (text) => void (err += text),
    stdin: { isTTY: false, read: async () => '', prompt: async () => '' },
    run: () => ({ status: 1, stdout: '', stderr: 'no unit manager here' }),
    sleep: async () => {},
    now: () => clock,
    self: { runtime: '/opt/maws/node', entry: '/opt/maws/out/main/mawsd.js', electron: false },
    build: 'process-sheet-page',
  };
  const code = await runCli(argv, deps);
  return { code, out, err };
}

async function heldPort(): Promise<{ port: number; holder: Server }> {
  const holder = createServer();
  await new Promise<void>((done) => holder.listen({ host: '127.0.0.1', port: 0 }, done));
  return { port: (holder.address() as AddressInfo).port, holder };
}
const freePort = async (): Promise<number> => {
  const { port, holder } = await heldPort();
  await new Promise((done) => holder.close(done));
  return port;
};
const reaches = (host: string, port: number) =>
  new Promise<boolean>((done) => {
    const socket = createConnection({ host, port });
    socket.once('connect', () => (socket.destroy(), done(true)));
    socket.once('error', () => done(false));
  });

// =========================================================================================================================

describe('another Host (Acceptance 11, “any request with another Host”; T7)', () => {
  it('is answered 421 with the standing headers and no byte of the shell, for every route and an upgrade; the name in upper case passes', async () => {
    const { port } = await served();
    const hosts: Headers[] = [
      [['Host', `127.0.0.1:${port}`]],
      [['Host', `localhost:${port}`]],
      [['Host', `[::1]:${port}`]],
      [['Host', `rebound.example:${port}`]],
      [['Host', 'sheet.localhost']],
      [['Host', `sheet.localhost:${port + 1}`]],
      [['Host', `sheet.localhost.:${port}`]],
      [HOST(port), ['Host', `rebound.example:${port}`]],
      [],
    ];
    const asks: [string, string, Headers][] = [
      ['GET', '/', []],
      ['GET', `/s/${SESSION}`, []],
      ['GET', '/assets/page.js', []],
      ['POST', '/api/pair', [ORIGIN(port)]],
      ['POST', '/api/unpair', [ORIGIN(port), ['Authorization', `Bearer ${'A'.repeat(43)}`]]],
      ['GET', '/live', [ORIGIN(port), ['Upgrade', 'websocket'], ['Connection', 'Upgrade'], ['Sec-WebSocket-Version', '13'], ['Sec-WebSocket-Key', randomBytes(16).toString('base64')]]],
    ];
    for (const host of hosts) {
      for (const [method, target, extra] of asks) {
        const answer = await request(port, method, target, [...host, ...extra]);
        expect(answer.status, `${method} ${target} ${JSON.stringify(host)}`).toBe(421);
        expect(answer.body.includes(SHELL)).toBe(false);
        expect(answer.body.toString()).not.toMatch(/rebound|localhost|::1|127\.0/);
      }
    }
    const upper = await request(port, 'GET', '/', [['Host', `SHEET.LOCALHOST:${port}`]]);
    expect(upper.status).toBe(200);
  });
});

describe('the exchange is a write (§8.2’s rule 2)', () => {
  it('is 403 with any Origin but the page’s, and with none, and the code is still live; with the page’s it is 200', async () => {
    const { daemon, port } = await served();
    const live = await code(daemon);
    const body = JSON.stringify({ code: live });
    for (const origin of [`http://localhost:${port}`, `http://sheet.localhost:${port + 1}`, `https://sheet.localhost:${port}`, 'null', null]) {
      const answer = await request(port, 'POST', '/api/pair', [HOST(port), ...(origin === null ? [] : [['Origin', origin] as [string, string]]), JSON_BODY], body);
      expect(answer.status, String(origin)).toBe(403);
      expect(answer.body.toString()).toBe('This request did not come from the sheet page.');
    }
    const paired = await request(port, 'POST', '/api/pair', [HOST(port), ORIGIN(port), JSON_BODY], body);
    expect(paired.status).toBe(200);
    expect(jsonOf(paired)).toEqual({ id: expect.stringMatching(/^[0-9a-f]{8}$/), credential: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
    expect(paired.headers['cache-control']).toEqual(['no-store']);
  });
});

describe('the code (T8)', () => {
  const exchange = (port: number, typed: string) => request(port, 'POST', '/api/pair', [HOST(port), ORIGIN(port), JSON_BODY], JSON.stringify({ code: typed }));

  it('is made by `mawsd sheet pair` alone on its first line, and no log line and no file holds it or the credential', async () => {
    const { daemon, port } = await served();
    const ran = await cli(['sheet', 'pair']);
    expect(ran.code).toBe(0);
    const [printed, sentence] = ran.out.split('\n');
    expect(printed).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(sentence).toBe(`Type this code into the page at http://sheet.localhost:${port}/ within 5 minutes. It works once.`);
    const answer = await exchange(port, printed!);
    const { credential } = jsonOf(answer) as { credential: string };
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.isFile() ? [join(dir, entry.name)] : []));
    for (const file of files(scene.root)) {
      const text = readFileSync(file, 'latin1');
      for (const secret of [printed!, printed!.replace('-', ''), credential]) expect(text.includes(secret), file).toBe(false);
    }
    for (const secret of [printed!, printed!.replace('-', ''), credential]) expect(scene.logs.join('\n')).not.toContain(secret);
    expect(daemon.sheetPage.status()).toMatchObject({ browsers: 1, connections: 0 });
  });

  it('is not made while the port is taken: `mawsd sheet pair` exits 2 with the reason; with no mawsd it exits 3', async () => {
    const { port, holder } = await heldPort();
    try {
      const daemon = await scene.start(options({ MAWS_SHEET_PORT: String(port) }));
      await until(() => daemon.sheetPage.status().state === 'port-taken', 5_000, 'the port taken');
      const ran = await cli(['sheet', 'pair']);
      expect(ran).toMatchObject({ code: 2, out: '' });
      expect(ran.err).toBe(`this mawsd does not serve the sheet page now: port ${port} is in use\n`);
      expect(sheetPageLine(daemon.sheetPage.status())).toBe(`sheet page: not served (port ${port} is in use)`);
      await daemon.stop('test');
    } finally {
      await new Promise((done) => holder.close(done));
    }
    expect((await cli(['sheet', 'pair'])).code).toBe(3);
  });
});

describe('the credential (§8.2’s rule 1; T9)', () => {
  it('is required on unpair: no header, another scheme, an unknown one, two headers, a cookie and the query are 401 and revoke nothing', async () => {
    const { daemon, port } = await served();
    const { credential } = await pairBrowser(daemon, port);
    const tries: [string, Headers][] = [
      ['/api/unpair', []],
      ['/api/unpair', [['Authorization', `Basic ${credential}`]]],
      ['/api/unpair', [['Authorization', `Bearer ${randomBytes(32).toString('base64url')}`]]],
      ['/api/unpair', [['Authorization', `Bearer ${credential}`], ['Authorization', `Bearer ${randomBytes(32).toString('base64url')}`]]],
      ['/api/unpair', [['Cookie', `credential=${credential}`]]],
      [`/api/unpair?credential=${credential}`, []],
    ];
    for (const [target, extra] of tries) {
      const answer = await request(port, 'POST', target, [HOST(port), ORIGIN(port), ...extra]);
      expect(answer.status, JSON.stringify(extra)).toBe(401);
      expect(answer.body.toString()).toBe('This browser is not paired.');
    }
    expect((await daemon.sheetPage.browsers()).browsers).toHaveLength(1);
    const unpaired = await request(port, 'POST', '/api/unpair', [HOST(port), ORIGIN(port), ['Authorization', `Bearer ${credential}`]]);
    expect(unpaired.status).toBe(204);
    expect(await daemon.sheetPage.browsers()).toEqual({ browsers: [] });
  });
});

describe('a revocation’s two moments (T10)', () => {
  it('with the replace failing: 500, the credential refused at once and its connection closed 4403; a restart accepts it; once a retry saved it, a restart refuses it', async () => {
    const first = await served();
    const browser = await pairBrowser(first.daemon, first.port);
    const other = await pairBrowser(first.daemon, first.port);
    const tab = await pairedTab(first.port, browser);
    failWrites = true;
    const refused = await request(first.port, 'POST', '/api/unpair', [HOST(first.port), ORIGIN(first.port), ['Authorization', `Bearer ${browser.credential}`]]);
    expect(refused.status).toBe(500);
    expect(jsonOf(refused)).toEqual({ why: 'not-saved' });
    expect(await tab.closedWith()).toBe(4403);
    expect((await request(first.port, 'POST', '/api/unpair', [HOST(first.port), ORIGIN(first.port), ['Authorization', `Bearer ${browser.credential}`]])).status).toBe(401);
    const ran = await cli(['sheet', 'unpair', other.id]);
    expect(ran).toEqual({ code: 1, out: '', err: 'unpaired 1 browser for now: the change could not be saved (ENOSPC). It is paired again if mawsd restarts before a save succeeds.\n' });
    await first.daemon.stop('a restart');

    failWrites = false;
    const second = await served();
    await pairedTab(second.port, browser); // what the answer said: paired again after a restart
    failWrites = true;
    expect((await cli(['sheet', 'unpair', '--all'])).code).toBe(1);
    failWrites = false;
    await until(() => readFileSync(join(scene.paths.dir, 'sheet-page.json'), 'utf8').includes('"browsers":[]'), 5_000, 'the retry at a tick');
    await second.daemon.stop('a restart');

    const third = await served();
    const tabAfter = await Tab.open(third.port);
    tabAfter.send({ t: 'hello', v: 1, id: browser.id, nonce: nonce() });
    expect(await tabAfter.next(0)).toEqual({ closed: 4401 });
  });
});

describe('the server’s proof (T28) and the live connection (Acceptance 11, “a live connection from another Origin”)', () => {
  it('answers a known hello with the MAC the test computes, having sent nothing before it; then pairs on the credential', async () => {
    const { daemon, port } = await served();
    const browser = await pairBrowser(daemon, port);
    const tab = await Tab.open(port);
    await new Promise((done) => setTimeout(done, 100));
    expect(tab.frames).toEqual([]);
    const once = nonce();
    tab.send({ t: 'hello', v: 1, id: browser.id, nonce: once });
    expect(await tab.next(0)).toEqual({ t: 'proof', mac: macOf(browser.credential, browser.id, once, port) });
    tab.send({ t: 'credential', credential: browser.credential });
    expect(await tab.next(1)).toEqual({ t: 'paired' });
    expect(await tab.sheetNext(2)).toEqual({ t: 'unavailable', why: 'no-service' }); // this suite's sheets are none
    expect(daemon.sheetPage.status().connections).toBe(1);
  });

  it('closes an unknown id with 4401, a credential sent first with 1008, a late credential, and a wrong one with 4401', async () => {
    const { daemon, port } = await served();
    const a = await pairBrowser(daemon, port);
    const b = await pairBrowser(daemon, port);

    const unknown = await Tab.open(port);
    unknown.send({ t: 'hello', v: 1, id: '0badc0de', nonce: nonce() });
    expect(await unknown.next(0)).toEqual({ closed: 4401 });

    const first = await Tab.open(port);
    first.send({ t: 'credential', credential: a.credential });
    expect(await first.next(0)).toEqual({ closed: 1008 });

    const late = await Tab.open(port);
    late.send({ t: 'hello', v: 1, id: a.id, nonce: nonce() });
    expect(await late.next(0)).toMatchObject({ t: 'proof' });
    expect(await late.next(1, 2_000)).toEqual({ closed: 4401 }); // helloMs passed with no credential

    const wrong = await Tab.open(port);
    wrong.send({ t: 'hello', v: 1, id: a.id, nonce: nonce() });
    await wrong.next(0);
    wrong.send({ t: 'credential', credential: b.credential }); // another browser's
    expect(await wrong.next(1)).toEqual({ closed: 4401 });
    expect(daemon.sheetPage.status().connections).toBe(0);
  });

  it('ends an upgraded connection that never says hello at helloMs, and refuses a ninth unpaired one', async () => {
    const { port } = await served({}, { timing: { ...TIMING, helloMs: 1_500 } });
    const tabs = await Promise.all(Array.from({ length: 8 }, () => Tab.open(port)));
    const ninth = await Tab.open(port);
    expect(ninth.refused?.status).toBe(503);
    for (const tab of tabs) expect(await tab.closedWith(3_000)).toBe(4401);
  });
});

describe('the headers (§8.2’s rule 3; T12)', () => {
  it('are on what Node would have answered alone: a request line that is not HTTP, headers past 16 KiB, Expect, and a stalled request', async () => {
    const { port } = await served();
    const notHttp = await exchangeBytes(port, 'HELLO THERE\r\n\r\n');
    expect(notHttp.status).toBe(400);
    const huge = await request(port, 'GET', '/', [HOST(port), ['X-Big', 'x'.repeat(17 * 1024)]]);
    expect(huge.status).toBe(431);
    const expect100 = await request(port, 'POST', '/api/pair', [HOST(port), ORIGIN(port), ['Expect', '100-continue']], '{}');
    expect(expect100.status).toBe(417);
    const stalled = await exchangeBytes(port, `GET / HTTP/1.1\r\nHost: sheet.localhost:${port}\r\n`);
    expect(stalled.status).toBe(408);
  });

  it('carry a content policy that names no source but the page’s own, and the frame host’s for a frame', async () => {
    const { port } = await served();
    const answer = await request(port, 'GET', '/', [HOST(port)]);
    const policy = answer.headers['content-security-policy']![0]!;
    const directives = new Map(policy.split(';').map((part) => part.trim().split(/\s+/)).map(([name, ...sources]) => [name!, sources]));
    expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
    expect(directives.get('default-src')).toEqual(["'none'"]);
    for (const [name, sources] of directives) {
      for (const source of sources) {
        const allowed = ["'self'", "'none'", 'data:', 'blob:', `ws://sheet.localhost:${port}`, ...(name === 'style-src' ? ["'unsafe-inline'"] : []), ...(name === 'frame-src' ? [`http://sealed-frame.localhost:${port}`] : [])]; // B7: the page frames the frame host alone
        expect(allowed, `${name} ${source}`).toContain(source);
      }
    }
  });
});

describe('the deadlines and the count of connections (T1)', () => {
  it('end 128 stalled connections within the header deadline; a request after them is answered; a 129th while they are open is ended at once', async () => {
    const { port } = await served();
    const sockets: Socket[] = [];
    const ended = Array.from({ length: 128 }, () => {
      const socket = createConnection({ host: '127.0.0.1', port });
      sockets.push(socket);
      return new Promise<number>((done) => {
        const began = Date.now();
        socket.on('data', () => {});
        socket.on('error', () => {});
        socket.on('close', () => done(Date.now() - began));
        socket.on('connect', () => socket.write('GET / HT'));
      });
    });
    await Promise.all(sockets.map((socket) => new Promise((done) => (socket.connecting ? socket.once('connect', done) : done(null)))));
    await new Promise((done) => setTimeout(done, 50)); // each accepted by the server
    const extra = await exchangeBytes(port, `GET / HTTP/1.1\r\nHost: sheet.localhost:${port}\r\n\r\n`);
    expect(extra.status).toBe(0); // destroyed, nothing answered
    expect(extra.closedAfterMs).toBeLessThan(300);
    const times = await Promise.all(ended);
    expect(Math.max(...times)).toBeLessThan(400 + 50 + 600); // the deadline, a check's tick, a loaded runner
    expect((await request(port, 'GET', '/', [HOST(port)])).status).toBe(200);
  });
});

describe('never in the way (T2, T5, T6)', () => {
  it('opens no socket under the test launchers’ environment, from a runner that opted in', async () => {
    const port = await freePort();
    const env = launchEnvironment({ PATH: '/usr/bin:/bin', MAWS_SHEET_PAGE: '1', MAWS_SHEET_PORT: String(port) }, scene.root);
    const daemon = await scene.start({ ...options(), env });
    await decided(daemon);
    expect(daemon.sheetPage.status()).toMatchObject({ state: 'off', detail: 'turned off by MAWS_SHEET_PAGE=0' });
    expect(await reaches('127.0.0.1', port)).toBe(false);
  });

  it('reads and changes the browsers’ file with the page off or without a bundle: `sheet browsers` lists, `sheet unpair` revokes', async () => {
    const first = await served();
    const a = await pairBrowser(first.daemon, first.port);
    const b = await pairBrowser(first.daemon, first.port);
    await first.daemon.stop('a restart');

    const bare = await scene.start(options({}, { bundleDir: join(scene.root, 'no-such-bundle') }));
    await decided(bare);
    expect(JSON.parse((await cli(['sheet', 'browsers', '--json'])).out)).toMatchObject({ served: false, browsers: [{ id: a.id }, { id: b.id }] });
    expect((await cli(['sheet', 'pair'])).code).toBe(2);
    await bare.stop('a restart');

    const off = await scene.start(options({ MAWS_SHEET_PAGE: '' }));
    await decided(off);
    const listed = await cli(['sheet', 'browsers']);
    expect(listed).toMatchObject({ code: 0, err: 'this mawsd does not serve the sheet page now\n' });
    expect(listed.out.split('\n').filter(Boolean)).toHaveLength(2);
    expect(await cli(['sheet', 'unpair', a.id])).toEqual({ code: 0, out: 'unpaired 1 browser\n', err: '' });
    expect(readFileSync(join(scene.paths.dir, 'sheet-page.json'), 'utf8')).not.toContain(a.id);
    expect(await reaches('127.0.0.1', first.port)).toBe(false); // still no socket
  });

  it('loads its chunk at the first request, not at the start; a chunk that cannot load answers 503 and the daemon serves the rest', async () => {
    let fail = true;
    const load = vi.fn(async () => {
      if (fail) throw new Error('the chunk is gone');
      return import('./sheet-page/handler');
    });
    const { daemon, port } = await served({}, { load });
    expect(load).not.toHaveBeenCalled();
    expect(daemon.sheetPage.status()).toMatchObject({ browsers: null, connections: null });
    const unavailable = await request(port, 'GET', '/', [HOST(port)]);
    expect(unavailable.status).toBe(503);
    const app = await scene.app('machine');
    expect(await app.request('daemon.status')).toMatchObject({ ok: true, value: { sheetPage: { state: 'listening', browsers: null } } });
    fail = false;
    expect((await request(port, 'GET', '/', [HOST(port)])).status).toBe(200);
    expect(load).toHaveBeenCalledTimes(2);
    expect(sheetPageLine(daemon.sheetPage.status())).toBe(`sheet page: http://sheet.localhost:${port} (0 browsers paired, 0 open)`);
  });

  it('stops first in the exit order: the listeners closed and the live connections told 1001', async () => {
    const { daemon, port } = await served();
    const tab = await pairedTab(port, await pairBrowser(daemon, port));
    await daemon.stop('test');
    expect(await tab.closedWith()).toBe(1001);
    expect(await reaches('127.0.0.1', port)).toBe(false);
    expect(daemon.sheetPage.status().state).toBe('stopped');
  });
});

describe('the three commands (T11)', () => {
  it('answer through machine.sock, and status carries the page', async () => {
    const { port } = await served();
    const app = await scene.app('machine');
    expect(await app.request('daemon.sheetPair')).toMatchObject({ ok: true, value: { ok: true, url: `http://sheet.localhost:${port}` } });
    expect(await app.request('daemon.sheetBrowsers')).toMatchObject({ ok: true, value: { served: true, browsers: [] } });
    expect(await app.request('daemon.sheetUnpair', { id: null })).toMatchObject({ ok: true, value: { removed: 0, saved: true } });
    expect(await app.request('daemon.status')).toMatchObject({ ok: true, value: { sheetPage: { state: 'listening', url: `http://sheet.localhost:${port}`, browsers: 0, connections: 0, registered: false } } });
  });

  it('give a remote caller of daemon.status a listening page without its address', async () => {
    const { daemon } = await served();
    const remote = remoteDaemonStatus(await daemon.status());
    expect(remote.sheetPage).toMatchObject({ state: 'listening' });
    expect(remote.sheetPage).not.toHaveProperty('url');
  });
});
