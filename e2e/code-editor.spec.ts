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
import { hideSurface, mainTabById, openSurface } from './support/shell';
import { addressed } from './support/address'; // UX wave U3b, landing 2 (M7's spike)
import { addressOf } from './support/browser-scene'; // UX wave U3b, landing 2 (M7's spike)
import { startBrowserServer } from './support/browser-server'; // UX wave U3b, landing 2 (M7's spike)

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
      // keeps the entry); then the side column is hidden from its strip (if a tab is left there); at 600 px the sidebar
      // yields and the real viewer fills main.
      await viewer.locator('[data-move-to-main]').click();
      await expect(p.page.locator('[data-region="main"]').locator(`[data-file-viewer][data-path="${p.scratch.path(APP)}"]`), 'the file in the main area').toBeVisible();
      await expect(viewer, 'still in the merge view').toHaveAttribute('data-theirs', 'merge');
      await hideSurface(p.page, 'Files');
      await resize(600);
      await expect.poll(async () => Math.abs((await viewer.boundingBox())!.width - 600), { message: 'the viewer about 600 px wide' }).toBeLessThan(40);
      const name = viewer.locator('[data-path-name]');
      await expect(name).toHaveText('app.ts');
      const shown = await name.evaluate((el) => ({ width: el.getBoundingClientRect().width, needed: el.scrollWidth, right: el.getBoundingClientRect().right, bar: el.parentElement!.parentElement!.getBoundingClientRect().right }));
      expect(shown.width, 'the basename drawn whole').toBeGreaterThanOrEqual(shown.needed - 0.5);
      expect(shown.right, 'inside the bar').toBeLessThanOrEqual(shown.bar);
      await resize(width);
      await openSurface(p.page, 'Files');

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

// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, M7's spike; decision 22;
// Probes, 1; Proof, 7). Not a check: a hold for the hands-on check of the five transcript keys, which only real presses
// can make (a scene's keys never reach the macOS menu, `e2e/support/menu.ts`). Skipped unless MAWS_U3B2_KEYS_HOLD=1. It
// opens, in one foreground window, the scratch session's pane, an editable file beside the chat, the Browser surface on a
// local page, and a document in a main tab (Settings is ⌘, by hand); forwards the renderer's `[u3b2-keys]` lines (the five
// rows' handlers, `src/renderer/src/transcript/keys.ts`) to this run's stdout; and holds the app open for
// MAWS_U3B2_KEYS_HOLD_MS (default 30 minutes) while a person presses keys. A surface that fails to open is reported as
// `[u3b2-hold] <surface> not set up: …` and the hold goes on with the others.
const KEYS_HOLD = process.env.MAWS_U3B2_KEYS_HOLD === '1';
const KEYS_HOLD_MS = Number(process.env.MAWS_U3B2_KEYS_HOLD_MS ?? 30 * 60_000);
test('M7 spike: holds a session, an editable file, a browser page and a document open for the hands-on key check', async () => {
  test.skip(!KEYS_HOLD, 'a hold for a person pressing keys: MAWS_U3B2_KEYS_HOLD=1');
  test.setTimeout(KEYS_HOLD_MS + 5 * 60_000);
  const server = await startBrowserServer();
  try {
    await withProduct(async (p) => {
      const { maws, page, panel, scratch } = p;
      page.on('console', (message) => {
        if (message.text().startsWith('[u3b2-keys]')) console.log(message.text());
      });
      const step = async (name: string, body: () => Promise<void>) => {
        try {
          await body();
          console.log(`[u3b2-hold] ${name} set up`);
        } catch (error) {
          console.log(`[u3b2-hold] ${name} not set up: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
        }
      };
      const invoke = (name: string, input: unknown) =>
        page.evaluate(async ([n, i]) => {
          const result = await (window as unknown as { maws: { invoke(n: string, i: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: { message: string } }> } }).maws.invoke(n, i);
          if (!result.ok) throw new Error(result.error.message);
          return result.value;
        }, [name, input] as const);
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.maximize());
      const sessionTab = mainTabById(page, `session:${await addressed(page, scratch.appSessionId)}`);

      // A document in a main tab, made through the product's own command, with a line of text to find.
      await step('document', async () => {
        await expect.poll(async () => ((await invoke('engine.hostState', undefined)) as { state: string }).state, { timeout: 20_000 }).toBe('ready');
        const { artifact } = (await invoke('artifacts.create', { kind: 'document', title: 'Key check notes' })) as { artifact: { id: string } };
        await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
        await page.locator('[data-library]').getByRole('article', { name: 'Key check notes', exact: true }).click({ timeout: 15_000 });
        const editor = page.locator(`[data-region="main"] [data-artifact-tab="${artifact.id}"] .ds-doc .ProseMirror`);
        await expect(editor).toBeVisible({ timeout: 15_000 });
        await editor.click();
        await page.keyboard.insertText('Find the needle in this document; a second needle.');
      });
      await step('session pane in front', async () => {
        await sessionTab.click();
        await expect(sessionTab).toHaveAttribute('aria-selected', 'true');
      });

      // The editable file beside the chat, in the side column.
      await step('editable file', async () => {
        const viewer = await openInViewer(p, APP);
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

      console.log(`[u3b2-hold] ready: holding ${Math.round(KEYS_HOLD_MS / 1000)} s; renderer lines under [u3b2-keys] follow`);
      await new Promise((resolve) => setTimeout(resolve, KEYS_HOLD_MS));
    }, (s) => Object.assign(s.env, { MAWS_E2E_FOREGROUND: '1' })); // a window a person can see, click and type into
  } finally {
    await server.close();
  }
});
