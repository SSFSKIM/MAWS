// A mod's own live drawings in the built app (the mod client repair's U5, docs/doperpowers/specs/
// 2026-12-22-mod-client-repair-design.md): the band above the composer holds five, each another mod's, drawn by an engine
// stand-in that keeps the desktop surface's wire (test/support/client-surface.mjs). What a unit cannot show is shown here:
// a drawing runs beside the window; from inside its frame no request leaves, by the mod's code, by a worker with every
// global a browser gives one, or by the frame's own document; and one that never yields is ended while the window, and
// the other mods' drawings, go on.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { writeLatencyEngine } from '../test/support/latency-engine';
import { launchMaws, type MawsLaunch } from './support/launch';
import { composer, newChatTab } from './support/prestart';
import { killScratchProcesses } from './support/processes';
import { udpCounter } from './support/sealed-frame-app';

test.describe.configure({ timeout: 300_000 });

const SECRET = 'what-the-mod-knows';
let maws: MawsLaunch;
let root: string;
let repo: string;
let udp: Awaited<ReturnType<typeof udpCounter>>;
const requests: string[] = [];
const server = createServer((request, response) => {
  requests.push(`${request.method} ${request.url}`);
  response.setHeader('access-control-allow-origin', '*');
  response.end('x');
});
server.on('upgrade', (request, socket) => {
  requests.push(`UPGRADE ${request.url}`);
  socket.destroy();
});

test.beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-mod-client-')));
  repo = join(root, 'repo');
  mkdirSync(repo);
  mkdirSync(join(root, 'ud'));
  udp = await udpCounter();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  writeFileSync(join(repo, 'reach.json'), JSON.stringify({ http: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, secret: SECRET }));
  const bin = writeLatencyEngine(join(root, 'engine'), join(root, 'samples.jsonl'), { surface: join(__dirname, '../test/support/client-surface.mjs') });
  maws = await launchMaws({
    userData: join(root, 'ud'),
    syntheticEngineBin: bin,
    defaultRoute: 'direct',
    env: { MAWS_E2E_ENGINE_BIN: bin },
    prepare: ({ claudeConfigDir }) => writeFileSync(join(claudeConfigDir, '.claude.json'), `${JSON.stringify({ projects: { [repo]: { hasTrustDialogAccepted: true } } })}\n`),
  });
  const { page } = maws;
  await newChatTab(page, repo);
  await composer(page).click();
  await page.keyboard.type('Draw.');
  await page.keyboard.press('Enter');
  await expect(live(page, 'counter')).toContainText('count 0', { timeout: 60_000 });
});
test.afterAll(async () => {
  await maws?.cleanup().catch((error: unknown) => console.error(error));
  server.close();
  await udp?.close();
  await killScratchProcesses(root, []).finally(() => rmSync(root, { recursive: true, force: true }));
});

const live = (page: Page, plugin: string) => page.locator(`[data-surface="client"][data-plugin="${plugin}"]`);
const count = async (page: Page): Promise<number> => Number(/count (\d+)/.exec((await live(page, 'counter').textContent())!)?.[1]);
const beats = async (page: Page): Promise<number> => Number(/beat (\d+)/.exec((await live(page, 'counter').textContent())!)?.[1]);
const asked = (subtype: string) => readFileSync(join(repo, 'surface.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>).filter((request) => request.subtype === subtype);
const left = () => ({ requests: [...requests], udp: udp.count() });

const REACHER = 4; // the last of the band's, whose frame is the last made
// Runs `script` in the document of the band's code frame at `index`, as main can and no mod can.
const inFrame = <T>(app: ElectronApplication, index: number, script: string): Promise<T> =>
  app.evaluate(({ BrowserWindow }, [at, code]) => {
    const window = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().startsWith('file:'))!;
    const frames = window.webContents.mainFrame.framesInSubtree.filter((frame) => /^maws-artifact:\/\/[0-9a-f]{32}\/frame\.html$/.test(frame.url));
    return frames[at as number]!.executeJavaScript(code as string) as Promise<never>;
  }, [index, script] as const);

test('runs in the band: it ticks, its button counts, and its mod hears of it', async () => {
  const { page, app } = maws;
  const before = await beats(page);
  await expect.poll(() => beats(page), { message: 'its clock runs' }).toBeGreaterThan(before + 5);
  await live(page, 'counter').getByRole('button', { name: 'Add one' }).click();
  await expect(live(page, 'counter')).toContainText('count 1');
  expect(asked('ui_client_press')).toEqual([expect.objectContaining({ plugin: 'counter', component: 'AbovePrompt', client: 'counter', element: 'add', event: { type: 'press' } })]);
  await expect.poll(() => asked('ui_message').map(({ data }) => data)).toEqual([{ count: 1 }]);
  const placed = await app.evaluate(({ BrowserWindow }) => {
    const top = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().startsWith('file:'))!.webContents.mainFrame;
    return { page: top.osProcessId, frames: top.framesInSubtree.filter((frame) => frame.url.startsWith('maws-artifact:')).map((frame) => frame.osProcessId) };
  });
  await page.screenshot({ path: test.info().outputPath('band.png') });
  expect(placed.frames).toHaveLength(5);
  expect(placed.frames, 'no drawing runs in the window’s process').not.toContain(placed.page);
});

