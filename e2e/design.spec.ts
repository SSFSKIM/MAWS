// The design workbench in the product build (docs/doperpowers/plans/2026-10-16-p3-e1-design-workbench.md, M3,
// acceptance 2; `pnpm e2e:design`). A design is created by the human's `artifacts.create` and seeded from files through
// the renderer's seam (`window.__maws_design`; e2e/support/design.ts), on a scratch profile.
// - Two replicas: the design opens in the panel's Artifacts tool (pinned) and in an `artifact` main tab; a board moved
//   in one is moved in the other. Every board is mounted as its own canvas (the same nodes through pan and zoom), at
//   its size with the screen type defaults; fit all, the wheel and a pinch; the panel with the phone selected and its
//   inspector open, measured before its bounds are read.
// - Board frames: a title drag moves a board (⌘ freely, else snapped to a sibling's edge or middle, or to an equal gap
//   between two, with its guide), one undo step; a handle resizes it; a preset sizes it; the cap is refused by name; the
//   list adds from a preset, duplicates, reorders by the keyboard and deletes; every one undone from one stack. A held
//   board is drawn labelled and never moved; Theme restyles every board through the document medium.
// - Elements (parent Decision Log 20): a press on an inactive board's content activates it and selects the element
//   with no move and no pan; a board move and an element edit undone from one stack; Insert on the phone at screen type;
//   a double-click on an inactive board's heading edits it in one gesture (P4-B2, T22). C's gestures on an element and
//   text through a Korean composition are the deck's, on the shared overlay (e2e/presentations.spec.ts and
//   e2e/presentations-ime.spec.ts).
import { localRef } from './support/address';
import { mainTabById, openArtifactReplicaInPanel } from './support/shell';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { ScratchRepo } from '../test/support/scratch-repo';
import { launchMaws, type MawsLaunch } from './support/launch';
import { newChatIn, openProject } from './support/sidebar';
import {
  boardAt,
  boardOf,
  boardsOf,
  centre,
  createDesign,
  DESIGN_FILES,
  drag,
  elementOf,
  expectSurfaceBounds,
  filesOf,
  frameOf,
  FRAMES,
  headerAction,
  ok,
  openFromLibrary,
  ORDER,
  plain,
  px,
  seamInstalled,
  surfaceEvidence,
  viewOf,
  worldAt,
} from './support/design';

let launch: MawsLaunch | null = null;
let repo: ScratchRepo | null = null;
test.afterEach(async () => {
  await launch?.cleanup();
  launch = null;
  repo?.dispose();
  repo = null;
});

async function ready(): Promise<Page> {
  launch = await launchMaws();
  await launch.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1600, 1000));
  const { page } = launch;
  await expect.poll(async () => (await ok<{ state: string }>(page, 'engine.hostState')).state, { timeout: 20_000, message: 'the engine host is ready' }).toBe('ready');
  await expect.poll(() => seamInstalled(page), { message: 'the seam is installed' }).toBe('object');
  return page;
}

/** The design in the right sidebar's Artifacts tool and in a main tab: two replicas in one window. */
async function inPanelAndTab(page: Page, id: string): Promise<{ panel: Locator; inPanel: Locator; inMain: Locator }> {
  // a chat shown, whose space holds both: the design's own tab in the main area, and the Artifacts tool's record beside it
  repo = await ScratchRepo.create({ sentinels: false });
  const project = await ok<{ name: string }>(page, 'session.projects.add', { directory: repo.root });
  await openProject(page, project.name);
  await newChatIn(page, project.name);
  const panel = page.locator('[data-region="panel"]');
  await openArtifactReplicaInPanel(page, id);
  const inPanel = panel.locator(`[data-design-artifact="${id}"]`);
  await expect(inPanel.locator('[data-design-editor]')).toBeVisible({ timeout: 15_000 });
  await mainTabById(page, `artifact:${await localRef(page)}:${id}`).click();
  const inMain = page.locator(`[data-region="main"] [data-design-artifact="${id}"]`);
  await expect(inMain.locator('[data-design-editor]')).toBeVisible({ timeout: 15_000 });
  return { panel, inPanel, inMain };
}

