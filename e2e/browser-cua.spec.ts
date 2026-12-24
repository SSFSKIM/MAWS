// E13 M2's e2e case (cua repository, docs/doperpowers/specs/2026-10-08-maws-in-app-browser-design.md, M2): MAWS's
// primitive server on the real Electron, driven over an app session's socket by the in-repo fake host
// (test/support/cua-fake-host.ts) as cua's host drives it, against a local server on loopback. It is the in-repo proof
// that the in-app browser can be driven from outside: a tab created unselected in the session's panel, a page navigated
// and read, a click dispatched through the lease, a cross-origin frame's child session, the filter, isolation between
// sessions, one automation owner per tab between two hosts, the agent state undone on detach, the emulated
// Target.closeTarget, and a lease let go when its host disconnects.
// M3's case: takeover through a lease (acceptance 8 through the seam's `sendInput` and `control`): the person's click takes
// the page, an acting command in the same second is refused within 2 s while a reading one passes, and 3 s after the
// person's last input the same command goes through. The cursor, the activity rows and which navigations are the person's
// are the unit tests' (src/main/browser/cua/retained.test.ts, presence.test.ts).
// The Browser panel follows the agent (P1 A-54; U12a, the UX wave's U12, A9: "Yes, unless I use mine"). In a window that
// shows a seeded session, a lease's reading commands open nothing and its first acting command opens the session's Browser
// tool on the agent's tab, the person's being idle and on show nowhere; with the Browser open on the person's tab, a later
// lease's first acting command moves nothing and its tab waits in the strip with its badge.
// Runs under `pnpm e2e:browser-cua` (a harness build, MAWS_HARNESS=1 for playwright.config.ts's list); the launch passes
// MAWS_HARNESS=0 (the product app), quiet as every e2e window is, over a profile under /tmp (a Unix socket path is short).
// Every socket checks its peer (cua docs/doperpowers/specs/2026-10-09-maws-socket-peer-auth-design.md), so each case whose
// fake host runs in this test process makes the process a trusted root after every launch (the seam's `trustRoot`); the
// peers refused are peer.test.ts's and admission.test.ts's. The daemon shape's scenes and the agent's browser with no app
// follow, each with its own comment.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { AppSessionId } from '@shared/graph/ids';
import { connectFakeHost, type FakeHost } from '../test/support/cua-fake-host';
import type { ConnectorControl } from '../test/support/cua-engine';
import { invoke, value } from './support/c7-replay';
import { browserIn, chipOf, chipsIn, tabsOf } from './support/browser-scene';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { startProfileDaemon } from './support/profile-daemon'; // P5 O5 M5
import { cuaSocketDir } from '@shared/daemon/files'; // P5 O5 M5
import { daemonCuaSocketPath } from '@shared/browser/cua-socket'; // P5 O5 M5
import { latencyBudgets } from './support/latency';
import { answered, BEFORE_M7, ENGINE_HOST_BROWSER_WORK, PAGE_MARKER, SCREENCAST, startHeadlessScene, startPages as startHeadlessPages, type HeadlessScene } from './support/headless-browser';
import { closeScene, launchScene, scratchProject, seedTranscripts, show } from './support/maws-tools';
import { launchDefaults } from '../src/shared/composer/launch-defaults';
import { FIXTURE_ENGINE_VERSION } from '../test/support/engine-pin';

test.describe.configure({ timeout: 120_000 });

const A = 'cua-e2e-A';
const B = 'cua-e2e-B';
const MARKER = 'cua-e2e-marker-7f3';