test('nothing leaves its frame: not by its code, its tree, a whole worker’s means, or the document’s', async () => {
  const { page, app } = maws;
  await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/control`);
  await udp.poke();
  await expect.poll(left, { message: 'both counters count what reaches them' }).toEqual({ requests: ['GET /control'], udp: 1 });
  await expect(live(page, 'reacher'), 'what the mod’s code found or could do').toContainText('reached: []', { timeout: 30_000 });

  const { http } = JSON.parse(readFileSync(join(repo, 'reach.json'), 'utf8')) as { http: string };
  const address = JSON.stringify(`${http}/`);
  const datagrams = JSON.stringify(`127.0.0.1:${udp.port}`);
  const neighbour = JSON.stringify(await inFrame<string>(app, 0, `new URL('worker.js', location.href).href`)); // another mod's frame's
  // a worker of the frame's with nothing taken from it, as if a mod had found its globals again
  const worker = await inFrame<Record<string, string>>(app, REACHER, `new Promise((done) => {
    const own = ${JSON.stringify(`(async () => {
      const at = ${address}, got = {};
      const attempt = async (name, run) => { try { got[name] = 'did: ' + await Promise.race([run(), new Promise((late) => setTimeout(() => late('nothing'), 2000))]); } catch (error) { got[name] = 'refused'; } };
      await attempt('fetch', () => fetch(at + 'w-fetch').then(() => 'answered'));
      await attempt('no-cors', () => fetch(at + 'w-no-cors', { mode: 'no-cors', keepalive: true }).then(() => 'answered'));
      await attempt('xhr', () => new Promise((yes, no) => { const x = new XMLHttpRequest(); x.open('GET', at + 'w-xhr'); x.onload = () => yes('answered'); x.onerror = no; x.send(); }));
      await attempt('socket', () => new Promise((yes, no) => { const x = new WebSocket(at.replace('http', 'ws') + 'w-ws'); x.onopen = () => yes('open'); x.onerror = no; }));
      await attempt('events', () => new Promise((yes, no) => { const x = new EventSource(at + 'w-events'); x.onopen = () => yes('open'); x.onerror = no; }));
      await attempt('transport', async () => { const x = new WebTransport('https://' + ${datagrams} + '/x'); await x.ready; return 'open'; });
      await attempt('font', () => new FontFace('x', 'url(' + at + 'w-font)').load().then(() => 'answered'));
      await attempt('import', () => import(at + 'w-import.js').then(() => 'answered'));
      await attempt('neighbour', () => import(${neighbour}).then(() => 'answered'));
      await attempt('importScripts', async () => { importScripts(at + 'w-scripts.js'); return 'answered'; });
      await attempt('nested', () => new Promise((yes, no) => { const x = new Worker(at + 'w-worker.js'); x.onmessage = () => yes('answered'); x.onerror = no; }));
      await attempt('eval', async () => new Function('return 1')());
      await attempt('stored', async () => { await caches.open('x'); return 'opened'; });
      await attempt('database', () => new Promise((yes, no) => { const x = indexedDB.open('x'); x.onsuccess = () => yes('opened'); x.onerror = no; }));
      postMessage(got);
    })()`)};
    const made = new Worker(URL.createObjectURL(new Blob([own])));
    made.onmessage = ({ data }) => done(data);
    made.onerror = (event) => done({ worker: event.message });
  })`);
  expect(worker).toEqual(Object.fromEntries(['fetch', 'no-cors', 'xhr', 'socket', 'events', 'transport', 'font', 'import', 'neighbour', 'importScripts', 'nested', 'eval', 'stored', 'database'].map((name) => [name, 'refused'])));

  const windows = app.windows().length;
  const document = await inFrame<Record<string, string>>(app, REACHER, `(async () => {
    const at = ${address}, got = {};
    const attempt = async (name, run) => { try { got[name] = 'did: ' + await run(); } catch { got[name] = 'refused'; } };
    const add = (tag, set) => { const made = Object.assign(document.createElement(tag), set); (document.body ?? document.documentElement).append(made); return made; };
    await attempt('fetch', () => fetch(at + 'd-fetch').then(() => 'answered'));
    navigator.sendBeacon(at + 'd-beacon', 'x');
    for (const rel of ['prefetch', 'preload', 'preconnect', 'prerender', 'modulepreload', 'stylesheet', 'icon', 'manifest']) add('link', { rel, as: 'image', href: at + 'd-' + rel });
    add('img', { src: at + 'd-img' }); add('video', { src: at + 'd-video' }); add('object', { data: at + 'd-object' }); add('iframe', { src: at + 'd-iframe' }); add('script', { src: at + 'd-script' });
    add('div', {}).style.backgroundImage = 'url(' + at + 'd-css)';
    add('style', { textContent: '@import url(' + at + 'd-import);' });
    add('script', { type: 'speculationrules', textContent: JSON.stringify({ prefetch: [{ source: 'list', urls: [at + 'd-speculation'] }] }) });
    add('form', { action: at + 'd-form' }).submit();
    add('a', { href: at + 'd-link', ping: at + 'd-ping', target: '_blank' }).click();
    got.window = String(open(at + 'd-open'));
    await attempt('top', async () => { top.location.href = at + 'd-top'; return 'navigated'; });
    await attempt('parent', async () => parent.document.title);
    await attempt('storage', async () => localStorage.length);
    await attempt('bridge', async () => { if (typeof window.maws === 'undefined') throw 0; return 'there'; });
    await attempt('transport', async () => { await new WebTransport('https://' + ${datagrams} + '/x').ready; return 'open'; });
    return got;
  })()`);
  expect(document).toEqual({ fetch: 'refused', window: 'null', top: 'refused', parent: 'refused', storage: 'refused', bridge: 'refused', transport: 'refused' });
  // and one that leaves its page, which nothing of a mod's can make it do, is no drawing any more
  await inFrame(app, REACHER, `setTimeout(() => { location.href = ${address} + 'd-location?' + ${JSON.stringify(SECRET)}; }, 100); 1`);
  await expect(live(page, 'reacher').getByRole('note')).toHaveText('reacher’s live drawing stopped: it left the page it was given');
  await page.waitForTimeout(3_000); // what was started has had its time to arrive
  expect(left(), 'nothing reached either counter').toEqual({ requests: ['GET /control'], udp: 1 });
  expect(app.windows()).toHaveLength(windows);
  expect(page.url()).toMatch(/^file:/);
});

test('one that never yields is ended, a sentence in its place, while the window and the others go on', async () => {
  const { page } = maws;
  const frames = page.locator('iframe[data-code-frame]');
  const running = await frames.count();
  const before = await beats(page);
  const counted = await count(page);
  const button = await live(page, 'spinner').getByRole('button', { name: 'Spin' }).elementHandle();
  await button!.click();
  // the longest the window went between two turns of its own, from the press to a second later
  const worst = await page.evaluate(() => new Promise<number>((done) => {
    const start = performance.now();
    let last = start;
    let longest = 0;
    const clock = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      if (now - start > 2_000) { clearInterval(clock); done(longest); }
    }, 16);
  }));
  expect(worst, 'the window’s longest wait while the drawing loops').toBeLessThan(500);
  await live(page, 'counter').getByRole('button', { name: 'Add one' }).click();
  await expect(live(page, 'counter')).toContainText(`count ${counted + 1}`);
  await expect(live(page, 'spinner').getByRole('note')).toHaveText('spinner’s live drawing stopped: it stopped answering', { timeout: 20_000 });
  await expect(frames).toHaveCount(running - 1);
  expect(asked('ui_client_fault')).toContainEqual(expect.objectContaining({ plugin: 'spinner', phase: 'run', reason: 'it stopped answering' }));
  await expect.poll(() => beats(page), 'the other drawing’s clock goes on').toBeGreaterThan(before + 10);
  await expect(page.getByText('the band stands')).toBeVisible();
});

test('one that throws and one that floods are ended the same way, each alone', async () => {
  const { page } = maws;
  await live(page, 'thrower').getByRole('button', { name: 'Throw' }).click();
  await expect(live(page, 'thrower').getByRole('note')).toHaveText('thrower’s live drawing stopped: it was asked to');
  await live(page, 'flooder').getByRole('button', { name: 'Flood' }).click();
  await expect(live(page, 'flooder').getByRole('note')).toHaveText('flooder’s live drawing stopped: it sent more than MAWS reads');
  const before = await beats(page);
  await expect.poll(() => beats(page)).toBeGreaterThan(before + 5);
  // Only the counter has a clock. Even when both documents report visible, Chromium can background a
  // CSS-hidden frame. Its relay needs a place in the viewport without painting a pixel or taking input.
  const relays = await page.locator('iframe[data-code-frame]').evaluateAll((frames) => frames
    .filter((frame) => frame.checkVisibility({ visibilityProperty: true }))
    .map((frame) => {
      const box = frame.getBoundingClientRect();
      const inView = Math.min(box.right, innerWidth) > Math.max(box.left, 0) && Math.min(box.bottom, innerHeight) > Math.max(box.top, 0);
      return { inView, transparent: !frame.checkVisibility({ opacityProperty: true }), inert: frame.hasAttribute('inert') };
    }));
  expect(relays).toEqual([{ inView: true, transparent: true, inert: true }]);
});
