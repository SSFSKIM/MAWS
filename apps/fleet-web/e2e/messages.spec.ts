// Messages in a browser (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md, acceptance 1 to 5): scripted
// machines of the rig's org keep the kind `inbox` (e2e/scripted.ts), away unless a test has one take its presses. What a
// Mac does with a press, and the page's words for each way one can end, are not here.
//
// A message on screen is marked read by the page itself, so what is read already is judged on the list of projects,
// where no message is in sight.
import type { BrowserContext, Page, Route } from '@playwright/test';
import { expect, test } from './fixtures';
import { SITE, type Rig } from './rig';
import type { Scripted, ScriptedMessage } from './scripted';
import { loadScripted } from './scripted-load';
import { signedIn } from './signed';

const uuid = (n: number) => `5eed0000-0000-4000-8000-0000000e${String(n).padStart(4, '0')}`;
const MINUTE = 60_000;
const NOW = Date.now();
const shared = { id: 'shared', name: 'Shared' };
const said = (key: string, minutes: number, more: Partial<ScriptedMessage> & Pick<ScriptedMessage, 'project'>): ScriptedMessage => ({
  key,
  session: { id: uuid(1), title: 'Release notes' },
  at: NOW - minutes * MINUTE,
  unread: true,
  text: `Told: ${key}.`,
  ...more,
});

let scripted: Awaited<ReturnType<typeof loadScripted>>;
let atlas: Scripted;
let berg: Scripted;
let cellar: Scripted;
let context: BrowserContext;
let page: Page;

const ofBerg = { id: 'of-berg', name: 'Berg alone' };
const nightly = { id: uuid(2), title: 'Nightly build' };
const green = said('green', 40, { project: ofBerg, session: nightly, text: 'The build is green.' });
const sheet = { kind: 'question', open: { in: 'sheet', sheet: uuid(3) } } as const;
const bergs = [said('berg asks', 30, { project: shared, ...sheet }), green];
const atlases = [said('an old one', 50, { project: shared, unread: false }), said('atlas tells', 20, { project: shared }), said('atlas asks', 10, { project: shared, ...sheet })];
const oldest = (messages: ScriptedMessage[]) => messages.toSorted((a, b) => a.at - b.at);

const row = (on: Page, project: string) => on.locator(`[data-messages-project="${project}"]`);
const unreadOf = (on: Page, project: string) => row(on, project).locator('[data-messages-unread]');
const message = (mac: Scripted, key: string) => page.locator(`[data-message="${mac.ref}/${scripted.nameOf(key)}"]`);
/** What the page posted to a path of a machine's since request `from`. */
const posted = (rig: Rig, mac: Scripted, path: string, from = 0) =>
  rig.requests.slice(from).flatMap((request) => (request.method === 'POST' && request.path === `/api/store/machines/${mac.ref}/${path}` ? [request.body.toString()] : []));

test.beforeAll(async ({ browser, admin, rig }) => {
  test.setTimeout(180_000);
  scripted = await loadScripted();
  const org = await scripted.scriptedOrg(rig.hub, admin.keys);
  atlas = await org.machine('atlas');
  berg = await org.machine('berg');
  cellar = await org.machine('cellar');
  await atlas.sheets([{ model: scripted.pinSheet('mixed', uuid(3)) }], 0);
  await atlas.tasks([], 11, 0);
  await atlas.inbox(oldest(atlases));
  await berg.inbox(oldest(bergs));
  ({ context, page } = await signedIn(browser, admin));
});

test.afterAll(async () => {
  await context?.close();
  for (const mac of [atlas, berg, cellar]) mac?.close();
});

test('the site opens on Messages, every machine’s projects in one list, one that two share once with the sum of its unread; Questions and Tasks beside it, where an open question’s sheet is', async () => {
  await page.goto(`${SITE}/`);
  await expect(unreadOf(page, 'shared')).toHaveText('3', { timeout: 20_000 });
  await expect(unreadOf(page, 'of-berg')).toHaveText('1');

  await row(page, 'shared').getByRole('link').click();
  await expect(page).toHaveURL(`${SITE}/messages/shared`);
  await expect(message(atlas, 'atlas tells')).toContainText('atlas');
  await expect(message(atlas, 'atlas tells').getByRole('button', { name: 'Reply' })).toBeVisible();
  // A question's sheet is here only where its Mac keeps its sheets at the hub
  await expect(message(atlas, 'atlas asks').getByRole('link', { name: 'Answer it' })).toHaveAttribute('href', `/machines/${atlas.ref}/s/${uuid(3)}`);
  await expect(message(berg, 'berg asks')).toContainText('Answer it on berg.');
  await expect(message(berg, 'berg asks').getByRole('link')).toHaveCount(0);
  for (const asks of [message(atlas, 'atlas asks'), message(berg, 'berg asks')]) await expect(asks.getByRole('button', { name: 'Reply' })).toHaveCount(0);

  await expect(page.locator('[data-fleet-bar-places] a')).toHaveText(['Messages', 'Questions', 'Tasks']);
  await message(atlas, 'atlas asks').getByRole('link', { name: 'Answer it' }).click();
  await expect(page.locator(`[data-sheet-page] [data-sheet-session="${uuid(3)}"] [data-sheet-question]`).first()).toBeVisible({ timeout: 15_000 });
});

