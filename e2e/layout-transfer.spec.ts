// P4-B3's cross-surface transfer end to end (docs/doperpowers/plans/2026-10-20-p4-b3-layout.md, M6; since session tabs,
// docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 1, a move changes a tab's place and nothing else),
// collected by the bare `pnpm e2e` (`e2e:default`, the product build, MAWS_HARNESS=0): a document's tab dragged from the
// main space to the right sidebar and back, each with an edit typed just before the drop, the edit present exactly once
// after it (in the editor and in what the host exports), the page's first visible block and the selection as they were, in
// the same view. Drags are Playwright's mouse over Chromium's HTML5 drag and drop; the rest of a transfer is the units'
// (src/renderer/src/shell/transfer.test.ts, transfer-drag.test.tsx and transfer-file.test.tsx).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { localRef } from './support/address';
import { launchMaws, type MawsLaunch } from './support/launch';
import { sidebarRow } from './support/sidebar';
import { drag } from './support/drag';
import { mainTabById, pinSurfaceForSessions, sideColumn, surface } from './support/shell';

type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };

async function ok<T>(page: Page, name: string, input?: unknown): Promise<T> {
  const result = (await page.evaluate(([n, i]) => (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<unknown> } }).maws.invoke(n as string, i), [name, input] as const)) as Result<T>;
  if (!result.ok) throw new Error(`${name} failed: ${result.error.code} ${result.error.message}`);
  return result.value;
}

// The panel's harness scenario (C8a): two synthetic sessions main serves, so a session's panel can hold tools.
const SESSIONS = 'stub:test/fixtures/panel/harness-sessions.json';
const PARAGRAPHS = 60;
const line = (k: number) => `Paragraph ${k}: a line of its own.`;

let launch: MawsLaunch | null = null;
let userData: string | null = null;

test.beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'maws-e2e-transfer-'));
});
test.afterEach(async () => {
  await launch?.cleanup();
  launch = null;
  if (userData) rmSync(userData, { recursive: true, force: true });
  userData = null;
});

// The product over the scenario on this test's profile, its window wide enough for a session and an editor side by side.
async function start(): Promise<Page> {
  launch = await launchMaws({ userData: userData!, env: { MAWS_HARNESS: '0', MAWS_SESSION_SOURCE: SESSIONS } });
  const { page, app } = launch;
  await expect.poll(async () => (await ok<{ state: string }>(page, 'engine.hostState')).state, { timeout: 20_000, message: 'the engine host is ready' }).toBe('ready');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((win) => !win.isDestroyed())!.setContentSize(1440, 860));
  await page.waitForFunction(() => window.innerWidth === 1440 && window.innerHeight === 860);
  return page;
}

const mainRegion = (page: Page) => page.locator('[data-region="main"]');
const panelRegion = (page: Page) => page.locator('[data-region="panel"]');
// UX2 owner ruling: pane-owned tabs render in the single chrome row, outside the main region's DOM.
const mainTab = async (page: Page, artifactId: string) => mainTabById(page, `artifact:${await localRef(page)}:${artifactId}`);
const inMain = (page: Page, artifactId: string) => mainRegion(page).locator(`[data-artifact-tab="${artifactId}"]`);
// the document's own tab in the right sidebar: its body and its tab
const inSide = (page: Page, artifactId: string) => panelRegion(page).locator(`[data-artifact-tab="${artifactId}"]`);
const sideTabOf = async (page: Page, artifactId: string) => sideColumn(page).locator(`[data-side-strip] [data-tab-id="artifact:${await localRef(page)}:${artifactId}"]`);
const editorIn = (scope: Locator) => scope.locator('.ds-doc .ProseMirror').first();

// Harness A's space, its Artifacts tool on its list in the right sidebar, shown in every session.
async function pinArtifactsTool(page: Page): Promise<void> {
  await (await sidebarRow(page, 'Harness A')).click();
  await pinSurfaceForSessions(page, 'Artifacts');
  await expect(surface(page, 'artifacts').locator('[data-artifacts-list]')).toBeVisible();
}

