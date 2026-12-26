// E4d's `browser-comment` group (docs/doperpowers/plans/2026-10-06-e4d-comment-mode.md, Acceptance G1, G2 and "Also
// pinned"): comment mode on the real Electron, over E4a's scene (the product app over the replay, a local server on
// loopback; support/browser-scene.ts, support/browser-server.ts with E4d's `/comment.html`). It holds what needs a real
// page, a real native view and real input; the arm's protocol, its refusals, the gate, the names and the pass are the
// unit suites' (src/main/browser/comment, src/preload/browser-comment.test.ts, src/shared/browser/describe.test.ts,
// src/renderer/src/side/card).
//
// (1) One launch, one page: the toggle, the hover outline, a click pick and its card docked under the page, no event
// reaching the page; Esc in the page and in the chrome; a frame, a shadow host and a top-layer dialog; an area; the
// strip's opening keeping the picked element in view, and its close letting go of it; five comments at the smallest
// window, each anchor resolving with E4c's own expression. (2) On a live parent (E3's replay journals): Send to main, a Side thread in the card, its hand-off
// to the Side pane and the ways back (Reopen in browser, the page's URL, Show in browser, Show here). (3) The pin of a page
// at a device size, across the window's zoom.
// Runs under `pnpm e2e:browser-comment` (a harness build, MAWS_HARNESS=1 for playwright.config.ts's list); each launch
// passes MAWS_HARNESS=0, so the window is the product app.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Anchor } from '@shared/anchor/anchor';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { JournalRow } from '@shared/wire/journal';
import { anchoredMessage, readAnchoredMessage } from '../src/shared/anchor/message';
import { addressed } from './support/address';
import { startBrowserServer } from './support/browser-server';
import { address, browserIn, expectOnPane, launchBrowserScene, openBrowser, overflow, pageAt, paneIn, paneRect, resizeWindow, tabAt, tabState, tabsOf, viewOf, type BrowserScene } from './support/browser-scene';
import { invoke, launchReady, value } from './support/c7-replay';
import { clearToasts, closeScene, scratchProject, show, type Scratch } from './support/maws-tools';
import { SideJournal } from './support/side-replay';
import { sideColumn, sideTab } from './support/shell';
import { zoomLineGone, zoomTo } from './support/zoom'; // UX wave U6b-5b

test.describe.configure({ timeout: 180_000 });

const COMMENT_PAGE = '/comment.html';
const INCREMENT_LABEL = 'button “Increment”';
const INCREMENT_A11Y = 'main > region “A form” > button “Increment”';

// ---- the scene --------------------------------------------------------------------------------------------------------

interface CommentSceneOptions {
  titles: string[];
  // C10's replay seam (`MAWS_E2E_REPLAY_FIXTURES`): each launch the session service makes takes the next journal; handed
  // to the app through the runner's environment, as launchBrowserScene hands MAWS_E2E_SAVE_PATH (Surprises, M0)
  fixtures?(scratch: Scratch): string[];
}

// One launch over a fresh scratch project and a fresh server, closed (console clean, every replay followed) after the body.
async function commentScene(opts: CommentSceneOptions, body: (s: BrowserScene) => Promise<void>): Promise<void> {
  const scratch = scratchProject({ titles: opts.titles });
  const server = await startBrowserServer();
  const before = process.env.MAWS_E2E_REPLAY_FIXTURES;
  try {
    const fixtures = opts.fixtures?.(scratch) ?? [];
    if (fixtures.length > 0) process.env.MAWS_E2E_REPLAY_FIXTURES = fixtures.join(',');
    let s: BrowserScene;
    try {
      s = await launchBrowserScene(scratch, server);
    } finally {
      if (before === undefined) delete process.env.MAWS_E2E_REPLAY_FIXTURES;
      else process.env.MAWS_E2E_REPLAY_FIXTURES = before;
    }
    try {
      await listen(s);
      await body(s);
    } catch (error) {
      await s.maws.cleanup();
      throw error;
    }
    await closeScene(s);
  } finally {
    await server.close();
    rmSync(scratch.root, { recursive: true, force: true });
  }
}

// ---- main's seam (`__maws_browser_comment`, src/main/browser/comment/index.ts; the e2e does not import main's code) -----

interface CommentState {
  armed: boolean;
  arming: boolean; // main awaits the preload's acknowledgement (Decision Log 34)
  epoch: number;
  dropped: number;
  webContentsId: number | null;
}
interface CommentSeam {
  pickAt(tabId: string, x: number, y: number): boolean;
  state(tabId: string): CommentState | null;
  sendInput(tabId: string, event: { type: 'keyDown' | 'keyUp'; keyCode: string }): boolean;
}
const stateOf = (s: BrowserScene, tabId: string): Promise<CommentState> =>
  s.maws.app.evaluate((_electron, id) => (globalThis as unknown as { __maws_browser_comment: CommentSeam }).__maws_browser_comment.state(id)!, tabId);
const seamPickAt = (s: BrowserScene, tabId: string, x: number, y: number): Promise<boolean> =>
  s.maws.app.evaluate((_electron, [id, px, py]) => (globalThis as unknown as { __maws_browser_comment: CommentSeam }).__maws_browser_comment.pickAt(id as string, px as number, py as number), [tabId, x, y] as const);
const seamEscape = (s: BrowserScene, tabId: string): Promise<boolean> =>
  s.maws.app.evaluate((_electron, id) => (globalThis as unknown as { __maws_browser_comment: CommentSeam }).__maws_browser_comment.sendInput(id, { type: 'keyDown', keyCode: 'Escape' }), tabId);

// ---- the app window's record of comment mode's events ------------------------------------------------------------------

type Picked = { tabId: string; appSessionId: string; anchor: Anchor; crop: 'attached' | 'none' | 'tooLarge' | 'failed'; position?: { x: number; y: number } };
type Changed = { at: number; payload: { tabId: string; on: boolean; reason: string } };
type Recorded = { picked: Picked[]; changed: Changed[] };

async function listen(s: BrowserScene): Promise<void> {
  await s.page.evaluate(() => {
    const w = window as unknown as { __e4d?: Recorded };
    if (w.__e4d) return;
    const log: Recorded = { picked: [], changed: [] };
    w.__e4d = log;
    window.maws.on('browser.comment.picked', (payload) => log.picked.push(payload as Picked));
    window.maws.on('browser.comment.changed', (payload) => log.changed.push({ at: Date.now(), payload: payload as Changed['payload'] }));
  });
}
const recorded = (s: BrowserScene): Promise<Recorded> => s.page.evaluate(() => (window as unknown as { __e4d: Recorded }).__e4d);
async function lastPicked(s: BrowserScene, count: number): Promise<Picked> {
  await expect.poll(async () => (await recorded(s)).picked.length, { message: `pick ${count} reached the window` }).toBe(count);
  return (await recorded(s)).picked.at(-1)!;
}

// ---- the chrome, the page, the card -------------------------------------------------------------------------------------

const toggleOf = (view: Locator): Locator => view.locator('[data-browser-comment]');
// P2-E2: a pick on a tab whose view a pane of the window holds opens the comment card in that pane's strip, not E3's
// sheet; the card's form is the sheet's (`CommentFormParts`), so the sheet's locators find it.
const cardOf = (s: BrowserScene, label: string): Locator => s.page.locator('[data-card-dock] [data-comment-card]').and(s.page.getByRole('dialog', { name: `Comment on ${label}` }));
const commentNodes = (page: Page) => page.locator('maws-comment-shield, maws-comment-overlay, maws-comment-badge');

