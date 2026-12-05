// The sealed frame in Google Chrome and in Safari on macOS (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-
// board-b7-files-html.md M3's Proves, "Chrome and Safari on macOS"; the question sheet's holder's J2 b; Y27 and K42).
// Run by hand on a Mac with a GUI session, never by a gate:
//
//   pnpm --filter sheet-page check:sealed-frame-browsers
//
// At the end of its case the rig ends the Safari session it opened (WebDriver's delete) and stops the safaridriver it
// started, then waits up to 10 s for the Safari that automation launched (`--automation`) to be gone. It kills nothing
// it did not start: a Safari still in automation mode at the bound is named on standard error, with its pid, for
// whoever runs the check to quit.
//
// For each browser: a daemon of the rig; the page at `http://sheet.localhost:<port>/` paired and given a minted frame,
// which must load from `sealed-frame.localhost:<port>` and report its height; then a real press on the frame's link, and
// whether the parent's `navigator.userActivation.isActive` was true when the press's post arrived (and whether the
// frame was the active element). That last answer decides K42 for the browser: false, and the board shows the link's
// address with an Open button there instead of opening on the post. A control post the frame's script makes with no
// press, 9 s after its load, must find no activation, or the run is not evidence. Each browser's result is one line
// on standard output, `sealed-frame-browsers: {…}`, which names the frame's origin and whether its path has a ticket's
// shape, never the ticket. The frame's height is every size it posted, `{ height, viewport, hidden }`; the check holds
// the last above zero (a post at load can come before the frame is laid out, and a window the Mac hides lays out none).
//
// Chrome is Google Chrome as installed, through Playwright's `chrome` channel with a temporary profile, headed. Safari is
// Safari itself through `safaridriver` (Playwright's WebKit is not Safari), which must be enabled (`safaridriver
// --enable`) and runs headed only. The spec touches the page only where it must: one script that pairs, mints and
// frames, then nothing (a press with the mouse, sleeps) until one read at the end, since a script run by an automation
// can itself count as the user's.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import { chromium } from '@playwright/test';
import { expect, test } from './fixtures';
import type { Mawsd } from './rig';
import { frameDocument, linkAt, listenForFrame, mintAndFrame, PLACE, type FrameRecord } from './sealed-frame';

const CONTROL_AFTER_MS = 9_000;
const SETTLE_MS = CONTROL_AFTER_MS + 3_000; // from the framing to the press: the control post has come, and no activation of the setup is left
const LINK = 'https://example.com/sealed-frame-press';
const LINK_AT = linkAt(PLACE);
const TICKET_PATH = /^\/[A-Za-z0-9_-]{43}$/;

interface Result {
  browser: string;
  version: string;
  frameAt: string; // the frame's address's origin
  ticketShaped: boolean; // its path is one ticket, `/<43 base64url characters>`
  loaded: boolean; // the frame posted its height from its own window
  heights: { height: number; viewport: number | null; hidden: boolean | null }[]; // every size it posted, in order
  height: number | null; // the last of them: the frame's document once laid out
  frameOrigin: string | null; // `self.origin` in the frame, by its own report
  press: { isActive: boolean | null; activeIsFrame: boolean } | null; // what the parent saw when the press's post arrived
  control: { isActive: boolean | null } | null; // what it saw for the post with no press
  k42: boolean | null; // the press would not open (no live activation, or the frame not focused): this browser needs K42's bar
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
  const heights = own.flatMap(({ data }) => (typeof data.height === 'number' ? [{ height: data.height, viewport: data.viewport ?? null, hidden: data.hidden ?? null }] : []));
  const address = new URL(frameUrl);
  const report = own.find((record) => record.data.report !== undefined)?.data.report;
  const press = own.find((record) => record.data.open === LINK);
  const control = own.find((record) => record.data.open === `${LINK}-unasked`);
  return {
    browser,
    version,
    frameAt: address.origin,
    ticketShaped: TICKET_PATH.test(address.pathname),
    loaded: heights.length > 0,
    heights,
    height: heights.at(-1)?.height ?? null,
    frameOrigin: typeof report?.origin === 'string' ? report.origin : null,
    press: press ? { isActive: press.isActive, activeIsFrame: press.activeIsFrame } : null,
    control: control ? { isActive: control.isActive } : null,
    // the parent opens only when the press's activation is live and the frame is the focused element (Y27), so a press
    // missing either leaves this browser to K42's fallback
    k42: press ? !(press.isActive === true && press.activeIsFrame === true) : null,
  };
}

