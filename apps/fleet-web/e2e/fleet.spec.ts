// The fleet and the message inbox in a browser (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md,
// acceptance 1 to 7): two scripted machines of the rig's org serve the store (e2e/scripted.ts), atlas calling and berg
// the one that falls silent. Both share their sessions, berg's thread ux-wave stopped, and both carry the channel dev,
// whose members are atlas's lead-a and berg's ux-wave; atlas's scribe is in no channel. The walk: the way from a
// channel's numbers to its cut places and back; an act for berg waiting, kept over a reload, cancelled, applied, and
// one whose request the copy stops listing; the mark, from one browser to another, held where G6 holds it, and Mark
// all read; a fence and a stub; replies and each fate the words door gives; the places' numbers and the icon's count,
// none written for a null answer or for a read a sign-out overtook; and last, with the page's clock moved on, berg
// silent past H7's bound at a cold open on a phone, a `waking` reply that ages only with berg's copy fresh, and a reply
// the hub let go thirty days on.
import type { BrowserContext, Locator, Page } from '@playwright/test';
import type { ChannelBody } from '@shared/fleet/records';
import { expect, test } from './fixtures';
import { SITE } from './rig';
import type { Scripted, ScriptedMessage, ScriptedSession } from './scripted';
import { loadScripted } from './scripted-load';
import { signedIn } from './signed';

const SILENT_MS = 11 * 60_000; // past H7's COPY_BEHIND_MS and G9's ten minutes of `waking`
const PRESS_KEPT_MS = 30 * 86_400_000 + 60_000; // past the hub's PRESS_OPEN_MS, thirty days from a press's signing
const uuid = (n: number) => `5eed0000-0000-4000-8000-0000000f${String(n).padStart(4, '0')}`;
const C1 = 'c0ffee00-0000-8000-8001-000000000000'; // a channel id as sminos makes one
const REQUEST = 'a'.repeat(32);
const [TA1, TA2, TB1] = [uuid(11), uuid(12), uuid(13)];
const [SA1, SA2, SB1, SB3] = [uuid(21), uuid(22), uuid(23), uuid(24)];
const FENCE = '```mermaid\nflowchart LR\n  A --> B\n```';
const LONG = (word: string) => Array.from({ length: 120 }, (_, at) => `${word} line ${at + 1}.`).join('\n\n');

const atlasSessions: ScriptedSession[] = [
  { session: SA1, alias: 'lead-a', thread: TA1, project: 'maws', state: 'busy', channels: [C1], charge: 'Leads the dev channel' },
  { session: SA2, alias: 'scribe', thread: TA2, project: 'maws', state: 'idle', channels: [] },
];
const uxWave: ScriptedSession = { session: SB1, alias: 'ux-wave', thread: TB1, project: 'maws', state: 'stopped', state_age: 120, channels: [C1], charge: 'The UX wave' };
const dev = (requests: ChannelBody['requests'] = []): ChannelBody => ({ v: 1, id: C1, name: 'dev', lead: { thread: TA1, cut: false, ts: new Date().toISOString(), seq: 1 }, pins: [], requests, hosts: [] });

type BadgeCall = { page: Page; count: number };

