// The question sheet's C9 live scenes (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M4, M8, E16), their
// readers of a surface: the app's side sheet, or a page paired to the same scratch machine, read by the same steps, in
// both rigs' `[c9-html]` and `[c9-video]` scenes; and the page served by the app's own daemon, for the MAWS rig's
// `[page-answer]`. What the C9 scenes ask, and what they decide without a surface, is e2e/support/sheet-live-c9.ts's,
// which the unit suite runs; these are Playwright's.
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { SHEET_WORDS } from '../../src/renderer/src/sheet/copy';
import { SHEET_MEDIA } from '../../test/support/sheet-files';
import { frameDrawn, frameReading } from './frame-drawn';
import { REPO_ROOT } from './launch';
import { endProfileProcesses } from './processes';
import { until } from './sheet-live';
import { LIVE_HTML } from './sheet-live-c9';

/**
 * Acceptance 21's sentences on a preview, read on one surface (`root` the app's side sheet or the page's body): each HTML
 * option picked in turn shows its preview in a sealed frame in the surface's colors, as tall as its content, its script's
 * word written; the Markdown option's preview and the context draw their blocks as text, and no element of either is
 * made. What it read is returned, for the run's record.
 */
export async function previewsRead(page: Page, root: Locator, id: string, surface: 'app' | 'page'): Promise<Record<string, unknown>> {
  const card = root.locator(`article[data-sheet-question="${id}"]`);
  const preview = card.locator('[data-sheet-preview]');
  await expect(card, `${id}’s card`).toBeVisible({ timeout: 20_000 });
  const fg = await page.evaluate(() => {
    const probe = document.createElement('span');
    document.body.append(probe);
    probe.style.color = 'var(--fg)';
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  const address = surface === 'app' ? /^maws-artifact:\/\/[0-9a-f]{32}\/frame\.html$/ : /^http:\/\/sealed-frame\.localhost:\d+\/[A-Za-z0-9_-]{43}$/;
  const read: Record<string, unknown> = { surface };
  for (const label of ['Columns', 'Cards'] as const) {
    await card.getByRole('radio', { name: new RegExp(`^${label}`) }).click();
    await expect(preview, `${label}’s preview shown`).toHaveAttribute('data-sheet-preview', label);
    const frame = preview.locator('iframe');
    await expect(frame, `${label}’s preview in a frame`).toHaveCount(1, { timeout: 20_000 });
    await expect(frame).toHaveAttribute('src', address);
    await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    await expect(frame.contentFrame().locator('#word'), `${label}’s script wrote its word`).toHaveText(LIVE_HTML.words[label], { timeout: 20_000 });
    const height = () => frame.evaluate((element) => Math.round(element.getBoundingClientRect().height));
    const content = () => frame.contentFrame().locator('html').evaluate(() => Math.ceil(document.documentElement.getBoundingClientRect().height));
    await expect.poll(async () => (await height()) === (await content()), { timeout: 10_000, message: `${label}’s frame as tall as its content` }).toBe(true);
    const drawn = { height: await height(), color: await frame.contentFrame().locator('body').evaluate((body) => getComputedStyle(body).color) };
    expect(drawn.height, `${label}’s frame grown past its first 16 px`).toBeGreaterThan(16);
    expect(drawn.color, `${label}’s text in the surface’s --fg`).toBe(fg);
    read[label] = { ...drawn, word: LIVE_HTML.words[label], src: surface === 'app' ? 'maws-artifact token' : 'sealed-frame ticket', whole: await frameDrawn(frame, label, { whole: true }) };
  }
  await card.getByRole('radio', { name: /^Plain/ }).click();
  await expect(preview).toHaveAttribute('data-sheet-preview', 'Plain');
  await expect(preview, 'the Markdown preview’s block as its text').toContainText(LIVE_HTML.markdownBlock);
  await expect(preview.locator('iframe')).toHaveCount(0);
  await expect(card, 'the context’s block as its text').toContainText(LIVE_HTML.contextBlock);
  expect(await page.locator('#live-md, #live-context').count(), 'no element of either block').toBe(0);
  read.text = { markdown: true, context: true };
  return read;
}

/**
 * Acceptance 21's sentences on a question's files, read on one surface before its previews (`root` the app's side sheet
 * or the page's body): the picture placed by a Markdown image drawn where it stands in the context, from an address the
 * surface made, at its own size; the recording placed beside it a tile that has loaded nothing, which at its press is a
 * player from an address the surface made, decoded and playing; and the recording not placed in its row, collapsed and
 * saying video. What it read is returned, for the run's record.
 */
export async function placedRead(root: Locator, id: string): Promise<Record<string, unknown>> {
  const card = root.locator(`article[data-sheet-question="${id}"]`);
  await expect(card, `${id}’s card`).toBeVisible({ timeout: 20_000 });
  const context = card.locator('[data-sheet-markdown]').first();
  const picture = context.locator('[data-attached-as="placed"] img');
  await expect(picture, 'the picture drawn where it was placed').toHaveAttribute('src', /^blob:/, { timeout: 20_000 });
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => [image.complete, image.naturalWidth, image.naturalHeight]), { timeout: 10_000, message: 'the picture decoded at its own size' }).toEqual([true, 160, 90]);
  const tile = context.getByRole('button', { name: /^Play / });
  await expect(tile, 'the placed recording a tile where it was placed').toContainText('run.webm');
  await expect(context.locator('video'), 'nothing of the recording loaded before its press').toHaveCount(0);
  await tile.click();
  const video = context.locator('video');
  await expect(video, 'the player’s source an address the surface made').toHaveAttribute('src', /^blob:/, { timeout: 20_000 });
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState), { timeout: 15_000, message: 'the recording loaded' }).toBeGreaterThanOrEqual(2);
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 15_000, message: 'the recording plays' }).toBeGreaterThan(0);
  const played = await video.evaluate((element: HTMLVideoElement) => ({ sources: element.querySelectorAll('source').length, width: element.videoWidth, height: element.videoHeight }));
  expect(played.sources, 'the address the player’s one source').toBe(0);
  const rows = card.locator('[data-sheet-reference]');
  await expect(rows, 'one row: the placed files have none').toHaveCount(1);
  await expect(rows).toHaveAttribute('data-sheet-reference', SHEET_MEDIA.mp4.id);
  const head = rows.getByRole('button').first();
  await expect(head, 'the recording not placed: its row, saying video').toHaveText(/recordings\/run\.mp4\s*video/);
  await expect(head, 'its viewer collapsed').toHaveAttribute('aria-expanded', 'false');
  await expect(rows.locator('[data-reference-body], video')).toHaveCount(0);
  return { picture: 'blob: 160x90', played, row: 'recordings/run.mp4, collapsed' };
}

