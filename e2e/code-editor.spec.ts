// E5's editor end to end (E5 execution document, Acceptance 2 and 3), run by `pnpm e2e:code` beside the code tools spec
// over the harness build: the product in stub mode over the scratch repository. Typing goes through CodeMirror's content
// element, the disk is read with `readFileSync` after each save, an external change is a `writeFileSync` on the scratch
// file, and its notice is awaited with the measured wait. UX wave U6b-1 (Interfaces §G): a file opens beside the chat,
// so its tab is the side column's (`sideFileTab`): the dot and the quit question are read on that tab. The notice's other
// answers, the merge view's and the conflict view's own controls are `tools/code/editor`'s unit tests'.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { menu, openInViewer, sideFileTab, withProduct, type Product } from './support/code-product';
import { expectDrawnWhole } from './support/editor-notice';
import { test } from './support/launch';
import { MEASURED_WAIT_MS } from './support/latency';

const APP = 'src/app.ts';
const TYPED = '// typed by the owner';
const MINE = '// typed over a change on disk';

const read = (p: Product, relative: string) => readFileSync(p.scratch.path(relative), 'utf8');
const write = (p: Product, relative: string, content: string) => writeFileSync(p.scratch.path(relative), content);
// `text` with its line `n` (1-based) replaced.
const withLine = (text: string, n: number, line: string) => text.split('\n').map((l, i) => (i === n - 1 ? line : l)).join('\n');

const fileTab = sideFileTab;
const controls = (viewer: Locator) => viewer.locator('[data-editor-controls]');
const barButton = (viewer: Locator, name: string) => controls(viewer).getByRole('button', { name, exact: true });
const lineTexts = (viewer: Locator) => viewer.locator('.cm-content .cm-line').allTextContents();

async function openEditor(p: Product, relative: string): Promise<Locator> {
  const viewer = await openInViewer(p, relative);
  await expect(viewer).toHaveAttribute('data-editable', 'true');
  await expect(viewer.locator('.cm-content')).toHaveAttribute('contenteditable', 'true');
  return viewer;
}

// The owner types a line above the document's first, through the editor's content element.
async function typeAtTop(p: Product, viewer: Locator, text: string): Promise<void> {
  await viewer.locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } }); // in the line's left padding: its start
  await p.page.keyboard.type(text);
  await p.page.keyboard.press('Enter');
  await expect(viewer).toHaveAttribute('data-dirty', 'true');
}

async function expectDirtyTab(page: Page, name: string, dirty: boolean): Promise<void> {
  const tab = fileTab(page, name);
  if (dirty) {
    await expect(tab).toHaveAttribute('data-dirty', 'true');
    await expect(tab.getByRole('img', { name: 'Unsaved changes' })).toHaveText('•');
  } else {
    await expect(tab).not.toHaveAttribute('data-dirty');
    await expect(tab.getByRole('img', { name: 'Unsaved changes' })).toHaveCount(0);
  }
}

async function awaitNotice(viewer: Locator): Promise<void> {
  const notice = viewer.locator('[data-theirs-notice="notice"]');
  await expect(notice).toHaveText('Changed on disk', { timeout: MEASURED_WAIT_MS });
  await expectDrawnWhole(notice, 'at the width the scene has');
  await expect(viewer).toHaveAttribute('data-theirs', 'notice');
}

// Every `Updated` notice the viewer draws, from now on.
async function recordUpdated(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const w = window as unknown as { __updated: number };
    w.__updated = 0;
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of Array.from(record.addedNodes))
          if (node instanceof Element && (node.matches('[data-file-viewer] [data-updated]') || node.querySelector('[data-file-viewer] [data-updated]'))) w.__updated++;
    }).observe(document.body, { subtree: true, childList: true });
  });
  return () => page.evaluate(() => (window as unknown as { __updated: number }).__updated);
}

// How many loads of the viewer's entry have completed, landing anything or not (`data-loads`).
const loads = async (viewer: Locator) => Number(await viewer.getAttribute('data-loads'));