type Rect = { x: number; y: number; width: number; height: number };
const rectOf = (target: Locator): Promise<Rect> =>
  target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });
const centre = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const nextFrames = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const near = (a: number, b: number, slack: number) => Math.abs(a - b) <= slack;
const scrollOf = (page: Page) => page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));

function expectBox(box: Anchor['box'], want: Rect, slack = 2): void {
  expect(box, 'the anchor carries a box').toBeDefined();
  expect(near(box!.x, want.x, slack) && near(box!.y, want.y, slack) && near(box!.width, want.width, slack) && near(box!.height, want.height, slack), `box ${JSON.stringify(box)} against ${JSON.stringify(want)}`).toBe(true);
}

interface CommentTab {
  panel: Locator;
  tabId: string;
  url: string;
  page: Page;
}

// The view on a surface's pane after a session's turn ended there. A quiet launch is natively unfocused and a Mac that
// refuses OS notifications says "finished" in a toast instead, which covers the page at a moment of its own: it is
// dismissed through its UI until the page shows. Anything else over the page stays, and fails this.
async function expectOnPaneAfterTurn(s: BrowserScene, tabId: string, pane: Locator, surface: 'panel' | 'main'): Promise<void> {
  await expect(async () => {
    await clearToasts(s.page);
    await expectOnPane(s, tabId, pane, surface);
  }).toPass({ timeout: 15_000 });
}

