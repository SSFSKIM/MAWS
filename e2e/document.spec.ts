// The document editor in the product app (M8 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md, "Proves (e2e,
// product)"; `pnpm e2e:document-app`, the product build, MAWS_HARNESS=0): a document the owner creates opens through L's
// registry in an `artifact` main tab and in the panel's Artifacts tool as two replicas of one host doc, each typing
// reaching the other; the X32 header says Reconnecting… across a host restart, after which the typing still lands;
// Save version adds a named version, and Restore brings it back with the banner. The header's Export prints on the page
// the owner set and saves where they choose (P3-F; main's save seam under the e2e, MAWS_E2E_SAVE_PATH), and exports the
// version a preview shows; an uploaded image renders through the `maws-artifact:` scheme under the app's CSP, and
// ⌘-click on a link reaches main's opener. The web-page export draws each block as the editor does (U10b), and a comment
// sent to main reaches the session (U5a). A comment through a copy, a cut, a drag and a restore, who a suggestion is
// credited to, and the page an agent sets are the unit suites' (src/artifacts/document, src/engine-host/tool-server).
// Every launch's userData is its own directory under /tmp; windows are never shown (the e2e quiet mode).
import { addDocumentSection } from './support/document-sections';
import { mainTab, openArtifactInPanel, openArtifactReplicaInPanel } from './support/shell';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchMaws, type MawsLaunch } from './support/launch';
import { sidebarRow } from './support/sidebar';
import { join } from 'node:path';
import { blocksOf, PerfSeam, type ReadResult } from './support/document-scale';
import { readAnchoredMessage } from '../src/shared/anchor/message'; // UX wave U5a
import { FIRST_REPLY, invoke, PARENT, startSessionCase, value } from './support/library-session'; // UX wave U5a
import { SideJournal } from './support/side-replay'; // UX wave U5a

type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };

async function ok<T>(page: Page, name: string, input?: unknown): Promise<T> {
  const result = (await page.evaluate(([n, i]) => (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<unknown> } }).maws.invoke(n as string, i), [name, input] as const)) as Result<T>;
  if (!result.ok) throw new Error(`${name} failed: ${result.error.code} ${result.error.message}`);
  return result.value;
}
const hostState = (page: Page) => ok<{ state: string; pid: number | null }>(page, 'engine.hostState');

let launch: MawsLaunch | null = null;
let userData: string | null = null;

test.afterEach(async () => {
  await launch?.cleanup();
  launch = null;
  if (userData) rmSync(userData, { recursive: true, force: true });
  userData = null;
});

// The panel's harness scenario (C8a): two synthetic sessions main serves, so a session's panel can hold tools.
const SESSIONS = 'stub:test/fixtures/panel/harness-sessions.json';

// `agentSeam`: the engine host answers an agent's calls (`PerfSeam`). `env`: more of the launch's environment.
async function start(agentSeam = false, env: Record<string, string> = {}): Promise<Page> {
  mkdirSync('/tmp/maws-harness/a', { recursive: true }); // session A's directory in the scenario
  userData = mkdtempSync('/tmp/maws-e2e-document-');
  launch = await launchMaws({ userData, env: { MAWS_HARNESS: '0', MAWS_SESSION_SOURCE: SESSIONS, ...(agentSeam ? { MAWS_DOCUMENT_PERF: '1' } : {}), ...env } });
  const { page } = launch;
  await expect.poll(async () => (await hostState(page)).state, { timeout: 20_000, message: 'the engine host is ready' }).toBe('ready');
  return page;
}

// The owner's document, opened from the library in an `artifact` main tab.
async function openInMain(page: Page, title: string): Promise<{ id: string; main: Locator }> {
  const { artifact } = await ok<{ artifact: { id: string } }>(page, 'artifacts.create', { kind: 'document', title });
  await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
  await page.locator('[data-library]').getByRole('article', { name: title, exact: true }).click({ timeout: 15_000 });
  const main = page.locator(`[data-artifact-tab="${artifact.id}"]`);
  await expect(main.locator('.ds-doc .ProseMirror')).toBeVisible({ timeout: 15_000 });
  return { id: artifact.id, main };
}

// The session whose space the document is opened in, shown first: what the library opens is a tab of the space shown.
async function selectPanelSession(page: Page): Promise<void> {
  await (await sidebarRow(page, 'Harness A')).click();
}

// A second replica of the document, in the right sidebar's Artifacts tool, beside its tab in the main area.
async function openReplica(page: Page, artifactId: string): Promise<Locator> {
  const beside = await openArtifactReplicaInPanel(page, artifactId);
  await expect(beside.locator('.ds-doc .ProseMirror')).toBeVisible({ timeout: 15_000 });
  return beside;
}