// A document of PARAGRAPHS lines, opened from the library in a main tab (and typed there).
async function documentInMain(page: Page, title: string): Promise<string> {
  const { artifact } = await ok<{ artifact: { id: string } }>(page, 'artifacts.create', { kind: 'document', title });
  await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
  await page.locator('[data-library]').getByRole('article', { name: title, exact: true }).click({ timeout: 15_000 });
  const editor = editorIn(inMain(page, artifact.id));
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  for (let k = 1; k <= PARAGRAPHS; k++) {
    await page.keyboard.insertText(line(k));
    if (k < PARAGRAPHS) await page.keyboard.press('Enter');
  }
  await expect(editor.locator(':scope > p').filter({ hasText: line(PARAGRAPHS) })).toHaveCount(1);
  await durable(inMain(page, artifact.id));
  return artifact.id;
}

// Every edit of the replica behind the editor under `scope` acknowledged by the host.
async function durable(scope: Locator): Promise<void> {
  const unsaved = () =>
    editorIn(scope).evaluate((el) => {
      const editor = (el as HTMLElement & { editor?: { extensionManager: { extensions: Array<{ name: string; options: { hold?: { base: { state(): { unsaved: number } } } } }> } } }).editor;
      return editor?.extensionManager.extensions.find((extension) => extension.name === 'collaboration')?.options.hold?.base.state().unsaved ?? -1;
    });
  await expect.poll(unsaved, { timeout: 10_000, message: 'every edit acknowledged by the host' }).toBe(0);
}

// The page scrolled so paragraph `k` is its first visible block, flush with its top.
async function scrollTo(scope: Locator, k: number): Promise<void> {
  await scope.locator('.ds-doc').first().evaluate((page, text) => {
    const block = Array.from(page.querySelectorAll<HTMLElement>('.ProseMirror > p')).find((p) => p.textContent?.startsWith(text))!;
    page.scrollTop += block.getBoundingClientRect().top - page.getBoundingClientRect().top;
  }, `Paragraph ${k}:`);
  await expect.poll(() => firstBlock(scope)).toMatch(new RegExp(`^Paragraph ${k}:`));
}

// The text of the page's first block whose bottom is below the page's top.
const firstBlock = (scope: Locator) =>
  scope
    .locator('.ds-doc')
    .first()
    .evaluate((page) => {
      const top = page.getBoundingClientRect().top;
      return Array.from(page.querySelectorAll<HTMLElement>('.ProseMirror > *')).find((block) => block.getBoundingClientRect().bottom > top + 1)?.textContent ?? null;
    });

// The selection as the block's text up to the caret (the editor's own state, so a blurred editor answers too).
const caretContext = (scope: Locator) =>
  editorIn(scope).evaluate((el) => {
    const editor = (el as HTMLElement & { editor?: { state: { selection: { empty: boolean; $from: { parent: { textContent: string }; parentOffset: number } } } } }).editor!;
    const { empty, $from } = editor.state.selection;
    return { empty, before: $from.parent.textContent.slice(0, $from.parentOffset) };
  });

// The caret at the end of paragraph `k` (a click past its text; the End key would scroll the page, smoothly, to its end),
// and `text` typed there; answers once the page has stopped scrolling.
async function typeAtEndOf(page: Page, scope: Locator, k: number, text: string): Promise<void> {
  const paragraph = editorIn(scope).locator(':scope > p').filter({ hasText: `Paragraph ${k}:` });
  const box = (await paragraph.boundingBox())!;
  await paragraph.click({ position: { x: box.width - 2, y: box.height / 2 } });
  await page.keyboard.insertText(text);
  await stillAt(scope);
}

// The page's scroll at rest: the same offset over two reads a tenth of a second apart (its scrolls are smooth).
async function stillAt(scope: Locator): Promise<void> {
  const offset = () => scope.locator('.ds-doc').first().evaluate((page) => page.scrollTop);
  let last = Number.NaN;
  await expect
    .poll(async () => {
      const now = await offset();
      const still = now === last;
      last = now;
      return still;
    }, { intervals: [100], message: 'the page at rest' })
    .toBe(true);
}

const occurrences = (text: string, of: string) => text.split(of).length - 1;

// What the host holds: the document exported as Markdown (main's export service reads the host's current revision).
async function hostText(page: Page, artifactId: string): Promise<string> {
  const { path } = await ok<{ path: string }>(page, 'artifacts.export', { artifactId, format: 'md' });
  return readFileSync(path, 'utf8');
}

