// The reader's place through an older page (`keep-place.ts`, MAWS's lane A code, which MAWS's long-transcript window
// and its remote transcripts also run) against a real list in a browser: DC6's M1 scene in the desk's session view,
// against DC5's DX3 double and the recorded session's plane (`depth-player.ts`). Older rows page in at the top while
// the answer streams, and the row the reader was looking at stays where it was. The rest of this file, the plane's
// streaming, reconnects and paging logic, is held by src/renderer/src/lane-a/plane-transcript.test.ts.
import type { Locator, Page } from '@playwright/test';
import { DepthPlayer, type PlayerOptions } from './depth-player';
import { expect, seedKey, test } from './fixtures';
import { PROJECT, S, stageProject } from './scene';
import type { HubDouble } from '../test/double/hub-double';

const ANSWER = 'Both subagents reported back.';

async function openDepth(page: Page, hub: HubDouble, options: Partial<PlayerOptions> = {}): Promise<{ player: DepthPlayer; depth: Locator }> {
  await stageProject(hub);
  const player = new DepthPlayer(hub, { project: PROJECT, machine: 'mini', session: S.asks, ...options });
  await seedKey(page, hub);
  await page.goto(`${hub.url}/p/${PROJECT}/s/${S.asks}`);
  const depth = page.getByTestId('session-view');
  await expect(depth).toHaveAttribute('data-session', S.asks);
  await expect.poll(() => player.subscriptions()).toBe(1);
  return { player, depth };
}

/** How many times `text` occurs in the column's drawn text: once when settled, never twice. */
const occurrences = (depth: Locator, text: string) => depth.evaluate((el, t) => (el.textContent ?? '').split(t).length - 1, text);
const streamingRows = (depth: Locator) => depth.locator('[data-row-id^="desk-stream:"]');
const geometry = (depth: Locator) =>
  depth.locator('[data-row-id]').evaluateAll((els) => els.map((el) => ({ id: el.getAttribute('data-row-id')!, y: el.getBoundingClientRect().y, height: el.getBoundingClientRect().height })));

// MAWS's transcript runs here without its Electron bridge: nothing it draws may throw or log an error for want of one.
let pageErrors: string[] = [];
test.beforeEach(({ page }) => {
  pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    // A resource's 404 is the fixture's own (`seedKey` stores the key from an `/api` page the double answers 404).
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) pageErrors.push(message.text());
  });
});

test.afterEach(async ({ page }) => {
  expect(pageErrors).toEqual([]);
});

/**
 * Plays into the final answer until `prefix` of it is drawn as streaming text. The row read is the answer's own, by the
 * id its first chunk gives it: an earlier block's text can hold the same words, and the last streaming row drawn is that
 * earlier block for as long as the page is still drawing what was played before the answer.
 */
async function midAnswer(player: DepthPlayer, depth: Locator, prefix: string): Promise<void> {
  player.advanceTo((item) => item.kind === 'chunk' && item.body.chunk.kind === 'text' && String(item.body.chunk.text).startsWith('<message>'));
  const first = player.script[player.playhead];
  if (first?.kind !== 'chunk' || first.body.chunk.kind !== 'text') throw new Error('the script holds no final answer');
  const answer = depth.locator(`[data-row-id="desk-stream:${first.body.turnId}:${first.body.agentId ?? 'main'}:${first.body.step}:${first.body.chunk.index}"]`);
  player.advance(1);
  await expect(answer).toHaveCount(1);
  while (!(await answer.textContent())?.includes(prefix)) {
    player.advance(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test('older rows page in when the reader reaches the top, and the reader stays where they were', async ({ page, hub }) => {
  await page.setViewportSize({ width: 1280, height: 360 });
  const { player, depth } = await openDepth(page, hub, { limit: 8 });
  await midAnswer(player, depth, 'Both sub');
  player.holdRows = true;
  // A fresh load: a snapshot of the newest rows only. (A reconnect would not do: it keeps every row drawn before it.)
  // UX wave U2b (the architect's ruling of 2026-11-15): the scene measures the list's geometry, so it reads the full
  // transcript, where nothing folds, chosen before the fresh snapshot lands.
  player.holdSubscriptions = true;
  await page.reload();
  await page.getByRole('group', { name: 'Session view' }).getByRole('button', { name: 'Transcript' }).click();
  await expect(page.getByRole('group', { name: 'Session view' }).getByRole('button', { name: 'Transcript' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => player.releaseSubscriptions()).toBe(1);
  player.holdSubscriptions = false;
  await expect.poll(() => player.subscriptions()).toBe(2);
  await expect(streamingRows(depth).last()).toContainText('Both sub');
  await expect(depth).not.toContainText('Think briefly first');

  const scroller = depth.locator('[data-transcript-scroller]');
  // The reader scrolls to the top and so leaves MAWS's follow mode, which its "Jump to latest" button shows. The list
  // gives up the end on input, not on a browser clamp, so the fixture includes the wheel intent before the offset.
  // The reader scrolls again until the list has left follow mode.
  const jump = depth.getByRole('button', { name: 'Jump to latest' });
  await expect
    .poll(async () => {
      await scroller.evaluate((el) => { el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 })); el.scrollTo({ top: 0 }); });
      return jump.isVisible();
    })
    .toBe(true);
  await expect.poll(() => hub.up.filter((u) => u.frame.t === 'rows').length).toBe(1); // the reader reached the top
  // The reader's anchor: the first drawn row whose id outlives the rebuild (a turn's time and divider rows are keyed
  // by the turn, which the older page can re-identify once it holds the turn's prompt; UX wave U2b: a stretch's record
  // line is keyed by the stretch's first row, which an older page can move up).
  const anchorId = (await depth.locator('[data-row-id]:not([data-row-id^="time:"]):not([data-row-id^="divider:"]):not([data-row-id^="record-fold:"])').first().getAttribute('data-row-id'))!;
  // Live chunks while the page is on its way, drawn before the reader's place is taken.
  const streamed = (await streamingRows(depth).last().textContent()) ?? '';
  player.advance(3);
  await expect.poll(async () => ((await streamingRows(depth).last().textContent()) ?? '').length).toBeGreaterThan(streamed.length);
  await page.waitForTimeout(300);
  // The reader is away from the end (past the list's 80 px threshold), so the list does not pin them there.
  expect(await scroller.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeGreaterThan(80);
  const before = await geometry(depth);
  expect(player.releaseRows()).toBe(1);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0); // older rows went above the reader
  await page.waitForTimeout(300); // the virtualiser measures the rows it had only estimated
  const after = await geometry(depth);
  // The row the reader was looking at stays where it was, whatever changed beneath it (here a subagent's hand-back row,
  // which reads its agent's name once the older page holds the call that started it). The rows above it at the top —
  // the oldest turn's time and divider — are renamed by the page, so the list's own anchor cannot hold this; the
  // pane's does (`view/keep-place.ts`).
  const at = (rows: Array<{ id: string; y: number }>) => rows.find((r) => r.id === anchorId)!.y;
  expect(Math.abs(at(after) - at(before))).toBeLessThan(4);
  player.advance(player.script.length);
  await expect.poll(() => occurrences(depth, ANSWER)).toBe(1);
  await scroller.evaluate((el) => { el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 })); el.scrollTo({ top: 0 }); });
  await expect(depth).toContainText('Think briefly first'); // the turn's prompt, from the older page
});