// The session shown, its optional Browser surface opened, the comment page loaded and on the pane.
async function openCommentPage(s: BrowserScene, id: AppSessionId): Promise<CommentTab> {
  await show(s, id);
  const panel = await openBrowser(s);
  const url = s.server.url(COMMENT_PAGE);
  await address(panel, url);
  const tabId = await tabAt(s, id, url);
  const page = await pageAt(s, url);
  await expect(page.locator('#increment')).toBeVisible();
  // Quiet launches are natively unfocused: a preparatory turn can leave a real completion toast over this page.
  // Dismiss it through its UI before asserting an uncovered, live page; browser.spec separately pins toast cover.
  await clearToasts(s.page);
  try {
    await expectOnPane(s, tabId, paneIn(panel), 'panel');
  } catch (error) {
    const state = await tabState(s, tabId);
    const shell = await s.page.evaluate((pane) => ({
      focused: document.hasFocus(), visibility: document.visibilityState, viewport: { width: window.innerWidth, height: window.innerHeight },
      regions: Array.from(document.querySelectorAll('[data-region]')).map((element) => ({ region: element.getAttribute('data-region'), inert: element.hasAttribute('inert'), rect: element.getBoundingClientRect().toJSON() })),
      layers: Array.from(document.querySelectorAll('body > :not(#root):not(script):not(style), [data-toast-viewport] > *, [role="dialog"], [role="alertdialog"], aside[aria-label="Session cards"]')).map((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const popper = element.matches('[data-radix-popper-content-wrapper]');
        return {
          tag: element.tagName, role: element.getAttribute('role'), label: element.getAttribute('aria-label'),
          text: element.textContent?.trim().slice(0, 500), display: style.display, visibility: style.visibility,
          hidden: element.closest('[hidden], [inert], [aria-hidden="true"]')?.outerHTML.slice(0, 300),
          popper, tooltip: element.querySelector('[role="tooltip"]') !== null,
          modal: !popper && (element.matches('[role="dialog"], [role="alertdialog"]') || element.querySelector('[role="dialog"], [role="alertdialog"]') !== null),
          focusGuard: element.hasAttribute('data-radix-focus-guard'),
          intersects: rect.left < pane.x + pane.width && rect.right > pane.x && rect.top < pane.y + pane.height && rect.bottom > pane.y,
          rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        };
      }),
    }), await paneRect(paneIn(panel)));
    const diagnostics = JSON.stringify({ state, shell }, null, 2);
    await test.info().attach('comment-page-placement-state', { body: Buffer.from(diagnostics), contentType: 'application/json' });
    await test.info().attach('comment-page-shell', { body: await s.page.screenshot(), contentType: 'image/png' });
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nComment-page diagnostics: ${diagnostics}`, { cause: error });
  }
  return { panel, tabId, url, page };
}

// The toggle pressed: main arms the tab and the page's preload puts its shield up.
async function arm(s: BrowserScene, t: CommentTab): Promise<void> {
  const toggle = toggleOf(t.panel);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(t.page.locator('maws-comment-shield')).toBeAttached();
  expect((await stateOf(s, t.tabId)).armed).toBe(true);
}

// A plain click at a point of the view's page (Playwright's input reaches the page as trusted input through CDP).
async function clickAt(page: Page, at: { x: number; y: number }): Promise<void> {
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
}

// The card closed (P2-E2); the view keeps to the pane, which has its whole height back (at the window's zoom `factor`,
// UX wave U6b-5b).
async function dismiss(s: BrowserScene, t: CommentTab, card: Locator, factor = 1): Promise<void> {
  await card.getByRole('button', { name: 'Close' }).click();
  await expect(card).toHaveCount(0);
  await expect(t.panel.locator('[data-card-dock]')).toHaveJSProperty('offsetHeight', 0);
  await expectOnPane(s, t.tabId, paneIn(t.panel), 'panel', 2_000, factor);
}

// What the page's own recorder heard (every pointer, mouse and wheel event type, in the capture phase on `window`), each
// with whether MAWS's shield was in the page then; emptied by `clearLog`.
type Heard = { type: string; shielded: boolean };
const heard = (page: Page): Promise<Heard[]> =>
  page.evaluate(() =>
    (document.getElementById('log')!.textContent ?? '')
      .split(',')
      .filter(Boolean)
      .map((entry) => ({ type: entry.replace(/^\*/, ''), shielded: entry.startsWith('*') })),
  );
const clearLog = (page: Page) => page.evaluate(() => void (document.getElementById('log')!.textContent = ''));
const CLICK_TYPES = new Set(['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu']);
// The press-and-release types heard (moves and boundary events apart: a pointer moving over an unarmed page is the page's).
const clicksHeard = async (page: Page) =>
  (await heard(page))
    .filter((e) => CLICK_TYPES.has(e.type))
    .map((e) => e.type)
    .join(',');
// Nothing reached the page while the shield was up (any type, moves and the wheel included), and no press or click at all.
// "While the shield was up" stands for "while armed" because the preload adds the shield and starts blocking in one
// synchronous task (its `arm`), and removes it and stops blocking in another (its `teardown`): no event can fall between
// the two, so an unmarked entry was heard while the page was unarmed. A preload that split them would make this check
// unsound.
async function expectPageHeardNothing(page: Page, what = 'no pointer, mouse or wheel event reached the page while armed'): Promise<void> {
  expect((await heard(page)).filter((e) => e.shielded).map((e) => e.type), what).toEqual([]);
  expect(await clicksHeard(page), 'no press or click reached the page').toBe('');
}

// The crops main wrote, and a PNG's size from its IHDR.
const cropsOf = (s: BrowserScene): string[] => {
  try {
    return readdirSync(join(s.maws.userData, 'browser', 'crops')).map((name) => join(s.maws.userData, 'browser', 'crops', name));
  } catch {
    return [];
  }
};
const pngSize = (bytes: Buffer) => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ---- (1) G1: the toggle, the outline, the pick, the card ---------------------------------------------------------------

// E11 F2b (Q4, owner-decided): the composer (the sheet's form, the card's since P2-E2) shows the crop as a thumbnail named "Screenshot · W × H" (main reads the file
// for it through the send's own checks); its size, from that name.
async function thumbnailSize(card: Locator): Promise<[string, string]> {
  const thumbnail = card.locator('[data-comment-screenshot]').getByRole('img', { name: /^Screenshot · \d+ × \d+$/ });
  await expect(thumbnail, 'the screenshot shows as a thumbnail').toBeVisible();
  const [, w, h] = /Screenshot · (\d+) × (\d+)/.exec((await thumbnail.getAttribute('alt'))!)!;
  return [w!, h!];
}

type RoleName = Parameters<Page['getByRole']>[0];

test('1. comment mode on a page: the toggle, the outline and a click open the card docked under the page and no event reaches the page; Esc leaves; a frame, a shadow host, a top-layer dialog and an area are picked; the strip keeps the picked element in view; five comments fit the smallest window, each anchor resolving to its element', async () => {
  test.setTimeout(240_000);
  await commentScene({ titles: ['E4d: pick'] }, async (s) => {
    const [id] = s.ids as [AppSessionId];
    const t = await openCommentPage(s, id);
    const { page } = t;
    let picks = 0;
    const nextPick = () => lastPicked(s, ++picks);

    // unarmed, the preload has put nothing in the page, and the page's recorder hears a click (so its silence later counts)
    await expect(commentNodes(page)).toHaveCount(0);
    await clickAt(page, centre(await rectOf(page.locator('header h1'))));
    await expect.poll(() => clicksHeard(page)).toBe('pointerdown,mousedown,pointerup,mouseup,click');
    expect((await heard(page)).map((e) => e.type), 'the recorder hears moves and boundary events too').toEqual(expect.arrayContaining(['pointermove', 'pointerover', 'mousemove', 'mouseover']));
    await clearLog(page);

    await arm(s, t);
    const shield = await rectOf(page.locator('maws-comment-shield'));
    // the viewport without classic scrollbars, which a `position: fixed; inset: 0` box does not cover
    const viewport = await page.evaluate(() => ({ width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }));
    expect(shield, 'the shield covers the viewport').toEqual({ x: 0, y: 0, ...viewport });

    // hover: the outline lies on the button within 1 px; the badge names it, the arm's first hover with the hint
    const button = await rectOf(page.locator('#increment'));
    await page.mouse.move(centre(button).x, centre(button).y);
    const overlay = page.locator('maws-comment-overlay');
    await expect(overlay).toBeVisible();
    const outline = await rectOf(overlay);
    expect(near(outline.x, button.x, 1) && near(outline.y, button.y, 1) && near(outline.width, button.width, 1) && near(outline.height, button.height, 1), JSON.stringify({ outline, button })).toBe(true);
    await expect(page.locator('maws-comment-badge')).toHaveText(`${INCREMENT_LABEL}\nClick to comment · drag for an area · Esc leaves`);

    // the click: the comment card docked in the pane's strip (P2-E2), titled by the label, the locator in its title, the
    // crop attached, its field taking the typing
    const fullPane = await paneRect(paneIn(t.panel));
    const full = await page.evaluate(() => window.innerHeight);
    const fullAgain = () => expect.poll(() => page.evaluate(() => window.innerHeight), { message: 'the strip gave the page its height back' }).toBe(full);
    await page.mouse.down();
    await page.mouse.up();
    const card = cardOf(s, INCREMENT_LABEL);
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-anchor-kind', 'browser-element');
    await expect(card).toHaveAttribute('data-anchor-locator', '#increment');
    await expect(card).toHaveAttribute('data-placement', 'strip');
    await expect(card.getByRole('heading', { name: INCREMENT_LABEL }), 'the locator, the heading’s tip and description (board ticket 815)').toHaveAccessibleDescription('#increment');
    await expect(card.getByRole('textbox', { name: 'Comment' })).toBeFocused();
    const chip = card.locator('[data-comment-screenshot]');
    const [w, h] = await thumbnailSize(card);
    expect(Number(w)).toBeGreaterThan(0);
    expect(Number(h)).toBeGreaterThan(0);
    const crops = cropsOf(s);
    expect(crops, 'one crop file').toHaveLength(1);
    const bytes = readFileSync(crops[0]!);
    expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE), 'a PNG').toBe(true);
    expect(pngSize(bytes), 'the thumbnail is named with the file’s own size').toEqual({ width: Number(w), height: Number(h) });
    expect(await chip.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), 'the thumbnail draws the crop itself (Q4)').toBe(Number(w));
    const dpr = await page.evaluate(() => window.devicePixelRatio);
    expect(near(Number(w), button.width * dpr, 2 * dpr + 1) && near(Number(h), button.height * dpr, 2 * dpr + 1), `the crop is the button: ${w}×${h} at DPR ${dpr} for ${JSON.stringify(button)}`).toBe(true);
    const picked = await nextPick();
    expect(picked).toMatchObject({ tabId: t.tabId, appSessionId: id, crop: 'attached' });
    // G2 (P2-E2): the pick's position is the button's centre across and its bottom, in the pane's pixels (zoom 1), and the
    // docked card points at it: a caret on the strip's top edge right under the button
    const position = picked.position!;
    expect(near(position.x, button.x + button.width / 2, 1) && near(position.y, button.y + button.height, 1), `position ${JSON.stringify(position)} for ${JSON.stringify(button)}`).toBe(true);
    const caret = t.panel.locator('[data-card-dock] [data-card-caret]');
    await expect(caret).toHaveAttribute('data-card-caret', String(position.x));
    const caretBox = (await caret.boundingBox())!;
    expect(near(caretBox.x + caretBox.width / 2, fullPane.x + position.x, 1.5), `the caret under the button: ${JSON.stringify({ caretBox, fullPane, position })}`).toBe(true);

    // one pick per arm: the toggle is off, the page holds none of MAWS's nodes, and the page heard nothing of the pick
    await expect(toggleOf(t.panel)).toHaveAttribute('aria-pressed', 'false');
    await expect(commentNodes(page)).toHaveCount(0);
    await expectPageHeardNothing(page, 'the hover and the pick: no pointer, mouse or wheel event reached the page while armed');
    // G1 (P2-E2): the card is never over the page. No cover: the view stays visible; the page's element shrank by the
    // strip, the view's bounds followed it (DOM-measured), and the card lies wholly under the view, inside the pane's column
    expect((await tabState(s, t.tabId)).tab?.covered, 'no cover for a card').toBe(false);
    await expectOnPane(s, t.tabId, paneIn(t.panel), 'panel');
    const [view, shrunk, cardBox, strip] = [(await viewOf(s, t.tabId))!, await paneRect(paneIn(t.panel)), (await card.boundingBox())!, (await t.panel.locator('[data-card-dock]').boundingBox())!];
    expect(view.visible).toBe(true);
    expect(shrunk.y, 'the page keeps its top').toBe(fullPane.y);
    expect(near(shrunk.height + strip.height, fullPane.height, 1), `the strip takes what the page gave up: ${JSON.stringify({ fullPane, shrunk, strip })}`).toBe(true);
    expect(cardBox.y, 'the card under the view').toBeGreaterThanOrEqual(view.bounds!.y + view.bounds!.height);
    expect(cardBox.y + cardBox.height, 'inside the column').toBeLessThanOrEqual(fullPane.y + fullPane.height + 1);
    expect(near(cardBox.x, fullPane.x + 8, 1) && near(cardBox.width, fullPane.width - 16, 1), `the column’s width less 16 px: ${JSON.stringify(cardBox)}`).toBe(true);

    // the crop is removable with one click (A-31)
    await chip.getByRole('button', { name: 'Remove screenshot' }).click();
    await expect(chip).toHaveCount(0);
    await dismiss(s, t, card);
    await expectPageHeardNothing(page);
    expect(await page.evaluate(() => document.getElementById('count')!.textContent)).toBe('0');

    await test.step('Esc leaves comment mode: a native Esc in the page, and one in the chrome’s address field; nothing opens', async () => {
      const toggle = toggleOf(t.panel);
      const lastChange = async () => (await recorded(s)).changed.at(-1)?.payload;
      // in the page, the native path (Playwright's keys are CDP's and never raise before-input-event)
      await arm(s, t);
      await page.mouse.move(40, 40);
      await expect(page.locator('maws-comment-overlay')).toBeVisible();
      expect(await seamEscape(s, t.tabId)).toBe(true);
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      await expect(commentNodes(page)).toHaveCount(0);
      await expect.poll(lastChange).toEqual({ tabId: t.tabId, on: false, reason: 'escape' });

      await arm(s, t);
      const field = t.panel.getByRole('combobox', { name: 'Address' });
      await field.click();
      await expect(field).toBeFocused();
      await field.press('Escape');
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      await expect(commentNodes(page)).toHaveCount(0);
      await expect.poll(lastChange).toEqual({ tabId: t.tabId, on: false, reason: 'toggle' });
      await expect(s.page.getByRole('dialog')).toHaveCount(0);
      expect((await recorded(s)).picked).toHaveLength(picks);
    });

    await test.step('a frame is picked as its element and its page hears nothing; a shadow tree’s button anchors at its host; a modal dialog’s button is picked, not pressed', async () => {
      // the frame: its own recorder, heard unarmed first
      const frameElement = page.locator('[data-target="frame"]');
      await frameElement.scrollIntoViewIfNeeded();
      let frame: ReturnType<Page['frames']>[number] | undefined;
      await expect.poll(() => (frame = page.frames().find((f) => f.url().endsWith('/b.html'))) !== undefined).toBe(true);
      await frame!.evaluate(() => {
        const w = window as unknown as { __heard: string[] };
        w.__heard = [];
        for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'pointermove', 'mousemove']) window.addEventListener(type, () => w.__heard.push(type), true);
      });
      const heardInFrame = () => frame!.evaluate(() => (window as unknown as { __heard: string[] }).__heard.filter((type) => !type.endsWith('move')));
      const frameRect = await rectOf(frameElement);
      await clickAt(page, centre(frameRect));
      await expect.poll(heardInFrame).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);
      await frame!.evaluate(() => void ((window as unknown as { __heard: string[] }).__heard = []));
      await clearLog(page);

      await arm(s, t);
      await page.mouse.move(centre(frameRect).x, centre(frameRect).y);
      const outline = await rectOf(page.locator('maws-comment-overlay'));
      expect(near(outline.x, frameRect.x, 1) && near(outline.y, frameRect.y, 1) && near(outline.width, frameRect.width, 1) && near(outline.height, frameRect.height, 1), JSON.stringify({ outline, frameRect })).toBe(true);
      await page.mouse.down();
      await page.mouse.up();
      let picked = await nextPick();
      expect(picked.anchor.label, 'a frame is named by its title (Design §8)').toBe('iframe “Frame B”');
      expect(picked.anchor.role, 'a frame has no role').toBeUndefined();
      let card = cardOf(s, picked.anchor.label);
      await expect(card).toBeVisible();
      await expect(page.locator(`css=${picked.anchor.css}`)).toHaveAttribute('data-target', 'frame');
      expect(await frame!.evaluate(() => (window as unknown as { __heard: string[] }).__heard), 'the frame’s page heard no pointer event at all').toEqual([]);
      await expectPageHeardNothing(page);
      await dismiss(s, t, card);

      // the shadow host: a click over its inner button names the host
      const host = page.locator('[data-target="shadow-host"]');
      await host.scrollIntoViewIfNeeded();
      await arm(s, t);
      await clickAt(page, centre(await rectOf(page.locator('[data-target="shadow-host"] button'))));
      picked = await nextPick();
      expect(picked.anchor.css).toBe('#shadow-host');
      card = cardOf(s, picked.anchor.label);
      await expect(card).toHaveAttribute('data-anchor-locator', '#shadow-host');
      await expectPageHeardNothing(page);
      await dismiss(s, t, card);

      // the top layer: a modal dialog paints above the shield; its button is still picked, and the page hears nothing
      await page.evaluate(() => (document.getElementById('modal') as HTMLDialogElement).showModal());
      const confirm = page.locator('#modal-confirm');
      await expect(confirm).toBeVisible();
      await arm(s, t);
      await clickAt(page, centre(await rectOf(confirm)));
      picked = await nextPick();
      expect(picked.anchor).toMatchObject({ css: '#modal-confirm', role: 'button', name: 'Confirm', label: 'button “Confirm”' });
      card = cardOf(s, 'button “Confirm”');
      await expect(card).toBeVisible();
      await expectPageHeardNothing(page, 'no event reached the page through the top layer');
      expect(await page.evaluate(() => (document.getElementById('modal') as HTMLDialogElement).open), 'the dialog is still open: its button (which closes it) was not pressed').toBe(true);
      await dismiss(s, t, card);
      await page.evaluate(() => (document.getElementById('modal') as HTMLDialogElement).close());
    });

    await test.step('a drag picks an area: the smallest element holding the marquee is named, the crop is the marquee, the box is in document coordinates', async () => {
      const list = page.locator('[data-target="list"]');
      await list.evaluate((el) => el.scrollIntoView({ block: 'start' })); // scrolled, so the box differs from the rect
      await arm(s, t);
      const r = await rectOf(list);
      // whole CSS px inside the list, so the marquee's crop is its size times the DPR exactly (a fractional edge would be
      // rounded outward, Design §5)
      const from = { x: Math.ceil(r.x) + 1, y: Math.ceil(r.y) + 1 };
      const to = { x: Math.floor(r.x + r.width) - 1, y: Math.floor(r.y + r.height) - 1 };
      const marquee = { x: from.x, y: from.y, width: to.x - from.x, height: to.y - from.y };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      // the outline is the marquee while dragging, named by the containing element
      const outline = await rectOf(page.locator('maws-comment-overlay'));
      expect(near(outline.x, marquee.x, 1) && near(outline.y, marquee.y, 1) && near(outline.width, marquee.width, 1) && near(outline.height, marquee.height, 1), JSON.stringify({ outline, marquee })).toBe(true);
      await expect(page.locator('maws-comment-badge')).toHaveText(/^list/);
      const scroll = await scrollOf(page);
      await page.mouse.up();

      const card = cardOf(s, 'list');
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute('data-anchor-locator', 'body > main > section:nth-of-type(2) > ul');
      const { anchor } = await nextPick();
      expect(anchor).toMatchObject({ kind: 'browser-element', label: 'list', css: 'body > main > section:nth-of-type(2) > ul', role: 'list' });
      expect(anchor.name, 'a list has no name: omitted').toBeUndefined();
      expect(scroll.y, 'the page is scrolled, so the box is in document coordinates').toBeGreaterThan(0);
      expectBox(anchor.box, { ...marquee, x: marquee.x + scroll.x, y: marquee.y + scroll.y });
      const dpr = await page.evaluate(() => window.devicePixelRatio);
      const [w, h] = await thumbnailSize(card);
      expect(near(Number(w), marquee.width * dpr, 2) && near(Number(h), marquee.height * dpr, 2), `crop ${w}×${h} for the marquee ${marquee.width}×${marquee.height} at DPR ${dpr}`).toBe(true);
      await dismiss(s, t, card);
      await expectPageHeardNothing(page);
    });

    // P2-F L147
    await test.step('the strip’s opening scrolls the page by the least that keeps a picked element in its bottom band in view, moves nothing for one still shown, and scrolls an app-style page’s own pane', async () => {
      await fullAgain(); // the last card's close, heard by the page
      // the sitting's scene (B3): a target low in a long page, scrolled into the band the strip will take
      await page.evaluate(() => {
        const target = document.createElement('button');
        target.id = 'bottom-target';
        target.textContent = 'Bottom target';
        target.setAttribute('style', 'position: absolute; left: 40px; top: 1400px; width: 160px; height: 32px');
        document.body.appendChild(target);
      });
      const target = page.locator('#bottom-target');
      const toBottomBand = () => page.evaluate(() => window.scrollTo({ left: 0, top: 1400 + 32 - window.innerHeight + 12, behavior: 'instant' }));
      await toBottomBand();
      const before = await rectOf(target);
      expect(near(before.y + before.height, full - 12, 1), `the target 12 px above the page's bottom: ${JSON.stringify({ before, full })}`).toBe(true);

      const at = centre(before);
      expect(await seamPickAt(s, t.tabId, at.x, at.y)).toBe(true);
      const card = cardOf(s, 'button “Bottom target”');
      await expect(card).toBeVisible();
      const { position } = await nextPick();
      await expect.poll(() => page.evaluate(() => window.innerHeight), { message: 'the strip took the page’s bottom' }).toBeLessThan(full - 12);
      // the least scroll: the target's bottom at the shrunk page's bottom edge, its column unchanged, so the caret still points at it
      await expect
        .poll(async () => {
          const [now, height] = [await rectOf(target), await page.evaluate(() => window.innerHeight)];
          return near(now.y + now.height, height, 1) && now.x === before.x;
        }, { message: 'the target at the shrunk page’s bottom edge' })
        .toBe(true);
      await expect(t.panel.locator('[data-card-dock] [data-card-caret]')).toHaveAttribute('data-card-caret', String(position!.x));
      await dismiss(s, t, card);
      await fullAgain();

      // UX wave U5a (A5, X-216): the page is told that the card closed and keeps nothing in view from then on, so a
      // shorter window that clips the element scrolls nothing
      await toBottomBand();
      const closedAt = await scrollOf(page);
      await resizeWindow(s, paneIn(t.panel), 0, -60);
      await expect.poll(async () => near(await page.evaluate(() => window.innerHeight), full - 60, 1), { message: 'the page 60 px shorter' }).toBe(true);
      await nextFrames(page); // the resize dispatched
      const clipped = await rectOf(target);
      expect(clipped.y + clipped.height, 'the shorter page clips the target').toBeGreaterThan(await page.evaluate(() => window.innerHeight));
      expect(await scrollOf(page), 'after the card closed, a shorter window does not scroll the page').toEqual(closedAt);
      await resizeWindow(s, paneIn(t.panel), 0, 60);
      await fullAgain();

      // a target the shrunk page still shows: nothing moves
      await page.evaluate(() => window.scrollTo({ left: 0, top: 1300, behavior: 'instant' }));
      const shownAt = await scrollOf(page);
      const visible = centre(await rectOf(target));
      expect(await seamPickAt(s, t.tabId, visible.x, visible.y)).toBe(true);
      await expect(card).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.innerHeight), { message: 'the strip took the page’s bottom' }).toBeLessThan(full - 12);
      await nextPick();
      await nextFrames(page); // the resize dispatched
      expect(await scrollOf(page), 'the page did not scroll').toEqual(shownAt);
      await dismiss(s, t, card);
      await fullAgain();

      // an app-style page: the content scrolls in a viewport-sized pane of its own, so the pane is what scrolls, not the root
      await page.evaluate(() => {
        window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
        const pane = document.createElement('div');
        pane.id = 'app-pane';
        pane.setAttribute('style', 'position: fixed; inset: 0; overflow-y: auto; background: white; z-index: 10');
        pane.innerHTML = '<div style="position: relative; height: 2400px"><button id="pane-target" style="position: absolute; left: 40px; top: 1400px; width: 160px; height: 32px">Pane target</button></div>';
        document.body.appendChild(pane);
        pane.scrollTop = 1400 + 32 - pane.clientHeight + 12; // the target 12 px above the pane's bottom
      });
      const paneTarget = page.locator('#pane-target');
      const inPane = centre(await rectOf(paneTarget));
      expect(await seamPickAt(s, t.tabId, inPane.x, inPane.y)).toBe(true);
      const paneCard = cardOf(s, 'button “Pane target”');
      await expect(paneCard).toBeVisible();
      await nextPick();
      await expect.poll(() => page.evaluate(() => window.innerHeight), { message: 'the strip took the page’s bottom' }).toBeLessThan(full - 12);
      await expect
        .poll(async () => {
          const [now, clipBottom] = [await rectOf(paneTarget), await page.evaluate(() => document.getElementById('app-pane')!.clientHeight)];
          return near(now.y + now.height, clipBottom, 1);
        }, { message: 'the target at the shrunk pane’s bottom edge' })
        .toBe(true);
      expect((await scrollOf(page)).y, 'the root did not scroll').toBe(0);
      await dismiss(s, t, paneCard);
      await page.evaluate(() => {
        document.getElementById('app-pane')!.remove();
        document.getElementById('bottom-target')!.remove();
      });
    });

    // UX wave U5a, decision 23: at every height the dock allows the card keeps its checkbox row and Send in view; the list
    // of the other comments shows three lines and scrolls within itself
    await test.step('at the window’s smallest height (600 px), five comments with a six-line text keep Send wholly inside the card and the dock', async () => {
      await s.maws.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((w) => w.isVisible())!; // the app's one window
        win.setSize(win.getSize()[0]!, 600);
      });
      await expect.poll(() => s.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible())!.getSize()[1]), { message: 'the window at its minimum height' }).toBe(600);
      await expectOnPane(s, t.tabId, paneIn(t.panel), 'panel');

      // an id, a path by position, ids only an escape can write, and a button beside a password holding a value
      const targets = ['increment', 'act', 'local-link', 'hangul-id', 'pin-show'];
      const longText = ['The spacing here is uneven.', 'The label wraps too early.', 'The colour is too light.', 'The corner radius differs.', 'The focus ring is missing.', 'Check it at a larger zoom.'].join('\n');
      let card = s.page.locator('[data-card-dock] [data-comment-card]');
      for (const [k, target] of targets.entries()) {
        const element = page.locator(`[data-target="${target}"]`);
        await element.scrollIntoViewIfNeeded();
        await arm(s, t);
        await clickAt(page, centre(await rectOf(element)));
        const { anchor } = await nextPick();
        card = cardOf(s, anchor.label);
        await expect(card, `${target}: the card`).toBeVisible();
        await expect(card.locator('[data-pass-comment]'), `${target}: the earlier comments listed`).toHaveCount(k);
        // G2: css alone matches the picked element and nothing else, and E4c's css-and-role expression matches it too
        const byCss = page.locator(`css=${anchor.css}`);
        await expect(byCss, `${target}: css=${anchor.css}`).toHaveCount(1);
        expect(await byCss.getAttribute('data-target')).toBe(target);
        const { role, name } = anchor;
        expect(role, `${target}: a role`).toBeDefined();
        await expect(byCss.and(page.getByRole(role as RoleName, name === undefined ? {} : { name, exact: true })), `${target}: css and getByRole(${role}, ${name})`).toHaveCount(1);
        expect(JSON.stringify(anchor), `${target}: no control’s value`).not.toMatch(/hunter2|a@b\.c/u);
        await card.getByRole('textbox', { name: 'Comment' }).fill(k === targets.length - 1 ? longText : `Note ${k + 1} on this control.`);
      }
      const send = card.getByRole('button', { name: 'Send 5 comments' });
      await expect(send).toBeVisible();
      await expect(card.getByRole('checkbox', { name: 'Send to main' })).toBeVisible();
      await nextFrames(s.page);
      const [sendBox, cardBox, dockBox, listBox] = [(await send.boundingBox())!, (await card.boundingBox())!, (await t.panel.locator('[data-card-dock]').boundingBox())!, (await card.locator('[data-pass-comments]').boundingBox())!];
      const inside = (inner: Rect, outer: Rect) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
      expect(inside(sendBox, cardBox), `Send inside the card: ${JSON.stringify({ sendBox, cardBox })}`).toBe(true);
      expect(inside(sendBox, dockBox), `Send inside the dock: ${JSON.stringify({ sendBox, dockBox })}`).toBe(true);
      expect(listBox.height, 'the list of the other four shows at most three lines').toBeLessThanOrEqual(72.5);
    });
  });
});