test('with its Mac away a message read stays read, here, in a second browser and past the press’s answer; a reply waits, and a cancelled one is never handed over', async ({ browser, admin }) => {
  test.setTimeout(150_000);
  const second = await signedIn(browser, admin);
  try {
    await expect(unreadOf(second.page, 'of-berg')).toHaveText('1', { timeout: 20_000 });
    const pressed = page.waitForResponse((response) => response.url().endsWith(`/machines/${berg.ref}/presses`) && response.request().postData()?.includes(scripted.nameOf('green')) === true);
    await page.goto(`${SITE}/messages/of-berg`);
    expect((await pressed).ok()).toBe(true);
    const staysRead = async () => {
      for (const on of [page, second.page]) {
        await on.goto(`${SITE}/`);
        await expect(row(on, 'of-berg')).toBeVisible({ timeout: 20_000 });
        await expect(unreadOf(on, 'of-berg')).toHaveCount(0);
      }
    };
    await staysRead();
    // Come back to, it is one line that opens, as a message read before is
    await page.goto(`${SITE}/messages/of-berg`);
    await expect(message(berg, 'green').getByRole('button', { name: 'The build is green.' })).toBeVisible({ timeout: 20_000 });
    const marks = (await berg.handed()).filter(({ press }) => press.lines[0]!.act === 'read' && (press.lines[0]!.names as string[]).includes(scripted.nameOf('green')));
    expect(marks).toHaveLength(1);
    const { key, lines: [line] } = marks[0]!.press;
    await berg.answer([{ v: 1, key, at: new Date().toISOString(), part: 'receipt', receipt: { v: 1, key: line!.key, act: 'read', read: line!.names } }]);
    await staysRead(); // its head still says unread
    await berg.inbox(oldest(bergs.map((each) => (each === green ? { ...each, unread: false } : each))));
  } finally {
    await second.context.close();
  }

  const words = 'Good. Tag it.';
  const told = message(berg, 'green');
  await page.goto(`${SITE}/messages/of-berg`);
  await told.getByRole('button', { name: 'The build is green.' }).click();
  await told.getByRole('button', { name: 'Reply' }).click();
  const box = told.getByRole('textbox', { name: 'Reply to Nightly build' });
  await box.fill(words);
  await told.getByRole('button', { name: 'Send' }).click();
  const reply = told.locator('[data-reply-press]');
  await expect(reply).toContainText('Waiting for berg');
  await reply.getByRole('button', { name: 'Cancel' }).click();
  await expect(reply).toHaveCount(0);
  await expect(box).toHaveValue(words);
  const replies = async () => (await berg.handed()).map(({ press }) => press).filter(({ lines }) => lines[0]!.act === 'reply');
  expect(await replies()).toEqual([]);

  // Sent after all: signed for the session its head names, and from the head alone once that lists it
  await told.getByRole('button', { name: 'Send' }).click();
  await expect(reply).toContainText('Waiting for berg');
  const [press, ...others] = await replies();
  expect(others).toEqual([]);
  const line = press!.lines[0]!;
  expect(press!.record).toBe(scripted.nameOf('green'));
  expect(line).toMatchObject({ session: nightly.id, text: words });
  const at = new Date().toISOString();
  await berg.answer([{ v: 1, key: press!.key, at, part: 'receipt', receipt: { v: 1, key: line.key, act: 'reply', verdict: 'applied', delivery: 'running', words: 'taken' } }]);
  await expect(reply).toContainText('You replied');
  const listed = [line.key as string, uuid(9)].map((key) => ({ key, at, state: 'sent' as const, why: null })); // the second is another owner's
  await berg.inbox(oldest(bergs.map((each) => (each === green ? { ...each, unread: false, replies: listed } : each))));
  // No text record holds their words, so only this owner's press says which is theirs
  await expect(told.locator('[data-reply="sent"]')).toHaveText([/^You replied · .*Its words are on berg\.$/, /^Replied · .*Its words are on berg\.$/]);
  await expect(reply).toHaveCount(0);
});