// What every browser's result must hold to be evidence; the press's activation itself is recorded, not asserted
function holdsUp(result: Result, mawsd: Mawsd): void {
  process.stdout.write(`sealed-frame-browsers: ${JSON.stringify(result)}\n`);
  expect(result.frameAt).toBe(`http://sealed-frame.localhost:${mawsd.port}`);
  expect(result.ticketShaped, 'the frame’s path is a ticket').toBe(true);
  expect(result.loaded, 'the frame loaded from the frame host and reported its height').toBe(true);
  expect(result.height, 'the frame’s last size post: a document with content is taller than nothing').toBeGreaterThan(0);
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

// The process has ended: by its own exit (exitCode) or by a signal (signalCode, while exitCode stays null)
const ended = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

// Stops a child the rig started, SIGTERM and then SIGKILL, each wait bounded; true once it has ended
async function stopChild(child: ChildProcess, ms = 5_000): Promise<boolean> {
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    if (ended(child)) return true;
    const exited = new Promise<void>((done) => child.once('exit', () => done()));
    child.kill(signal);
    await Promise.race([exited, pause(ms)]);
  }
  return ended(child);
}

// The pids of any Safari running in automation mode, read only (pgrep exits 1 when nothing matches)
function automationSafari(): number[] {
  try {
    return execFileSync('/usr/bin/pgrep', ['-f', '--', '/Safari\\.app/Contents/MacOS/Safari .*--automation'], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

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
    // whatever fails between the spawn and a session (a /status that never answers, a /session that times out, an answer
    // that is not JSON) stops the driver before it is thrown, so no safaridriver outlives the rig
    try {
      for (const end = Date.now() + 15_000; ; await pause(200)) {
        if (ended(driver)) throw new Error(`safaridriver exited ${driver.exitCode ?? driver.signalCode}: is it enabled (safaridriver --enable)?`);
        if (Date.now() > end) throw new Error('safaridriver did not answer in 15 s');
        if ((await fetch(`${base}/status`, { signal: AbortSignal.timeout(2_000) }).catch(() => null))?.ok) break;
      }
      const opened = (await (await fetch(`${base}/session`, { method: 'POST', signal: AbortSignal.timeout(60_000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ capabilities: { alwaysMatch: { browserName: 'safari' } } }) })).json()) as { value: { sessionId?: string; capabilities?: { browserVersion?: string }; message?: string } };
      if (!opened.value.sessionId) throw new Error(`no Safari session: ${opened.value.message ?? JSON.stringify(opened.value)}`);
      return new WebDriver(base, driver, opened.value.sessionId, opened.value.capabilities?.browserVersion ?? 'unknown');
    } catch (error) {
      await stopChild(driver);
      throw error;
    }
  }

  async send(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, ms = 60_000): Promise<unknown> {
    const answer = await fetch(`${this.base}/session/${this.session}${path}`, { method, signal: AbortSignal.timeout(ms), headers: { 'Content-Type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const { value } = (await answer.json()) as { value: unknown };
    if (!answer.ok) throw new Error(`${method} ${path}: ${JSON.stringify(value)}`);
    return value;
  }

  // A press at a point of the viewport: pointer actions, which safaridriver performs as the user's own input
  press(x: number, y: number): Promise<unknown> {
    return this.send('POST', '/actions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', duration: 0, origin: 'viewport', x, y }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
  }

  // Ends the rig's own session (Safari closes its automation window) and stops the safaridriver it started, each wait
  // bounded; whatever does not end in time is said on standard error, never forced on a process the rig did not start
  async stop(): Promise<void> {
    await this.send('DELETE', '', undefined, 15_000).catch((error: unknown) => process.stderr.write(`sealed-frame-browsers: ending the Safari session: ${String(error)}\n`));
    if (!(await stopChild(this.driver))) process.stderr.write('sealed-frame-browsers: safaridriver did not end after SIGKILL\n');
    let left = automationSafari();
    for (const end = Date.now() + 10_000; left.length > 0 && Date.now() < end; left = automationSafari()) await pause(250);
    if (left.length > 0) process.stderr.write(`sealed-frame-browsers: Safari was left in automation mode, pid ${left.join(', ')}; quit it by hand\n`);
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