// The page and a cross-origin frame (127.0.0.1 embeds localhost): the frame posts to its parent once its script runs.
function startPages(): Promise<{ origin: string; url(path: string): string; close(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const port = (server.address() as AddressInfo).port;
    const html = (body: string) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><meta charset="utf-8">${body}`);
    };
    if (req.url === '/') return html(`<title>cua e2e</title><p id="marker">${MARKER}</p><button id="go" style="position:absolute;left:40px;top:60px;width:120px;height:40px" onclick="document.querySelector('#state').textContent='clicked'">Go</button><p id="state">idle</p>`);
    if (req.url === '/frames.html') return html(`<title>frames</title><p id="frame">waiting</p><script>addEventListener('message', (e) => { document.querySelector('#frame').textContent = String(e.data); });</script><iframe src="http://localhost:${port}/child.html"></iframe>`);
    if (req.url === '/child.html') return html(`<script>parent.postMessage('child-ran:' + location.host, '*');</script>`);
    res.writeHead(404).end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve({ origin, url: (path) => `${origin}${path}`, close: () => new Promise((done) => server.close(() => done())) });
    });
  });
}

// The e2e seam's members this case reads (globalThis.__maws_browser under MAWS_E2E=1): cua's server and the agent's
// presence (the person's stand-in and control).
interface Seam {
  __maws_browser: {
    cua: {
      socketPathFor(appSessionId: string): string | null;
      inspect(): { peerModule: string; sessions: Record<string, { connections: number; held: number; leased: string[]; refused: number }> };
      trustRoot(pid: number): boolean;
    };
    agent: {
      control(tabId: string): { control: string } | null;
      lastInputs(tabId: string): { kind: string; source: string }[];
      sendInput(tabId: string, event: Record<string, unknown>): boolean;
    };
  };
}
const seam = (maws: MawsLaunch) => ({
  socketPathFor: (appSessionId: string) => maws.app.evaluate((_electron, id) => (globalThis as unknown as Seam).__maws_browser.cua.socketPathFor(id), appSessionId),
  inspect: () => maws.app.evaluate(() => (globalThis as unknown as Seam).__maws_browser.cua.inspect().sessions),
  // this test process (where the fake hosts run) made a root every session's socket lets in, after each launch
  trustThisProcess: async () => expect(await maws.app.evaluate((_electron, pid) => (globalThis as unknown as Seam).__maws_browser.cua.trustRoot(pid), process.pid)).toBe(true),
  // a tab the person opens in the session's Browser tool (`browser.tabs.open` from the window, as the address field does)
  open: (appSessionId: string, url: string) =>
    maws.page.evaluate(([id, address]) => (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<{ ok: boolean }> } }).maws.invoke('browser.tabs.open', { appSessionId: id, url: address, select: true }), [appSessionId, url] as const),
  control: (tabId: string) => maws.app.evaluate((_electron, tab) => (globalThis as unknown as Seam).__maws_browser.agent.control(tab)?.control ?? null, tabId),
  inputs: (tabId: string) => maws.app.evaluate((_electron, tab) => (globalThis as unknown as Seam).__maws_browser.agent.lastInputs(tab).map((i) => `${i.kind}/${i.source}`), tabId),
  sendInput: (tabId: string, event: Record<string, unknown>) => maws.app.evaluate((_electron, [tab, input]) => (globalThis as unknown as Seam).__maws_browser.agent.sendInput(tab as string, input as Record<string, unknown>), [tabId, event] as const),
});

// The CDP helpers a host uses, through the fake host's primitives.
const cdp = (host: FakeHost, tabId: number) => <T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  host.request<T>('debugger.sendCommand', { debuggee: { tabId }, method, params, timeoutMs: 10_000, ...extra });
const evaluate = async (send: ReturnType<typeof cdp>, expression: string) => (await send<{ result: { value: unknown } }>('Runtime.evaluate', { expression, returnByValue: true })).result.value;
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, ms = 10_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read().catch(() => undefined as T);
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

test('a fake cua host drives a session\'s tabs through its socket: create, navigate, read, click, frames, filter, isolation, ownership, reset, close, disconnect', async () => {
  const userData = mkdtempSync('/tmp/mcua-e2e-');
  const pages = await startPages();
  const maws = await launchMaws({ userData, env: { MAWS_HARNESS: '0' } });
  const hosts: FakeHost[] = [];
  try {
    const app = seam(maws);
    await app.trustThisProcess();
    const path = await app.socketPathFor(A);
    expect(path).toBe(`${userData}/browser/cua/${A}.sock`);
    const host = await connectFakeHost(path!);
    hosts.push(host);
    expect(host.hello).toMatchObject({ extensionId: 'maws', extensionInstanceId: `maws:${A}`, protocolVersion: 1, profileName: 'MAWS' });

    // a tab created unselected (the session's first tab is its selection: nothing else to show), navigated and read
    expect(await app.open(A, pages.url('/'))).toMatchObject({ ok: true });
    const created = await host.request<{ id: number; active: boolean }>('tabs.create', { url: 'about:blank', group: { key: 's', title: 'cua' } });
    expect(created.active).toBe(false);
    expect(await host.request('debugger.attach', { tabId: created.id })).toEqual({ alreadyHeld: false });
    const send = cdp(host, created.id);
    await send('Page.enable');
    await send('Emulation.setFocusEmulationEnabled', { enabled: true }); // as the vendor's attach does: a hidden page takes input
    await send('Page.navigate', { url: pages.url('/') });
    expect(await until(() => evaluate(send, `document.querySelector('#marker')?.textContent`), (v) => v === MARKER)).toBe(MARKER);
    await host.waitFor('tabs.updated', (p) => p.tabId === created.id && String(p.url).startsWith(pages.origin));

    // a click dispatched through the lease, at the button's centre (the parked view is 1280 x 800)
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: 100, y: 80, button: 'left', clickCount: 1 });
    expect(await until(() => evaluate(send, `document.querySelector('#state').textContent`), (v) => v === 'clicked')).toBe('clicked');
    expect((await app.inspect())[A]).toMatchObject({ connections: 1, held: 0 });

    // the filter
    await expect(send('Browser.getVersion')).rejects.toThrow('Method not allowed: Browser.getVersion');
    await expect(send('Target.createTarget', { url: 'about:blank' })).rejects.toThrow('Method not allowed: Target.createTarget');

    // a cross-origin frame runs, and its child session is reachable
    const listed = await host.request<{ id: number; url: string }[]>('tabs.query');
    const personId = listed.find((t) => t.id !== created.id)!.id;
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await send('Page.navigate', { url: pages.url('/frames.html') });
    expect(await until(() => evaluate(send, `document.querySelector('#frame').textContent`), (v) => typeof v === 'string' && v.startsWith('child-ran:'))).toMatch(/^child-ran:localhost:/);
    const child = await host.waitFor('debugger.event', (p) => p.method === 'Target.attachedToTarget' && (p.params as { targetInfo: { type: string } }).targetInfo.type === 'iframe');
    const childSession = (child.params.params as { sessionId: string }).sessionId;
    expect(await send('Runtime.evaluate', { expression: 'location.host', returnByValue: true }, { sessionId: childSession })).toMatchObject({ result: { value: expect.stringMatching(/^localhost:/) } });

    // another session's socket sees none of A's tabs
    const other = await connectFakeHost((await app.socketPathFor(B))!);
    hosts.push(other);
    expect(await other.request('tabs.query')).toEqual([]);
    await expect(other.request('debugger.attach', { tabId: created.id })).rejects.toThrow(`No tab with id: ${created.id}`);

    // a second host on A's socket cannot take the first's tab
    const second = await connectFakeHost(path!);
    hosts.push(second);
    const secondsView = (await second.request<{ id: number; url: string }[]>('tabs.query')).find((t) => t.url.endsWith('/frames.html'))!;
    await expect(second.request('debugger.attach', { tabId: secondsView.id })).rejects.toThrow('Tab is held by another agent session');

    // detach undoes the agent's state (answered once the page reads its parked size again), and the attachment ends with the last lease
    await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
    expect(await evaluate(send, 'innerWidth')).toBe(800);
    await host.request('debugger.detach', { tabId: created.id });
    expect((await app.inspect())[A]).toMatchObject({ leased: [] });
    await host.request('debugger.attach', { tabId: created.id });
    expect(await evaluate(send, 'innerWidth')).toBe(1280); // the parked size, the override gone

    // Target.closeTarget closes the tab through the store; the host hears tabs.removed
    const targets = await host.request<{ targetId: string; tabId: number; type: string }[]>('debugger.getTargets');
    const page = targets.find((t) => t.tabId === created.id && t.type === 'page')!;
    expect(await send('Target.closeTarget', { targetId: page.targetId })).toEqual({ success: true });
    await host.waitFor('tabs.removed', (p) => p.tabId === created.id);
    expect((await host.request<{ id: number }[]>('tabs.query')).map((t) => t.id)).toEqual([personId]);

    // a host that disconnects with a lease: the lease is let go, the tab stays the person's
    const third = await connectFakeHost(path!);
    const blank = await third.request<{ id: number }>('tabs.create', { url: 'about:blank' });
    await third.request('debugger.attach', { tabId: blank.id });
    expect((await app.inspect())[A]!.leased).toHaveLength(1);
    await third.close();
    await expect.poll(async () => (await app.inspect())[A]).toMatchObject({ leased: [], held: 0 });
    expect(await host.request<unknown[]>('tabs.query')).toHaveLength(2);
  } finally {
    for (const host of hosts) await host.close();
    await maws.cleanup();
    await pages.close();
    rmSync(userData, { recursive: true, force: true });
  }
});

test('takeover through a lease: the person\'s click takes the page, an acting command is refused within 2 s and a reading one passes, and 3 s later the same command goes through', async () => {
  const userData = mkdtempSync('/tmp/mcua-e2e-');
  const pages = await startPages();
  const maws = await launchMaws({ userData, env: { MAWS_HARNESS: '0' } });
  let host: FakeHost | null = null;
  try {
    const app = seam(maws);
    await app.trustThisProcess();
    host = await connectFakeHost((await app.socketPathFor(A))!);
    const created = await host.request<{ id: number }>('tabs.create', { url: 'about:blank', group: { key: 's', title: 'cua' } });
    await host.request('debugger.attach', { tabId: created.id });
    const tab = (await app.inspect())[A]!.leased[0]!;
    const send = cdp(host, created.id);
    await send('Page.enable');
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Page.navigate', { url: pages.url('/') });
    expect(await until(() => evaluate(send, `document.querySelector('#marker')?.textContent`), (v) => v === MARKER)).toBe(MARKER);

    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 100, y: 80 });
    expect(await app.control(tab)).toBe('agent');

    // the person clicks the page: theirs at once
    const clickedAt = Date.now();
    expect(await app.sendInput(tab, { type: 'mouseDown', x: 100, y: 80, button: 'left', clickCount: 1 })).toBe(true);
    expect(await app.sendInput(tab, { type: 'mouseUp', x: 100, y: 80, button: 'left', clickCount: 1 })).toBe(true);
    await expect.poll(async () => (await app.inputs(tab)).slice(-2)).toEqual(['mouse/human', 'mouse/human']);
    await expect.poll(() => app.control(tab)).toBe('human');

    // an acting command in the same second: refused within 2 s; a reading one passes and leaves the person the page
    const click = { expression: `document.querySelector('#state').textContent = 'agent'; 1`, returnByValue: true };
    const refusedAt = Date.now();
    await expect(send('Runtime.evaluate', click, { timeoutMs: 3_000 })).rejects.toThrow('A person is using this tab; wait and retry');
    expect(Date.now() - refusedAt).toBeLessThan(2_000);
    expect(await send('Page.captureScreenshot', { format: 'jpeg' })).toHaveProperty('data');
    expect(await app.control(tab)).toBe('human');

    // cua #103: after 3 s the takeover grace ends, but human ownership stays until the same command resumes
    await maws.page.waitForTimeout(3_100); // exercise expiry without an acting command
    expect(await app.control(tab)).toBe('human');
    expect(Date.now() - clickedAt).toBeGreaterThanOrEqual(2_900);
    expect(await evaluate(send, `document.querySelector('#state').textContent`)).toBe('clicked'); // the person's click; the refused command never ran
    expect(await send('Runtime.evaluate', click, { timeoutMs: 3_000 })).toMatchObject({ result: { value: 1 } });
    expect(await evaluate(send, `document.querySelector('#state').textContent`)).toBe('agent');
    expect(await app.control(tab)).toBe('agent');
  } finally {
    await host?.close();
    await maws.cleanup();
    await pages.close();
    rmSync(userData, { recursive: true, force: true });
  }
});

test('the Browser panel follows the agent (A9): with the Browser closed, a lease\'s first acting command opens the shown session\'s Browser tool on the agent\'s tab; with the Browser open on the person\'s tab, a second lease\'s first acting command moves nothing, the agent\'s tab one click away with its badge', async () => {
  const tmp = process.env.TMPDIR;
  process.env.TMPDIR = '/tmp'; // the scratch profile under /tmp: a Unix socket path is short
  const scratch = scratchProject({ titles: ['E13: the panel follows the agent'], label: 'cua-panel' });
  if (tmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = tmp;
  const pages = await startPages();
  let host: FakeHost | undefined;
  const listed = async (page: Page, id: AppSessionId) => value(await invoke(page, 'browser.agent.activities.list', { appSessionId: id })).activities;
  try {
    const s = await launchScene(scratch);
    try {
      const [id] = s.ids as [AppSessionId];
      await show(s, id);
      const app = seam(s.maws);
      await app.trustThisProcess();
      const panelBrowser = browserIn(s, 'panel');
      await expect(panelBrowser).toHaveCount(0);
      const selected = async () => (await tabsOf(s, id)).selected;

      // the person's tab, the session's selection (opened from the window, as the address field does)
      expect(await app.open(id, pages.url('/'))).toMatchObject({ ok: true });
      const person = await selected();
      expect(person).not.toBeNull();

      host = await connectFakeHost((await app.socketPathFor(id))!);
      const created = await host.request<{ id: number }>('tabs.create', { url: 'about:blank' });
      await host.request('debugger.attach', { tabId: created.id });
      const agent = (await app.inspect())[id]!.leased[0]!;
      const send = cdp(host, created.id);
      await send('Page.enable'); // reading: the panel stays as it is
      await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await s.page.waitForTimeout(300);
      await expect(panelBrowser).toHaveCount(0);
      expect(await selected()).toBe(person);

      // U12a (A9; P1 A-54 reversed, "Yes, unless I use mine"): the lease's first acting command opens the Browser by itself,
      // and it opens on the agent's tab: the person's tab was idle and on show in no panel
      await send('Page.navigate', { url: pages.url('/') });
      await expect(panelBrowser).toBeVisible();
      await expect.poll(selected).toBe(agent);
      expect((await tabsOf(s, id)).tabs).toHaveLength(2);
      await expect(chipOf(panelBrowser, person!)).toBeVisible();
      await host.request('debugger.detach', { tabId: created.id });

      // a later turn of the scene: the Browser open on the person's tab, a second agent tab, badged by its group; that
      // lease's first acting command moves nothing (a Browser already open is never moved), and the agent's tab is one
      // click away in the strip
      await chipOf(panelBrowser, person!).getByRole('tab').click();
      await expect.poll(selected).toBe(person);
      const second = await host.request<{ id: number }>('tabs.create', { url: 'about:blank', group: { key: 'u12a', title: 'U12a agent' } });
      await host.request('debugger.attach', { tabId: second.id });
      let agentTwo = '';
      await expect.poll(async () => (agentTwo = (await app.inspect())[id]!.leased.find((tab) => tab !== agent) ?? '')).not.toBe('');
      const sendTwo = cdp(host, second.id);
      await sendTwo('Page.enable');
      await sendTwo('Page.navigate', { url: pages.url('/') });
      await expect.poll(async () => (await listed(s.page, id)).map((a) => a.activity.kind)).toEqual(['tabOpened', 'navigated', 'tabOpened', 'navigated']);
      await s.page.waitForTimeout(300); // past the window's ask, had it made one
      expect(await selected()).toBe(person);
      expect((await tabsOf(s, id)).tabs).toHaveLength(3);
      await expect(chipsIn(panelBrowser)).toHaveCount(3);
      await expect(chipOf(panelBrowser, agentTwo).locator('[data-agent-badge]')).toBeVisible();
      await host.close();
      host = undefined;
    } finally {
      await closeScene(s);
    }
  } finally {
    await host?.close();
    await pages.close();
    rmSync(scratch.root, { recursive: true, force: true });
  }
});

// P5 O5 M5 start (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, M5, Interfaces §H; acceptance 3): on the daemon
// shape a launch is told `mawsd`'s own socket for its session, which listens only while a tab engine (the app) is
// attached, checks the engine's peer itself and relays the connection to the app's socket for the session, where the
// app admits `mawsd` by its exact instance. The engine is a stub (test/support/cua-engine-stub.mjs), its connector
// in retry mode (MAWS_CUA_CONNECTOR_RETRY=1), which retries an unreachable or lost socket as cua's host does. Nothing is trusted: only
// each session's engine is a root.
type RetryingReport = { pid: number; hello: Record<string, unknown> | null; closed: boolean; socket: string; refused: number; hellos: number; closes: number; connected: boolean; leases?: number };
const retryingOf = (path: string): RetryingReport | null => (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as RetryingReport) : null);
const ENGINE_STUB = join(REPO_ROOT, 'test/support/cua-engine-stub.mjs');
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

// A scratch root with a repository, a profile directory and the stub engine's wrapper, its connector retrying and leasing a tab
function liveRoot() {
  const root = realpathSync(mkdtempSync('/tmp/mcua-d-'));
  const repo = join(root, 'repo');
  const userData = join(root, 'user-data');
  mkdirSync(repo);
  mkdirSync(userData);
  const bin = join(root, 'cua-engine');
  writeFileSync(bin, `#!/bin/sh\nMAWS_CUA_STUB_VERSION=${quoted(FIXTURE_ENGINE_VERSION)} MAWS_CUA_CONNECTOR_RETRY=1 MAWS_CUA_CONNECTOR_LEASE=1 exec ${quoted(process.execPath)} ${quoted(ENGINE_STUB)} "$@"\n`, { mode: 0o755 });
  return { root, repo, userData, bin };
}
// a seeded transcript's session, once the index lists it
type Listed = { sessions: { appId: string; engineSessionId: string | null }[] };
async function sessionOf(list: () => Promise<Listed>, engineSessionId: string): Promise<AppSessionId> {
  let id = '';
  await expect.poll(async () => (id = (await list()).sessions.find((s) => s.engineSessionId === engineSessionId)?.appId ?? ''), { timeout: 30_000, message: 'the seeded session listed' }).not.toBe('');
  return id as AppSessionId;
}
const launchSpec = (id: AppSessionId, repo: string, cuaSocket: string) => ({ ...launchDefaults(id, repo), gateway: 'direct' as const, extraSettings: { env: { CUA_BROWSER_BACKENDS: cuaSocket } } });
const daemonSocketOf = (userData: string, id: AppSessionId) => daemonCuaSocketPath(cuaSocketDir(userData), id)!;
const mawsdLogOf = (userData: string) => (existsSync(join(userData, 'mawsd', 'mawsd.log')) ? readFileSync(join(userData, 'mawsd', 'mawsd.log'), 'utf8') : '');

// P5 O17 M8 (fix 1): O17's §I reading with no app. Before O17 M7 no engine host lists host.browserWork, so the session
// reads the old-host reason and nothing listens for it (the route `none`); from M7 it reads the screencast and the broker
// serves cua cold at once. Either way the app's attachment serves it, its quit mid-lease cuts it cleanly, and its
// relaunch serves it again on the same socket: the counts below are read against what the connector had before each.
test('a session launched with no app reads O17’s no-app capability until the app attaches, then is served; the app\'s quit mid-lease cuts it cleanly, and its relaunch serves it again on the same socket', async () => {
  test.setTimeout(240_000);
  const live = liveRoot();
  // the daemon reads its own scratch engine store (<profile>/claude-config): the transcript is seeded there before it starts
  let seeded = '';
  const daemon = await startProfileDaemon({ userData: live.userData, env: { MAWS_E2E_ENGINE_BIN: live.bin }, prepare: ({ claudeConfigDir }) => void ([seeded] = seedTranscripts(claudeConfigDir, live.repo, ['the cua engine stub, before any app'])) });
  const launches: MawsLaunch[] = [];
  const noApp = ENGINE_HOST_BROWSER_WORK ? SCREENCAST : { available: false, reason: expect.stringMatching(/^the engine host on .+ predates browser work holds; it is replaced when idle$/) };
  try {
    const id = await sessionOf(() => daemon.request<Listed>('session.list', {}), seeded);
    const path = daemonSocketOf(live.userData, id);
    const capability = async () => (await daemon.request<{ browser: { available: boolean; reason?: string } }>('session.capabilities', { appSessionId: id })).browser;
    expect(await capability(), 'O17’s reading with no app').toMatchObject(noApp);
    expect(await daemon.request('session.launch', { spec: launchSpec(id, live.repo, path) })).toMatchObject({ status: 'launching' });
    const report = join(live.repo, 'cua-connector.json');
    if (ENGINE_HOST_BROWSER_WORK) {
      await expect.poll(() => retryingOf(report)?.hellos ?? 0, { timeout: 20_000, message: 'the broker serves cua cold with no app' }).toBeGreaterThan(0);
      expect(existsSync(path), 'the session’s cold listener').toBe(true);
    } else {
      await expect.poll(() => retryingOf(report)?.refused ?? 0, { timeout: 20_000, message: 'cua\'s host finds nothing listening while no app is attached' }).toBeGreaterThan(1);
      expect(retryingOf(report)).toMatchObject({ hellos: 0, connected: false });
      expect(existsSync(path), 'nothing listens').toBe(false);
    }

    const beforeApp = retryingOf(report)!;
    const first = await launchMaws({ userData: live.userData, keepConfigHome: true, env: { MAWS_HARNESS: '0', MAWS_E2E_QUIET: '1', MAWS_E2E_ENGINE_BIN: live.bin } });
    launches.push(first);
    await expect.poll(async () => (await seam(first).inspect())[id]?.connections ?? 0, { timeout: 20_000, message: 'served once the app attaches' }).toBe(1);
    expect(retryingOf(report)!.hellos!, 'a hello from the app’s side').toBeGreaterThan(beforeApp.hellos!);
    expect(value(await invoke(first.page, 'session.capabilities', { appSessionId: id }))).toMatchObject({ browser: { available: true, viewed: 'local' } });
    // mid-lease: cua's host holds a tab of the session's browser with its debugger attached
    await expect.poll(async () => (await seam(first).inspect())[id]?.leased.length ?? 0, { timeout: 20_000, message: 'the lease taken through the relay' }).toBe(1);
    expect((await seam(first).inspect())[id]).toMatchObject({ connections: 1, refused: 0, leased: [expect.any(String)] });
    const served = retryingOf(report)!;

    // the app quits mid-lease: its quit completes, and cua's host loses the connection within the poll (no hang)
    const exited = new Promise<void>((done) => first.app.process().once('exit', () => done()));
    await first.app.evaluate(({ app: electron }) => electron.quit());
    await exited;
    await expect.poll(() => retryingOf(report)?.closes ?? 0, { timeout: 10_000, message: 'the relayed connection ends with the app, the lease with it' }).toBeGreaterThan(served.closes!);
    if (ENGINE_HOST_BROWSER_WORK) {
      await expect.poll(capability, { timeout: 10_000, message: 'the screencast again with no app' }).toEqual(SCREENCAST);
      await expect.poll(() => existsSync(path), { timeout: 5_000, message: 'the session listens cold again' }).toBe(true);
    } else {
      expect(retryingOf(report)).toMatchObject({ connected: false });
      await expect.poll(() => existsSync(path), { timeout: 5_000, message: 'the socket stops listening' }).toBe(false);
      expect(await capability()).toMatchObject(noApp);
    }

    const away = retryingOf(report)!;
    const second = await launchMaws({ userData: live.userData, keepConfigHome: true, env: { MAWS_HARNESS: '0', MAWS_E2E_QUIET: '1', MAWS_E2E_ENGINE_BIN: live.bin } });
    launches.push(second);
    await expect.poll(async () => (await seam(second).inspect())[id]?.connections ?? 0, { timeout: 20_000, message: 'served again after the relaunch, on the path the engine was told at its launch' }).toBe(1);
    expect(retryingOf(report)).toMatchObject({ connected: true, hello: { extensionInstanceId: `maws:${id}` } });
    expect(retryingOf(report)!.hellos!).toBeGreaterThan(away.hellos!);
    await expect.poll(async () => (await seam(second).inspect())[id]?.leased.length ?? 0, { timeout: 20_000, message: 'a lease again, in the relaunched app' }).toBe(1);
    expect((await seam(second).inspect())[id]).toMatchObject({ connections: 1, leased: [expect.any(String)] });
    expect(mawsdLogOf(live.userData)).not.toContain(`cua socket of ${id}: refused`);
  } finally {
    for (const launch of launches.reverse()) await launch.cleanup().catch((error: unknown) => console.error(error));
    await daemon.stop().catch((error: unknown) => console.error(error));
    rmSync(live.root, { recursive: true, force: true });
  }
});

// P5 O17 M9b fix wave (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, M9): the app as the tab engine on the daemon
// shape, end to end. With the app attached `mawsd` reads the session `relay` and selects the app; its own feed (the
// viewers' DaemonServices.browser, through `daemon.e2eBrowserView` from a bare machine.sock client) asks the app for the
// session's inventory and opens its agent tab. The way there is production's: `browserEngine.request` posted to the app's
// machine.sock link, relayed by main's supervisor to the app's engine alone (hosts/window-events.ts), answered through
// `hosts.dispatch('machine', 'browserEngine.*')`, its frames read by mawsd's feed.
test('on the daemon shape mawsd’s own feed views the app’s agent tab: the inventory asked of the app in relay, its tab opened, a frame through the machine link', async () => {
  test.setTimeout(180_000);
  const live = liveRoot();
  let seeded = '';
  const daemon = await startProfileDaemon({ userData: live.userData, env: { MAWS_E2E_ENGINE_BIN: live.bin }, prepare: ({ claudeConfigDir }) => void ([seeded] = seedTranscripts(claudeConfigDir, live.repo, ['the cua engine stub, viewed by mawsd'])) });
  let maws: MawsLaunch | null = null;
  try {
    const id = await sessionOf(() => daemon.request<Listed>('session.list', {}), seeded);
    maws = await launchMaws({ userData: live.userData, keepConfigHome: true, env: { MAWS_HARNESS: '0', MAWS_E2E_QUIET: '1', MAWS_E2E_ENGINE_BIN: live.bin } });
    const app = seam(maws);
    expect(await daemon.request('session.launch', { spec: launchSpec(id, live.repo, daemonSocketOf(live.userData, id)) })).toMatchObject({ status: 'launching' });
    await expect.poll(async () => (await app.inspect())[id]?.leased.length ?? 0, { timeout: 30_000, message: 'the lease taken through mawsd’s relay' }).toBe(1);
    const [leased] = (await app.inspect())[id]!.leased;
    type Viewed = { tabs: string[]; tabId: string; frames: { seq: number; width: number; height: number; bytes: number }[] };
    let viewed: Viewed | null = null;
    await expect(async () => void (viewed = await daemon.request<Viewed>('daemon.e2eBrowserView', { appSessionId: id, frames: 1 }))).toPass({ timeout: 30_000 });
    expect(viewed, 'mawsd’s feed read the app’s agent tab, the only one listed').toMatchObject({ tabs: [leased], tabId: leased, frames: [{ seq: 1 }] });
    expect(viewed!.frames[0]!.width).toBeGreaterThan(0);
    expect(viewed!.frames[0]!.bytes).toBeGreaterThan(0);
    type Inspected = { __maws_browser: { engine: { inspect(): { sessions: number } } } };
    expect((await maws.app.evaluate(() => (globalThis as unknown as Inspected).__maws_browser.engine.inspect())).sessions, 'the app’s engine was asked about the session on this link').toBe(1);
  } finally {
    await maws?.cleanup().catch((error: unknown) => console.error(error));
    await daemon.stop().catch((error: unknown) => console.error(error));
    rmSync(live.root, { recursive: true, force: true });
  }
});
// P5 O5 M5 end

// P5 O17 M8 start (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, M8's scenes 1, 2, 4 and 5; acceptance 1, 3, 4, 5
// and 9; its scenes 3, 6 and 8 are held by daemon-browser.test.ts, tab-engine.test.ts, browser-work.test.ts and front.test.ts): the agent's browser with no app. Each scene is a profile's `mawsd` with no app (./support/headless-browser.ts),
// its sessions started through the ordinary start path on the cua engine stub that comes ready, whose connector is cua's
// host, driven over its control socket; `daemon.status`'s render entry counts the render host's starts, browser sessions
// and tabs. A scene that needs a real engine host listing `host.browserWork` (M7) skips with BEFORE_M7 until this build's
// engine host lists it: then no real engine host selects the headless route.
const QUIET_MS = 8_000; // the render host's quiet period under these scenes (MAWS_RENDER_QUIET_MS)
const CUA_BROWSER_START_MS = 4_000; // cua's bound on its browser's start, from the first real primitive to the tab
const LONG_QUIET_MS = 120_000; // a scene that must find the render host still running
const appCuaSocket = (userData: string, id: AppSessionId) => join(userData, 'browser', 'cua', `${id}.sock`);
const launchOver = (scene: HeadlessScene) => launchMaws({ userData: scene.userData, keepConfigHome: true, env: { MAWS_HARNESS: '0', MAWS_E2E_QUIET: '1', MAWS_E2E_ENGINE_BIN: scene.bin } });
const quitApp = async (maws: MawsLaunch) => {
  const exited = new Promise<void>((done) => maws.app.process().once('exit', () => done()));
  await maws.app.evaluate(({ app: electron }) => electron.quit());
  await exited;
};
const workHold = async (scene: HeadlessScene, id: AppSessionId) => ((await scene.sessionStatus(id)).work as { holds?: { browser?: string } } | undefined)?.holds?.browser;
const evaluated = async (cua: ConnectorControl, tabId: number, expression: string) =>
  ((await answered(`Runtime.evaluate ${expression}`, cua.call<{ result: { value: unknown } }>('debugger.sendCommand', { debuggee: { tabId }, method: 'Runtime.evaluate', params: { expression, returnByValue: true }, timeoutMs: 10_000 }))).result.value);

test('O17 scene 1, the first browser: with no app a session through the start path reads the screencast; cua is answered cold, its creation sequence starts the render host within 4 s and reaches 127.0.0.1; the render host ends after its quiet period while cua stays connected', async () => {
  test.skip(!ENGINE_HOST_BROWSER_WORK, BEFORE_M7);
  test.setTimeout(180_000);
  const within = latencyBudgets(); // the load the run starts under (e2e/support/latency.ts)
  const pages = await startHeadlessPages();
  const scene = await startHeadlessScene({ env: { MAWS_RENDER_QUIET_MS: String(QUIET_MS) } });
  try {
    expect(await scene.render(), 'no render host at the daemon’s start').toMatchObject({ starts: 0, pid: null });
    const repo = scene.repo(0);
    const id = await scene.start(repo);
    expect((await scene.capabilities(id)).browser, 'before Chromium starts').toEqual(SCREENCAST);
    const cua = await scene.connector(repo);
    await expect.poll(() => scene.report(repo)?.hellos ?? 0, { timeout: 15_000, message: 'the broker greets cua' }).toBeGreaterThan(0);
    expect(scene.report(repo)).toMatchObject({ socket: scene.daemonSocket(id), hello: { extensionInstanceId: `maws:${id}`, protocolVersion: 1, profileName: 'MAWS' }, connected: true });
    expect(await answered('tabs.query', cua.call('tabs.query')), 'answered cold: no live tab engine, no tabs hidden').toEqual([]);
    expect(await scene.status(), 'nothing started, no artifact made or fetched').toMatchObject({ render: { starts: 0 }, artifacts: { requests: 0 } });

    const created = await answered('cua’s creation sequence', cua.sequence(pages.url('/')));
    const startMs = created.steps.filter((step) => step.method === 'windows.create' || step.method === 'tabs.create').reduce((sum, step) => sum + step.ms, 0);
    // cua's CUA_BROWSER_START_MS, a latency the machine's load reaches (Chromium's start): the load-aware budget
    within('O17 the creation sequence to its tab', startMs, CUA_BROWSER_START_MS, `the first real primitive through to the tab within CUA_BROWSER_START_MS (${JSON.stringify(created.steps)})`);
    expect(created.screenshotBytes, 'a screenshot through the lease').toBeGreaterThan(0);
    expect(await evaluated(cua, created.tabId, 'document.querySelector("#marker").textContent'), 'the page from 127.0.0.1').toBe(PAGE_MARKER);
    expect(await scene.render()).toMatchObject({ starts: 1, browserSessions: 1, browserTabs: 1, pid: expect.any(Number) });
    await answered('Page.navigate', cua.call('debugger.sendCommand', { debuggee: { tabId: created.tabId }, method: 'Page.navigate', params: { url: pages.url('/still') }, timeoutMs: 10_000 }));
    await expect.poll(() => evaluated(cua, created.tabId, 'document.title').catch(() => null), { message: 'navigated' }).toBe('still');
    await answered('tabs.remove', cua.call('tabs.remove', { tabId: created.tabId }));
    await expect.poll(async () => (await scene.render()).browserTabs, { message: 'the tab closed' }).toBe(0);

    await expect.poll(scene.mawsdLog, { timeout: QUIET_MS + 30_000, message: 'the quiet period ends the render host' }).toContain(`[render] quiet for ${QUIET_MS / 1000} s: ending the render host`);
    await expect.poll(async () => (await scene.render()).pid, { timeout: 15_000, message: 'the render host gone' }).toBeNull();
    const hellos = scene.report(repo)!.hellos!;
    await expect.poll(async () => (await cua.state()).connected === true && (await cua.state()).hellos! >= hellos, { timeout: 15_000, message: 'cua still connected, to the broker' }).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 2_000)); // a few of cua's retry intervals
    expect(await answered('tabs.query', cua.call('tabs.query')), 'answered cold again').toEqual([]);
    expect((await scene.render()).starts, 'nothing started Chromium again').toBe(1);
    cua.close();
  } finally {
    await scene.stop();
    await pages.close();
  }
});