const frameOnly = (id: keyof typeof FRAMES) => {
  const { x, y, w, h } = FRAMES[id]!;
  return { x, y, w, h };
};

test('a design in the panel and a main tab: two replicas, every board mounted through pan and zoom, and the narrow panel’s fit', async () => {
  test.setTimeout(180_000);
  const page = await ready();
  const id = await createDesign(page, 'Launch screens', DESIGN_FILES);
  expect((await boardsOf(page, id)).map((b) => b.id)).toEqual(ORDER);

  const { panel, inPanel, inMain } = await inPanelAndTab(page, id);
  await expect(page.locator('[data-region="main"] [data-editor-header] [data-header-title]')).toHaveText('Launch screens');
  await expect(page.locator('[data-region="main"] [data-editor-header] [data-header-saved]')).toHaveText('All changes saved');

  // every board mounted in both replicas, each its own canvas at its size, marked a board: the screen type defaults
  for (const where of [inMain, inPanel]) await expect(where.locator('[data-board-id] .maws-slide[data-board]')).toHaveCount(ORDER.length);
  const fontSize = (boardId: string, eid: string) => inMain.locator(`[data-board-id="${boardId}"] [data-eid="${eid}"]`).evaluate((n) => getComputedStyle(n).fontSize);
  await expect.poll(() => fontSize('phone', 'title')).toBe('32px');
  expect(await fontSize('phone', 'lede')).toBe('16px');
  await expect(inMain.locator('[data-board-id="broken"]')).toHaveAttribute('data-held', '');

  // fit all: every board inside the world
  await inMain.getByRole('combobox', { name: 'Zoom' }).selectOption('fit-all');
  const world = (await inMain.locator('[data-design-world]').boundingBox())!;
  for (const b of ORDER) {
    const box = (await inMain.locator(`[data-board-id="${b}"]`).boundingBox())!;
    expect(box.x, b).toBeGreaterThanOrEqual(world.x - 1);
    expect(box.y, b).toBeGreaterThanOrEqual(world.y - 1);
    expect(box.x + box.width, b).toBeLessThanOrEqual(world.x + world.width + 1);
    expect(box.y + box.height, b).toBeLessThanOrEqual(world.y + world.height + 1);
  }
  // each title stays over its own board at any zoom: never wider than the board is drawn, so never into a neighbour's;
  // its full name and size stay its tooltip
  const labels = await Promise.all(
    ORDER.map(async (b) => ({ b, title: (await inMain.locator(`[data-board-title="${b}"]`).boundingBox())!, board: (await inMain.locator(`[data-board-id="${b}"]`).boundingBox())! })),
  );
  for (const { b, title, board } of labels) {
    expect(title.x, b).toBeGreaterThanOrEqual(board.x - 1);
    expect(title.x + title.width, b).toBeLessThanOrEqual(board.x + board.width + 1);
  }
  for (let i = 1; i < labels.length; i++) expect(labels[i]!.title.x, `${labels[i]!.b} after ${labels[i - 1]!.b}`).toBeGreaterThanOrEqual(labels[i - 1]!.title.x + labels[i - 1]!.title.width - 1);
  await expect(inMain.locator('[data-board-title="poster"]')).toHaveAttribute('title', 'Poster, 1,080 × 9,000');

  // a drag on the empty world pans it; every canvas stays mounted: the same nodes before and after
  const canvases = inMain.locator('[data-board-id] .maws-slide');
  await canvases.evaluateAll((ns) => ns.forEach((n, i) => ((n as HTMLElement).dataset.e2eMark = String(i))));
  const before = (await viewOf(page, id, 'main')).viewport!;
  const from = await worldAt(inMain, before, 200, 4000); // below the phone: no board there
  expect(await inMain.locator('[data-design-world]').evaluate((world, point) => {
    const hit = document.elementFromPoint(point.x, point.y);
    return hit !== null && world.contains(hit) && hit.closest('[data-board-id], [data-board-title]') === null;
  }, from), 'the empty-world pan begins on exposed canvas, not an overlaid Boards sheet').toBe(true);
  await drag(page, from, { x: from.x - 80, y: from.y - 60 });
  // P4-B3 Decision Log 35: the main tab adopts the view the panel held (X38's carry), whose arithmetic leaves the pan
  // about 3 × 10⁻⁵ px off; the offsets are compared within that, the zoom exactly
  await expect
    .poll(async () => {
      const after = (await viewOf(page, id, 'main')).viewport!;
      return { zoom: after.zoom, dx: Math.abs(after.x - (before.x - 80)), dy: Math.abs(after.y - (before.y - 60)) };
    })
    .toEqual({ zoom: before.zoom, dx: expect.closeTo(0, 3), dy: expect.closeTo(0, 3) });
  expect(await canvases.evaluateAll((ns) => ns.map((n) => (n as HTMLElement).dataset.e2eMark))).toEqual(ORDER.map((_, i) => String(i)));

  // the wheel pans; a pinch (⌃-wheel) zooms about the pointer
  const mid = await centre(inMain.locator('[data-design-world]'));
  await page.mouse.move(mid.x, mid.y);
  const v1 = (await viewOf(page, id, 'main')).viewport!;
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await viewOf(page, id, 'main')).viewport!.y).toBeLessThan(v1.y - 60);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await viewOf(page, id, 'main')).viewport!.zoom).toBeGreaterThan(v1.zoom);
  expect(await canvases.evaluateAll((ns) => ns.map((n) => (n as HTMLElement).dataset.e2eMark))).toEqual(ORDER.map((_, i) => String(i)));
  await inMain.getByRole('combobox', { name: 'Zoom' }).selectOption('fit-all');

  // an edit in one replica patches the other: the tablet moved through the main tab's inspector, then undone
  await inMain.locator('[data-board-title="tablet"]').click();
  const boardX = inMain.getByRole('textbox', { name: 'Board X' });
  await boardX.fill('600');
  await boardX.press('Enter');
  await expect(inPanel.locator('[data-board-id="tablet"]')).toHaveCSS('left', '600px', { timeout: 1_000 });
  await inMain.getByRole('button', { name: 'Undo' }).click();
  await expect(inPanel.locator('[data-board-id="tablet"]')).toHaveCSS('left', '490px', { timeout: 1_000 });

  // the narrow panel: the phone picked from the board list (a sheet over the world, closing once picked), the inspector
  // opened under the world, the phone fitted into what the world has left
  await inPanel.getByRole('button', { name: 'Boards', exact: true }).click();
  await inPanel.getByRole('button', { name: /^Phone, / }).click();
  await expect(inPanel.locator('[data-design-rail="boards"]')).toHaveCount(0);
  await inPanel.getByRole('button', { name: 'Inspector', exact: true }).click();
  await inPanel.getByRole('combobox', { name: 'Zoom' }).selectOption('fit-selection');
  await expect(inPanel.getByRole('textbox', { name: 'Board width' })).toHaveValue('390');
  await expect(inPanel.locator('[data-board-id="phone"]')).toHaveAttribute('data-frame-selected', 'true');
  // measured before its bounds are read, so a first failing bound hides nothing: nothing of the editor's chrome is
  // outside it sideways, nothing overflows and nothing is scrolled
  expectSurfaceBounds('design-panel-phone', await surfaceEvidence(page, 'design-panel-phone', inPanel, panel));
  expect((await inPanel.getByRole('combobox', { name: 'Zoom' }).boundingBox())!.width).toBeGreaterThanOrEqual(56);
  expect((await inPanel.getByRole('button', { name: 'Text style', exact: true }).boundingBox())!.height).toBeLessThan(40); // one line, not a letter a line
  // the world keeps a usable height above the inspector, and shows the selected phone whole in it
  const worldBox = (await inPanel.locator('[data-design-world]').boundingBox())!;
  expect(worldBox.height).toBeGreaterThanOrEqual(150);
  const inspectorBox = (await inPanel.locator('[data-design-rail="inspector"]').boundingBox())!;
  expect(inspectorBox.y).toBeGreaterThanOrEqual(worldBox.y + worldBox.height - 1);
  const phoneBox = (await inPanel.locator('[data-board-id="phone"]').boundingBox())!;
  expect(phoneBox.x).toBeGreaterThanOrEqual(worldBox.x - 1);
  expect(phoneBox.y).toBeGreaterThanOrEqual(worldBox.y - 1);
  expect(phoneBox.x + phoneBox.width).toBeLessThanOrEqual(worldBox.x + worldBox.width + 1);
  expect(phoneBox.y + phoneBox.height).toBeLessThanOrEqual(worldBox.y + worldBox.height + 1);

  expect(launch!.consoleErrors()).toEqual([]);
});