/**
 * The scenes' picture of a surface: Columns picked again, as the owner would come back to it, and drawn whole before the
 * picture (`frameDrawn`, whole: scrolled wholly into view, its window at its place's height, its last line painted); what was read the moment its
 * script had written its word, and once drawn, is returned for the run's record.
 */
export async function columnsPictured(page: Page, card: Locator, path: string): Promise<Record<string, unknown>> {
  await card.getByRole('radio', { name: /^Columns/ }).click();
  const frame = card.locator('[data-sheet-preview] iframe');
  await expect(frame.contentFrame().locator('#word')).toHaveText(LIVE_HTML.words.Columns, { timeout: 20_000 });
  const atOnce = await frameReading(frame);
  const drawn = await frameDrawn(frame, 'Columns picked again', { whole: true }); // the press scrolls its option into view, not the frame under it
  await page.screenshot({ path, animations: 'disabled', caret: 'hide' });
  return { atOnce, drawn };
}

/**
 * The page the scenes read their question on: a private `mawsd` of the run's own, its sheet page on a port the system
 * picks, over the scratch's configuration and sminos homes, with a profile of its own under the scratch root, so it is
 * paired to the same scratch machine the app reads. No engine runs under it (MAWS_ENGINE_REPLAY), and its door is the
 * checkout's `sminos`. Its end is handed to `own` the moment it is spawned, before anything of it can fail: the daemon
 * asked to stop, then every process naming its profile (the engine host it detached among them) ended and waited for by
 * processes.ts's `endProfileProcesses`, which throws naming any that outlive it.
 */
export interface PageDaemon {
  url: string; // http://sheet.localhost:<port>
  open(page: Page, session: string): Promise<void>; // the session's sheet, the browser paired first
}

const MAWSD = join(REPO_ROOT, 'out/main/mawsd.js');
/** Refuses before anything is started where the page's daemon or its bundle is not built. */
function pageBuilt(): void {
  if (!existsSync(MAWSD) || !existsSync(join(REPO_ROOT, 'out/sheet-page/index.html'))) throw new Error('the page needs out/main/mawsd.js and out/sheet-page/ built (scripts/e2e-build.sh plain; pnpm --filter sheet-page build)');
}

/** The page a running `mawsd` serves, once it listens: its address, and a browser paired by the code its own command
 * prints. `env` names the daemon's profile (MAWS_USER_DATA); `ended` answers why it is gone, or null while it runs. */