test('Mark all read names what the list held at the press, drawn or not, and leaves one arriving then unread', async ({ rig }) => {
  const burst = { id: 'burst', name: 'Burst' };
  const held = Array.from({ length: 45 }, (_, n) => said(`burst ${n}`, 100 - n, { project: burst })); // more than one page of the list
  await atlas.inbox(oldest([...atlases, ...held]));
  await page.goto(`${SITE}/messages/burst`);
  await expect(page.locator('[data-message]')).toHaveCount(40, { timeout: 20_000 });

  // The new one is at the hub and on its way here as the button is pressed
  let arrive!: () => void;
  const arrives = new Promise<void>((resolve) => (arrive = resolve));
  let asked = false;
  await page.route(`**/api/store/machines/${atlas.ref}/records`, async (route: Route) => {
    asked = true;
    await arrives;
    await route.continue();
  });
  // so long that its end is not on screen, which would mark it read
  await atlas.inbox(oldest([...atlases, ...held, said('the new one', 1, { project: burst, text: 'One more line.\n\n'.repeat(80) })]));
  await expect.poll(() => asked, { timeout: 15_000 }).toBe(true);
  await page.getByRole('button', { name: 'Mark all read' }).click();
  arrive();
  await expect(message(atlas, 'the new one')).toContainText('One more line.', { timeout: 15_000 });
  await expect(unreadOf(page, 'burst')).toHaveText('1');
  await page.unroute(`**/api/store/machines/${atlas.ref}/records`);

  const presses = () => posted(rig, atlas, 'presses').join('\n');
  await expect.poll(() => held.filter(({ key }) => !presses().includes(scripted.nameOf(key)))).toEqual([]);
  expect(presses()).not.toContain(scripted.nameOf('the new one'));
  await page.goto(`${SITE}/`);
  await expect(unreadOf(page, 'burst')).toHaveText('1', { timeout: 20_000 });
});