// Every load since `before` (the count read before the act) is over, whatever it did: the count of completed loads
// moved past it and none is in flight (`data-pending`), since one write can raise two events and so two overlapping
// loads, and the older one's completion alone leaves the newer in flight.
const loadsSettledPast = (viewer: Locator, before: number, message: string) =>
  expect
    .poll(async () => ({ completed: (await loads(viewer)) > before, pending: await viewer.getAttribute('data-pending') }), { timeout: MEASURED_WAIT_MS, message })
    .toEqual({ completed: true, pending: '0' });
const ownReloadDone = (viewer: Locator, before: number) => loadsSettledPast(viewer, before, 'the own save’s re-reads completed');

test.describe('the editor in stub mode over a scratch repository', () => {
  test('edits and saves through File › Save file and the bar, with no Updated for its own save; follows a change on disk; a save over a changed file opens the merge view, and Save writes the resolution', async () => {
    test.setTimeout(120_000);
    await withProduct(async (p) => {
      const original = read(p, APP);
      const viewer = await openEditor(p, APP);
      await expect(viewer).toHaveAttribute('data-dirty', 'false');
      await expectDirtyTab(p.page, 'app.ts', false);
      const updated = await recordUpdated(p.page);

      await typeAtTop(p, viewer, TYPED);
      await expectDirtyTab(p.page, 'app.ts', true);
      await expect(barButton(viewer, 'Save')).toBeVisible();
      const beforeMenuSave = await loads(viewer);
      await menu(p.maws, 'file.save');
      await expect.poll(() => read(p, APP)).toBe(`${TYPED}\n${original}`);
      await expect(viewer).toHaveAttribute('data-dirty', 'false');
      await expectDirtyTab(p.page, 'app.ts', false);
      await expect(controls(viewer)).toHaveCount(0);
      // Each save's re-read is waited out before the next save, so no later count can be an earlier save's.
      await ownReloadDone(viewer, beforeMenuSave);
      expect(await updated(), 'no Updated notice for the menu’s save').toBe(0);

      await typeAtTop(p, viewer, `${TYPED}, again`);
      await expectDirtyTab(p.page, 'app.ts', true);
      const beforeBarSave = await loads(viewer);
      await barButton(viewer, 'Save').click();
      await expect.poll(() => read(p, APP)).toBe(`${TYPED}, again\n${TYPED}\n${original}`);
      await expect(viewer).toHaveAttribute('data-dirty', 'false');
      await expectDirtyTab(p.page, 'app.ts', false);

      // The own save's re-read has completed (the count of completed loads moved), so whatever it drew is drawn: its
      // hash matched the saved one, so nothing was.
      await ownReloadDone(viewer, beforeBarSave);
      expect(await updated(), 'no Updated notice for the own saves').toBe(0);
      await expect(viewer.locator('[data-updated]')).toHaveCount(0);
      expect((await lineTexts(viewer)).slice(0, 2)).toEqual([`${TYPED}, again`, TYPED]);

      // The recorder's control: another writer's change to the clean tab is followed, with exactly one Updated, by a
      // load the count shows, so a zero above cannot come from a recorder or a counter that sees nothing.
      const beforeExternal = await loads(viewer);
      write(p, APP, `// changed on disk\n${read(p, APP)}`);
      await expect.poll(updated, { timeout: MEASURED_WAIT_MS, message: 'an external change draws Updated' }).toBe(1);
      await loadsSettledPast(viewer, beforeExternal, 'the external change’s loads are counted and none is in flight');
      expect(await updated(), 'exactly one Updated for the external change').toBe(1);
      await expect.poll(async () => (await lineTexts(viewer))[0]).toBe('// changed on disk');
      await expect(viewer.locator('[data-updated]')).toHaveCount(1);

      // Unsaved edits, then another change on disk: Save from the notice, the stale baseline's hash answers conflict, and
      // the merge view opens on mine against the disk's, nothing written.
      const base = read(p, APP);
      await typeAtTop(p, viewer, MINE);
      const theirs = withLine(base, 20, '// changed on disk at line 20');
      write(p, APP, theirs);
      await awaitNotice(viewer);
      await barButton(viewer, 'Save').click();
      await expect(viewer).toHaveAttribute('data-theirs', 'merge');
      const changes = viewer.locator('[data-merge-changes]');
      await expect(changes).toHaveText('2 changes'); // the word cut (T342): the count beside ↑ ↓
      const chunks = viewer.locator('.cm-deletedChunk');
      await expect(chunks).toHaveCount(2);
      expect(read(p, APP), 'nothing written by the conflicting save').toBe(theirs);

      // The first chunk is the typed line, which the disk lacks: Take theirs drops it; the rest stays mine.
      await chunks.first().getByRole('button', { name: 'Take theirs' }).click();
      await expect(changes).toHaveText('1 change');
      await expect(viewer.locator('.cm-content')).not.toContainText(MINE);
      await chunks.first().getByRole('button', { name: 'Keep mine' }).click();
      await expect(changes).toHaveText('0 changes');
      await barButton(viewer, 'Save').click();
      await expect.poll(() => read(p, APP), { message: 'the resolution: the disk’s first lines, mine at line 20' }).toBe(base);
      await expect(viewer).toHaveAttribute('data-theirs', '');
      await expect(viewer).toHaveAttribute('data-dirty', 'false');
    });
  });

  // M5 (the owner's ruling of 2026-10-06): the quit question names the unsaved files and offers Save all, Quit anyway
  // and Cancel, answered here through MAWS_E2E_QUIT_ANSWER (no native dialog), the quit made as C12's e2e makes it.
  test('quitting with a dirty tab: Cancel keeps the app and the dirty tab, Save all saves the file to disk and the app exits', async () => {
    await withProduct(async (p) => {
      const original = read(p, APP);
      const viewer = await openEditor(p, APP);
      await typeAtTop(p, viewer, TYPED);
      const lines = guardLines(p.maws);
      await answerQuitWith(p.maws, 'cancel');
      try {
        await quit(p.maws);
        await expect.poll(lines, { message: 'the question named the unsaved file and was cancelled' }).toContainEqual(expect.stringMatching(/^quit-guard: 1 unsaved file(, .+)?, auto-answered cancel$/));
        expect(p.maws.app.process().exitCode, 'the app is still running').toBeNull();
        await expectDirtyTab(p.page, 'app.ts', true);
        await expect(viewer).toHaveAttribute('data-dirty', 'true');
        expect(read(p, APP), 'nothing was saved').toBe(original);
      } finally {
        await answerQuitWith(p.maws, 'save_all'); // the next quit's answer, the teardown's when the case failed above
      }

      const child = p.maws.app.process();
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      await quit(p.maws);
      await exitWithin(exited, 20_000, lines);
      expect(lines()).toContainEqual(expect.stringMatching(/^quit-guard: 1 unsaved file(, .+)?, auto-answered save_all$/));
      expect(read(p, APP), 'Save all wrote the document').toBe(`${TYPED}\n${original}`);
    });
  });
});

// ---- M5: the quit, as e2e/c12-quit.spec.ts drives it -----------------------------------------------------------------------

// The guard's stderr lines from now on (`quit-guard: …`, `quit-report: …`).
function guardLines(maws: Product['maws']): () => string[] {
  let text = '';
  maws.app.process().stderr?.on('data', (chunk) => (text += String(chunk)));
  return () => text.split('\n').filter((line) => line.startsWith('quit-guard:') || line.startsWith('quit-report:'));
}

const quit = (maws: Product['maws']) => maws.app.evaluate(({ app }) => app.quit());

// The answer the guard gives under MAWS_E2E.
const answerQuitWith = (maws: Product['maws'], answer: 'cancel' | 'save_all') =>
  maws.app.evaluate((_electron, a) => {
    process.env.MAWS_E2E_QUIT_ANSWER = a;
  }, answer);

// The app's exit, bounded so a quit that never comes fails here with the guard's own lines instead of the test timeout.
async function exitWithin(exited: Promise<void>, ms: number, lines: () => string[]): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`MAWS did not quit within ${ms} ms; the guard said: ${JSON.stringify(lines())}`)), ms)));
  try {
    await Promise.race([exited, late]);
  } finally {
    clearTimeout(timer);
  }
}