// The durability barrier: the replica behind the editor under `scope` has nothing the host has not acknowledged (the
// header's saved word is not one: it says Saving… only after edits have waited 500 ms).
async function durable(scope: Locator): Promise<void> {
  const unsaved = () =>
    scope
      .locator('.ds-doc .ProseMirror')
      .first()
      .evaluate((el) => {
        const editor = (el as HTMLElement & { editor?: { extensionManager: { extensions: Array<{ name: string; options: { hold?: { base: { state(): { unsaved: number } } } } }> } } }).editor;
        return editor?.extensionManager.extensions.find((extension) => extension.name === 'collaboration')?.options.hold?.base.state().unsaved ?? -1;
      });
  await expect.poll(unsaved, { timeout: 10_000, message: 'every edit acknowledged by the host' }).toBe(0);
}

// Every state the header's saved slot showed since this call, in order, each by its words: the drawn words, or (the
// word cut, P23 and P24) the name of the ring or the dot drawn in their place, so a save in flight reads "Saving…".
async function watchSaved(page: Page, header: Locator): Promise<() => Promise<string[]>> {
  const handle = await header.elementHandle();
  await page.evaluate((row) => {
    const seen: string[] = [];
    (window as unknown as { __saved: string[] }).__saved = seen;
    const read = () => {
      const slot = row!.querySelector('[data-header-saved]');
      const text = slot?.textContent || slot?.querySelector('[role="progressbar"], [role="img"]')?.getAttribute('aria-label') || '';
      if (seen.at(-1) !== text) seen.push(text);
    };
    read();
    new MutationObserver(read).observe(row!, { subtree: true, childList: true, characterData: true });
  }, handle);
  return () => page.evaluate(() => (window as unknown as { __saved: string[] }).__saved);
}

test('a document opens in a main tab and in the panel as two replicas; the header follows a host restart; History saves, lists and restores; the floating session reserves space beside the document when wide and overlays only when narrow', async () => {
  test.setTimeout(150_000);
  const page = await start();
  await selectPanelSession(page);
  const { id, main } = await openInMain(page, 'Launch plan');
  const record = await openReplica(page, id);
  const mainText = main.locator('.ds-doc .ProseMirror');
  const panelText = record.locator('.ds-doc .ProseMirror');
  const mainHeader = page.locator('[data-region="main"] [data-editor-header]');
  const panelHeader = page.locator('[data-region="panel"] [data-editor-header]');
  await expect(mainHeader.locator('[data-header-title]')).toHaveText('Launch plan');
  await expect(panelHeader.locator('[data-header-title]')).toHaveText('Launch plan');

  await test.step('typing in one replica reaches the other, both ways', async () => {
    await mainText.click();
    await page.keyboard.type('Typed in the main tab.');
    await expect(panelText).toContainText('Typed in the main tab.', { timeout: 10_000 });
    await panelText.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' And in the panel.');
    await expect(mainText).toContainText('Typed in the main tab. And in the panel.', { timeout: 10_000 });
  });

  await test.step('across a host restart the header says Reconnecting…, and what was typed meanwhile lands', async () => {
    await expect(mainHeader.locator('[data-header-saved]')).toHaveText('All changes saved', { timeout: 10_000 });
    const seen = await watchSaved(page, mainHeader);
    const { pid } = await hostState(page);
    process.kill(pid!, 'SIGKILL');
    await expect.poll(seen, { timeout: 10_000, message: 'reconnecting' }).toContain('Reconnecting…');
    await mainText.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Written while the host was down.');
    await expect.poll(async () => (await hostState(page)).pid, { timeout: 30_000, message: 'the host restarts' }).not.toBe(pid);
    await expect(mainHeader.locator('[data-header-saved]')).toHaveText('All changes saved', { timeout: 30_000 });
    await expect(panelText).toContainText('Written while the host was down.', { timeout: 30_000 });
  });

  await test.step('History lists A’s versions, Save version adds a named one, Restore brings it back with the banner', async () => {
    await mainHeader.getByRole('button', { name: 'Save version' }).click();
    const rail = main.getByRole('complementary', { name: 'Version history' });
    await rail.getByRole('textbox', { name: 'Version name' }).fill('Before the cut');
    await rail.getByRole('textbox', { name: 'What changed' }).fill('The draft as reviewed.');
    await rail.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(rail.getByRole('button', { name: /^Version Before the cut/ })).toBeVisible({ timeout: 10_000 });
    const listed = await ok<{ versions: { kind: string; label?: string; note?: string }[] }>(page, 'artifacts.versions', { artifactId: id });
    expect(listed.versions).toContainEqual(expect.objectContaining({ kind: 'named', label: 'Before the cut', note: 'The draft as reviewed.' }));
    // every version A keeps is a row once the folded runs are opened
    for (const fold of await rail.getByRole('button', { name: /^\d+ more versions?$/ }).all()) await fold.click();
    await expect(rail.getByRole('button', { name: /^Version / })).toHaveCount(listed.versions.length);

    // the rail closes from the header, then the text after the version goes and comes back by Restore
    await main.getByRole('toolbar', { name: 'Formatting', exact: true }).getByRole('button', { name: 'Version history', exact: true }).click();
    await expect(rail).toBeHidden();
    await mainText.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Doomed sentence.');
    await expect(panelText).toContainText('Doomed sentence.', { timeout: 10_000 });
    await durable(main);
    await main.getByRole('toolbar', { name: 'Formatting', exact: true }).getByRole('button', { name: 'Version history', exact: true }).click();
    await rail.getByRole('button', { name: /^Version Before the cut/ }).click();
    const bar = main.getByRole('toolbar', { name: 'Version preview' });
    await expect(bar).toBeVisible({ timeout: 10_000 });
    await expect(mainHeader.locator('[data-header-saved]')).toHaveText('Read-only');
    await bar.getByRole('button', { name: 'Restore this version' }).click();
    await main.getByRole('alertdialog', { name: 'Restore this version?' }).getByRole('button', { name: 'Restore' }).click();
    await expect(main.getByRole('status', { name: 'Restored' })).toContainText('Restored from Before the cut', { timeout: 15_000 });
    await expect(mainText).not.toContainText('Doomed sentence.', { timeout: 15_000 });
    await expect(panelText).not.toContainText('Doomed sentence.', { timeout: 15_000 });
    await expect(mainText).toContainText('Written while the host was down.');
    const restored = await ok<{ versions: { kind: string; label?: string }[] }>(page, 'artifacts.versions', { artifactId: id });
    expect(restored.versions).toContainEqual(expect.objectContaining({ kind: 'restore', label: 'Restored from Before the cut' }));
  });

  expect(launch!.consoleErrors(), 'the console stays free of errors').toEqual([]);

  await test.step('WR #12: the floating session reserves document space when wide and overlays only when narrow', async () => {
    const resize = (width: number) => launch!.app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]!.setSize(width, 900), width);
    await resize(1600);
    await mainTab(page, /^Harness A/).click();
    const panel = page.locator('[data-region="panel"]');
    await panel.getByRole('button', { name: 'Float conversation over surface' }).click();
    const card = panel.getByRole('region', { name: 'Session card' });
    const column = record.locator('[data-document-session-column]');
    await expect(column).toBeVisible();
    await expect(card).toHaveAttribute('data-floating-card', 'column');
    const sheet = record.locator('.ds-doc').first();
    await expect.poll(async () => {
      const doc = (await sheet.boundingBox())!;
      const chat = (await card.boundingBox())!;
      return Math.round(doc.x + doc.width) <= Math.round(chat.x);
    }, { message: 'the reading sheet does not extend underneath the conversation' }).toBe(true);
    await resize(1100);
    await expect(column).toHaveCount(0);
    await expect(card).toHaveAttribute('data-floating-card', 'card');
    await expect(record.locator('.ProseMirror')).toBeVisible();
  });
});