test('board frames: moved and snapped, resized, sized by preset and refused past the cap; the list adds, duplicates, reorders and deletes; one undo stack; a held board never moves; Theme restyles every board', async () => {
  test.setTimeout(180_000);
  const page = await ready();
  const id = await createDesign(page, 'Launch screens', DESIGN_FILES);
  const tab = await openFromLibrary(page, 'Launch screens', id);
  const frame = (boardId: string) => frameOf(page, id, boardId);
  const view = async () => (await viewOf(page, id, 'main')).viewport!;

  // the tablet's frame selected and the world at 25 % about it
  const title = tab.locator('[data-board-title="tablet"]');
  await title.click();
  await expect(tab.locator('[data-board-id="tablet"]')).toHaveAttribute('data-frame-selected', 'true');
  await tab.getByRole('combobox', { name: 'Zoom' }).selectOption('fit-selection');
  await tab.getByRole('combobox', { name: 'Zoom' }).selectOption('0.25');
  expect((await view()).zoom).toBe(0.25);

  // a title drag moves the board (⌘: no snapping): 40 × 20 screen px are 160 × 80 world px at 25 %
  const t0 = await centre(title);
  await page.keyboard.down('Meta');
  await drag(page, t0, { x: t0.x + 40, y: t0.y + 20 });
  await page.keyboard.up('Meta');
  await expect.poll(() => frame('tablet')).toEqual({ x: 650, y: 80, w: 834, h: 1194 });
  // dropped 4 world px below its siblings' tops: snapped to them, a guide drawn while it does
  const t1 = await centre(title);
  await drag(page, t1, { x: t1.x, y: t1.y - 19 }, { during: async () => await expect(tab.locator('.design-world-screen .deck-guide').first()).toBeVisible() });
  await expect.poll(() => frame('tablet')).toEqual({ x: 650, y: 0, w: 834, h: 1194 });
  // each drag one undo step
  await tab.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => frame('tablet')).toEqual({ x: 650, y: 80, w: 834, h: 1194 });
  await tab.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(() => frame('tablet')).toEqual({ x: 650, y: 0, w: 834, h: 1194 });

  // a handle resizes it: 25 screen px are 100 world px
  const e = await centre(tab.locator('[data-board-handle="e"]'));
  await page.keyboard.down('Meta');
  await drag(page, e, { x: e.x + 25, y: e.y });
  await page.keyboard.up('Meta');
  await expect.poll(() => frame('tablet')).toEqual({ x: 650, y: 0, w: 934, h: 1194 });

  // a preset sizes it; a size past the cap is refused with the limit and nothing is written
  await tab.getByRole('combobox', { name: 'Board size' }).selectOption('phone');
  await expect.poll(() => frame('tablet')).toEqual({ x: 650, y: 0, w: 390, h: 844 });
  const height = tab.getByRole('textbox', { name: 'Board height' });
  await height.fill('20000');
  await height.press('Enter');
  await expect(tab.getByRole('alert')).toHaveText('At most 16,384 px a side'); // the word cut (G539): the limit in a person's words
  expect(await frame('tablet')).toEqual({ x: 650, y: 0, w: 390, h: 844 });
  await height.press('Escape');

  // M6: the now phone-sized tablet dropped 5 world px below the desktop's middle: its middle snapped to the desktop's,
  // a centre guide drawn (no edge or gap lies within the six screen px there)
  const t2 = await centre(title);
  await drag(page, t2, { x: t2.x, y: t2.y + 95 * 0.25 }, { during: async () => await expect(tab.locator('.design-world-screen .deck-guide[data-guide="centre"]').first()).toBeVisible() });
  await expect.poll(() => frame('tablet')).toEqual({ x: 650, y: 512 - 844 / 2, w: 390, h: 844 });
  // then 7 world px short of centred between the phone (ending at 390) and the desktop (starting at 1,424): an equal gap
  // either side, its gap guides drawn
  const t3 = await centre(title);
  await drag(page, t3, { x: t3.x + 55 * 0.25, y: t3.y }, { during: async () => await expect(tab.locator('.design-world-screen .deck-guide[data-guide="gap"]').first()).toBeVisible() });
  const between = (390 + 1424 - 390) / 2;
  await expect.poll(() => frame('tablet')).toEqual({ x: between, y: 90, w: 390, h: 844 });
  expect(between - 390).toBe(1424 - (between + 390));
  for (let i = 0; i < 2; i++) await tab.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => frame('tablet')).toEqual({ x: 650, y: 0, w: 390, h: 844 });

  // the list: add from a preset, duplicate, reorder by the keyboard, delete
  await tab.getByRole('button', { name: 'Add board' }).click();
  await page.getByRole('menuitem', { name: 'Slide 1,920 × 1,080' }).click();
  await expect.poll(async () => (await boardsOf(page, id)).length).toBe(6);
  const added = (await boardsOf(page, id)).at(-1)!;
  expect(added.title).toBe('Slide');
  expect(added.frame).toMatchObject({ w: 1920, h: 1080 });
  await expect(tab.locator(`[data-board-id="${added.id}"] .maws-slide[data-board]`)).toHaveCount(1);

  await tab.getByRole('button', { name: 'Board Phone options' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click(); // the word cut (G525)
  await expect.poll(async () => (await boardsOf(page, id)).length).toBe(7);
  const copy = (await boardsOf(page, id))[1]!;
  expect(copy.frame).toEqual({ x: 490, y: 0, w: 390, h: 844 });
  expect((await boardOf(page, id, copy.id)).children.map((c) => c.id)).not.toContain('cta'); // its elements under new ids

  const ids = async () => (await boardsOf(page, id)).map((b) => b.id);
  const before = await ids();
  const row = tab.locator('[data-board-row="tablet"]');
  await row.getByRole('button', { name: /^Tablet, / }).focus();
  await page.keyboard.press('Space');
  await expect(row).toHaveAttribute('data-dragging', 'true');
  // the sensor starts listening a tick after the lift: press until the row moves (C's filmstrip spec)
  await expect(async () => {
    if (!/translate3d\(0px, [1-9]/.test((await row.getAttribute('style')) ?? '')) await page.keyboard.press('ArrowDown');
    await expect(row).toHaveAttribute('style', /translate3d\(0px, [1-9]/, { timeout: 250 });
  }).toPass();
  const next = before[before.indexOf('tablet') + 1]!;
  await expect(page.locator('[id^="DndLiveRegion"]').filter({ hasText: `Tablet, moved to position ${before.indexOf('tablet') + 2}.` })).toHaveCount(1); // W1-C L283: by name and position, no id
  await page.keyboard.press('Space');
  const at = before.indexOf('tablet');
  await expect.poll(ids).toEqual([...before.slice(0, at), next, 'tablet', ...before.slice(at + 2)]);

  await tab.locator(`[data-board-row="${copy.id}"]`).getByRole('button', { name: 'Board Phone options' }).click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect.poll(async () => (await ids()).includes(copy.id)).toBe(false);

  // undone from one stack: the delete, the reorder, the duplicate, the add
  for (let i = 0; i < 4; i++) await tab.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(ids).toEqual(ORDER);

  // the held board: labelled, its frame selected but not moved, no handles
  await tab.getByRole('combobox', { name: 'Zoom' }).selectOption('fit-all');
  const held = tab.locator('[data-board-id="broken"]');
  await expect(held).toHaveAttribute('data-held', '');
  const bt = await centre(tab.locator('[data-board-title="broken"]'));
  await drag(page, bt, { x: bt.x + 60, y: bt.y });
  await expect(held).toHaveAttribute('data-frame-selected', 'true');
  expect(await frameOf(page, id, 'broken')).toEqual(frameOnly('broken'));
  await expect(tab.locator('[data-board-handle]')).toHaveCount(0);

  // Theme: an override of the background recolours every board (the deck root's dsOverrides, the document medium's scope)
  await headerAction(page, 'Theme');
  const theme = tab.locator('[data-deck-rail="theme"]');
  await expect(theme).toBeVisible();
  const background = theme.getByRole('textbox', { name: 'Background', exact: true });
  await background.fill('#123456');
  await background.press('Enter');
  for (const b of ['phone', 'tablet', 'desktop', 'poster']) await expect.poll(() => tab.locator(`[data-board-id="${b}"] .maws-slide`).evaluate((n) => getComputedStyle(n).backgroundColor), { message: b }).toBe('rgb(18, 52, 86)');
  await expect.poll(async () => (JSON.parse((await filesOf(page, id))['project/canvas.json']!) as { dsOverrides?: unknown }).dsOverrides).toEqual({ '--ds-color-bg': '#123456' });

  expect(launch!.consoleErrors()).toEqual([]);
});

test('elements on boards: an inactive board’s press activates and selects without moving, one undo stack with the board’s, Insert at screen type, and a double-click that edits an inactive board’s heading in one gesture', async () => {
  test.setTimeout(180_000);
  const page = await ready();
  const id = await createDesign(page, 'Launch screens', DESIGN_FILES);
  const tab = await openFromLibrary(page, 'Launch screens', id);
  const element = (eid: string, boardId = 'desktop') => elementOf(page, id, boardId, eid);
  const tabView = () => viewOf(page, id, 'main');

  // the desktop zoomed to, the phone the active board: the desktop's content is an inactive board's
  await tab.getByRole('button', { name: 'Board Desktop options' }).click();
  await page.getByRole('menuitem', { name: 'Zoom to board' }).click();
  await tab.getByRole('button', { name: /^Phone, / }).click();
  await expect.poll(async () => (await tabView()).currentBoard).toBe('phone');
  const vBefore = (await tabView()).viewport;
  const d = await boardAt(tab, 'desktop', frameOnly('desktop'));

  // a press and drag on its red box: the desktop becomes active and the box selected; nothing moves, nothing pans
  await drag(page, d.at(300, 560), d.at(380, 600));
  await expect.poll(async () => {
    const t = await tabView();
    return [t.currentBoard, t.selection];
  }).toEqual(['desktop', ['a']]);
  expect((await tabView()).viewport).toEqual(vBefore);
  expect(await frameOf(page, id, 'desktop')).toEqual(frameOnly('desktop'));
  expect((await element('a'))?.style.left).toBe('200px');
  await expect(tab.locator('[data-active-board="desktop"] [data-overlay] [data-selected="a"]')).toBeVisible();

  // the next gesture edits: a drag moves the box
  await drag(page, d.at(300, 560), { x: d.at(300, 560).x + 40, y: d.at(300, 560).y });
  await expect.poll(async () => px((await element('a'))?.style.left)).toBeGreaterThan(200);

  // a board move and the element's move before it undo in turn from one stack
  const dt = await centre(tab.locator('[data-board-title="desktop"]'));
  await page.keyboard.down('Meta');
  await drag(page, dt, { x: dt.x + 30, y: dt.y });
  await page.keyboard.up('Meta');
  await expect.poll(async () => (await frameOf(page, id, 'desktop'))!.x).toBeGreaterThan(1424);
  await tab.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await frameOf(page, id, 'desktop'))!.x).toBe(1424);
  await tab.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await element('a'))?.style.left).toBe('200px');

  // Insert on the phone: a text box at the board's screen type (no slide font size), fitted to the phone
  await tab.getByRole('button', { name: 'Board Phone options' }).click();
  await page.getByRole('menuitem', { name: 'Zoom to board' }).click();
  await tab.getByRole('button', { name: /^Phone, / }).click();
  await tab.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Text box', exact: true }).click();
  await expect(tab.locator('.deck-textbox')).toBeFocused();
  await page.keyboard.press('Escape');
  const inserted = (await boardOf(page, id, 'phone')).children.find((c) => c.tag === 'p' && c.id !== 'lede')!;
  expect(inserted.style['font-size']).toBeUndefined();
  expect(px(inserted.style.width)).toBeLessThanOrEqual(312);
  expect(await tab.locator(`[data-board-id="phone"] [data-eid="${inserted.id}"]`).evaluate((n) => getComputedStyle(n).fontSize)).toBe('16px');

  // P4-B2 (T22 and T5, D12; docs/doperpowers/plans/2026-10-21-p4-b2-slides-boards.md D5): a double-click on an inactive
  // board's heading activates the board (the world's press) and edits the heading with the word under the pointer
  // selected, in one gesture (the newly active board's overlay takes the double-click)
  await page.keyboard.press('Escape'); // nothing left selected on the phone
  await tab.getByRole('button', { name: 'Board Desktop options' }).click();
  await page.getByRole('menuitem', { name: 'Zoom to board' }).click();
  await tab.getByRole('button', { name: /^Phone, / }).click();
  await expect.poll(async () => (await tabView()).currentBoard).toBe('phone');
  const head = (await tab.locator('[data-board-id="desktop"] [data-eid="head"]').boundingBox())!;
  await page.mouse.dblclick(head.x + 20, head.y + head.height / 2);
  await expect.poll(async () => {
    const t = await tabView();
    return [t.currentBoard, t.selection];
  }).toEqual(['desktop', ['head']]);
  const box = tab.locator('[data-board-id="desktop"] [data-eid="head"] .deck-textbox');
  await expect(box).toBeFocused();
  // the edit began with the word selected ("Overview", one word), not the ARMED box the first press already mounted
  // (whose first key would replace the text too): the world no longer armed, the editor's selection the word (Tiptap's
  // root carries its editor)
  await expect(tab.locator('[data-design-world][data-armed]')).toHaveCount(0);
  type WithEditor = { editor: { state: { selection: { from: number; to: number }; doc: { textBetween(from: number, to: number): string } } } };
  await expect.poll(() => box.evaluate((n) => ((s) => s.doc.textBetween(s.selection.from, s.selection.to))((n as unknown as WithEditor).editor.state))).toBe('Overview');
  await page.keyboard.type('Summary');
  await expect.poll(async () => plain(await elementOf(page, id, 'desktop', 'head'))).toBe('Summary');
  await page.keyboard.press('Escape');
  await expect(tab.locator('[data-design-world][data-armed]')).toHaveCount(1);
  expect(launch!.consoleErrors()).toEqual([]);
});