// ---- (2) G1: Send to main and a Side thread from a pick, on a live parent ------------------------------------------------

const PARENT = 'e4d40000-0000-4000-8000-000000000001';
const CHILD = 'e4d40000-0000-4000-8000-000000000002';
const MAIN_COMMENT = 'Make this the primary button.';
const MAIN_REPLY = 'Noted: the Increment button becomes the primary one.';
const THREAD_COMMENT = 'Click this once and tell me what the count says.';
const THREAD_REPLY = 'The count reads 1 after one click.';
const THREAD_FIRST_REPLY = 'I see the Increment button; the count reads 0.'; // P2-F W-T: the turn before the card's Reply
const THREAD_FOLLOW_UP = 'Now click it once and read the count.';

// P3-F L242: a Side thread forks the parent's engine conversation, which exists once the engine has taken the parent's
// first prompt (main refuses a fork of a blank chat). The parent's direct replay launch is pinned to the session id its
// journal reports (the spawn row's `--session-id`, as the replay seam pins one, and as an engine reports its pin), so the
// transcript the replay leaves at that prompt is the one main looks for under the parent's id.
async function liveParent(s: BrowserScene, parent: AppSessionId, journal: string): Promise<void> {
  await launchReady(s.page, parent, journal, { cwd: s.repo, gateway: 'direct', sessionId: PARENT as SessionId });
}