// The number of pages a PDF holds (Chromium writes each page object uncompressed) and its first page's size in points.
function pdfPages(bytes: Buffer): { pages: number; width: number; height: number } {
  const text = bytes.toString('latin1');
  const pages = text.match(/\/Type\s*\/Page(?![s\w])/g)?.length ?? 0;
  const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(text);
  return { pages, width: Math.round(Number(box?.[1])), height: Math.round(Number(box?.[2])) };
}

// A 2 × 2 PNG, red and blue, as a person would pick from disk.
const TWO_BY_TWO_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DwnwEIGBgYGBgYAAAy7QL+1Hdq+wAAAABJRU5ErkJggg==', 'base64');

// P3-F (F7; F1, the owner's N.3: "링크는 안열리고 cmd+click에도 컴포넌트가 선택됨"). Under MAWS_E2E main's opener logs
// `openExternal <url>` in place of the system browser.
test('the Export menu prints a paged PDF on the page chosen and saves it where the owner chooses, and exports the version a preview shows; the service writes Markdown, HTML, DOCX and PNG; an uploaded image renders under the app’s CSP; ⌘-click on a link reaches main’s opener', async () => {
  test.setTimeout(180_000);
  const saved = mkdtempSync('/tmp/maws-e2e-document-saved-'); // P3-F (F7): where main's save seam puts the menu's exports
  const openLog = join(saved, 'open.log');
  try {
    const page = await start(false, { MAWS_E2E_SAVE_PATH: saved, MAWS_E2E_OPEN_LOG: openLog });
    const { id, main } = await openInMain(page, 'Quarterly plan');
    const mainHeader = page.locator('[data-region="main"] [data-editor-header]');
    const mainText = main.locator('.ds-doc .ProseMirror');

    // three tabs, each a page of its own in print
    await mainText.click();
    await page.keyboard.type('The launch waits for the review.');
    for (const words of ['Budget notes for October.', '안녕하세요, 팀 여러분.']) {
      await addDocumentSection(main);
      await expect(main.locator('.ds-doc .ProseMirror')).toHaveText('', { timeout: 10_000 });
      await main.locator('.ds-doc .ProseMirror').click();
      await page.keyboard.type(words);
    }
    await durable(main);

    // P3-F (F7): the header's Export menu reaches A's service and saves where the owner chooses, the toast saying where
    const pick = async (label: string) => {
      await mainHeader.getByRole('button', { name: 'Export', exact: true }).click();
      await page.getByRole('menuitem', { name: label, exact: true }).click();
    };
    const savedFile = (name: string) => join(saved, name);
    const appears = (name: string, check: (bytes: Buffer) => boolean) =>
      expect.poll(() => (existsSync(savedFile(name)) ? check(readFileSync(savedFile(name))) : false), { timeout: 60_000, message: `${name} saved` }).toBe(true);
    // UX wave U10b (§B.5 of docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md): the page is the document's own,
    // chosen among the menu's checked items; its formats send no size, so PDF then prints on A4
    await mainHeader.getByRole('button', { name: 'Export', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'A4', exact: true }).click();
    await mainHeader.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.getByRole('menuitemcheckbox', { name: 'A4', exact: true })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('menuitemcheckbox', { name: 'Letter', exact: true })).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    await pick('PDF (.pdf)');
    await appears('Quarterly plan.pdf', (bytes) => bytes.subarray(0, 5).toString('latin1') === '%PDF-');
    expect(pdfPages(readFileSync(savedFile('Quarterly plan.pdf')))).toEqual({ pages: 3, width: 595, height: 842 });
    await expect(page.getByRole('region', { name: /^Notifications/ }).getByText(`Saved to ${savedFile('Quarterly plan.pdf')}`).first()).toBeVisible();

    // the other formats through the service's own command (the library's and the menu's route)
    const exported = async (format: string) => {
      const { path } = await ok<{ path: string; revision: number }>(page, 'artifacts.export', { artifactId: id, format });
      return readFileSync(path);
    };
    const md = (await exported('md')).toString('utf8');
    expect(md).toContain('The launch waits for the review.');
    expect(md).toContain('안녕하세요, 팀 여러분.');
    expect(md).not.toMatch(/\^[0-9a-z]{8}/); // no block ids in the file

    const html = (await exported('html')).toString('utf8');
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('Budget notes for October.');
    expect(html).not.toContain('var(--ds-');

    const png = await exported('png');
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(1280);
    expect(png.readUInt32BE(20)).toBeGreaterThan(240);

    const docx = await exported('docx');
    expect(docx.subarray(0, 2).toString('latin1')).toBe('PK');

    await test.step('P3-F (8.2, F7): during a version preview the menu exports that version', async () => {
      await ok(page, 'artifacts.saveVersion', { artifactId: id, label: 'Three tabs' });
      await main.locator('.ds-doc .ProseMirror').click(); // the third tab, the one shown
      await page.keyboard.press('End');
      await page.keyboard.type(' Added after the version.');
      await durable(main);
      await main.getByRole('toolbar', { name: 'Formatting', exact: true }).getByRole('button', { name: 'Version history', exact: true }).click();
      const rail = main.getByRole('complementary', { name: 'Version history' });
      await rail.getByRole('button', { name: /^Version Three tabs/ }).click();
      const bar = main.getByRole('toolbar', { name: 'Version preview' });
      await expect(bar).toBeVisible({ timeout: 10_000 });
      await expect(mainHeader.locator('[data-header-saved]')).toHaveText('Read-only');
      await pick('Markdown (.md)');
      await appears('Quarterly plan.md', (bytes) => bytes.toString('utf8').includes('안녕하세요, 팀 여러분.'));
      expect(readFileSync(savedFile('Quarterly plan.md'), 'utf8'), 'the version shown, not the live document').not.toContain('Added after the version.');

      await rail.getByRole('button', { name: 'Close version history', exact: true }).click();
      await expect(bar).toBeHidden();
    });

    const text = main.locator('.ds-doc .ProseMirror');
    await test.step('an image uploaded as an asset renders through the maws-artifact scheme', async () => {
      await text.click();
      await main.getByLabel('Image file').setInputFiles({ name: 'two.png', mimeType: 'image/png', buffer: TWO_BY_TWO_PNG });
      const img = text.getByRole('img', { name: 'two.png' });
      await expect(img).toHaveAttribute('src', /^maws-artifact:/, { timeout: 15_000 });
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : -1)), { timeout: 15_000, message: 'the image loaded' }).toBe(2);
    });

    await test.step('⌘-click on a link hands it to main’s opener, a plain click opens nothing', async () => {
      type LinkRoot = HTMLElement & { editor: { commands: { insertContentAt(position: number, value: string): boolean } } };
      await text.evaluate((el) => (el as LinkRoot).editor.commands.insertContentAt(0, '<p>Read <a href="https://example.com/brief">the brief</a> and <a href="https://example.com/notes">the notes</a>.</p>'));
      await text.locator('a[href="https://example.com/brief"]').click(); // places the caret: its line would come before the next
      await text.locator('a[href="https://example.com/notes"]').click({ modifiers: ['ControlOrMeta'] });
      await expect.poll(() => (existsSync(openLog) ? readFileSync(openLog, 'utf8').split('\n').filter(Boolean) : [])).toEqual(['openExternal https://example.com/notes']);
    });
    expect(launch!.consoleErrors(), 'the console stays free of errors').toEqual([]);
  } finally {
    rmSync(saved, { recursive: true, force: true });
  }
});

