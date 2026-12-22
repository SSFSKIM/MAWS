// E5's editor end to end (E5 execution document, Interfaces *Scratch additions and the e2e cases*, Acceptance 2 and 3),
// run by `pnpm e2e:code` beside the code tools spec over the harness build: the product in stub mode over the scratch
// repository, each case in its own launch. Typing goes through CodeMirror's content element, the disk is read with
// `readFileSync` after each save, an external change is a `writeFileSync` on the scratch file, and its notice is
// awaited with the measured wait. The last case scans both themes for other-theme colours and, under MAWS_E5_SHOTS=1
// (E11 W-E: a gate run leaves the committed evidence alone), writes the six screenshots of the editor, the merge view
// and the conflict view into the evidence directory. UX wave U6b-1 (Interfaces §G): a file opens beside the chat, so its
// tab is the side column's (`sideFileTab`): the dot, the close question and the quit question are read on that tab.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { menu, openInViewer, otherThemeColours, sideFileTab, withProduct, type Product } from './support/code-product';
import { CONFLICT_BLOCK, MERGE_LINES } from './support/code-scratch';
import { expectDrawnWhole, expectDrawnWholeAtBothWidths } from './support/editor-notice';
import { clickRevealed } from './support/hover';
import { REPO_ROOT, test } from './support/launch';
import { MEASURED_WAIT_MS } from './support/latency';
import { mainTabById, openSettings, openSurface, settingsDialog, surface } from './support/shell';
import { addressed } from './support/address'; // UX wave U3b, landing 2 (M7's spike)
import { addressOf } from './support/browser-scene'; // UX wave U3b, landing 2 (M7's spike)
import { startBrowserServer } from './support/browser-server'; // UX wave U3b, landing 2 (M7's spike)
import { activeElementOf, expectNoSessionBar, findBar, findField, focusWindowPage, listOffset, pickTranscriptRow, pressTranscriptKey, tintsSeen, watchTints, type TranscriptKey } from './support/find'; // UX wave U3b, landing 2 (M11)
import { FIND_SESSION_TURNS, NEEDLE, withFindSession, type FindSession } from './support/find-session'; // UX wave U3b, landing 2 (M11)
import { sidebarRow } from './support/sidebar'; // UX wave U3b, landing 2 (M11)

const APP = 'src/app.ts';
const MERGE = 'conflicts/merge.ts';
const TYPED = '// typed by the owner';
const SHOTS = process.env.MAWS_E5_SHOTS === '1' ? join(REPO_ROOT, 'docs/doperpowers/evidence/p1-e5/shots') : null;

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

const frames = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

