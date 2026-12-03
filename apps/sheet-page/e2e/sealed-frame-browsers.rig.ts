// The sealed frame in Google Chrome and in Safari on macOS (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-
// board-b7-files-html.md M3's Proves, "Chrome and Safari on macOS"; the question sheet's holder's J2 b; Y27 and K42).
// Run by hand on a Mac with a GUI session, never by a gate:
//
//   pnpm --filter sheet-page check:sealed-frame-browsers
//
// For each browser: a daemon of the rig; the page at `http://sheet.localhost:<port>/` paired and given a minted frame,
// which must load from `sealed-frame.localhost:<port>` and report its height; then a real press on the frame's link, and
// whether the parent's `navigator.userActivation.isActive` was true when the press's post arrived (and whether the
// frame was the active element). That last answer decides K42 for the browser: false, and the board shows the link's
// address with an Open button there instead of opening on the post. A control post the frame's script makes with no
// press, 9 s after its load, must find no activation, or the run is not evidence. Each browser's result is one line
// on standard output, `sealed-frame-browsers: {…}`.
//
// Chrome is Google Chrome as installed, through Playwright's `chrome` channel with a temporary profile, headed. Safari is
// Safari itself through `safaridriver` (Playwright's WebKit is not Safari), which must be enabled (`safaridriver
// --enable`) and runs headed only. The spec touches the page only where it must: one script that pairs, mints and
// frames, then nothing (a press with the mouse, sleeps) until one read at the end, since a script run by an automation
// can itself count as the user's.
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import { chromium } from '@playwright/test';
import { expect, test } from './fixtures';
import type { Mawsd } from './rig';
import { frameDocument, LINK_AT, listenForFrame, mintAndFrame, PLACE, type FrameRecord } from './sealed-frame';

const CONTROL_AFTER_MS = 9_000;
const SETTLE_MS = CONTROL_AFTER_MS + 3_000; // from the framing to the press: the control post has come, and no activation of the setup is left
const LINK = 'https://example.com/sealed-frame-press';

interface Result {
  browser: string;
  version: string;
  frameUrl: string;
  loaded: boolean; // the frame posted its height from its own window
  height: number | null;
  frameOrigin: string | null; // `self.origin` in the frame, by its own report
  press: { isActive: boolean | null; activeIsFrame: boolean } | null; // what the parent saw when the press's post arrived
  control: { isActive: boolean | null } | null; // what it saw for the post with no press
  k42: boolean | null; // the press left no live activation: this browser needs K42's bar
}

// The setup, run in the page as one script: the listener (recording only), the pairing with the code `mawsd sheet pair`
// printed, the mint and the frame. Answers the frame's address.
async function setup({ code, html, place }: { code: string; html: string; place: typeof PLACE }, listen: typeof listenForFrame, frame: typeof mintAndFrame): Promise<string> {
  listen(false);
  const paired = await fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
  if (paired.status !== 200) throw new Error(`the pairing answered ${paired.status}`);
  const { credential } = (await paired.json()) as { credential: string };
  return frame({ document: html, credential, place });
}
// The setup as one expression of source, its two helpers given by their own: what Chrome evaluates and Safari runs
const setupSource = (code: string) => `(${setup.toString()})(${JSON.stringify({ code, html, place: PLACE })}, ${listenForFrame.toString()}, ${mintAndFrame.toString()})`;

function resultOf(browser: string, version: string, frameUrl: string, records: FrameRecord[]): Result {
  const own = records.filter((record) => record.fromFrame);
  const height = own.find((record) => typeof record.data.height === 'number');
  const report = own.find((record) => record.data.report !== undefined)?.data.report;
  const press = own.find((record) => record.data.open === LINK);
  const control = own.find((record) => record.data.open === `${LINK}-unasked`);
  return {
    browser,
    version,
    frameUrl,
    loaded: height !== undefined,
    height: height?.data.height ?? null,
    frameOrigin: typeof report?.origin === 'string' ? report.origin : null,
    press: press ? { isActive: press.isActive, activeIsFrame: press.activeIsFrame } : null,
    control: control ? { isActive: control.isActive } : null,
    k42: press ? press.isActive !== true : null,
  };
}

// What every browser's result must hold to be evidence; the press's activation itself is recorded, not asserted
function holdsUp(result: Result, mawsd: Mawsd): void {
  process.stdout.write(`sealed-frame-browsers: ${JSON.stringify(result)}\n`);
  expect(result.frameUrl).toMatch(new RegExp(`^http://sealed-frame\\.localhost:${mawsd.port}/[A-Za-z0-9_-]{43}$`));
  expect(result.loaded, 'the frame loaded from the frame host and reported its height').toBe(true);
  expect(result.frameOrigin).toBe('null');
  expect(result.control, 'the post with no press arrived').not.toBeNull();
  expect(result.control!.isActive, 'no activation of the setup was left when the control post came').not.toBe(true);
  expect(result.press, 'the press posted its link').not.toBeNull();
}