// ---- UX wave U10b: the export's spacing (A3; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md, M3) --------

// What a page draws of its blocks, read the same way in the editor and in the exported page: each top-level block of
// `content` (its tag, its height, its left edge from the content box's and its width) and the gap above it, from the
// block before; and the content box's width. Blocks the editor draws for itself (ProseMirror's own widgets) are left out.
type DrawnBlocks = { width: number; blocks: Array<{ tag: string; height: number; left: number; width: number; gap: number | null }> };
function drawnBlocks({ content, skip }: { content: string; skip?: string }): DrawnBlocks {
  const root = document.querySelector(content) as HTMLElement;
  const style = getComputedStyle(root);
  const box = root.getBoundingClientRect();
  const left = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
  const width = root.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const children = Array.from(root.children).filter((child) => !(skip && child.matches(skip)) && !Array.from(child.classList).some((name) => name.startsWith('ProseMirror-')) && child.getBoundingClientRect().height > 0);
  let bottom: number | null = null;
  const blocks = children.map((shown) => {
    // the editor may wrap a table in a box of its own (the table's node view): the table is the block either way
    const child = shown.tagName === 'DIV' && shown.firstElementChild?.tagName === 'TABLE' ? shown.firstElementChild : shown;
    const rect = child.getBoundingClientRect();
    const gap = bottom === null ? null : rect.top - bottom;
    bottom = rect.bottom;
    const tag = child.tagName.toLowerCase() + (child.getAttribute('data-type') ? `[${child.getAttribute('data-type')}]` : '');
    return { tag, height: rect.height, left: rect.left - left, width: rect.width, gap };
  });
  return { width, blocks };
}