// One view for as long as the page holds it: a mark on its element is gone once it is mounted again.
const mark = (scope: Locator) => editorIn(scope).evaluate((element) => void ((element as HTMLElement & { marked?: true }).marked = true));
const marked = (scope: Locator) => editorIn(scope).evaluate((element) => (element as HTMLElement & { marked?: true }).marked === true);

test('a document’s tab moves to the right sidebar and back by drag: the edit typed just before each drop is there once; the view, its first visible block and the selection stay', async () => {
  test.setTimeout(120_000);
  const page = await start();
  await pinArtifactsTool(page); // the right sidebar open, a place to drop on
  const id = await documentInMain(page, 'B3 transfer');
  const panel = panelRegion(page);
  await mark(inMain(page, id));

  await test.step('main space → right sidebar: the tab onto the sidebar, "Right sidebar" shown over it', async () => {
    await scrollTo(inMain(page, id), 20);
    await typeAtEndOf(page, inMain(page, id), 24, ' main-edit');
    const shown = await firstBlock(inMain(page, id)); // where the reader is as the drag starts
    expect(shown, 'a page scrolled into the document').toMatch(/^Paragraph (1\d|2\d):/);
    await drag(page, await mainTab(page, id), panel, panel.locator('[data-side-drop-target]').getByText('Right sidebar', { exact: true }));
    const side = inSide(page, id);
    await expect(side).toBeVisible();
    await expect((await sideTabOf(page, id)).getByRole('tab')).toHaveAttribute('aria-selected', 'true');
    await expect(await mainTab(page, id), 'the tab is in one place').toHaveCount(0);
    await expect(inMain(page, id)).toHaveCount(0);
    expect(await marked(side), 'the same view').toBe(true);
    await expect(editorIn(side)).toContainText(line(PARAGRAPHS));
    expect(occurrences((await editorIn(side).textContent())!, 'main-edit'), 'the edit once in the editor').toBe(1);
    await expect.poll(() => firstBlock(side), 'the first visible block as it was').toBe(shown);
    expect(await caretContext(side), 'the caret after the edit').toEqual({ empty: true, before: `${line(24)} main-edit` });
    await durable(side);
    expect(occurrences(await hostText(page, id), 'main-edit'), 'the edit once at the host').toBe(1);
  });

  await test.step('right sidebar → main space: the tab onto the main pane, "Main space" shown over it', async () => {
    const side = inSide(page, id);
    await scrollTo(side, 30);
    await typeAtEndOf(page, side, 33, ' side-edit');
    const shown = await firstBlock(side);
    expect(shown, 'a page scrolled into the document').toMatch(/^Paragraph (2\d|3\d):/);
    const pane = mainRegion(page).locator('[data-pane-drop-target="0"]');
    await drag(page, await sideTabOf(page, id), mainRegion(page).locator('[data-pane="0"] > [role="tabpanel"]'), pane.getByText('Main space', { exact: true }));
    await expect(inMain(page, id)).toBeVisible();
    await expect(await mainTab(page, id)).toHaveAttribute('aria-selected', 'true');
    await expect(await sideTabOf(page, id), 'the tab is in one place').toHaveCount(0);
    await expect(panel.locator('[data-artifacts-list]'), 'the sidebar’s other tab in view').toBeVisible();
    const tab = inMain(page, id);
    expect(await marked(tab), 'the same view').toBe(true);
    const text = (await editorIn(tab).textContent())!;
    expect([occurrences(text, 'main-edit'), occurrences(text, 'side-edit')], 'each edit once in the editor').toEqual([1, 1]);
    await expect.poll(() => firstBlock(tab), 'the first visible block as it was').toBe(shown);
    expect(await caretContext(tab), 'the caret after the edit').toEqual({ empty: true, before: `${line(33)} side-edit` });
    await durable(tab);
    const host = await hostText(page, id);
    expect([occurrences(host, 'main-edit'), occurrences(host, 'side-edit')], 'each edit once at the host').toEqual([1, 1]);
  });
  expect(launch!.consoleErrors(), 'the console stays free of errors').toEqual([]);
});