// A Side thread's Send taken: the card becomes the thread. A refused send fails here with the card's own words (the
// form's alert), not as a phase that never came.
async function untilThread(card: Locator): Promise<void> {
  await expect(async () => {
    const phase = await card.getAttribute('data-card-phase');
    if (phase === 'thread') return;
    const alert = card.getByRole('alert');
    expect((await alert.count()) === 0 ? null : await alert.innerText(), 'the Side thread send was refused').toBeNull();
    expect(phase).toBe('thread');
  }).toPass({ timeout: 20_000 });
}

const writtenUsers = (s: BrowserScene, id: string) => s.journal(id).filter((r) => r.direction === 'out' && (r.frame as { type?: string }).type === 'user');
const contentOf = (row: JournalRow) => (row.frame as { message: { content: unknown } }).message.content as ({ type: 'image'; source: { data: string } } | { type: 'text'; text: string })[];

// UX wave U5a: a session's title as the card's place names it (`displayTitle`: "New chat" while it has none).
async function sessionTitle(s: BrowserScene, id: AppSessionId): Promise<string> {
  const text = value(await invoke(s.page, 'session.list', {})).sessions.find((record) => record.appId === id)?.title.text ?? '';
  return text.trim() === '' ? 'New chat' : text;
}

// The anchor of a pick of `#increment` as the e2e computes it from the page itself (`box` checked apart, within 2 px).
async function incrementAnchor(t: CommentTab): Promise<{ expected: Omit<Anchor, 'box' | 'screenshot'>; box: Rect }> {
  const rect = await rectOf(t.page.locator('#increment'));
  const scroll = await scrollOf(t.page);
  return {
    expected: { kind: 'browser-element', locator: '#increment', label: INCREMENT_LABEL, pageUrl: t.url, css: '#increment', role: 'button', name: 'Increment', a11y: INCREMENT_A11Y },
    box: { x: rect.x + scroll.x, y: rect.y + scroll.y, width: rect.width, height: rect.height },
  };
}