const html = frameDocument({ n: 1, link: LINK, unasked: { after: CONTROL_AFTER_MS, open: `${LINK}-unasked` } });
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const pairCode = async (mawsd: Mawsd): Promise<string> => {
  const { code, out } = await mawsd.cli('sheet', 'pair');
  if (code !== 0) throw new Error(`mawsd sheet pair exited ${code}`);
  return out.split('\n')[0]!;
};

test.skip(process.platform !== 'darwin', 'Google Chrome and Safari as a Mac has them');

test('Google Chrome: a sealed frame loads from sealed-frame.localhost, and a press in it leaves the page a live activation, or not', async ({ mawsd }) => {
  test.setTimeout(120_000);
  const browser = await chromium.launch({ channel: 'chrome', headless: false });
  try {
    const page = await browser.newPage();
    await page.goto(`${mawsd.url}/`);
    const frameUrl = (await page.evaluate(setupSource(await pairCode(mawsd)))) as string;
    await pause(SETTLE_MS);
    await page.mouse.click(LINK_AT.x, LINK_AT.y); // a real press (an input event), not a script's click()
    await pause(2_000);
    const records = (await page.evaluate('window.__sealedRecords')) as FrameRecord[];
    holdsUp(resultOf('Google Chrome', browser.version(), frameUrl, records), mawsd);
  } finally {
    await browser.close();
  }
});

// --- Safari, through safaridriver (W3C WebDriver over HTTP) ----------------------------------------------------------------

const freePort = (): Promise<number> =>
  new Promise((done, failed) => {
    const server = createServer();
    server.once('error', failed);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });

class WebDriver {
  private readonly base: string;
  private readonly driver: ChildProcess;
  readonly session: string;
  readonly version: string;

  private constructor(base: string, driver: ChildProcess, session: string, version: string) {
    this.base = base;
    this.driver = driver;
    this.session = session;
    this.version = version;
  }

  static async start(): Promise<WebDriver> {
    const port = await freePort();
    const driver = spawn('/usr/bin/safaridriver', ['-p', String(port)], { stdio: 'ignore' });
    const base = `http://127.0.0.1:${port}`;
    for (const end = Date.now() + 15_000; ; await pause(200)) {
      if (driver.exitCode !== null) throw new Error(`safaridriver exited ${driver.exitCode}: is it enabled (safaridriver --enable)?`);
      if (Date.now() > end) throw new Error('safaridriver did not answer in 15 s');
      if ((await fetch(`${base}/status`).catch(() => null))?.ok) break;
    }
    const opened = (await (await fetch(`${base}/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ capabilities: { alwaysMatch: { browserName: 'safari' } } }) })).json()) as { value: { sessionId?: string; capabilities?: { browserVersion?: string }; message?: string } };
    if (!opened.value.sessionId) {
      driver.kill();
      throw new Error(`no Safari session: ${opened.value.message ?? JSON.stringify(opened.value)}`);
    }
    return new WebDriver(base, driver, opened.value.sessionId, opened.value.capabilities?.browserVersion ?? 'unknown');
  }

  async send(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<unknown> {
    const answer = await fetch(`${this.base}/session/${this.session}${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const { value } = (await answer.json()) as { value: unknown };
    if (!answer.ok) throw new Error(`${method} ${path}: ${JSON.stringify(value)}`);
    return value;
  }

  // A press at a point of the viewport: pointer actions, which safaridriver performs as the user's own input
  press(x: number, y: number): Promise<unknown> {
    return this.send('POST', '/actions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', duration: 0, origin: 'viewport', x, y }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
  }

  async stop(): Promise<void> {
    await this.send('DELETE', '').catch(() => {});
    this.driver.kill();
  }
}

test('Safari: a sealed frame loads from sealed-frame.localhost, and a press in it leaves the page a live activation, or not', async ({ mawsd }) => {
  test.setTimeout(120_000);
  const safari = await WebDriver.start();
  try {
    await safari.send('POST', '/url', { url: `${mawsd.url}/` });
    const ran = (await safari.send('POST', '/execute/async', { script: `const done = arguments[arguments.length - 1]; ${setupSource(await pairCode(mawsd))}.then((url) => done({ url }), (error) => done({ error: String(error) }));`, args: [] })) as { url?: string; error?: string };
    if (ran.url === undefined) throw new Error(`the setup failed in Safari: ${ran.error}`);
    await pause(SETTLE_MS);
    await safari.press(LINK_AT.x, LINK_AT.y);
    await pause(2_000);
    const records = (await safari.send('POST', '/execute/sync', { script: 'return window.__sealedRecords;', args: [] })) as FrameRecord[];
    holdsUp(resultOf('Safari', safari.version, ran.url, records), mawsd);
  } finally {
    await safari.stop();
  }
});