/** Records into `calls` every call a page of `context` makes to the Badging API, from before its first script. */
async function badges(context: BrowserContext, calls: BadgeCall[]): Promise<void> {
  await context.exposeBinding('__badge', ({ page }, count: number) => void calls.push({ page, count }));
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

/** Holds each read of the member's count until released with `waiting`. */
async function holdWaiting(page: Page) {
  const held: Array<(waiting: number | null) => void> = [];
  await page.route('**/api/store/waiting', async (route) => {
    const waiting = await new Promise<number | null>((resolve) => held.push(resolve));
    // the page that asked may be gone by then: a sign-out replaces its document
    await route.fulfill({ json: { v: 1, waiting } }).catch(() => undefined);
  });
  return { asked: () => held.length, release: (waiting: number | null) => held.splice(0).forEach((resolve) => resolve(waiting)) };
}

test('the fleet and the inbox: leads and the way back, acts and replies for a silent Mac, the mark, the numbers and the icon', async ({ browser, admin, rig }) => {
  test.setTimeout(480_000);
  const scripted = await loadScripted();
  const org = await scripted.scriptedOrg(rig.hub, admin.keys);
  const machines: Scripted[] = [];
  const contexts: BrowserContext[] = [];
  const atlas = await org.machine('atlas');
  machines.push(atlas);
  const berg = await org.machine('berg');
  machines.push(berg);

  // atlas: lead-a keeps an open sheet; it syncs no tasks. berg: a blocking task; it syncs no questions.
  const sheet = scripted.pinSheet('mixed', SA1);
  const bergTasks = [scripted.pinTask({ class: 'blocking', state: 'open' }, 't1')];
  await atlas.sessions(atlasSessions);
  await atlas.channels([dev()], 3);
  await atlas.sheets([{ model: sheet }], 2);
  await berg.sessions([uxWave]);
  await berg.channels([dev()], 3);
  await berg.tasks(bergTasks, 11, 1);
  const atlasMessages: ScriptedMessage[] = [
    { project: 'maws', session: SA1, seq: 1, text: 'Ready for the next step.', from: 'lead-a' },
    { project: 'maws', session: SA2, seq: 1, text: LONG('First'), from: 'scribe' },
    { project: 'maws', session: SA2, seq: 2, text: LONG('Second'), from: 'scribe' },
  ];
  const bergMessages: ScriptedMessage[] = [
    { project: 'maws', session: SB1, seq: 1, text: `Here is the flow.\n\n${FENCE}`, from: 'ux-wave' },
    { project: 'maws', session: SB1, seq: 2, text: 'The whole transcript of the audit', from: 'ux-wave', stub: true },
  ];
  await atlas.messages(atlasMessages);
  await berg.messages(bergMessages);

  const calls: BadgeCall[] = [];
  const main = await signedIn(browser, admin, { viewport: { width: 1280, height: 800 } }, (context) => badges(context, calls));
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

    await test.step('a channel’s questions open Questions cut to it; a sheet reached from the channel leads back to it, and opened cold to Questions', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${SITE}/`);
      const row = page.locator('[data-fleet-channels="full"] [data-fleet-channel="dev"]');
      await row.getByRole('link', { name: /^\d+ questions?$/ }).click();
      await expect(page).toHaveURL(`${SITE}/questions?channel=${C1}`);
      await expect(page.locator('[data-fleet-cut="dev"]')).toContainText('Questions of dev’s threads');
      await expect(page.locator('[data-fleet-unsynced="question"]')).toContainText('berg does not sync its questions to Fleet');

      await page.goto(`${SITE}/channels/${C1}`);
      await page.locator('[data-fleet-thread="lead-a"]').getByRole('link', { name: /^\d+ questions?$/ }).click();
      await expect(page).toHaveURL(`${SITE}/machines/${atlas.ref}/s/${SA1}`);
      const trail = page.getByRole('navigation', { name: 'Where you are' });
      await trail.getByRole('link', { name: 'dev' }).click();
      await expect(page).toHaveURL(`${SITE}/channels/${C1}`);

      await page.goto(`${SITE}/machines/${atlas.ref}/s/${SA1}`);
      await trail.getByRole('link', { name: 'Questions' }).click();
      await expect(page).toHaveURL(`${SITE}/questions`);

      await page.goto(`${SITE}/tasks`);
      await expect(page.locator('[data-fleet-unsynced="task"]')).toContainText('atlas does not sync its tasks to Fleet');
      await page.setViewportSize({ width: 1280, height: 800 });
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

    await test.step('a pending act reads pending while the copy lists its request, unknown once it does not, and is offered again', async () => {
      const row = page.locator('[data-fleet-thread="ux-wave"]');
      await openRow(row);
      await row.getByRole('button', { name: 'Drop from dev' }).click();
      const fate = row.locator('[data-fleet-act="remove"]');
      await expect(fate).toContainText('Sent · waiting for berg', { timeout: 15_000 });
      const handed = (await berg.handed()).find((h) => h.press.kind === 'channel' && h.press.lines[0]?.act === 'remove')!;
      const key = handed.press.lines[0]!.key;
      const request = 'b'.repeat(32);
      await berg.channels([dev([{ id: request, op: 'remove', thread: TB1, ts: new Date().toISOString(), state: 'pending', reason: null }])], 3);
      await berg.answer([{ v: 1, key: handed.press.key, at: new Date().toISOString(), part: 'receipt', receipt: { v: 1, key, act: 'remove', verdict: 'pending', channel: C1, request, words: 'written' } }]);
      await expect(fate).toContainText('berg has the request and has not carried it out yet', { timeout: 15_000 });
      await berg.channels([dev()], 3);
      await expect(fate).toContainText('No word from berg on this drop, and the request has aged out. It may or may not have been carried out.', { timeout: 15_000 });
      await fate.getByRole('button', { name: 'Drop again' }).click();
      await expect(fate).toContainText('Sent · waiting for berg', { timeout: 15_000 });
      await fate.getByRole('button', { name: 'Cancel' }).click();
      await expect(fate).toContainText('cancelled before berg had it', { timeout: 15_000 });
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

    await test.step('of two unread messages, the later one’s end on screen and the earlier one’s not, both stay unread', async () => {
      await page.goto(`${SITE}/machines/${atlas.ref}/messages/${SA2}`);
      const view = page.locator('[data-fleet-conversation-page="scribe"]');
      await expect(view).toContainText('First line 1.', { timeout: 20_000 });
      // to the end at once: the earlier message's end never crosses the screen on the way
      await view.locator('[data-fleet-scroll]').evaluate((scroller) => void (scroller.scrollTop = scroller.scrollHeight));
      await expect(view.locator(`[data-fleet-end="maws/atlas/${SA2}/2"]`)).toBeInViewport();
      await expect(view.locator(`[data-fleet-end="maws/atlas/${SA2}/1"]`)).not.toBeInViewport();
      await page.waitForTimeout(2_000);
      await page.reload();
      const row = page.locator('[data-fleet-inbox-list] [data-fleet-conversation="scribe"]');
      await expect(row).toHaveAttribute('data-fleet-unread', '', { timeout: 20_000 });
      await expect(page.locator('[data-fleet-conversation-page="scribe"] [data-fleet-message][data-fleet-read]')).toHaveCount(0);
    });

    await test.step('a Mermaid fence shows as code, a stub says its text is not here, and Mark all read leaves no unread row', async () => {
      await page.goto(`${SITE}/machines/${berg.ref}/messages/${SB1}`);
      const view = page.locator('[data-fleet-conversation-page="ux-wave"]');
      await expect(view.locator('[data-streamdown="code-block"][data-language="mermaid"]')).toHaveCount(1, { timeout: 20_000 });
      await expect(page.locator('.transcript-mermaid-diagram')).toHaveCount(0);
      await expect(view.locator('[data-fleet-stub]')).toContainText('The whole transcript of the audit');
      await expect(view.locator('[data-fleet-stub]')).toContainText('This message is too large to send to Fleet. Its text is not available here.');

      await page.goto(`${SITE}/messages`);
      await expect(page.locator('[data-fleet-inbox-list] [data-fleet-unread]').first()).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: 'Messages menu' }).click();
      await page.getByRole('menuitem', { name: 'Mark all read' }).click();
      await expect(page.locator('[data-fleet-inbox-list] [data-fleet-unread]')).toHaveCount(0, { timeout: 15_000 });
      await expect(page.locator('[data-fleet-count="messages"]')).toHaveCount(0);
      await page.reload();
      await expect(page.locator('[data-fleet-inbox-list] [data-fleet-conversation="scribe"]')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('[data-fleet-inbox-list] [data-fleet-unread]')).toHaveCount(0);
    });

    const replyTo = async (text: string) => {
      await page.getByRole('textbox', { name: 'Reply to ux-wave' }).fill(text);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      const reply = page.locator('[data-fleet-reply]').filter({ hasText: text });
      await expect(reply).toContainText('Sent · waiting for berg', { timeout: 15_000 });
      const handed = (await berg.handed()).find((h) => h.press.kind === 'message' && h.press.lines[0]?.text === text)!;
      expect(handed.press.lines[0]).toMatchObject({ act: 'reply', session: SB1 });
      return { reply, handed };
    };
    const verdict = (handed: { press: { key: string; lines: Array<{ key: string }> } }, more: Record<string, unknown>) =>
      berg.answer([{ v: 1, key: handed.press.key, at: new Date().toISOString(), part: 'receipt', receipt: { v: 1, key: handed.press.lines[0]!.key, act: 'reply', ...more } }]);
    const running = { key: '', text: 'Looks right; carry on.' };
    const waking = { key: '', text: 'Wake up and check the audit.' };
    const held = { key: '', text: 'Check the config first.' };

    await test.step('a reply to ux-wave, stopped on berg, waits, and reads G9’s line for running, waking and held', async () => {
      await page.goto(`${SITE}/machines/${berg.ref}/messages/${SB1}`);
      await expect(page.locator('[data-fleet-conversation-page="ux-wave"]')).toBeVisible({ timeout: 20_000 });
      const first = await replyTo(running.text);
      running.key = first.handed.press.key;
      await verdict(first.handed, { verdict: 'applied', delivery: 'running', words: 'delivered' });
      await expect(first.reply).toContainText('berg took it. ux-wave was running.', { timeout: 15_000 });
      const second = await replyTo(waking.text);
      waking.key = second.handed.press.key;
      await verdict(second.handed, { verdict: 'applied', delivery: 'waking', words: 'waking' });
      await expect(second.reply).toContainText('berg took it and is waking ux-wave.', { timeout: 15_000 });
      const third = await replyTo(held.text);
      held.key = third.handed.press.key;
      await verdict(third.handed, { verdict: 'applied', delivery: 'held', hold: 'config', words: 'its config is open' });
      await expect(third.reply).toContainText('berg took it and holds it: “its config is open”. ux-wave gets it when it next runs.', { timeout: 15_000 });
    });

    await test.step('a not-theirs reads G9’s words, and offers the new send once the copy shows the thread in another session', async () => {
      const { reply, handed } = await replyTo('Are you still there?');
      await berg.answer([{ v: 1, key: handed.press.key, at: new Date().toISOString(), part: 'refusal', refusal: 'not-theirs' }]);
      await expect(reply).toContainText('berg refused it: that session is gone from berg, or this account may not reply to it. Check the conversation before sending it again.', { timeout: 15_000 });
      await expect(reply.getByRole('button', { name: /^Send to the session/ })).toHaveCount(0);
      await expect(reply).not.toContainText('Not delivered');
      await berg.sessions([uxWave, { ...uxWave, session: SB3, state: 'idle', state_age: 5 }]);
      await expect(reply.getByRole('button', { name: 'Send to the session ux-wave holds now' })).toBeVisible({ timeout: 15_000 });
    });

    await test.step('after a reload, a reply the door took shows its words from the store’s kept entry, and its stream makes no row unread', async () => {
      bergMessages.push(
        // the endpoint keeps each reply its door took (H5's MS17): an answered press carries its lines no more
        { project: 'maws', session: SB1, seq: 1, text: running.text, reply: running.key },
        { project: 'maws', session: SB1, seq: 2, text: waking.text, reply: waking.key },
        { project: 'maws', session: SB1, seq: 3, text: held.text, reply: held.key },
        { project: 'maws', session: SB1, seq: 4, text: 'An earlier reply, kept.', reply: 'kept-only-0001', at: new Date(Date.now() - 3_600_000).toISOString() },
      );
      await berg.messages(bergMessages);
      await page.reload();
      const view = page.locator('[data-fleet-conversation-page="ux-wave"]');
      await expect(view.locator('[data-fleet-reply="kept-only-0001"]')).toContainText('An earlier reply, kept.', { timeout: 20_000 });
      await expect(view.locator('[data-fleet-reply="kept-only-0001"]')).toHaveAttribute('data-fleet-reply-state', 'kept');
      await expect(view.locator(`[data-fleet-reply="${running.key}"]`)).toHaveCount(1);
      await expect(view.locator(`[data-fleet-reply="${running.key}"]`)).toContainText(running.text);
      await expect(page.locator('[data-fleet-inbox-list] [data-fleet-unread]')).toHaveCount(0);
      await expect(page.locator('[data-fleet-count="messages"]')).toHaveCount(0);
    });

    await test.step('the icon: the member’s count on open and after a question is answered, nothing for a null answer', async () => {
      const mine = () => calls.filter((call) => call.page === page).map((call) => call.count);
      await expect.poll(mine, { timeout: 15_000 }).toContain(3); // atlas's two questions and berg's blocking task
      const before = mine().length;
      await atlas.sheets([{ model: scripted.pinSheet('answer-applied', SA1) }], 1);
      await expect.poll(() => mine().slice(before), { timeout: 15_000 }).toContain(2);
      // berg's task list says nothing of what waits: the hub's answer is null, and the icon is left as it is
      await berg.tasks(bergTasks, 11);
      const afterNull = mine().length;
      const read = page.waitForResponse((response) => response.url().endsWith('/api/store/waiting'));
      await page.reload();
      expect(await (await read).json()).toEqual({ v: 1, waiting: null });
      await page.waitForTimeout(1_000);
      expect(mine().slice(afterNull)).toEqual([]);
      await berg.tasks(bergTasks, 11, 1);
    });

    await test.step('no count is written for a read in flight when a sign-out begins, in this tab or in another', async () => {
      const signed = await signedIn(browser, admin, { viewport: { width: 1280, height: 800 } }, (context) => badges(context, calls));
      contexts.push(signed.context);
      const here = signed.page;
      const other = await signed.context.newPage();
      await other.goto(`${SITE}/`);
      await expect(other.locator('[data-fleet-shell]')).toBeVisible({ timeout: 15_000 });

      // another tab's read held while this tab signs out
      const otherHeld = await holdWaiting(other);
      await other.reload();
      await expect.poll(otherHeld.asked, { timeout: 15_000 }).toBeGreaterThan(0);
      // this tab's own read held as its sign-out begins
      const hereHeld = await holdWaiting(here);
      await here.reload();
      await expect.poll(hereHeld.asked, { timeout: 15_000 }).toBeGreaterThan(0);
      await here.getByRole('button', { name: 'Menu' }).click();
      await here.getByRole('menuitem', { name: 'Sign out' }).click();
      await here.getByTestId('sign-out-confirm').getByRole('button', { name: 'Sign out' }).click();
      hereHeld.release(7);
      await expect(here.getByRole('heading', { name: 'Paired' })).toBeVisible({ timeout: 15_000 });
      otherHeld.release(9);
      await other.waitForTimeout(2_000);
      const counts = calls.filter((call) => call.page === here || call.page === other).map((call) => call.count);
      expect(counts).not.toContain(7);
      expect(counts).not.toContain(9);
    });

    await test.step('on a phone, a cold open lands on the channel list; berg, silent, says the time of its copy and claims no sleep', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      // atlas calls eleven minutes on; berg has not called since
      await atlas.clockOn(SILENT_MS);
      await atlas.sessions(atlasSessions);
      await page.clock.install({ time: Date.now() + SILENT_MS });
      await page.goto(`${SITE}/`);
      await expect(page.locator('[data-fleet-channels="full"]')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('[data-fleet-foot] a')).toHaveText([/^Channels$/, /^Questions\d*$/, /^Tasks\d*$/, /^Messages\d*$/]);
      await expect(page.locator('[data-fleet-behind="berg"]')).toHaveText(/^berg · copy from \d+\s?m(in)? ago$/);
      await expect(page.locator('[data-fleet-behind="atlas"]')).toHaveCount(0);
      await expect(page.getByText(/sleep|asleep/i)).toHaveCount(0);
      await page.goto(`${SITE}/channels/${C1}`);
      const row = page.locator('[data-fleet-thread="ux-wave"]');
      await openRow(row);
      await expect(row.locator('[data-fleet-opened]')).toContainText(/on berg, copy from \d+\s?m(in)? ago/);
    });

    await test.step('a waking reply does not age while berg is behind, and reads “No answer from ux-wave yet” once its copy is fresh', async () => {
      await page.goto(`${SITE}/machines/${berg.ref}/messages/${SB1}`);
      const wakingReply = page.locator(`[data-fleet-reply="${waking.key}"]`);
      await expect(wakingReply).toContainText('berg took it and is waking ux-wave.', { timeout: 20_000 });
      await berg.clockOn(SILENT_MS);
      await berg.sessions([uxWave, { ...uxWave, session: SB3, state: 'idle', state_age: 5 }]);
      await expect(wakingReply).toContainText('No answer from ux-wave yet', { timeout: 60_000 });
    });

    await test.step('a reply the hub let go after 30 days reads its end, and never “Not delivered”', async () => {
      // from the second browser, whose clock is the hub's: the first one's runs eleven minutes ahead, and the hub takes
      // no press signed ahead of it (`too-new`)
      const page = await contexts[1]!.newPage();
      await page.goto(`${SITE}/machines/${berg.ref}/messages/${SB1}`);
      const text = 'Still on it?';
      await page.getByRole('textbox', { name: 'Reply to ux-wave' }).fill(text, { timeout: 20_000 });
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      const sent = page.locator('[data-fleet-reply]').filter({ hasText: text });
      await expect(sent).toContainText('Sent · waiting for berg', { timeout: 15_000 });
      // by its key: an ended press carries its lines no more, and the words are this page's alone (G8)
      const reply = page.locator(`[data-fleet-reply="${await sent.getAttribute('data-fleet-reply')}"]`);
      // berg calls again thirty days on: the hub ends the press it never fetched. Its messages have lapsed by then, so
      // the call carries one written then, which keeps the conversation in the copy.
      await berg.clockOn(PRESS_KEPT_MS);
      await berg.messages([{ project: 'maws', session: SB1, seq: 3, text: 'Back after a long while.', from: 'ux-wave', at: new Date(Date.now() + PRESS_KEPT_MS + SILENT_MS).toISOString() }]);
      await expect(reply).toContainText('berg did not confirm it: the hub kept it 30 days and let it go. Check the conversation before sending it again.', { timeout: 30_000 });
      await expect(reply).not.toContainText('Not delivered');
    });
  } finally {
    for (const context of contexts) await context.close();
    for (const m of machines) m.close();
  }
});