test.describe('the editor in stub mode over a scratch repository', () => {
  test('edits and saves through File › Save file and the bar, with no Updated for its own save', async () => {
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
    });
  });

  // UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, §I; B8 and decision 17): ⌘[ and
  // ⌘] are Go ▸ Back and Forward, so the editor's keymap holds no binding for them and they change nothing in the text;
  // Tab and ⇧Tab still indent. Each key pressed on its own in the editor on an indented line (src/app.ts's second,
  // "  const v2 = 2;"), the line and the dirty flag read after two frames, so neither key's change can be undone by the
  // other's; ⇧Tab then un-indents the same line, marking the file dirty, and Tab indents it again, read by the same
  // readers (the control). Playwright's keys reach the page and not the menu (support/menu.ts), so no step is taken here.
  test('⌘[ and ⌘] change nothing in a file; Tab and ⇧Tab indent', async () => {
    await withProduct(async (p) => {
      const viewer = await openEditor(p, APP);
      const second = viewer.locator('.cm-content .cm-line').nth(1);
      await expect(second).toHaveText('  const v2 = 2;');
      await second.click();
      await p.page.keyboard.press('End');
      for (const [key, name] of [['Meta+BracketLeft', '⌘['], ['Meta+BracketRight', '⌘]']] as const) {
        await p.page.keyboard.press(key);
        await frames(p.page);
        expect((await lineTexts(viewer))[1], `${name} leaves the line as it was`).toBe('  const v2 = 2;');
        await expect(viewer, `${name} leaves the file clean`).toHaveAttribute('data-dirty', 'false');
      }

      await p.page.keyboard.press('Shift+Tab');
      await expect.poll(async () => (await lineTexts(viewer))[1], { message: '⇧Tab un-indents the line' }).toBe('const v2 = 2;');
      await expect(viewer, 'and the file is dirty').toHaveAttribute('data-dirty', 'true');
      await p.page.keyboard.press('Tab');
      await expect.poll(async () => (await lineTexts(viewer))[1], { message: 'Tab indents it again' }).toBe('  const v2 = 2;');
    });
  });

  // Board 973: ⌥⌘↓ (CodeMirror's addCursorBelow) adds a caret on the next line rather than moving the one there is, so
  // End takes both carets to their lines' ends and a typed character lands on both lines, and only there.
  test('⌥⌘↓ adds a caret below; a typed character lands on both lines', async () => {
    await withProduct(async (p) => {
      const viewer = await openEditor(p, APP);
      const lines = viewer.locator('.cm-content .cm-line');
      await expect(lines.nth(1)).toHaveText('  const v2 = 2;');
      await expect(lines.nth(2)).toHaveText('  const v3 = 3;');
      await lines.nth(1).click();
      await p.page.keyboard.press('Alt+Meta+ArrowDown');
      await p.page.keyboard.press('End');
      await p.page.keyboard.type('x');
      await expect
        .poll(async () => (await lineTexts(viewer)).slice(0, 4), { message: 'the character at the ends of lines 2 and 3' })
        .toEqual(['export function f1(): number {', '  const v2 = 2;x', '  const v3 = 3;x', '  const v4 = 4;']);
      await expect(viewer).toHaveAttribute('data-dirty', 'true');
    });
  });

  // The word cut (T336; viewer/find-glyphs.ts): the ⌘F bar's controls are glyphs that keep their words as their names
  // and as tips the stylesheet draws from `data-find-tip`, which jsdom cannot vouch for. Read here as drawn (the tip is
  // the owner's ::after, shown once it is visible and opaque): pointing shows a glyph's word after the pointing delay,
  // also while the search field holds the focus; a glyph reached by Tab shows its word at once, and the pointed one's
  // gives way, so one tip shows at a time. Waits are on the tip, never on a time.
  test('the find bar’s glyphs show their words as tips, one at a time: pointed after the delay, reached by Tab at once', async () => {
    await withProduct(async (p) => {
      const viewer = await openEditor(p, APP);
      const first = viewer.locator('.cm-content .cm-line').first();
      await first.click();
      await p.page.keyboard.press('Meta+f');
      const bar = viewer.locator('.cm-panel.cm-search');
      await expect(bar).toBeVisible();
      const field = bar.locator('input[name="search"]');
      await expect(field, 'the bar opens with its search field focused').toBeFocused();
      const next = bar.getByRole('button', { name: 'Next match', exact: true });
      const previous = bar.getByRole('button', { name: 'Previous match', exact: true });
      const matchCase = bar.locator('label[data-find-tip="Match case"]');
      await expect(next).toHaveText('↓');
      await expect(previous).toHaveText('↑');
      await expect(bar.getByRole('checkbox', { name: 'Match case', exact: true })).toHaveCount(1);
      await expect(matchCase).toContainText('Aa');
      // every tip drawn now, by the words its `::after` renders (its computed `content`) and the delay it opened after
      // (its computed transition delay, the pointing delay's stand-in for a wall-clock wait)
      type Drawn = { words: string; attribute: string | null; delay: string };
      const drawn = () =>
        bar.locator('[data-find-tip]').evaluateAll((owners) =>
          owners.flatMap((owner): Drawn[] => {
            const tip = getComputedStyle(owner, '::after');
            if (tip.visibility !== 'visible' || tip.opacity !== '1') return [];
            return [{ words: tip.content.replace(/^"(.*)"$/, '$1'), attribute: owner.getAttribute('data-find-tip'), delay: tip.transitionDelay }];
          }),
        );
      // The words as drawn: the computed `content`, which Chromium resolves from `attr()`; where an engine leaves it
      // unresolved, the attribute it names stands in and the run says so.
      let unresolved = false;
      const shown = async () =>
        (await drawn()).map((tip) => {
          if (tip.words === 'attr(data-find-tip)') {
            unresolved = true;
            return tip.attribute;
          }
          return tip.words;
        });
      const delays = async () => (await drawn()).map((tip) => tip.delay);
      await p.page.mouse.move(0, 0);
      await expect.poll(shown, { message: 'nothing pointed, no glyph focused: no tip' }).toEqual([]);

      // pointing while the search field holds the focus: the pointed glyph's word, after the pointing delay (300 ms)
      await previous.hover();
      await expect.poll(shown, { message: 'Previous pointed, the field focused' }).toEqual(['Previous match']);
      expect(await delays(), 'opened after the pointing delay').toEqual(['0.3s, 0.3s']);
      await expect(field).toBeFocused();

      // the pointer held on Previous, Tab takes the focus to Next: its word at once, and Previous's gives way
      await p.page.keyboard.press('Tab');
      await expect(next).toBeFocused();
      await expect.poll(shown, { message: 'Next reached by Tab while Previous stays pointed' }).toEqual(['Next match']);
      expect(await delays(), 'opened by the keyboard at once').toEqual(['0s']);

      // the focus back in the code, the pointer on a toggle: its word alone, after the pointing delay
      await first.click();
      await expect.poll(shown, { message: 'the focus in the code, the pointer on it' }).toEqual([]);
      await matchCase.hover();
      await expect.poll(shown, { message: 'Match case pointed' }).toEqual(['Match case']);
      expect(await delays()).toEqual(['0.3s, 0.3s']);
      if (unresolved) test.info().annotations.push({ type: 'unverified', description: 'the engine left the tips’ computed content as attr(data-find-tip): their words were read from the attribute it names' });
    });
  });

  test('asks before closing a dirty tab: Cancel keeps it, Don’t save closes it and leaves the disk alone', async () => {
    await withProduct(async (p) => {
      const original = read(p, APP);
      const viewer = await openEditor(p, APP);
      await typeAtTop(p, viewer, TYPED);
      const tab = fileTab(p.page, 'app.ts');
      // the side tab's own close (its glyph, shown on the tab in view), which asks as a main file tab's close asks
      const close = () => tab.getByRole('button', { name: 'Close app.ts', exact: true }).click();

      await close();
      const sheet = p.page.getByRole('dialog', { name: 'Save changes to app.ts?' });
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText('Your changes will be lost if you don’t save them.');
      await expect(sheet.getByRole('button')).toHaveText(['Don’t save', 'Cancel', 'Save']);
      await sheet.getByRole('button', { name: 'Cancel' }).click();
      await expect(sheet).toHaveCount(0);
      await expectDirtyTab(p.page, 'app.ts', true);
      await expect(viewer).toHaveAttribute('data-dirty', 'true');

      await close();
      await expect(sheet).toBeVisible();
      await sheet.getByRole('button', { name: 'Don’t save' }).click();
      await expect(sheet).toHaveCount(0);
      await expect(tab).toHaveCount(0);
      await expect(p.page.locator('[data-file-viewer]')).toHaveCount(0);
      expect(read(p, APP), 'the disk is unchanged').toBe(original);
    });
  });

  test('Changed on disk: Reload takes the disk’s version, Keep mine lets the next save win', async () => {
    await withProduct(async (p) => {
      const original = read(p, APP);
      const viewer = await openEditor(p, APP);

      // Reload
      await typeAtTop(p, viewer, TYPED);
      const first = `// changed on disk, once\n${original}`;
      write(p, APP, first);
      await awaitNotice(viewer);
      for (const name of ['Reload', 'Keep mine', 'Compare', 'Save']) await expect(barButton(viewer, name)).toBeVisible();
      await barButton(viewer, 'Reload').click();
      await expect(viewer).toHaveAttribute('data-theirs', '');
      await expect(viewer).toHaveAttribute('data-dirty', 'false');
      await expectDirtyTab(p.page, 'app.ts', false);
      await expect.poll(async () => (await lineTexts(viewer))[0]).toBe('// changed on disk, once');
      await expect(viewer.locator('.cm-content')).not.toContainText(TYPED);
      expect(read(p, APP)).toBe(first);

      // Keep mine
      await typeAtTop(p, viewer, `${TYPED}, kept`);
      const second = `// changed on disk, twice\n${original}`;
      write(p, APP, second);
      await awaitNotice(viewer);
      await barButton(viewer, 'Keep mine').click();
      await expect(viewer).toHaveAttribute('data-theirs', '');
      await expect(viewer).toHaveAttribute('data-dirty', 'true');
      expect((await lineTexts(viewer)).slice(0, 2)).toEqual([`${TYPED}, kept`, '// changed on disk, once']);
      await barButton(viewer, 'Save').click();
      await expect.poll(() => read(p, APP), { message: 'the save wrote over the external change' }).toBe(`${TYPED}, kept\n${first}`);
      await expect(viewer).toHaveAttribute('data-dirty', 'false');
      await expect(viewer, 'no conflict: the merge view never opened').toHaveAttribute('data-theirs', '');
      await expectDirtyTab(p.page, 'app.ts', false);
    });
  });

  // U1c (the coordinator's item after the architect's ruling): the reason the disk's version cannot be merged is drawn
  // whole, like the notice beside it: the disk's copy rewritten under unsaved edits as bytes that are no UTF-8 (an
  // invented Latin-1 é), so the bar says why and offers Save alone
  test('a disk copy that is no longer UTF-8 under unsaved edits: the bar says why it cannot be merged, drawn whole', async () => {
    await withProduct(async (p) => {
      const original = read(p, APP);
      const viewer = await openEditor(p, APP);
      await typeAtTop(p, viewer, TYPED);
      writeFileSync(p.scratch.path(APP), Buffer.concat([Buffer.from('// caf'), Buffer.from([0xe9]), Buffer.from(' changed on disk\n'), Buffer.from(original)]));
      const reason = viewer.locator('[data-disk-unusable]');
      await expect(reason).toHaveText('Changed on disk · not UTF-8, can’t merge', { timeout: MEASURED_WAIT_MS }); // the word cut (T343): the fact, shortened
      await expect(reason).toHaveAttribute('data-disk-unusable', 'encoding');
      await expect(viewer, 'no version on offer').toHaveAttribute('data-theirs', '');
      await expect(viewer, 'the edit still in the tab').toHaveAttribute('data-dirty', 'true');
      await expectDrawnWholeAtBothWidths(p.page, reason);
    });
  });

  test('a save over a changed file opens the merge view, and Save writes the resolution', async () => {
    await withProduct(async (p) => {
      const original = read(p, APP);
      const viewer = await openEditor(p, APP);
      await typeAtTop(p, viewer, TYPED);
      const theirs = withLine(original, 20, '// changed on disk at line 20');
      write(p, APP, theirs);
      await awaitNotice(viewer);

      // Saved from the notice, the stale baseline's hash answers conflict: the merge view, mine against the disk's.
      await barButton(viewer, 'Save').click();
      await expect(viewer).toHaveAttribute('data-theirs', 'merge');
      const reason = viewer.locator('[data-theirs-notice="merge"]');
      await expect(reason).toHaveText('Changed on disk'); // the word cut (T341): the merge view's notice reads as the plain notice does
      await expectDrawnWholeAtBothWidths(p.page, reason);
      const changes = viewer.locator('[data-merge-changes]');
      await expect(changes).toHaveText('2 changes'); // the word cut (T342): the count beside ↑ ↓
      const chunks = viewer.locator('.cm-deletedChunk');
      await expect(chunks).toHaveCount(2);
      await expect(chunks.first().getByRole('button', { name: 'Take theirs' })).toBeVisible();
      expect(read(p, APP), 'nothing written by the conflicting save').toBe(theirs);

      // E11 W-D: at a viewer about 600 px wide the merge bar's controls take the directory's width, never the file's name
      const [width, height] = await p.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
      const resize = (next: number) => p.maws.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [next, height] as const);
      // Files otherwise takes 60 % of the room (and becomes a sheet below 700 px). UX wave U6b-1: the file is beside the
      // chat, so it is moved to the main area first, from its bar, in the merge view as it is (a move asks nothing and
      // keeps the entry), its folder's tree going with it (session tabs, 2026-12-22, Binding 1), which is folded; at 600 px
      // the sidebar yields and the real viewer fills main.
      await viewer.locator('[data-move-to-main]').click();
      await expect(p.page.locator('[data-region="main"]').locator(`[data-file-viewer][data-path="${p.scratch.path(APP)}"]`), 'the file in the main area').toBeVisible();
      await expect(viewer, 'still in the merge view').toHaveAttribute('data-theirs', 'merge');
      await p.page.locator('[data-region="main"] [data-files-tree-toggle]').click();
      await expect(p.page.locator('[data-region="main"] [data-files-tree]')).toHaveCount(0);
      await resize(600);
      await expect.poll(async () => Math.abs((await viewer.boundingBox())!.width - 600), { message: 'the viewer about 600 px wide' }).toBeLessThan(40);
      const name = viewer.locator('[data-path-name]');
      await expect(name).toHaveText('app.ts');
      const shown = await name.evaluate((el) => ({ width: el.getBoundingClientRect().width, needed: el.scrollWidth, right: el.getBoundingClientRect().right, bar: el.parentElement!.parentElement!.getBoundingClientRect().right }));
      expect(shown.width, 'the basename drawn whole').toBeGreaterThanOrEqual(shown.needed - 0.5);
      expect(shown.right, 'inside the bar').toBeLessThanOrEqual(shown.bar);
      await resize(width);

      // The first chunk is the typed line, which the disk lacks: Take theirs drops it; the rest stays mine.
      await chunks.first().getByRole('button', { name: 'Take theirs' }).click();
      await expect(changes).toHaveText('1 change');
      await expect(viewer.locator('.cm-content')).not.toContainText(TYPED);
      await chunks.first().getByRole('button', { name: 'Keep mine' }).click();
      await expect(changes).toHaveText('0 changes');

      await barButton(viewer, 'Save').click();
      await expect.poll(() => read(p, APP), { message: 'the resolution: the disk’s first lines, mine at line 20' }).toBe(original);
      await expect(viewer).toHaveAttribute('data-theirs', '');
      await expect(viewer).toHaveAttribute('data-dirty', 'false');
      await expect(chunks).toHaveCount(0);
      await expect(viewer.locator('.cm-editor.cm-merge-b')).toHaveCount(0);
    });
  });

  // W-D review m4: a basename wider than the bar's lead is cut by its own box, so it ends in an ellipsis rather than
  // being clipped mid-character by the lead.
  test('a basename wider than the bar ends in an ellipsis', async () => {
    const LONG = `src/${'a-file-name-longer-than-the-bar-'.repeat(6)}end.ts`;
    await withProduct(
      async (p) => {
        const viewer = await openInViewer(p, LONG);
        const name = viewer.locator('[data-path-name]');
        await expect(name).toHaveText(LONG.slice('src/'.length));
        const shown = await name.evaluate((el) => ({
          width: el.clientWidth, needed: el.scrollWidth, overflow: getComputedStyle(el).textOverflow, right: el.getBoundingClientRect().right, lead: el.parentElement!.getBoundingClientRect().right,
        }));
        expect(shown.needed, 'the name is wider than the bar can show').toBeGreaterThan(shown.width);
        expect(shown.overflow, 'cut with an ellipsis').toBe('ellipsis');
        expect(shown.right, 'by its own box, inside the lead').toBeLessThanOrEqual(shown.lead + 0.5);
      },
      (scratch) => writeFileSync(scratch.path(LONG), 'export const long = true;\n'),
    );
  });

  test('a file with conflict markers shows the block with its actions, and Accept theirs resolves it', async () => {
    await withProduct(async (p) => {
      const viewer = await openEditor(p, MERGE);
      const conflicts = viewer.locator('[data-conflicts]');
      await expect(conflicts).toHaveText('1 conflict');
      await expect(viewer.locator('.cm-conflict-marker')).toHaveText(['<<<<<<< HEAD', '||||||| base', '=======', '>>>>>>> feature']);
      await expect(viewer.locator('.cm-conflict-mine')).toHaveText([CONFLICT_BLOCK.mine]);
      await expect(viewer.locator('.cm-conflict-base')).toHaveText([CONFLICT_BLOCK.base]);
      await expect(viewer.locator('.cm-conflict-theirs')).toHaveText([CONFLICT_BLOCK.theirs]);
      const actions = viewer.locator('.cm-conflict-actions');
      await expect(actions).toHaveCount(1);
      await expect(actions.getByRole('button')).toHaveText(['Accept mine', 'Accept theirs', 'Accept both']);
      await expect(actions.locator('.cm-conflict-label')).toHaveText(['mine (HEAD)', 'base', 'theirs (feature)']);
      await expect(viewer).toHaveAttribute('data-dirty', 'false');

      await actions.getByRole('button', { name: 'Accept theirs' }).click();
      await expect(conflicts).toHaveCount(0);
      await expect(actions).toHaveCount(0);
      await expect(viewer.locator('.cm-conflict-marker')).toHaveCount(0);
      const resolved = [MERGE_LINES[0], CONFLICT_BLOCK.theirs, ...MERGE_LINES.slice(8)];
      await expect.poll(() => lineTexts(viewer)).toEqual([...resolved, '']);
      await expect(viewer).toHaveAttribute('data-dirty', 'true');

      await barButton(viewer, 'Save').click();
      await expect.poll(() => read(p, MERGE)).toBe(`${resolved.join('\n')}\n`);
      expect(read(p, MERGE).split('\n').filter((line) => /^(<{7}|\|{7}|={7}|>{7})( |$)/.test(line)), 'no marker line on disk').toEqual([]);
      await expect(viewer).toHaveAttribute('data-dirty', 'false');
    });
  });

  // E3 (M3): the seam now opens E3's comment composer, the placeholder's successor, with the same file-line anchor
  test('a line’s comment mark opens the comment composer with the file-line anchor', async () => {
    await withProduct(async (p) => {
      const viewer = await openEditor(p, APP);
      await p.page.mouse.move(0, 0);
      const mark = viewer.locator('.cm-comment-mark[aria-label="Comment on line 3"]');
      await expect(mark).toBeAttached();
      await expect(mark, 'hidden until its line’s gutter is hovered').toBeHidden();
      await clickRevealed(mark.locator('xpath=..'), mark);

      const path = p.scratch.path(APP);
      const sheet = p.page.getByRole('dialog', { name: 'Comment on app.ts:3' });
      await expect(sheet).toBeVisible();
      await expect(sheet).toHaveAttribute('data-comment-composer', '');
      await expect(sheet).toHaveAttribute('data-anchor-kind', 'file-line');
      await expect(sheet).toHaveAttribute('data-anchor-locator', `${path}#L3`);
      await expect(sheet.getByText(`${path}#L3`)).toBeVisible();
      // UX wave U5a (A1): one "Send to main" checkbox, unchecked (a side thread), in place of the two segments
      await expect(sheet.getByRole('checkbox', { name: 'Send to main' })).not.toBeChecked();
      await expect(sheet.getByRole('radio')).toHaveCount(0);
      await expect(sheet.getByRole('button', { name: 'Send' })).toBeDisabled();
      await sheet.getByRole('button', { name: 'Cancel' }).click();
      await expect(sheet).toHaveCount(0);
      await expect(viewer).toHaveAttribute('data-dirty', 'false');
    });
  });

  test('read-only kinds stay read-only: a head, and markdown until Source', async () => {
    await withProduct(async (p) => {
      const log = await openInViewer(p, 'big.log');
      await expect(log).toHaveAttribute('data-kind', 'head');
      await expect(log.locator('[data-code-view] .cm-line').first()).toBeVisible({ timeout: MEASURED_WAIT_MS });
      await expect(log).toHaveAttribute('data-editable', 'false');
      await expect(log.locator('.cm-content')).toHaveAttribute('contenteditable', 'false');
      await expect(log.locator('.cm-content')).toHaveAttribute('title', 'Read-only: the file is larger than the editor’s cap');

      const readme = await openInViewer(p, 'README.md');
      await expect(readme.locator('[data-markdown-view] h1')).toHaveText('Scratch readme');
      await expect(readme).toHaveAttribute('data-editable', 'false');
      await expect(readme.locator('.cm-editor')).toHaveCount(0);
      await readme.getByRole('button', { name: 'Source' }).click();
      await expect(readme.locator('[data-code-view] .cm-content')).toContainText('# Scratch readme');
      await expect(readme).toHaveAttribute('data-editable', 'true');
      await expect(readme.locator('.cm-content')).toHaveAttribute('contenteditable', 'true');
      await readme.getByRole('button', { name: 'Rendered' }).click();
      await expect(readme.locator('[data-markdown-view] h1')).toHaveText('Scratch readme');
      await expect(readme).toHaveAttribute('data-editable', 'false');
    });
  });

  test('the editor, the notice, the merge view and the conflict view use tokens only in both themes', async () => {
    if (SHOTS !== null) mkdirSync(SHOTS, { recursive: true });
    await withProduct(async (p) => {
      await p.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
      await expect.poll(() => p.page.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([1280, expect.any(Number)]);
      const original = read(p, APP);
      const shoot = async (viewer: Locator, view: string, theme: string) => {
        await p.page.mouse.move(0, 0);
        await frames(p.page);
        const box = (await viewer.boundingBox())!;
        if (SHOTS !== null) await p.page.screenshot({ path: join(SHOTS, `e5-${view}-${theme}.png`), clip: box });
      };
      const scan = async (theme: string, view: string) => expect(await otherThemeColours(p.page), `${theme}: ${view}`).toEqual([]);

      for (const theme of ['light', 'dark'] as const) {
        await menu(p.maws, `theme.${theme}`);
        await expect(p.page.locator('html')).toHaveAttribute('data-theme', theme);

        const viewer = await openEditor(p, APP);
        await expect(viewer).toHaveAttribute('data-theirs', '');
        await typeAtTop(p, viewer, `${TYPED} (${theme})`);
        // the grammar's colours are in (the language loads after the first paint)
        await expect(viewer.locator('.cm-content span', { hasText: /^export$/ }).first()).toBeVisible();
        await scan(theme, 'a dirty editor');
        await shoot(viewer, 'editor', theme);

        write(p, APP, withLine(original, 12, `// changed on disk (${theme})`));
        await awaitNotice(viewer);
        await scan(theme, 'the Changed on disk notice');

        await barButton(viewer, 'Compare').click();
        await expect(viewer).toHaveAttribute('data-theirs', 'merge');
        await expect(viewer.locator('[data-merge-changes]')).toHaveText('2 changes');
        await expect(viewer.locator('.cm-deletedChunk')).toHaveCount(2);
        await scan(theme, 'the merge view');
        await shoot(viewer, 'merge', theme);
        await barButton(viewer, 'Reload').click(); // back to a clean tab for the next theme
        await expect(viewer).toHaveAttribute('data-dirty', 'false');

        const merge = await openEditor(p, MERGE);
        await expect(merge.locator('[data-conflicts]')).toHaveText('1 conflict');
        await expect(merge.locator('.cm-conflict-actions')).toBeVisible();
        await scan(theme, 'the conflict view');
        await shoot(merge, 'conflict', theme);
      }
    });
  });

  // M5 (the owner's ruling of 2026-10-06): the quit question names the unsaved files and offers Save all, Quit anyway
  // and Cancel, answered here through MAWS_E2E_QUIT_ANSWER (no native dialog), the quit made as C12's e2e makes it.
  test('quitting with a dirty tab under MAWS_E2E_QUIT_ANSWER=cancel keeps the app and the dirty tab', async () => {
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
        await answerQuitWith(p.maws, null); // the teardown's quit answers as by default (Quit anyway)
      }
    });
  });

  test('quitting with a dirty tab under MAWS_E2E_QUIT_ANSWER=save_all saves the file to disk and the app exits', async () => {
    await withProduct(async (p) => {
      const original = read(p, APP);
      const viewer = await openEditor(p, APP);
      await typeAtTop(p, viewer, TYPED);
      const lines = guardLines(p.maws);
      await answerQuitWith(p.maws, 'save_all');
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

// The answer the guard gives under MAWS_E2E; null restores the default (Quit, Quit anyway).
const answerQuitWith = (maws: Product['maws'], answer: 'cancel' | 'save_all' | null) =>
  maws.app.evaluate((_electron, a) => {
    if (a === null) delete process.env.MAWS_E2E_QUIT_ANSWER;
    else process.env.MAWS_E2E_QUIT_ANSWER = a;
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

// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, M7 and M11; decision
// 22; Probes, 1; Proof, 7 and 12). Not a check: a hold for a person pressing the real transcript keys, which only real
// presses can make (a scene's keys never reach the macOS menu, `e2e/support/menu.ts`). Skipped unless
// MAWS_U3B2_KEYS_HOLD=1. It opens, in one foreground window, a long session with its history drawn (M11: the product in
// index mode over the code scratch, `withFindSession`; the stub mode this hold first ran in answers a session's history
// with no events, so its pane drew no rows), an editable file beside the chat, the Browser surface on a local page, and a
// document in a main tab (Settings is ⌘, by hand), and holds the app open until the person quits it, or for
// MAWS_U3B2_KEYS_HOLD_MS (default 30 minutes). What a key did is seen in the window. A surface that fails to open is
// reported as `[u3b2-hold] <surface> not set up: …` and the hold goes on with the others.
const KEYS_HOLD = process.env.MAWS_U3B2_KEYS_HOLD === '1';
const KEYS_HOLD_MS = Number(process.env.MAWS_U3B2_KEYS_HOLD_MS ?? 30 * 60_000);
const FOREGROUND = { MAWS_E2E_FOREGROUND: '1' }; // a window a person can see, and one macOS makes key, so main's gate sees its page hold the keyboard

// A product command through the window's bridge, its failure thrown
const invokeIn = (page: Page, name: string, input: unknown) =>
  page.evaluate(async ([n, i]) => {
    const result = await (window as unknown as { maws: { invoke(n: string, i: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: { message: string } }> } }).maws.invoke(n, i);
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
  }, [name, input] as const);

// A document made through the product's own command, opened from the Library in a main tab, with a line typed in it
async function openDocument(page: Page, title: string): Promise<Locator> {
  await expect.poll(async () => ((await invokeIn(page, 'engine.hostState', undefined)) as { state: string }).state, { timeout: 20_000 }).toBe('ready');
  const { artifact } = (await invokeIn(page, 'artifacts.create', { kind: 'document', title })) as { artifact: { id: string } };
  await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
  await page.locator('[data-library]').getByRole('article', { name: title, exact: true }).click({ timeout: 15_000 });
  const editor = page.locator(`[data-region="main"] [data-artifact-tab="${artifact.id}"] .ds-doc .ProseMirror`);
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.insertText('Find the needle in this document; a second needle.');
  return editor;
}

test('M7 and M11: holds a long session, an editable file, a browser page and a document open for the hands-on key check', async () => {
  test.skip(!KEYS_HOLD, 'a hold for a person pressing keys: MAWS_U3B2_KEYS_HOLD=1');
  test.setTimeout(KEYS_HOLD_MS + 5 * 60_000);
  const server = await startBrowserServer();
  try {
    await withFindSession({ env: FOREGROUND }, async (s) => {
      const { maws, page, panel, product } = s;
      const step = async (name: string, body: () => Promise<void>) => {
        try {
          await body();
          console.log(`[u3b2-hold] ${name} set up`);
        } catch (error) {
          console.log(`[u3b2-hold] ${name} not set up: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
        }
      };
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.maximize());
      const sessionTab = mainTabById(page, `session:${await addressed(page, s.ids[0])}`);
      const pane = s.pane(0);
      console.log(`[u3b2-hold] the session draws its history: ${FIND_SESSION_TURNS} turns seeded, ${await pane.locator('[data-row-id]').count()} rows mounted, ${await pane.locator('[data-kind="user"]').count()} of them prompts`);

      await step('document', async () => void (await openDocument(page, 'Key check notes')));
      await step('session pane in front', async () => {
        await sessionTab.click();
        await expect(sessionTab).toHaveAttribute('aria-selected', 'true');
      });

      // The editable file beside the chat, in the side column.
      await step('editable file', async () => {
        const viewer = await openInViewer(product, APP);
        await expect(viewer).toHaveAttribute('data-editable', 'true');
        await expect(viewer.locator('.cm-content')).toHaveAttribute('contenteditable', 'true');
      });

      // The Browser surface on a local page (it holds the word `needle` three times, and lists the keys it receives).
      await step('browser page', async () => {
        await openSurface(page, 'Browser');
        const view = panel.locator('[data-browser-view="panel"]');
        await expect(view).toBeVisible();
        const field = addressOf(view);
        await field.click();
        await field.fill(server.url('/a.html'));
        await field.press('Enter');
        await expect.poll(() => maws.app.windows().some((shown) => shown.url().endsWith('/a.html')), { timeout: 15_000 }).toBe(true);
      });

      console.log(`[u3b2-hold] ready: holding until the app quits, or ${Math.round(KEYS_HOLD_MS / 1000)} s`);
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([new Promise<void>((resolve) => (timer = setTimeout(resolve, KEYS_HOLD_MS))), new Promise<void>((resolve) => maws.app.once('close', () => resolve()))]);
      clearTimeout(timer);
    });
  } finally {
    await server.close();
  }
});

// ---- UX wave U3b, landing 2 (M11): acceptance 22, one region only, and the composer halves of 16, 17, 23 and 24 ----------
// docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 21, 24, 25 and 32, Interfaces §I, and
// M7's Decision Log entries of 2026-12-02. A scene's keys never reach the macOS menu, so a key is its menu item clicked
// with an accelerator's event (`pressTranscriptKey`): main sends it only to the app page that holds the keyboard, which
// each case gives first (`focusWindowPage`, a native focus that leaves the page's own active element where the case put
// it). A pick from the menu is a click with no accelerator (`pickTranscriptRow`). The regions' own ⌘F is a page key and
// is pressed. The real keys are the hands-on check of Proof, rows 7 and 12. Each launch is in the foreground: main's gate
// reads the native focus.

const KEYS: readonly TranscriptKey[] = ['transcript.find', 'transcript.findNext', 'transcript.findPrevious', 'transcript.previousPrompt', 'transcript.nextPrompt'];
const inPanel = (page: Page) => page.evaluate(() => Boolean(document.activeElement?.closest('#region-panel')));

// Each key fired from where the keyboard is now: no session pane opens a bar, the pane's list does not move and no prompt
// takes a jump's tint.
async function expectKeysActOnNoPane(s: FindSession, where: string, keys: readonly TranscriptKey[] = KEYS): Promise<void> {
  const before = await listOffset(s.pane(0));
  const tints = await tintsSeen(s.page);
  for (const id of keys) await pressTranscriptKey(s.maws.app, id);
  await expectNoSessionBar(s.page, `${where}: no session pane opens its bar`);
  expect(await listOffset(s.pane(0)), `${where}: the transcript did not move`).toBe(before);
  expect(await tintsSeen(s.page), `${where}: no prompt was jumped to`).toBe(tints);
}

test('find, one region (acceptance 22): a key’s transcript row from the file’s editor, a side surface, the terminal or Settings acts on no session pane, and from the sidebar or from nothing opens the focused pane’s bar; a pick from the menu opens it from the editor; the editor, Settings and a document keep their own ⌘F', async () => {
  test.setTimeout(180_000);
  await withFindSession({ env: FOREGROUND }, async (s) => {
    const { maws, page, product } = s;
    const app = maws.app;
    const bar = findBar(s.pane(0));
    await watchTints(page);
    const closeBar = async (message: string) => {
      await findField(bar).press('Escape');
      await expect(bar, message).toHaveCount(0);
    };

    // The caret in a file tab's editor: the keys are not the session's; ⌘F is the editor's own search; a pick from the
    // menu is the session's act, the bar opening with the caret in its field
    const viewer = await openInViewer(product, APP);
    await expect(viewer).toHaveAttribute('data-editable', 'true');
    const caretInEditor = async () => {
      await viewer.locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } });
      await expect(viewer.locator('.cm-content')).toBeFocused();
    };
    await focusWindowPage(app);
    await caretInEditor();
    await expectKeysActOnNoPane(s, 'the caret in the file’s editor');
    await page.keyboard.press('Meta+f');
    await expect(viewer.locator('.cm-search'), 'the editor’s own search opens').toBeVisible();
    await page.keyboard.press('Escape');
    await expect(viewer.locator('.cm-search')).toHaveCount(0);
    await caretInEditor();
    await pickTranscriptRow(app, 'transcript.find');
    await expect(bar, 'a pick from the menu opens the active session pane’s bar').toBeVisible();
    await expect(findField(bar)).toBeFocused();
    await closeBar('Esc closes the picked bar');

    // Focus in a side surface: a row of Files
    await openSurface(page, 'Files');
    await focusWindowPage(app);
    await surface(page, 'files').locator('[role="treeitem"]').first().focus();
    expect(await inPanel(page), `the focus is in the side column (${await activeElementOf(page)})`).toBe(true);
    await expectKeysActOnNoPane(s, 'focus in Files');

    // Focus in the terminal, a side surface too
    await openSurface(page, 'Terminal');
    await expect(surface(page, 'terminal').getByText('Starting shell…', { exact: true }), 'the shell has started').toHaveCount(0, { timeout: 20_000 });
    await focusWindowPage(app);
    await surface(page, 'terminal').locator('[data-testid="terminal-surface"]').filter({ visible: true }).click();
    expect(await inPanel(page), `the focus is in the terminal (${await activeElementOf(page)})`).toBe(true);
    await expectKeysActOnNoPane(s, 'focus in the terminal');

    // Settings open: its dialog owns the focus; ⌘F from its page is its own search's
    const settings = await openSettings(app, page);
    await focusWindowPage(app);
    await expectKeysActOnNoPane(s, 'Settings open', ['transcript.find', 'transcript.findNext', 'transcript.previousPrompt']);
    await settings.getByRole('group', { name: 'Theme', exact: true }).getByText('Theme', { exact: true }).click();
    await page.keyboard.press('Meta+F');
    await expect(settings.getByRole('combobox', { name: 'Search settings' }), 'Settings’ own search takes the focus').toBeFocused();
    await expect(async () => {
      await page.keyboard.press('Escape');
      await expect(settingsDialog(page)).toHaveCount(0, { timeout: 1_000 });
    }, 'Esc closes Settings').toPass({ timeout: 10_000 });

    // Focus in the sidebar: the focused pane's bar opens with the caret in its field, and Esc gives the keyboard back
    await focusWindowPage(app);
    await (await sidebarRow(page, { appSessionId: s.ids[0] })).focus();
    await pressTranscriptKey(app, 'transcript.find');
    await expect(bar, 'from the sidebar the focused session pane’s bar opens').toBeVisible();
    await expect(findField(bar)).toBeFocused();
    await closeBar('Esc closes the bar opened from the sidebar');
    expect(await activeElementOf(page), 'the keyboard is back in the sidebar').toMatch(/ in sidebar$/);

    // Focus on nothing (the page's body, where a click on a transcript's bare area leaves it): the focused pane's bar
    await focusWindowPage(app);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(await activeElementOf(page)).toBe('body');
    await pressTranscriptKey(app, 'transcript.find');
    await expect(bar, 'from nothing the focused session pane’s bar opens').toBeVisible();
    await findField(bar).fill(NEEDLE);
    await expect(bar.getByRole('status').locator('[aria-hidden="true"]'), 'the needle is counted').toHaveText(/^\d+ \/ \d+$/);
    await closeBar('Esc closes the bar opened from nothing');

    // A document in a main tab: ⌘F is its own find; the key acts on no session pane (the focused pane shows no session)
    await openDocument(page, 'Region notes');
    await focusWindowPage(app);
    await page.keyboard.press('ControlOrMeta+f');
    await expect(page.getByRole('searchbox', { name: 'Find in document' }), 'the document’s own find takes the focus').toBeFocused();
    await page.keyboard.press('Escape');
    await expectNoSessionBar(page, 'the document in front');
    await pressTranscriptKey(app, 'transcript.find');
    await expectNoSessionBar(page, 'a key from the document acts on no session pane');
  });
});

test('find, one region (acceptance 22): in a split each session pane opens its own bar', async () => {
  test.setTimeout(120_000);
  await withFindSession({ sessions: 2, env: FOREGROUND }, async (s) => {
    const { maws, page } = s;
    await (await sidebarRow(page, { appSessionId: s.ids[1] })).click({ modifiers: ['Meta'] });
    await menu(maws, 'pane.split');
    await expect(s.pane(1).locator('[data-kind="user"]').first(), 'the second session in the right pane').toBeVisible({ timeout: 20_000 });
    for (const [mine, other] of [[0, 1], [1, 0]] as const) {
      // a click on a row's bare area makes that pane the focused one
      await s.pane(mine).locator('.transcript-row[data-kind="user"]').first().click({ position: { x: 4, y: 4 } });
      await focusWindowPage(maws.app);
      await pressTranscriptKey(maws.app, 'transcript.find');
      await expect(findBar(s.pane(mine)), `pane ${mine} opens its own bar`).toBeVisible();
      await expect(findField(findBar(s.pane(mine)))).toBeFocused();
      await expect(findBar(s.pane(other)), `pane ${other} opens none`).toHaveCount(0);
      await findField(findBar(s.pane(mine))).press('Escape');
      await expect(findBar(s.pane(mine))).toHaveCount(0);
    }
  });
});

// The prompt brought to the pane's top by a jump: 20 px under the list's top (no bar is open), or, where the rows under it
// are shorter than the pane, as high as the list's end lets it (decision 24 as clarified).
const landed = (pane: Locator) =>
  pane.evaluate((root) => {
    const scroller = root.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const top = scroller.getBoundingClientRect().top;
    const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
    const prompts = Array.from(root.querySelectorAll('.transcript-row[data-kind="user"]')).map((row) => row.getBoundingClientRect().top - top);
    return { atGap: prompts.some((offset) => Math.abs(offset - 20) <= 2), atEnd };
  });

test('find and the prompt keys from the composer (acceptance 16, 17, 23 and 24): the bar takes the caret and Esc gives it back to the draft; ⌥⌘↑ and ⌥⌘↓ each move the transcript and leave the caret where it was in a draft of three lines; ↑ and ↓ each move the caret a line and move no transcript', async () => {
  test.setTimeout(120_000);
  await withFindSession({ env: FOREGROUND }, async (s) => {
    const { maws, page } = s;
    const app = maws.app;
    const pane = s.pane(0);
    const bar = findBar(pane);
    const message = pane.getByRole('textbox', { name: 'Message', exact: true });
    // three lines of one length, so ↑ and ↓ keep the caret's column; each line's words its own, so the caret's text node
    // names its line
    const LINES = ['first line of the draft', 'other line of the draft', 'third line of the draft'] as const;
    const caret = () => page.evaluate(() => {
      const selection = window.getSelection();
      return { node: selection?.anchorNode?.textContent ?? null, offset: selection?.anchorOffset ?? -1 };
    });
    const draft = () => message.evaluate((box) => (box as HTMLElement).innerText.trim());
    await watchTints(page);
    await focusWindowPage(app);
    await message.click();
    for (const [i, line] of LINES.entries()) {
      if (i > 0) await page.keyboard.press('Shift+Enter');
      await page.keyboard.type(line);
    }
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft'); // inside the last line, not at its end
    await page.keyboard.press('ArrowUp'); // and up to the middle one, so both arrows have a line to go to
    const written = await draft();
    expect(written.split('\n').map((line) => line.trim()).filter(Boolean), 'the draft holds its three lines').toEqual([...LINES]);
    const placed = await caret();
    expect(placed.node, 'the caret is in the middle line').toBe(LINES[1]);

    // 16 and 17 from the composer: ⌘F opens the bar with the caret in its field; Esc gives the keyboard back to the draft
    await pressTranscriptKey(app, 'transcript.find');
    await expect(bar).toBeVisible();
    await expect(findField(bar), 'the caret is in the bar’s field').toBeFocused();
    await findField(bar).fill(NEEDLE);
    await expect(bar.getByRole('status').locator('[aria-hidden="true"]'), 'the needle is counted').toHaveText(/^\d+ \/ \d+$/);
    await page.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);
    await expect(message, 'Esc gives the keyboard back to the composer').toBeFocused();
    expect(await draft()).toBe(written);
    expect(await caret(), 'Esc gives the caret back where it was').toEqual(placed);

    // 23 from the composer, each direction on its own: the transcript moves, a prompt comes to the pane's top tinted, and
    // the caret stays where it was in the draft
    const presses: [string, TranscriptKey, boolean][] = [
      ['⌥⌘↑', 'transcript.previousPrompt', true], // from the list's end, a prompt may land as high as the end lets it
      ['⌥⌘↑ again', 'transcript.previousPrompt', false],
      ['⌥⌘↓', 'transcript.nextPrompt', false],
    ];
    for (const [name, key, nearEnd] of presses) {
      const offset = await listOffset(pane);
      const tints = await tintsSeen(page);
      await pressTranscriptKey(app, key);
      await expect.poll(() => tintsSeen(page), { message: `${name}: a prompt was jumped to and tinted` }).toBeGreaterThan(tints);
      await expect.poll(() => listOffset(pane), { message: `${name}: the transcript moved` }).not.toBe(offset);
      await expect.poll(async () => { const at = await landed(pane); return at.atGap || (nearEnd && at.atEnd); }, { message: `${name}: the prompt lands 20 px under the pane’s top${nearEnd ? ', or as high as the list’s end lets it' : ''}` }).toBe(true);
      await expect(message, `${name}: the keyboard stays in the composer`).toBeFocused();
      expect(await draft(), `${name}: the draft is untouched`).toBe(written);
      expect(await caret(), `${name}: the caret stays where it was`).toEqual(placed);
    }

    // 24 in the composer: ↑ and ↓ are the draft's (a draft is there, so no recall), each on its own: the caret moves a
    // line, the list does not move and no message takes the focus
    const arrows: [string, string, string][] = [
      ['ArrowUp', '↑', LINES[0]],
      ['ArrowDown', '↓', LINES[1]],
      ['ArrowDown', '↓ again', LINES[2]],
    ];
    for (const [press, name, line] of arrows) {
      const offset = await listOffset(pane);
      const tints = await tintsSeen(page);
      await page.keyboard.press(press);
      await expect.poll(async () => (await caret()).node, { message: `${name}: the caret moves to the line “${line}”` }).toBe(line);
      await expect(message, `${name}: the keyboard stays in the composer`).toBeFocused();
      expect(await draft(), `${name}: the draft is untouched`).toBe(written);
      await page.waitForTimeout(300); // a jump would have scrolled by now
      expect(await listOffset(pane), `${name}: the arrow in the composer does not move the transcript`).toBe(offset);
      expect(await tintsSeen(page), `${name}: no prompt was jumped to`).toBe(tints);
      await expect(pane.locator('[data-message]:focus'), `${name}: no message takes the focus`).toHaveCount(0);
    }
  });
});