async function listeningPage(env: Record<string, string>, ended: () => string | null = () => null): Promise<PageDaemon> {
  const cli = (...args: string[]) =>
    new Promise<{ code: number; out: string }>((done) => execFile(process.execPath, [MAWSD, ...args], { env, timeout: 30_000 }, (error, out) => done({ code: error ? Number((error as { code?: unknown }).code ?? 1) : 0, out })));
  const url = await until('the page to listen', 60_000, async () => {
    const why = ended();
    if (why !== null) throw new Error(why);
    const { code, out } = await cli('status', '--json');
    if (code !== 0) return null;
    const page = (JSON.parse(out) as { sheetPage?: { state?: string; url?: string | null } }).sheetPage;
    return page?.state === 'listening' && page.url ? page.url : null;
  });
  return {
    url,
    async open(page, session) {
      await page.goto(`${url}/s/${session}`);
      const { code, out } = await cli('sheet', 'pair');
      if (code !== 0) throw new Error(`mawsd sheet pair exited ${code}`);
      await page.getByLabel('Then type the code it prints:').fill(out.split('\n')[0]!);
      await page.getByRole('button', { name: 'Pair', exact: true }).click();
      await page.getByRole('banner').waitFor();
    },
  };
}

/** The page served by the app's own `mawsd` (its launch given MAWS_SHEET_PAGE=1 and MAWS_SHEET_PORT=0), the daemon that
 * runs the profile's sessions: what a person's browser is paired to. */
export async function appsPage(s: { home: string; userData: string; config: string; sminosHome: string }): Promise<PageDaemon> {
  pageBuilt();
  return listeningPage({ PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: process.env.LANG ?? 'en_US.UTF-8', HOME: s.home, SHELL: '/bin/sh', MAWS_USER_DATA: s.userData, CLAUDE_CONFIG_DIR: s.config, SMINOS_HOME: s.sminosHome, MAWS_E2E: '1' });
}

/** Records, from now on, each different reading of the page's sheet: its cards (a question's, an outcome's) and its
 * empty line, as text. An outcome stands on a card only until it is delivered, which a poll can miss. */
export async function watchSheet(page: Page): Promise<{ seen(): Promise<{ at: string; cards: string[] }[]> }> {
  await page.evaluate((empty) => {
    const seen: { at: string; cards: string[] }[] = [];
    const read = () => {
      const cards = Array.from(document.querySelectorAll<HTMLElement>('article[data-sheet-question], [data-sheet-outcome]'), (el) => `${el.dataset.sheetOutcome === undefined ? 'question' : 'outcome'} ${el.innerText.replace(/\s+/g, ' ').trim()}`);
      if (document.body.innerText.includes(empty)) cards.push(empty);
      if (JSON.stringify(cards) !== JSON.stringify(seen.at(-1)?.cards)) seen.push({ at: new Date().toISOString(), cards });
    };
    read();
    new MutationObserver(read).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    (globalThis as { __sheetSeen?: unknown }).__sheetSeen = seen;
  }, SHEET_WORDS.empty);
  return { seen: () => page.evaluate(() => (globalThis as unknown as { __sheetSeen: { at: string; cards: string[] }[] }).__sheetSeen) };
}

export async function pageDaemon(s: { root: string; home: string; config: string; sminosHome: string; sminos: string }, own: (what: string, run: () => unknown) => void): Promise<PageDaemon> {
  pageBuilt();
  const profile = join(s.root, 'page-profile');
  mkdirSync(profile, { recursive: true });
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    LANG: process.env.LANG ?? 'en_US.UTF-8',
    HOME: s.home,
    SHELL: '/bin/sh', // the login shell the daemon captures: the scratch's, never the runner's
    MAWS_USER_DATA: profile,
    CLAUDE_CONFIG_DIR: s.config,
    SMINOS_HOME: s.sminosHome,
    MAWS_SHEET_PAGE: '1',
    MAWS_SHEET_PORT: '0',
    MAWS_E2E: '1',
    MAWS_ENGINE_REPLAY: '1',
    MAWS_SMINOS_CLI: s.sminos,
  };
  let output = '';
  const child = spawn(process.execPath, ['--disable-sigusr1', MAWSD, 'run', '--private', '--dir', join(profile, 'mawsd')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout!.on('data', (chunk: Buffer) => void (output += chunk.toString()));
  child.stderr!.on('data', (chunk: Buffer) => void (output += chunk.toString()));
  own('the page’s mawsd', async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((done) => child.once('exit', () => done()));
      child.kill('SIGTERM');
      const late = setTimeout(() => child.kill('SIGKILL'), 10_000);
      await exited;
      clearTimeout(late);
    }
    await endProfileProcesses(profile);
  });
  return listeningPage(env, () => (child.exitCode === null ? null : `the page's mawsd exited ${child.exitCode}: ${output.slice(-2_000)}`));
}
