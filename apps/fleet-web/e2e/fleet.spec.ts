// The fleet and the message inbox in a browser (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md,
// acceptance 1 to 7): two scripted machines of the rig's org serve the store (e2e/scripted.ts), atlas calling and berg
// the one that falls silent. Both share their sessions, berg's thread ux-wave stopped, and both carry the channel dev,
// whose members are atlas's lead-a and berg's ux-wave; atlas's scribe is in no channel. The walk: the places' numbers;
// an act for berg waiting, kept over a reload, cancelled, applied; the mark, from one browser to another; a reply and its
// door's answer; the icon's count; and last, with the page's clock moved on, berg silent past H7's bound at a cold open
// on a phone. Every state an act and a reply can stand in, the unread run, stubs and fences are the package's suites'
// (src/shared/fleet/readings.test.ts, src/renderer/src/fleet/fleet.test.tsx), the ways back src/shell/Shell.test.tsx's,
// and a count a sign-out leaves unwritten src/push/badge.test.ts's.
import type { BrowserContext, Locator } from '@playwright/test';
import type { ChannelBody } from '@shared/fleet/records';
import { expect, test } from './fixtures';
import { SITE } from './rig';
import type { Scripted, ScriptedSession } from './scripted';
import { loadScripted } from './scripted-load';
import { signedIn } from './signed';

const SILENT_MS = 11 * 60_000; // past H7's COPY_BEHIND_MS, ten minutes
const uuid = (n: number) => `5eed0000-0000-4000-8000-0000000f${String(n).padStart(4, '0')}`;
const C1 = 'c0ffee00-0000-8000-8001-000000000000'; // a channel id as sminos makes one
const REQUEST = 'a'.repeat(32);
const [TA1, TA2, TB1] = [uuid(11), uuid(12), uuid(13)];
const [SA1, SA2, SB1] = [uuid(21), uuid(22), uuid(23)];

const atlasSessions: ScriptedSession[] = [
  { session: SA1, alias: 'lead-a', thread: TA1, project: 'maws', state: 'busy', channels: [C1], charge: 'Leads the dev channel' },
  { session: SA2, alias: 'scribe', thread: TA2, project: 'maws', state: 'idle', channels: [] },
];
const uxWave: ScriptedSession = { session: SB1, alias: 'ux-wave', thread: TB1, project: 'maws', state: 'stopped', state_age: 120, channels: [C1], charge: 'The UX wave' };
const dev: ChannelBody = { v: 1, id: C1, name: 'dev', lead: { thread: TA1, cut: false, ts: new Date().toISOString(), seq: 1 }, pins: [], requests: [], hosts: [] };

/** Records into `calls` every call a page of `context` makes to the Badging API, from before its first script. */
async function badges(context: BrowserContext, calls: number[]): Promise<void> {
  await context.exposeBinding('__badge', (_source, count: number) => void calls.push(count));
  await context.addInitScript(() => {
    const record = (window as unknown as { __badge: (count: number) => void }).__badge;
    Object.defineProperty(Navigator.prototype, 'setAppBadge', { configurable: true, value: (count: number) => {
        record(count);
        return Promise.resolve();
      },
    });
  });
}

/** Opens a thread's row in place, where it is not open already. */
async function openRow(row: Locator) {
  if ((await row.locator('[data-fleet-opened]').count()) === 0) await row.locator('button[aria-expanded]').first().click();
  await expect(row.locator('[data-fleet-opened]')).toBeVisible();
}