// The exported page loaded in a window of this app at `width` CSS px (a hidden one, as the export's own capture is), and
// its blocks read by `drawnBlocks` under `content`.
async function exportedBlocks(app: MawsLaunch['app'], path: string, width: number, content: string, skip?: string): Promise<DrawnBlocks> {
  const script = `(${drawnBlocks.toString()})(${JSON.stringify({ content, skip })})`;
  return app.evaluate(
    async ({ BrowserWindow }, { path, width, script }) => {
      const window = new BrowserWindow({ show: false, useContentSize: true, width, height: 3_000, webPreferences: { javascript: true } });
      try {
        await window.loadFile(path);
        await window.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
        return (await window.webContents.executeJavaScript(script)) as DrawnBlocks;
      } finally {
        window.destroy();
      }
    },
    { path, width, script },
  );
}

// Each block's height, left edge and width and each gap, the editor's against the export's, where they differ by half a
// pixel or more.
function spacingDifferences(editor: DrawnBlocks, exported: DrawnBlocks): string[] {
  const out: string[] = [];
  if (Math.abs(editor.width - exported.width) >= 0.5) out.push(`content width: editor ${editor.width}, export ${exported.width}`);
  if (editor.blocks.length !== exported.blocks.length) out.push(`blocks: editor ${editor.blocks.map((b) => b.tag).join(' ')}; export ${exported.blocks.map((b) => b.tag).join(' ')}`);
  editor.blocks.forEach((drawn, i) => {
    const there = exported.blocks[i];
    if (!there) return;
    for (const field of ['height', 'left', 'width', 'gap'] as const) {
      const [a, b] = [drawn[field], there[field]];
      if (a === null || b === null) continue;
      if (Math.abs(a - b) >= 0.5) out.push(`block ${i} (${drawn.tag} / ${there.tag}) ${field}: editor ${a.toFixed(1)}, export ${b.toFixed(1)}`);
    }
  });
  return out;
}

const SPACING_MD = [
  '# Spacing review',
  'The planning group meets on Thursday to settle the order of the agenda and the room.',
  '- Book the north room\n- Send the agenda\n- Print the handouts',
  '| Item | Owner |\n| --- | --- |\n| Budget | Ana |\n| Venue | Leo |',
  '> Bring the numbers from the last quarter.',
  '- [ ] Draft the slides\n- [x] Confirm the date',
  '## Next steps',
  'Each owner sends a short note by Friday.',
].join('\n\n');
const SECTION_MD = (n: number) => [`## Section ${n} notes`, `The second section keeps its own list, number ${n}.`, '- First point\n- Second point', '> A quoted line inside the section.'].join('\n\n');