test('an agent’s HTML, script link and diagram are drawn as text; a message whose words are not here holds its place and is not marked read, nor is one drawn as one line when it turns unread', async ({ rig }) => {
  const hostile = { id: 'hostile', name: 'Hostile' };
  const text = [
    '<script>window.ran = true</script>',
    '<img src="x" onerror="window.ran = true">',
    '[a press](javascript:window.ran=true), [the report](https://reports.test/1) and [the plan](docs/plan.md)',
    '```mermaid\nflowchart LR\n  A --> B\n```',
  ].join('\n\n');
  await atlas.inbox(oldest([...atlases, said('hostile', 5, { project: hostile, text })]));
  const long = `One more line.\n\n${'And another.\n\n'.repeat(80)}The end of it.`;
  const withLong = (unread: boolean) => berg.inbox(oldest([...bergs, said('withheld', 6, { project: hostile, text: 'Here at last.' }), said('long', 7, { project: hostile, unread, text: long })]));
  await withLong(false);
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/store/machines/${berg.ref}/records`, async (route: Route) => {
    if (route.request().postData()?.includes('text/')) await released;
    await route.continue();
  });
  await page.goto(`${SITE}/messages/hostile`);
  const drawn = message(atlas, 'hostile');
  await expect(drawn).toContainText('<script>window.ran = true</script>', { timeout: 20_000 });
  await expect(drawn).toContainText('<img src="x" onerror="window.ran = true">');
  await expect(drawn.locator('[data-streamdown="code-block"][data-language="mermaid"]')).toContainText('A --> B');
  await expect(drawn).toContainText('the plan');
  await expect(drawn.locator('script, img, iframe')).toHaveCount(0);
  expect(await drawn.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href')))).toEqual(['https://reports.test/1']);
  expect(await page.evaluate(() => (window as unknown as { ran?: boolean }).ran ?? false)).toBe(false);

  const withheld = message(berg, 'withheld');
  await expect(withheld.getByRole('status', { name: 'Loading this message' })).toBeVisible();
  // Its neighbour, as long on screen, is marked meanwhile
  await expect.poll(() => posted(rig, atlas, 'presses').join('\n').includes(scripted.nameOf('hostile')), { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(1_000);
  await expect(withheld).toHaveAttribute('data-unread', '');
  expect(posted(rig, berg, 'presses').join('\n')).not.toContain(scripted.nameOf('withheld'));
  release();
  await expect(withheld).toContainText('Here at last.', { timeout: 15_000 });
  await expect(withheld).not.toHaveAttribute('data-unread', '', { timeout: 15_000 });
  await page.unroute(`**/api/store/machines/${berg.ref}/records`);

  // Read before, it is one line; its session speaks again, and it is unread until its end, far below, was on screen
  await page.getByRole('button', { name: 'All', exact: true }).click();
  const turned = message(berg, 'long');
  await expect(turned.getByRole('button', { name: /One more line/ })).toBeVisible();
  await withLong(true);
  await expect(turned).toHaveAttribute('data-unread', '', { timeout: 15_000 });
  await expect(turned).toContainText('The end of it.');
  await page.waitForTimeout(2_000);
  await expect(turned).toHaveAttribute('data-unread', '');
  await turned.getByText('The end of it.').scrollIntoViewIfNeeded();
  await expect(turned).not.toHaveAttribute('data-unread', '', { timeout: 15_000 });
});

// docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, section 4 (acceptance 7)
test('a picture and a Markdown file a message links are asked of its Mac as they are opened, and drawn with nothing in them run', async ({ rig }) => {
  const linked = { id: 'linked', name: 'Linked' };
  const text = 'See [the plan](/work/plan.md), ![the shot](~/shot.png) and [a part](docs/plan.md).';
  await atlas.files([]);
  await atlas.inbox(oldest([...atlases, said('links', 5, { project: linked, text })]));
  await berg.inbox(oldest([...bergs, said('links from before', 6, { project: linked, text })]));
  await page.goto(`${SITE}/messages/linked`);
  const told = message(atlas, 'links');
  const plan = told.getByRole('button', { name: 'the plan' });
  await expect(plan).toBeVisible({ timeout: 20_000 });
  await expect(told.locator('[data-message-file]')).toHaveCount(2); // a path within the session's folder names no place
  await expect(message(berg, 'links from before')).toContainText('the plan'); // a Mac of an older build: plain names
  await expect(message(berg, 'links from before').locator('[data-message-file]')).toHaveCount(0);

  const from = rig.requests.length;
  await plan.click();
  const reader = page.locator('[data-copy-reader]');
  await expect(reader).toContainText('Getting it from atlas…');
  const notes = Buffer.from('# The plan\n\nThe **queue** drains.\n\n<img src="/api/x" onerror="window.ran = true"><script>window.ran = true</script>\n');
  expect(await atlas.sendFile({ name: 'plan.md', kind: 'text/plain', bytes: notes })).toEqual({ message: scripted.nameOf('links'), path: '/work/plan.md' });
  await expect(reader.locator('[data-copy-markdown]')).toContainText('The queue drains.', { timeout: 15_000 });
  await expect(reader.locator('[data-copy-markdown]')).toContainText('<script>window.ran = true</script>');
  await expect(reader.locator('script, img, iframe')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { ran?: boolean }).ran ?? false)).toBe(false);
  expect(posted(rig, atlas, 'presses', from).filter((body) => body.includes('"act":"file"'))).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(reader).toHaveCount(0);

  await told.getByRole('button', { name: 'the shot' }).click();
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  expect(await atlas.sendFile({ name: 'shot.png', kind: 'image/png', bytes: picture })).toEqual({ message: scripted.nameOf('links'), path: '~/shot.png' });
  const drawn = page.locator('[data-attached-full-size] img');
  await expect(drawn).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => drawn.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-attached-full-size]')).toHaveCount(0);
});

test('7,000 messages of 9 MB: the list and its counts are drawn with no text record fetched, and a project fetches the words of its page alone', async ({ rig }) => {
  test.setTimeout(120_000);
  const { messages, unread } = scripted.manyMessages(NOW);
  await cellar.inbox(messages);
  const from = rig.requests.length;
  const texts = () => posted(rig, cellar, 'records', from).flatMap((body) => (JSON.parse(body) as { ids: string[] }).ids.filter((id) => id.startsWith('text/')));
  await page.goto(`${SITE}/`);
  for (const [project, count] of unread) await expect(unreadOf(page, project)).toHaveText(String(count), { timeout: 30_000 });
  await page.waitForLoadState('networkidle');
  expect(texts()).toEqual([]);

  await row(page, 'many-0').getByRole('link').click();
  await expect(page.locator('[data-message]').first()).toContainText('What was found, and what is next.', { timeout: 15_000 });
  await expect(page.locator('[data-message]')).toHaveCount(40);
  expect(texts().length).toBeLessThanOrEqual(40);
});

test('a silent Mac’s messages are shown, as a copy from when it was last heard', async () => {
  const silent = 11 * MINUTE; // past H7's COPY_BEHIND_MS, ten minutes
  await atlas.clockOn(silent);
  await atlas.inbox(oldest(atlases));
  await page.clock.install({ time: Date.now() + silent });
  await page.goto(`${SITE}/`);
  await expect(row(page, 'of-berg')).toBeVisible({ timeout: 20_000 });
  const copies = page.locator('[data-messages-mac]');
  await expect(copies.filter({ hasText: 'berg' })).toHaveText(/^berg · copy from \d+\s?m(in)? ago$/);
  await expect(copies.filter({ hasText: 'atlas' })).toHaveCount(0);
});