test('the fleet and the inbox: the numbers, an act and a reply for a Mac, the mark, the icon, and a silent Mac on a phone', async ({ browser, admin, rig }) => {
  test.setTimeout(240_000);
  const scripted = await loadScripted();
  const org = await scripted.scriptedOrg(rig.hub, admin.keys);
  const machines: Scripted[] = [];
  const contexts: BrowserContext[] = [];
  const atlas = await org.machine('atlas');
  machines.push(atlas);
  const berg = await org.machine('berg');
  machines.push(berg);

  // atlas: lead-a keeps an open sheet. berg: a blocking task.
  await atlas.sessions(atlasSessions);
  await atlas.channels([dev], 3);
  await atlas.sheets([{ model: scripted.pinSheet('mixed', SA1) }], 2);
  await berg.sessions([uxWave]);
  await berg.channels([dev], 3);
  const bergTasks = [scripted.pinTask({ class: 'blocking', state: 'open' }, 't1')];
  await berg.tasks(bergTasks, 11, 1);
  await atlas.messages([
    { project: 'maws', session: SA1, seq: 1, text: 'Ready for the next step.', from: 'lead-a' },
    { project: 'maws', session: SA2, seq: 1, text: 'The notes are written up.', from: 'scribe' },
  ]);
  await berg.messages([{ project: 'maws', session: SB1, seq: 1, text: 'The tab strip is up for review.', from: 'ux-wave' }]);

  const counts: number[] = [];
  const main = await signedIn(browser, admin, { viewport: { width: 1280, height: 800 } }, (context) => badges(context, counts));
  contexts.push(main.context);
  const { page } = main;
  try {
    await page.reload();

    await test.step('wide, `/` opens the first channel; Channels carries no number, and Questions, Tasks and Messages theirs', async () => {
      await expect(page.locator('[data-fleet-channel-page="dev"]')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('[data-fleet-channel-page="dev"] [data-fleet-thread]')).toHaveCount(2);
      const sidebar = page.locator('[data-fleet-sidebar]');
      await expect(sidebar.locator('[data-fleet-count="questions"]')).toHaveText(/^\d+$/);
      await expect(sidebar.locator('[data-fleet-count="tasks"]')).toHaveText(/^\d+$/);
      await expect(sidebar.locator('[data-fleet-count="messages"]')).toHaveText('3');
      await expect(page.locator('[data-fleet-count="fleet"]')).toHaveCount(0);
    });

    await test.step('an act for berg waits, still does after a reload, is cancelled, and applies when berg answers', async () => {
      await page.goto(`${SITE}/channels/${C1}`);
      const row = page.locator('[data-fleet-thread="ux-wave"]');
      await openRow(row);
      await row.getByRole('button', { name: 'Drop from dev' }).click();
      const fate = row.locator('[data-fleet-act="remove"]');
      await expect(fate).toContainText('Drop from dev: Sent · waiting for berg', { timeout: 15_000 });
      await page.reload();
      await expect(fate).toContainText('Drop from dev: Sent · waiting for berg', { timeout: 20_000 });
      await fate.getByRole('button', { name: 'Cancel' }).click();
      await expect(fate).toContainText('cancelled before berg had it', { timeout: 15_000 });

      await openRow(row);
      await row.getByRole('button', { name: 'Drop from dev' }).click();
      await expect(fate).toContainText('Sent · waiting for berg', { timeout: 15_000 });
      const handed = (await berg.handed()).find((h) => h.press.kind === 'channel' && h.press.lines[0]?.act === 'remove')!;
      expect(handed.press.lines[0]).toMatchObject({ channel: C1, thread: TB1, session: SB1 });
      const key = handed.press.lines[0]!.key;
      await berg.answer([{ v: 1, key: handed.press.key, at: new Date().toISOString(), part: 'receipt', receipt: { v: 1, key, act: 'remove', verdict: 'applied', channel: C1, request: REQUEST, words: 'dropped' } }]);
      await expect(fate).toHaveText(/Dropped from dev\. Nothing was ended\./, { timeout: 15_000 });
    });

    await test.step('a message read in one browser reads as read in another after one re-read', async () => {
      const second = await signedIn(browser, admin, { viewport: { width: 1280, height: 800 } });
      contexts.push(second.context);
      await second.page.goto(`${SITE}/messages`);
      const there = second.page.locator('[data-fleet-inbox-list] [data-fleet-conversation="lead-a"]');
      await expect(there).toHaveAttribute('data-fleet-unread', '', { timeout: 20_000 });

      const marked = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().endsWith('/marks'));
      await page.goto(`${SITE}/machines/${atlas.ref}/messages/${SA1}`);
      await expect(page.locator('[data-fleet-conversation-page="lead-a"]')).toContainText('Ready for the next step.', { timeout: 20_000 });
      expect((await marked).ok()).toBe(true);

      await second.page.reload();
      await expect(there).toBeVisible({ timeout: 20_000 });
      await expect(there).not.toHaveAttribute('data-fleet-unread');
    });

    await test.step('a reply to ux-wave, stopped on berg, waits, is handed as signed, and reads what berg’s door answered', async () => {
      await page.goto(`${SITE}/machines/${berg.ref}/messages/${SB1}`);
      await expect(page.locator('[data-fleet-conversation-page="ux-wave"]')).toBeVisible({ timeout: 20_000 });
      const text = 'Looks right; carry on.';
      await page.getByRole('textbox', { name: 'Reply to ux-wave' }).fill(text);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      const reply = page.locator('[data-fleet-reply]').filter({ hasText: text });
      await expect(reply).toContainText('Sent · waiting for berg', { timeout: 15_000 });
      const handed = (await berg.handed()).find((h) => h.press.kind === 'message' && h.press.lines[0]?.text === text)!;
      expect(handed.press.lines[0]).toMatchObject({ act: 'reply', session: SB1 });
      const receipt = { v: 1, key: handed.press.lines[0]!.key, act: 'reply', verdict: 'applied', delivery: 'running', words: 'delivered' };
      await berg.answer([{ v: 1, key: handed.press.key, at: new Date().toISOString(), part: 'receipt', receipt }]);
      await expect(reply).toContainText('berg took it. ux-wave was running.', { timeout: 15_000 });
    });

    await test.step('the icon: the member’s count on open and after a question is answered, nothing for a null answer', async () => {
      await expect.poll(() => counts, { timeout: 15_000 }).toContain(3); // atlas's two questions and berg's blocking task
      const before = counts.length;
      await atlas.sheets([{ model: scripted.pinSheet('answer-applied', SA1) }], 1);
      await expect.poll(() => counts.slice(before), { timeout: 15_000 }).toContain(2);
      // berg's task list says nothing of what waits: the hub's answer is null, and the icon is left as it is
      await berg.tasks(bergTasks, 11);
      const afterNull = counts.length;
      const read = page.waitForResponse((response) => response.url().endsWith('/api/store/waiting'));
      await page.reload();
      expect(await (await read).json()).toEqual({ v: 1, waiting: null });
      await page.waitForTimeout(1_000);
      expect(counts.slice(afterNull)).toEqual([]);
    });

    await test.step('on a phone, a cold open lands on the channel list; berg, silent, says the time of its copy', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      // atlas calls eleven minutes on; berg has not called since
      await atlas.clockOn(SILENT_MS);
      await atlas.sessions(atlasSessions);
      await page.clock.install({ time: Date.now() + SILENT_MS });
      await page.goto(`${SITE}/`);
      await expect(page.locator('[data-fleet-channels="full"]')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('[data-fleet-behind="berg"]')).toHaveText(/^berg · copy from \d+\s?m(in)? ago$/);
      await expect(page.locator('[data-fleet-behind="atlas"]')).toHaveCount(0);
    });
  } finally {
    for (const context of contexts) await context.close();
    for (const m of machines) m.close();
  }
});