test('2. a pick sent to main writes [image, anchored text]; a pick sent as a Side thread forks with it and its card becomes the thread, whose Reply reaches the thread alone; handed to the Side pane, it comes back under the page by Reopen in browser, and by Show in browser once the page is a main tab', async () => {
  test.setTimeout(240_000);
  let parentJournal = '';
  await commentScene(
    {
      titles: ['E4d: parent'],
      fixtures: (scratch) => {
        // C10's e2e settings over the scene's config home: the project trusted, the recordings' default mode the user's,
        // so the side thread's fork launches without a trust bootstrap or a mode correction (E3's scratch writes these)
        writeFileSync(join(scratch.config, '.claude.json'), `${JSON.stringify({ projects: { [scratch.repo]: { hasTrustDialogAccepted: true } } }, null, 2)}\n`);
        writeFileSync(join(scratch.config, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' } })}\n`);
        const dir = join(scratch.root, 'journals');
        mkdirSync(dir, { recursive: true });
        const parent = new SideJournal(PARENT, scratch.repo);
        parent.turn(MAIN_REPLY);
        parentJournal = parent.write(dir, 'parent');
        const thread = new SideJournal(CHILD, scratch.repo);
        const first = thread.prompt();
        thread.rename(INCREMENT_LABEL); // `finishBinding` names a comment's thread by its anchor's label
        thread.reply(first, THREAD_FIRST_REPLY);
        thread.completed(first);
        const second = thread.prompt(); // P2-F W-T: the card's Reply
        thread.permission(second, 'Bash', { command: 'echo the-count', description: 'Read the count' }); // P2-E2: the hand-off
        thread.reply(second, THREAD_REPLY);
        thread.completed(second);
        return [thread.write(dir, 'thread')]; // the parent is launched directly (below); the fork takes the seam's one journal
      },
    },
    async (s) => {
      const [parent] = s.ids as [AppSessionId];
      // the parent live and idle over its journal, on the direct route (the replay verifies it direct, so its fork is too
      // and no relay is ever asked), pinned to the id its journal reports (P3-F L242: liveParent)
      await liveParent(s, parent, parentJournal);
      const t = await openCommentPage(s, parent);

      // ---- Send to main, the parent idle
      await arm(s, t);
      const { expected, box } = await incrementAnchor(t);
      await clickAt(t.page, centre(await rectOf(t.page.locator('#increment'))));
      let card = cardOf(s, INCREMENT_LABEL);
      await expect(card).toBeVisible();
      await expect(card.locator('[data-comment-screenshot]')).toBeVisible();
      // UX wave U5a (A1, A2): the "Send to main" checkbox ticked; once the delivery is confirmed the card's place in the
      // dock says where it went, by the name the session had when Send was pressed (the send may rename it after)
      await card.getByRole('checkbox', { name: 'Send to main' }).check();
      await card.getByRole('textbox', { name: 'Comment' }).fill(MAIN_COMMENT);
      const title = await sessionTitle(s, parent);
      await card.getByRole('button', { name: 'Send' }).click();
      await expect(card).toHaveCount(0);
      await expect(t.panel.locator('[data-card-dock] [data-sent-note]')).toHaveText(`Sent to ${title}`);
      await expect.poll(() => writtenUsers(s, parent).length, { timeout: 20_000 }).toBe(1);
      const [image, text] = contentOf(writtenUsers(s, parent)[0]!);
      expect(image?.type, 'the image block first').toBe('image');
      expect(Buffer.from((image as { source: { data: string } }).source.data, 'base64').subarray(0, 8).equals(PNG_SIGNATURE), 'the crop’s PNG').toBe(true);
      expect(text?.type).toBe('text');
      const sent = (text as { text: string }).text;
      const read = readAnchoredMessage(sent);
      expect(read?.comments, 'the tag parses: one comment').toHaveLength(1);
      expect(read!.destination).toBe('main');
      const parsed = read!.comments[0]!;
      expect(parsed.text).toBe(MAIN_COMMENT);
      expect(parsed.screenshot, 'its lead says a screenshot is attached').toBe(true);
      const { box: sentBox, ...rest } = parsed.anchor;
      expect(rest).toEqual(expected);
      expectBox(sentBox, box);
      expect(sent, 'E3’s lead, with the screenshot sentence').toBe(anchoredMessage({ anchor: parsed.anchor, text: MAIN_COMMENT, destination: 'main', screenshot: true }));
      expect(sent).toContain('a11y="main &gt; region “A form” &gt; button “Increment”"');
      // the transcript draws the prompt with its chip and its picture
      const main = s.page.locator('[data-region="main"]');
      await expect(main.locator('[data-transcript-scroller]').getByText(MAIN_REPLY)).toBeVisible({ timeout: 20_000 });
      const bubble = main.locator('[data-bubble]').filter({ hasText: MAIN_COMMENT });
      const chip = bubble.locator('[data-chip="anchor"][data-anchor-kind="browser-element"]');
      await expect(chip).toHaveText(INCREMENT_LABEL);
      await expect(bubble.locator('img.transcript-attachment-image')).toBeVisible();
      await expect(main.getByText('Comment on "button', { exact: false }), 'the lead line is not drawn').toHaveCount(0);

      // ---- a Side thread (the composer's default): the fork's first prompt carries the anchor and the picture; the card
      // becomes the thread, still docked under the page (P2-E2), with no Side tab opened
      await expectOnPaneAfterTurn(s, t.tabId, paneIn(t.panel), 'panel');
      await arm(s, t);
      await clickAt(t.page, centre(await rectOf(t.page.locator('#increment'))));
      card = cardOf(s, INCREMENT_LABEL);
      await expect(card).toBeVisible();
      await expect(card.getByRole('checkbox', { name: 'Send to main' }), 'the next card starts unchecked again').not.toBeChecked();
      await card.getByRole('textbox', { name: 'Comment' }).fill(THREAD_COMMENT);
      await card.getByRole('button', { name: 'Send' }).click();
      await untilThread(card);
      await expect(card.locator('[data-chip="anchor"][data-anchor-kind="browser-element"]')).toHaveText(INCREMENT_LABEL);
      await expect(card.getByText(THREAD_FIRST_REPLY)).toBeVisible({ timeout: 20_000 });

      // Reply inside the browser card while the thread is idle (P2-F W-T; the card's shared code, whose states are
      // src/renderer/src/side/card/CardThread.test.tsx's): an ordinary prompt to the thread, drawn as its next user row in the card,
      // nothing reaching the parent
      let child = '';
      await expect
        .poll(async () => {
          const records = value(await invoke(s.page, 'session.list', {})).sessions;
          child = records.find((r) => r.lineage?.kind === 'side-thread' && r.lineage.parentAppSessionId === parent)?.appId ?? '';
          return child;
        }, { timeout: 20_000 })
        .not.toBe('');
      await expect.poll(async () => value(await invoke(s.page, 'session.status', { appSessionId: child as AppSessionId })).turn, { timeout: 20_000 }).toBeNull();
      await card.getByRole('textbox', { name: 'Reply' }).fill(THREAD_FOLLOW_UP);
      await card.getByRole('textbox', { name: 'Reply' }).press('Enter');
      await expect.poll(() => writtenUsers(s, child).length).toBe(2);
      const followUp = writtenUsers(s, child)[1]!.frame as { priority?: unknown; message: { content: unknown } };
      expect(followUp.priority, 'a send, not a steer').toBeUndefined();
      expect(JSON.stringify(followUp.message.content)).toContain(THREAD_FOLLOW_UP);
      await expect(card.getByRole('textbox', { name: 'Reply' })).toHaveValue('');
      await expect(card.getByRole('region', { name: 'Your message' }).filter({ hasText: THREAD_FOLLOW_UP })).toBeVisible();
      expect(writtenUsers(s, parent), 'the main conversation received only its own comment').toHaveLength(1);
      await expect(card.locator('[data-needs-you]'), 'the thread’s request, said in the card').toContainText('Waiting for your permission', { timeout: 20_000 });
      await expectOnPaneAfterTurn(s, t.tabId, paneIn(t.panel), 'panel');
      const [threadView, threadCard] = [(await viewOf(s, t.tabId))!, (await card.boundingBox())!];
      expect(threadView.visible && !(await tabState(s, t.tabId)).tab?.covered, 'the page stays up beside the thread').toBe(true);
      expect(threadCard.y, 'the thread card under the view').toBeGreaterThanOrEqual(threadView.bounds!.y + threadView.bounds!.height);
      await expect(s.panel.locator('[data-side-thread-view]'), 'no Side pane opened').toHaveCount(0);

      // the hand-off: the strip's Open in Side pane closes the card, and the Side pane draws the thread with its request
      await card.locator('[data-needs-you]').getByRole('button', { name: 'Open in Side pane' }).click();
      await expect(card).toHaveCount(0);
      const pane = s.panel.locator(`[data-side-thread-view="${await addressed(s.page, child)}"]`);
      await expect(pane, 'the Side pane opens on the thread').toBeVisible();

      // P2-F: Browser is out of view (the Side pane's tab in its place), so no pane holds the page: Reopen in browser, not
      // Show in browser, brings Browser back with the thread drawn in its card alone, with no caret
      await expect(t.panel, 'the Browser surface is out of view').toHaveCount(0);
      const header = pane.locator('header');
      await expect(header.getByRole('button', { name: 'Show in browser' })).toHaveCount(0);
      await header.getByRole('button', { name: 'Reopen in browser' }).click();
      await expect(t.panel).toBeVisible();
      await expect(pane).toHaveCount(0);
      const redocked = t.panel.locator('[data-card-dock] [data-comment-card]');
      await expect(redocked).toHaveAttribute('data-card-phase', 'thread');
      await expect(redocked.locator('[data-needs-you]'), 'the thread’s request, in the card again').toContainText('Waiting for your permission');
      await expect(t.panel.locator('[data-card-caret]'), 'no caret: no pick position is stored').toHaveCount(0);
      await expectOnPaneAfterTurn(s, t.tabId, paneIn(t.panel), 'panel');
      await redocked.locator('[data-needs-you]').getByRole('button', { name: 'Open in Side pane' }).click();
      await expect(redocked).toHaveCount(0);
      await expect(pane).toBeVisible();

      const request = pane.locator('[data-request-end]').getByRole('group', { name: 'Approval needed' }); // UX wave U1b: at the thread view's end
      await expect(request).toContainText('echo the-count');
      await request.getByRole('button', { name: 'Allow once', exact: true }).click();
      await expect(pane.getByText(THREAD_REPLY)).toBeVisible({ timeout: 20_000 });
      const [threadImage, threadText] = contentOf(writtenUsers(s, child)[0]!);
      expect(threadImage?.type).toBe('image');
      const threadRead = readAnchoredMessage((threadText as { text: string }).text);
      expect(threadRead?.destination).toBe('thread');
      expect(threadRead?.comments, 'one comment').toHaveLength(1);
      expect(threadRead!.comments[0]!.anchor).toMatchObject(expected);
      await expect(pane.locator('[data-chip="anchor"][data-anchor-kind="browser-element"]')).toHaveText(INCREMENT_LABEL);

      // the thread header's URL opens the page in the parent's browser: the commented tab, reused; the thread has none
      expect((await tabsOf(s, parent)).tabs).toHaveLength(1);
      await header.getByRole('button', { name: t.url }).click();
      await expect(browserIn(s, 'panel')).toBeVisible();
      await expectOnPaneAfterTurn(s, t.tabId, paneIn(browserIn(s, 'panel')), 'panel');
      expect((await tabsOf(s, parent)).tabs.map((tab) => tab.tabId), 'the same tab, no second one').toEqual([t.tabId]);
      expect((await tabsOf(s, child as AppSessionId)).tabs, 'the thread’s own session opened no tab').toEqual([]);

      // P2-F L146: with the page in a main tab and the thread in the Side pane, Show in browser re-docks the thread under
      // the page; one drawing at a time, so the Side pane steps aside with Show here, which brings the thread back to it
      await overflow(s, browserIn(s, 'panel'), 'Open in tab');
      const mainView = browserIn(s, 'main');
      await expect(mainView).toBeVisible();
      await expectOnPaneAfterTurn(s, t.tabId, paneIn(mainView), 'main');
      await sideTab(sideColumn(s.page), 'Side').click();
      await expect(pane).toBeVisible();
      await header.getByRole('button', { name: 'Show in browser' }).click();
      const underMain = mainView.locator('[data-card-dock] [data-comment-card]');
      await expect(underMain).toHaveAttribute('data-card-phase', 'thread');
      await expect(underMain.getByText(THREAD_REPLY)).toBeVisible({ timeout: 20_000 });
      await expect(pane.getByText(THREAD_REPLY), 'the Side pane does not draw it meanwhile').toHaveCount(0);
      await expectOnPaneAfterTurn(s, t.tabId, paneIn(mainView), 'main');
      await pane.getByRole('button', { name: 'Show here' }).click();
      await expect(underMain).toHaveCount(0);
      await expect(pane.getByText(THREAD_REPLY)).toBeVisible();
    },
  );
});

// ---- UX wave U6b-5b: zoom (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, §I; B11) -------------------------
// UX wave U6b-5b (the branch review's fix wave, scalpel-3#3): the pin of a page at a device size narrower than its
// column. The view stands centred in the column, so the caret, drawn from the column, takes the view's inset there, and
// the inset follows the window's zoom: Mobile is 300 CSS pixels at 125 % and 250 at 150 %. The premise is witnessed (the
// column wider than the view, so the inset is not zero); the element is picked at 125 % and the window zoomed by View's
// item with the card open; at each factor the caret stands on the element where the window draws it, the view's native
// bounds plus the element's centre in the tab (window points, the tab at its own 100 %) divided by the factor. Every
// read follows main's acknowledgment of the pane's rect and is polled; no time is asserted.
test('3. zoom: the pin of a page at the Mobile size, centred in a wider column, at 125 % and after a zoom to 150 %', async () => {
  await commentScene({ titles: ['U6b-5b: zoom, the pin at a device size'] }, async (s) => {
    const [id] = s.ids as [AppSessionId];
    const t = await openCommentPage(s, id);
    const pane = paneIn(t.panel);
    await zoomTo(s.maws.app, s.page, 1.25);
    await zoomLineGone(s.page, 1.25);
    await t.panel.getByRole('button', { name: 'Browser options' }).click();
    await s.page.getByRole('menuitem', { name: 'Viewport', exact: true }).click();
    await s.page.locator('[data-viewport="mobile"]').click();
    for (let k = 0; k < 3 && (await s.page.getByRole('menu').count()) > 0; k++) await s.page.keyboard.press('Escape');
    await expect.poll(async () => (await tabState(s, t.tabId)).tab?.viewport).toEqual({ width: 375, height: 812 });
    await expect(s.page.getByRole('menu')).toHaveCount(0);
    await expectOnPane(s, t.tabId, pane, 'panel', 5_000, 1.25);
    const [column, view] = [await rectOf(t.panel.locator('[data-browser-column]')), await rectOf(pane)];
    expect(view.x - column.x, `the premise: the column is wider than the view, which stands inset in it: ${JSON.stringify({ column, view })}`).toBeGreaterThan(2);

    const target = t.page.locator('#increment');
    await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
    const button = await rectOf(target);
    await arm(s, t);
    await t.page.mouse.move(centre(button).x, centre(button).y);
    await expect(t.page.locator('maws-comment-overlay')).toBeVisible();
    await t.page.mouse.down();
    await t.page.mouse.up();
    await lastPicked(s, 1);
    const card = cardOf(s, INCREMENT_LABEL);
    await expect(card).toBeVisible();
    const caret = t.panel.locator('[data-card-dock] [data-card-caret]');
    await expect(caret).toBeVisible();
    const onElement = async (f: number) => {
      await expectOnPane(s, t.tabId, pane, 'panel', 5_000, f);
      await expect
        .poll(
          async () => {
            const [bounds, now, box] = [(await viewOf(s, t.tabId))!.bounds!, await rectOf(target), (await caret.boundingBox())!];
            const drawnX = (bounds.x + now.x + now.width / 2) / f; // the element's centre where the window draws it
            const x = box.x + box.width / 2;
            return Math.abs(x - drawnX) <= 1.5 ? 'on the element' : JSON.stringify({ caret: x, drawnX, bounds, button: now });
          },
          { message: `at ${f} the pin on the picked element` },
        )
        .toBe('on the element');
    };
    await onElement(1.25);
    await zoomTo(s.maws.app, s.page, 1.5);
    await zoomLineGone(s.page, 1.5);
    await expect(card, 'the card stays open across the zoom').toBeVisible();
    await onElement(1.5);
    await dismiss(s, t, card, 1.5);
    await zoomTo(s.maws.app, s.page, 1);
  });
});