// The export's page takes the editor's spacing (L1; the owner's answer of 2026-11-15 to the card "PDF spacing"; the
// architect's ruling of 2026-11-15: per block kind, the block's height and its inline box): the web-page export of a
// document holding a heading, a paragraph, a list, a table, a blockquote and a checklist, loaded in a page, draws each
// block as the editor draws it and the same gap between each pair; and a two-tab document's blocks inside each tab's
// section, as the editor draws that tab.
test('UX wave U10b (A3): the web-page export draws each block, its height, left edge and width, and each gap as the editor does, in a one-tab and a two-tab document; an agent’s suggestion lands only on Accept, and Reject keeps the document', async () => {
  test.setTimeout(180_000);
  const page = await start(true);
  const seam = new PerfSeam(join(userData!, 'document-perf'));
  await expect.poll(() => existsSync(join(seam.dir, 'in'))).toBe(true);
  const agent = 'document-spacing-agent';
  const firstBlock = async (artifact: string, tab?: string) => {
    const read = await seam.call<ReadResult & { tabs?: Array<{ id: string }> }>(agent, 'artifact_read', { artifact, ...(tab && { tab }) });
    expect(read.isError, read.text).toBe(false);
    return { block: [...blocksOf(read.result!.markdown).keys()][0]!, tabs: read.result!.tabs ?? [] };
  };
  const write = async (artifact: string, block: string, markdown: string) => {
    const edit = await seam.call(agent, 'artifact_edit', { artifact, baseRevision: 'last', ops: [{ op: 'replace_block', id: block, markdown }] });
    expect(edit.isError, edit.text).toBe(false);
  };
  const editorOf = (main: Locator) => main.locator('.ds-doc .ProseMirror').first();
  const measureEditor = async (id: string) => page.evaluate(drawnBlocks, { content: `[data-region="main"] [data-artifact-tab="${id}"] .ds-doc .ProseMirror` });
  const containerWidth = (main: Locator) => main.locator('.ds-doc').first().evaluate((el) => (el as HTMLElement).clientWidth);
  const exportOf = async (id: string) => value(await invoke(page, 'artifacts.export', { artifactId: id, format: 'html' })).path;
  const report: Record<string, { editor: DrawnBlocks; exported: DrawnBlocks }> = {};

  // one tab: every block kind
  const one = await openInMain(page, 'Spacing review');
  await one.main.locator('[data-editor="live"]').fill('Draft.'); // a block the agent's read names
  await durable(one.main);
  const first = await firstBlock(one.id);
  await write(one.id, first.block, SPACING_MD);
  await expect(editorOf(one.main)).toContainText('Each owner sends a short note by Friday.', { timeout: 15_000 });
  await durable(one.main);
  const width = await containerWidth(one.main);
  report['one tab'] = { editor: await measureEditor(one.id), exported: await exportedBlocks(launch!.app, await exportOf(one.id), width, 'article.doc-content') };
  expect(report['one tab'].editor.blocks.map((b) => b.tag), 'the blocks the scene compares').toEqual(['h1', 'p', 'ul', 'table', 'blockquote', 'ul[taskList]', 'h2', 'p']);

  // two tabs: each tab's blocks inside its section of the export, as the editor draws that tab
  const two = await openInMain(page, 'Two sections');
  await addDocumentSection(two.main);
  await expect.poll(async () => (await firstBlock(two.id)).tabs.length, { message: 'the second tab' }).toBe(2);
  const { tabs } = await firstBlock(two.id);
  for (const [k, tab] of tabs.entries()) {
    await two.main.locator(`[role="tab"][data-tab-id="${tab.id}"]`).click();
    await two.main.locator('[data-editor="live"]').fill(`Draft ${k + 1}.`);
    await durable(two.main);
    await write(two.id, (await firstBlock(two.id, tab.id)).block, SECTION_MD(k + 1));
  }
  await durable(two.main);
  const twoPath = await exportOf(two.id);
  const twoWidth = await containerWidth(two.main);
  for (const [k, tab] of tabs.entries()) {
    await two.main.locator(`[role="tab"][data-tab-id="${tab.id}"]`).click();
    await expect(editorOf(two.main)).toContainText(`number ${k + 1}.`, { timeout: 10_000 });
    report[`tab ${k + 1} of two`] = { editor: await measureEditor(two.id), exported: await exportedBlocks(launch!.app, twoPath, twoWidth, `section.doc-tab:nth-of-type(${k + 1})`, '.doc-tab-title') };
  }
  await test.info().attach('spacing.json', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
  const differences = Object.fromEntries(Object.entries(report).map(([name, { editor, exported }]) => [name, spacingDifferences(editor, exported)]));
  expect(differences, 'the export draws every block and gap as the editor does (spacing.json has the measures)').toEqual({ 'one tab': [], 'tab 1 of two': [], 'tab 2 of two': [] });

  expect(launch!.consoleErrors()).toEqual([]);

  // D14: an agent's proposal leaves the live document as it was until Accept, and Reject keeps it so
  await test.step('suggestions: Accept brings one into the document, Reject keeps the document’s content', async () => {
    const { id, main } = await openInMain(page, 'Suggestion review');
    const live = main.locator('[data-editor="live"]');
    await live.fill('Original.');
    await durable(main);
    const { block } = await firstBlock(id);
    const content = () => live.evaluate((el) => JSON.stringify((el as HTMLElement & { editor: { getJSON(): unknown } }).editor.getJSON()));
    const suggest = async (markdown: string) => {
      const edit = await seam.call(agent, 'artifact_edit', { artifact: id, baseRevision: 'last', ops: [{ op: 'insert', after: block, markdown }], mode: 'suggest' });
      expect(edit.isError, edit.text).toBe(false);
    };
    const original = await content();
    await suggest('Proposed by the agent.');
    await expect(main.getByLabel('Suggested document')).toContainText('Proposed by the agent.');
    expect(await content()).toBe(original);
    await main.getByRole('button', { name: 'Accept suggestion 1', exact: true }).click();
    await expect(live).toContainText('Proposed by the agent.');
    const accepted = await content();
    await firstBlock(id); // the agent reads what was accepted before it proposes again
    await suggest('Reject this proposal.');
    await expect(main.getByLabel('Suggested document')).toContainText('Reject this proposal.');
    expect(await content()).toBe(accepted);
    await main.getByRole('button', { name: 'Reject suggestion 1', exact: true }).click();
    await expect(main.getByRole('button', { name: 'Reject suggestion 1', exact: true })).toHaveCount(0);
    expect(await content()).toBe(accepted);
  });
});

// ---- UX wave U5a: a document's comment sent to the main conversation (A3, A2) -----------------------------------------

// docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, M8. A live parent on C3's replay transport (the library's
// session case, support/library-session.ts: its first turn, then the turn the comment opens), the owner's document in
// the right sidebar beside it. The open-comment count does not move for a card opened and closed unsent, and
// rises by one once the comment is sent; the card's place then says where it went. Beside its own session the card
// names no session (decision 16: "Session: <title>" only when the receiving session is not the one the main area shows;
// e2e/document-standalone.spec.ts shows the line for a document in a tab of its own).

// The editor element's Tiptap editor, as `durable` reads it: its document, its selection and its edits not yet acknowledged.
type EditorRoot = HTMLElement & {
  editor?: {
    state: { doc: { descendants(f: (node: { type: { name: string }; textContent: string; nodeSize: number }, pos: number) => boolean | void): void; textBetween(from: number, to: number, separator: string): string }; selection: { from: number; to: number } };
    extensionManager: { extensions: Array<{ name: string; options: { hold?: { base: { state(): { unsaved: number } } } } }> };
  };
};

// Selects `quote` inside the editor's paragraph `index` (a DOM selection the editor reads, as a person's drag would set).
// P3-F (tracker row 277): first the editor's own document holds the paragraph the page shows and the host has
// acknowledged every edit, so none of the editor's own transactions (the last typed key's flush, the binding's answer to
// it) lands between the range and the editor's read of it and puts the caret back; then the editor's selection, not
// only the page's, holds the quote (Comment reads the editor's).
async function selectIn(text: Locator, index: number, quote: string): Promise<void> {
  await expect
    .poll(
      () =>
        text.evaluate((root, at) => {
          const editor = (root as EditorRoot).editor;
          if (!editor) return 'no editor on the element';
          const paragraphs: string[] = [];
          editor.state.doc.descendants((node) => {
            if (node.type.name === 'paragraph') paragraphs.push(node.textContent);
          });
          const unsaved = editor.extensionManager.extensions.find((extension) => extension.name === 'collaboration')?.options.hold?.base.state().unsaved ?? 0;
          return paragraphs[at] === root.querySelectorAll('p')[at]?.textContent && unsaved === 0 ? 'settled' : `paragraph "${paragraphs[at]}", ${unsaved} unacknowledged`;
        }, index),
      { timeout: 10_000, message: 'the editor holds the paragraph shown and the host has acknowledged every edit' },
    )
    .toBe('settled');
  await text.evaluate(
    (root, [at, q]) => {
      const p = root.querySelectorAll('p')[at as number]!;
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
      const whole = nodes.map((n) => n.data).join('');
      const start = whole.indexOf(q as string);
      if (start < 0) throw new Error(`no "${q}" in paragraph ${at}: "${whole}"`);
      const point = (offset: number): [Text, number] => {
        let left = offset;
        for (const n of nodes) {
          if (left <= n.data.length) return [n, left];
          left -= n.data.length;
        }
        throw new Error('offset past the paragraph');
      };
      const range = document.createRange();
      range.setStart(...point(start));
      range.setEnd(...point(start + (q as string).length));
      (root as HTMLElement).focus();
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    },
    [index, quote] as const,
  );
  await expect
    .poll(() =>
      text.evaluate((root) => {
        const editor = (root as EditorRoot).editor!;
        const { from, to } = editor.state.selection;
        return { page: getSelection()?.toString() ?? '', editor: editor.state.doc.textBetween(from, to, '\n') };
      }),
    )
    .toEqual({ page: quote, editor: quote });
}

const U5A_QUOTE = 'Friday';
const U5A_COMMENT = 'Is Friday still the date?';
const U5A_REPLY = 'Read the comment: Friday stands.';

test('UX wave U5a: a document’s count ignores a card opened and closed unsent and rises by one when its comment is sent to main; the card’s place says where it went', async () => {
  test.setTimeout(180_000);
  const c = await startSessionCase((cwd) => {
    const parent = new SideJournal(PARENT, cwd);
    parent.turn(FIRST_REPLY); // the case's first prompt
    parent.turn(U5A_REPLY); // the comment's message
    return [parent];
  });
  try {
    const { page, maws, parent } = c;
    const { artifact } = value(await invoke(page, 'artifacts.create', { kind: 'document', title: 'Launch notes' }));
    const record = await openArtifactInPanel(page, artifact.id); // the main area on the parent, the document beside it
    const panel = page.locator('[data-region="panel"]');
    const text = record.locator('.ds-doc .ProseMirror');
    await expect(text).toBeVisible({ timeout: 15_000 });
    await text.click();
    await page.keyboard.type('The launch moves to Friday.');
    await expect(text.locator('p')).toHaveText(['The launch moves to Friday.']);
    const count = panel.getByText(/^\d+ open comments?$/); // the header's count, its meaning its words and its tooltip
    const card = page.locator('[data-comment-card]');
    const addComment = record.getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name: 'Add comment', exact: true });
    await expect(count, 'before any comment').toHaveCount(0);

    // a card opened and closed unsent: the count never moves, and Close withdraws the comment's mark
    await selectIn(text, 0, U5A_QUOTE);
    await addComment.click();
    await expect(card).toHaveAttribute('data-anchor-locator', U5A_QUOTE);
    await expect(text.locator('[data-thread]'), 'the unsent comment’s mark').toHaveCount(1);
    await expect(count, 'an unsent card is no comment').toHaveCount(0);
    await expect(card.locator('[data-card-parent]'), 'beside its own session the card names none').toHaveCount(0);
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(card).toHaveCount(0);
    await expect(text.locator('[data-thread]'), 'Close withdrew it').toHaveCount(0);
    await expect(count, 'after Close').toHaveCount(0);

    // sent to main: one message in the parent, the place's line, and the count at one
    await selectIn(text, 0, U5A_QUOTE);
    await addComment.click();
    await expect(card).toHaveAttribute('data-anchor-locator', U5A_QUOTE);
    await card.getByRole('textbox', { name: 'Comment' }).fill(U5A_COMMENT);
    await card.getByRole('checkbox', { name: 'Send to main' }).check();
    const listed = value(await invoke(page, 'session.list', {})).sessions.find((row) => row.appId === parent)?.title.text ?? '';
    await card.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(card).toHaveCount(0);
    await expect(record.locator('[data-sent-note]'), 'the card’s place says where it went').toHaveText(`Sent to ${listed.trim() === '' ? 'New chat' : listed}`);
    await expect(panel.getByText('1 open comment', { exact: true }).first()).toBeVisible();
    const users = () =>
      readdirSync(join(maws.userData, 'engine-host', 'journal', parent))
        .filter((name) => name.endsWith('.jsonl'))
        .sort()
        .flatMap((name) => readFileSync(join(maws.userData, 'engine-host', 'journal', parent, name), 'utf8').split('\n').filter(Boolean))
        .map((line) => JSON.parse(line) as { direction: string; frame: { type?: string; message?: { content: { type: string; text?: string }[] } } })
        .filter((row) => row.direction === 'out' && row.frame.type === 'user');
    await expect.poll(() => users().length, { timeout: 20_000, message: 'the comment reached the parent' }).toBe(2);
    const content = users()[1]!.frame.message!.content;
    expect(content.map((block) => block.type)).toEqual(['text']);
    const read = readAnchoredMessage(content[0]!.text!);
    expect(read?.comments.map(({ anchor, text: words }) => ({ kind: anchor.kind, locator: anchor.locator, text: words }))).toEqual([{ kind: 'artifact-comment', locator: U5A_QUOTE, text: U5A_COMMENT }]);
    await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: parent as never })).turn, { timeout: 20_000, message: 'the comment’s turn ended' }).toBeNull();
    await expect(page.locator('[data-region="main"] [data-transcript-scroller]').getByText(U5A_REPLY)).toBeVisible({ timeout: 20_000 });
    expect(maws.consoleErrors()).toEqual([]);
  } finally {
    await c.cleanup();
  }
});