test('O17 scene 2, handover: the app attaching during a start and during an active lease with a command in flight and an export', async () => {
  test.skip(!ENGINE_HOST_BROWSER_WORK, BEFORE_M7);
  test.setTimeout(300_000);
  const pages = await startHeadlessPages();
  // MAWS_E2E_BROWSER_START_HOLD (mawsd's e2e seam): the first headless start waits for the first app's attachment
  const scene = await startHeadlessScene({ engine: { retryMs: 5_000 /* cua's CLIENT_RETRY_MS */, lifeMs: 600_000 }, env: { MAWS_RENDER_QUIET_MS: String(LONG_QUIET_MS), MAWS_E2E_BROWSER_START_HOLD: '1' } });
  const launches: MawsLaunch[] = [];
  try {
    const repo = scene.repo(0);
    const id = await scene.start(repo);
    const cua = await scene.connector(repo);
    await expect.poll(() => scene.report(repo)?.hellos ?? 0, { timeout: 15_000 }).toBeGreaterThan(0);
    const servedByApp = async (maws: MawsLaunch) => {
      await expect.poll(async () => (await seam(maws).inspect())[id]?.connections ?? 0, { timeout: 30_000, message: 'the app serves the session’s cua connection' }).toBe(1);
      expect((await scene.capabilities(id)).browser).toEqual({ available: true, viewed: 'local' });
    };

    await test.step('the app attaches during a start: the held start is settled by the handover, its trigger lost, nothing started, and cua is served by the app', async () => {
      const creating = cua.sequence(pages.url('/'));
      await expect.poll(scene.mawsdLog, { timeout: 15_000, message: 'the start is held until an app attaches' }).toContain(`[browser] e2e: the start of ${id} held until an app attaches`);
      expect((await scene.render()).starts, 'nothing started while held').toBe(0);
      const first = await launchOver(scene);
      launches.push(first);
      const outcome = await creating;
      expect(outcome, 'the pending creation ends with its connection, unanswered').toMatchObject({ ok: false, error: 'lost' });
      expect(scene.mawsdLog(), 'the hold released by the attachment').toContain('[browser] e2e: the held starts released by an app’s attachment');
      await servedByApp(first);
      const after = await scene.render();
      expect({ starts: after.starts, sessions: after.browserSessions ?? 0, tabs: after.browserTabs ?? 0 }, 'the released start began nothing: no Chromium, no session, no tab').toEqual({ starts: 0, sessions: 0, tabs: 0 });
      await quitApp(first);
    });

    await test.step('during an active lease, a command in flight and an export: the command is lost, the export completes, and cua is served by the app within its 5 s cycle', async () => {
      await expect.poll(async () => (await cua.state()).connected, { timeout: 15_000, message: 'cua back on the broker' }).toBe(true);
      const created = await answered('cua’s creation sequence', cua.sequence(pages.url('/')));
      expect(await scene.render()).toMatchObject({ browserSessions: 1, browserTabs: 1 });
      const artifact = await scene.daemon.request<{ artifact: { id: string } }>('artifacts.create', { kind: 'html', title: 'Handover export', content: { bytes: new TextEncoder().encode('<!doctype html><title>x</title><p>handover</p>'), name: 'index.html' } });
      const { hellos } = await cua.state();
      // the loss and the reconnection each timed when observed: the loss as the command's answer arrives, the app's serving
      // as the connector's next hello (a 50 ms read of its state), so neither the launch nor the export is inside the bound
      let lostAt = 0;
      const inFlight = cua.call('debugger.sendCommand', { debuggee: { tabId: created.tabId }, method: 'Runtime.evaluate', params: { expression: 'new Promise((r) => setTimeout(r, 30000))', awaitPromise: true }, timeoutMs: 60_000 }).then((answer) => ((lostAt = Date.now()), answer));
      const exporting = scene.daemon.request<{ path: string }>('artifacts.export', { artifactId: artifact.artifact.id, format: 'pdf' });
      // the reconnection watched from before the app's launch, so its time is when it happened, not when the launch returned
      let servedAt = 0;
      const watching = (async () => {
        for (const deadline = Date.now() + 90_000; servedAt === 0 && Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 50))) {
          const now = await cua.state().catch(() => null);
          if (now !== null && now.connected === true && now.hellos! > hellos!) servedAt = Date.now();
        }
      })();
      const second = await launchOver(scene);
      launches.push(second);
      expect(await inFlight, 'the command in flight ends with its connection').toMatchObject({ ok: false, error: 'lost' });
      await watching;
      expect(servedAt, 'cua reconnected, to the app').toBeGreaterThan(0);
      expect(servedAt - lostAt, 'served within cua’s 5 s retry, and the read’s slack').toBeLessThan(5_000 + 3_000);
      await servedByApp(second);
      expect((await exporting).path.startsWith(join(scene.userData, 'artifacts', artifact.artifact.id, 'exports')), 'the export completes').toBe(true);
      await expect.poll(async () => (await scene.render()).browserTabs ?? 0, { message: 'the session’s headless tabs closed' }).toBe(0);
      await quitApp(second);
    });

    cua.close();
  } finally {
    for (const launch of launches.reverse()) await launch.cleanup().catch((error: unknown) => console.error(error));
    await scene.stop();
    await pages.close();
  }
});

test('O17 scene 4, an engine’s exit and an engine-host restart: the exit closes the session’s tab and both holds, a resume re-prepares in the running render host; `mawsd restart --engine-host` keeps a held tab and both holds', async () => {
  test.skip(!ENGINE_HOST_BROWSER_WORK, BEFORE_M7);
  test.setTimeout(300_000);
  const pages = await startHeadlessPages();
  const scene = await startHeadlessScene({ engine: { lifeMs: 600_000 }, env: { MAWS_RENDER_QUIET_MS: String(LONG_QUIET_MS) } });
  try {
    const repo = scene.repo(0);
    const id = await scene.start(repo);
    let cua = await scene.connector(repo);
    await answered('cua’s creation sequence', cua.sequence(pages.url('/')));
    await expect.poll(() => workHold(scene, id)).toBe('held');
    const starts = (await scene.render()).starts;

    await test.step('the engine exits holding a tab: the tab closes and both holds clear; a resume’s next tabs.create re-prepares in the running render host', async () => {
      const pid = (await scene.sessionStatus(id)).pid!;
      cua.close();
      process.kill(pid, 'SIGTERM');
      await expect.poll(async () => (await scene.sessionStatus(id)).process, { timeout: 20_000, message: 'the engine exited' }).toBe('exited');
      await expect.poll(async () => (await scene.render()).browserTabs ?? 0, { message: 'its headless tab closed' }).toBe(0);
      await expect.poll(() => workHold(scene, id), { message: 'the engine host’s hold cleared' }).toBeUndefined();
      expect(await scene.daemon.request('session.start', { appSessionId: id, message: { content: 'resume', display: 'resume' }, options: { gateway: 'direct' } })).toMatchObject({ status: 'starting' });
      await expect.poll(async () => { const st = await scene.sessionStatus(id); return st.process === 'ready' && st.pid !== pid && st.turn === null; }, { timeout: 60_000, message: 'resumed' }).toBe(true); // prettier-ignore
      cua = await scene.connector(repo);
      await expect.poll(() => scene.report(repo)?.pid !== undefined && (scene.report(repo)?.hellos ?? 0) > 0, { timeout: 15_000 }).toBe(true);
      await answered('cua’s creation sequence after the resume', cua.sequence(pages.url('/')));
      expect(await scene.render(), 'the running render host prepared it again').toMatchObject({ starts, browserSessions: 1, browserTabs: 1 });
    });

    await test.step('`mawsd restart --engine-host` with a held tab: the engine, its tab and both holds survive', async () => {
      const pid = (await scene.sessionStatus(id)).pid;
      // the hold as each status read gives it through the handover: `held`, or `unknown` while the adopted session awaits
      // mawsd's first snapshot, never absent (the review's test, scene 6, at e2e: nothing may release it meanwhile)
      const seen = new Set<string>();
      let sampling = true;
      const sampler = (async () => {
        while (sampling) {
          const status = await scene.sessionStatus(id).catch(() => null);
          if (status !== null && status.process !== 'exited') seen.add(String((status.work as { holds?: { browser?: string } } | undefined)?.holds?.browser));
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      })();
      const restarted = await scene.daemon.cli(['restart', '--engine-host']);
      expect(restarted.status, restarted.stderr || restarted.stdout).toBe(0);
      await expect.poll(async () => (await scene.sessionStatus(id).catch(() => null))?.pid ?? null, { timeout: 60_000, message: 'the session’s engine adopted by the successor' }).toBe(pid);
      expect(await scene.render()).toMatchObject({ starts, browserTabs: 1 });
      await expect.poll(() => workHold(scene, id), { timeout: 20_000, message: 'the successor holds the session once mawsd’s first snapshot applies' }).toBe('held');
      sampling = false;
      await sampler;
      expect([...seen].filter((hold) => hold !== 'held' && hold !== 'unknown'), `the hold through the handover (${[...seen].join(', ')})`).toEqual([]);
      expect((await answered('tabs.query', cua.call<{ url: string }[]>('tabs.query'))).map((tab) => tab.url)).toEqual([pages.url('/')]);
    });
    cua.close();
  } finally {
    await scene.stop();
    await pages.close();
  }
});

test('O17 scene 5, O5 M5’s scene 3 extended: A’s relay works while A’s engine-side peer reaches neither B’s render-host socket nor, once the app attaches, B’s app socket', async () => {
  test.skip(!ENGINE_HOST_BROWSER_WORK, BEFORE_M7);
  test.setTimeout(240_000);
  const pages = await startHeadlessPages();
  const scene = await startHeadlessScene({ repos: 2, engine: { lifeMs: 600_000 }, env: { MAWS_RENDER_QUIET_MS: String(LONG_QUIET_MS) } });
  const launches: MawsLaunch[] = [];
  try {
    const [repoA, repoB] = [scene.repo(0), scene.repo(1)];
    const a = await scene.start(repoA, 'session A');
    const b = await scene.start(repoB, 'session B');
    const cuaA = await scene.connector(repoA);
    const cuaB = await scene.connector(repoB);
    await answered('A’s creation sequence', cuaA.sequence(pages.url('/')));
    await answered('B’s creation sequence', cuaB.sequence(pages.url('/')));
    const renderB = scene.renderSocket(b)!;
    expect(existsSync(renderB), 'B’s render-host socket listens').toBe(true);
    expect(await answered('A dials B’s render-host socket', cuaA.probe(renderB)), 'refused before any hello: only mawsd’s relay is admitted').toEqual({ hello: null, closed: true });
    expect((await answered('A’s own relay', cuaA.call<unknown[]>('tabs.query'))).length, 'A’s relay still works').toBe(1);

    const maws = await launchOver(scene);
    launches.push(maws);
    await expect.poll(async () => (await seam(maws).inspect())[b]?.connections ?? 0, { timeout: 30_000, message: 'B served by the app' }).toBe(1);
    await expect.poll(async () => (await seam(maws).inspect())[a]?.connections ?? 0, { timeout: 30_000, message: 'A served by the app' }).toBe(1);
    expect(await answered('A dials B’s app socket', cuaA.probe(appCuaSocket(scene.userData, b))), 'refused: A descends from A’s engine, not mawsd').toEqual({ hello: null, closed: true });
    await expect.poll(async () => { const answer = await cuaA.call('tabs.query'); return answer.ok; }, { timeout: 15_000, message: 'A’s relay to the app works' }).toBe(true); // prettier-ignore
    expect((await seam(maws).inspect())[b], 'B’s socket refused A once').toMatchObject({ connections: 1, refused: 1 });
    cuaA.close();
    cuaB.close();
  } finally {
    for (const launch of launches.reverse()) await launch.cleanup().catch((error: unknown) => console.error(error));
    await scene.stop();
    await pages.close();
  }
});

// P5 O17 M8 end
