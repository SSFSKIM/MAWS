// The Task Board drawn on the page (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md M4's Proves; B.a to
// B.i, K1 to K18, P13, P21), in a browser against a real daemon of the rig over the board's stand-in (e2e/board.ts):
// one scene for each path a person takes through the page, its store, the daemon's routes and the door. What the
// board's components draw of a task, an act or a refusal is their own suites' (src/renderer/src/task-board/), the page's
// store, host and wiring apps/sheet-page/src/board/'s, and the sealed frame's seal html-preview.spec.ts's.
// The stand-in replays the pin's own door steps and decides nothing, so a press's line is judged by what the stand-in
// was handed and by the store it left. A card touched while its task reads Updated sends a `seen` (P13): where a test
// presses an Updated task's card it sends that `seen` first, with nothing staged, before it stages the step it judges.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import type { Locator, Page, Route } from '@playwright/test';
import { storeOf } from '../../../test/support/task-board-records';
import { HOSTILE, holdLinked, LINKED_LOG, LINKED_PDF, LINKED_REPORT, linkedCopy, linkRecordOf, longVideo, media, PLACING_BODY, pinStaged, recordOf, storeWithFiles } from '../../../test/support/task-board-files';
import { GROWING_BLOCK, reportingBlock } from '../../../test/support/task-board-html';
import { deliveredTo, DELIVERY_STEP, PIN_WHO, pinDeliveries, waitingLine } from '../../../test/support/task-board-delivery';
import { BAR } from './fixtures';
import { ASKER, expect, test } from './board';
import type { Mawsd } from './rig';

const THREAD = '7d000000-0000-4000-8000-0000000000b9'; // a thread for the asker, so a stopped one can be woken
const RUNNING = { state: 'running', project_name: 'quayside' };
const STOPPED = { state: 'stopped', wake: 'woken', thread: THREAD, project: 'harbour', project_name: 'quayside' };

const row = (page: Page, id: string) => page.locator(`[data-task-row="${id}"]`);
const card = (page: Page, id: string) => page.locator(`[data-task-card="${id}"]`);
const field = (page: Page, id: string) => page.getByLabel(`Your note on ${id}`);
const press = (page: Page, id: string, name: string) => card(page, id).getByRole('button', { name, exact: true });
const reasonField = (page: Page, id: string) => card(page, id).getByLabel(`Your reason to reopen ${id}`, { exact: true });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const lines = (call: { stdin: string }) => call.stdin.split('\n').filter((line) => line !== '');
const lineOf = (call: { stdin: string }) => JSON.parse(lines(call)[0]!) as Record<string, unknown>;
const storeTask = (mawsd: Mawsd, id: string) => (JSON.parse(mawsd.board.store()!) as { tasks: Record<string, { seenSeq: number; state: string }> }).tasks[id]!;

async function open(page: Page, mawsd: Mawsd, path = '/tasks'): Promise<void> {
  await page.goto(`${mawsd.url}${path}`);
  await mawsd.pair(page);
  await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 20_000 });
}

/** The `seen` an Updated task's row sends when pressed, applied with nothing staged; then the task no longer reads Updated. */
async function seeFirst(page: Page, mawsd: Mawsd, id: string): Promise<void> {
  const before = mawsd.board.acts().length;
  await row(page, id).click();
  await expect.poll(() => mawsd.board.acts().length).toBe(before + 1);
  await expect(row(page, id)).not.toContainText('Updated', { timeout: 5_000 });
}

/** Holds the page's board reads on the wire until `release`, so a card stays as it was drawn while the store moves. */
async function holdReads(page: Page): Promise<{ held(): number; release(): Promise<void> }> {
  const held: Route[] = [];
  let holding = true;
  let count = 0;
  const reads = (url: URL) => url.pathname === '/api/tasks' || /^\/api\/tasks\/t[0-9]+$/.test(url.pathname);
  await page.route(reads, (route) => {
    if (!holding || route.request().method() !== 'GET') return route.continue();
    held.push(route);
    count += 1;
  });
  return {
    held: () => count, // every read held so far
    async release() {
      holding = false;
      for (const route of held.splice(0)) await route.continue();
      await page.unroute(reads);
    },
  };
}

/**
 * The page's next act reaches the daemon and the door, which applies it, and its answer is lost on the way back: the
 * request is made again from here to the daemon, as the browser sent it, and the browser's own is then failed.
 */
async function loseNextAnswer(page: Page, mawsd: Mawsd): Promise<void> {
  const acts = (url: URL) => url.pathname === '/api/tasks/act';
  await page.route(
    acts,
    async (route) => {
      const sent = route.request();
      // as the browser sent them, with the Host it gave (sheet.localhost resolves in the browser alone)
      const headers = Object.fromEntries(Object.entries(await sent.allHeaders()).filter(([name]) => !name.startsWith(':')));
      headers.host = new URL(sent.url()).host;
      await new Promise<void>((done, failed) => {
        const passed = httpRequest({ host: '127.0.0.1', port: mawsd.port, path: '/api/tasks/act', method: 'POST', headers }, (response) => {
          response.resume();
          response.once('end', done);
        });
        passed.once('error', failed);
        passed.end(sent.postDataBuffer() ?? undefined);
      });
      await route.abort('failed');
    },
    { times: 1 },
  );
}

/** The store of the pin's `done-current` before its step, changed by `change`, put in place as the door replaces it. */
function seedChanged(mawsd: Mawsd, change: (tasks: Record<string, Record<string, unknown>>) => void): void {
  const store = JSON.parse(storeOf('done-current', 'before')!) as { tasks: Record<string, Record<string, unknown>> };
  change(store.tasks);
  mkdirSync(join(mawsd.home, 'tasks'), { recursive: true });
  const path = join(mawsd.home, 'tasks', 'state.json');
  writeFileSync(`${path}.next`, JSON.stringify(store, null, 1));
  renameSync(`${path}.next`, path);
}

test.describe('the list and the card (B.a, K1, K18)', () => {
  test.use({ boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });

  test('the overview links to the board while it is on; at 480 px its list stands alone, a row opens the task at its own address, and the bar leads back; the tab’s title counts the open blocking tasks; and the board links to the overview (K18)', async ({ page, board }) => {
    await page.goto(`${board.url}/`);
    await board.pair(page);
    const tasks = page.getByRole(BAR).getByRole('link', { name: 'Tasks' });
    await expect(tasks).toBeVisible({ timeout: 10_000 });
    await tasks.click();
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(row(page, 't1')).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveTitle('(1) Tasks'); // the open blocking tasks, t1 alone

    await page.setViewportSize({ width: 480, height: 860 });
    await expect(row(page, 't2')).toBeVisible();
    await row(page, 't2').click();
    await expect(page).toHaveURL(/\/tasks\/t2$/);
    await expect(card(page, 't2')).toBeVisible();
    await expect(row(page, 't1')).toHaveCount(0);
    const back = page.getByRole(BAR).getByRole('link', { name: 'All tasks' });
    await expect(back).toBeVisible();
    await expect(page.getByRole(BAR)).toContainText('Rotate the signing key');
    await back.click();
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(row(page, 't1')).toBeVisible();

    await page.setViewportSize({ width: 1280, height: 860 });
    await page.getByRole(BAR).getByRole('link', { name: 'Sheet' }).click();
    await expect(page).toHaveURL(new RegExp(`^${board.url}/$`));
  });
});

test.describe('the board follows the store (B.b)', () => {
  test.use({ boardOptions: { store: 'assign-a-second', side: 'before', targets: { [ASKER]: RUNNING } } });

  test('a task added by a replace of the store is drawn within two seconds, with no reload', async ({ page, board }) => {
    await open(page, board);
    await expect(row(page, 't1')).toBeVisible();
    await page.evaluate(() => void ((globalThis as { __same?: boolean }).__same = true));
    board.board.replace('assign-a-second', 'after');
    await expect(row(page, 't2')).toBeVisible({ timeout: 2_000 });
    expect(await page.evaluate(() => (globalThis as { __same?: boolean }).__same)).toBe(true);
  });
});

test.describe('the acts', () => {
  test.use({ boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });

  test('Done with a typed note, for a running asker, hands the door exactly one line, and the card then draws it with what was sent (B.c)', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await seeFirst(page, board, 't1');
    board.board.stage('done-current');
    await expect(card(page, 't1').getByRole('checkbox')).toHaveCount(0);
    await field(page, 't1').fill('logged in with account B');
    await press(page, 't1', 'Done').click();
    await expect.poll(() => board.board.acts().length).toBe(2);
    const done = board.board.acts()[1]!;
    expect(lines(done)).toHaveLength(1);
    const line = lineOf(done);
    expect(line).toEqual({ v: 1, key: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/), act: 'done', task: 't1', revision: 2, text: 'logged in with account B', wake: null });
    expect(line.key).not.toBe(lineOf(board.board.acts()[0]!).key);
    await expect(card(page, 't1').locator('[data-task-closing="done"]')).toContainText('Done by you', { timeout: 10_000 });
    await expect(card(page, 't1').locator('[data-task-closing="done"] [data-task-sent]')).toHaveText('session 5eed0000 reads it at its next start');
    expect(storeTask(board, 't1').state).toBe('done');
  });

  test('a Done the door applied whose answer was lost: the card reads closed and still offers Send again, which hands the door the same line', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await seeFirst(page, board, 't1');
    board.board.stage('done-current');
    await loseNextAnswer(page, board);
    await field(page, 't1').fill('logged in with account B');
    await press(page, 't1', 'Done').click();
    await expect(card(page, 't1').locator('[data-task-not-sent]')).toBeVisible({ timeout: 10_000 });
    expect(storeTask(board, 't1').state).toBe('done'); // the door applied it
    await expect(card(page, 't1').locator('[data-task-closing="done"]')).toBeVisible({ timeout: 10_000 });
    await expect(card(page, 't1').locator('[data-task-not-sent]')).toContainText('The answer to what you sent was not received.');
    await expect(card(page, 't1').locator('textarea')).toHaveCount(0);
    for (const name of ['Decline', 'Comment', 'Done']) await expect(press(page, 't1', name)).toHaveCount(0);
    await expect(press(page, 't1', 'Reopen'), 'the unanswered Done comes first (B6’s W19)').toHaveCount(0);
    await expect(reasonField(page, 't1')).toHaveCount(0);
    board.board.stage('same-line-twice');
    await press(page, 't1', 'Send again').click();
    await expect.poll(() => board.board.acts().length).toBe(3);
    const [, first, second] = board.board.acts();
    expect(second!.stdin).toBe(first!.stdin);
    await expect(card(page, 't1').locator('[data-task-not-sent]')).toHaveCount(0, { timeout: 10_000 });
    await expect(card(page, 't1').locator('[data-task-closing="done"]')).toBeVisible();

    // the Done answered with the verdict it first gave its key: the card offers Reopen, whose line goes under a new key
    await expect(press(page, 't1', 'Reopen')).toBeVisible();
    board.board.stage('reopen-a-done');
    await reasonField(page, 't1').fill('the console still asks for a login');
    await press(page, 't1', 'Reopen').click();
    await expect.poll(() => board.board.acts().length).toBe(4);
    const reopen = lineOf(board.board.acts()[3]!);
    expect(reopen).toMatchObject({ act: 'reopen', task: 't1', revision: 2, text: 'the console still asks for a login' });
    expect(reopen.key).not.toBe(lineOf(first!).key);
    await expect(press(page, 't1', 'Done')).toBeVisible({ timeout: 10_000 });
  });

  test('a card older than its connection offers no act until its first read on the new one has landed (P21)', async ({ page, board }) => {
    test.setTimeout(90_000);
    board.board.targets({ [ASKER]: RUNNING });
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await seeFirst(page, board, 't1');
    await expect(card(page, 't1').locator('[data-task-sentence]')).toHaveText('session 5eed0000 is running and hears of a Done or a comment at once.');
    await field(page, 't1').fill('logged in with account B');

    const reads = await holdReads(page);
    board.board.targets({ [ASKER]: STOPPED }); // the asker stops while the tab is away
    board.board.stage('done-current');
    const before = board.board.acts().length;
    const acts: string[] = [];
    page.on('request', (request) => void (new URL(request.url()).pathname === '/api/tasks/act' && acts.push(request.method())));
    await board.stop(); // the old connection ends here, and reads nothing more
    const heldBefore = reads.held();
    await board.restart();
    await expect.poll(() => reads.held(), { timeout: 20_000 }).toBeGreaterThan(heldBefore); // the new connection paired, its first read held
    await expect(card(page, 't1').locator('[data-task-not-current]')).toBeVisible({ timeout: 10_000 });
    await expect(field(page, 't1')).toHaveValue('logged in with account B');
    for (const name of ['Decline', 'Comment', 'Done']) await expect(press(page, 't1', name)).toBeDisabled();
    await press(page, 't1', 'Done').click({ force: true });
    expect(acts).toEqual([]);

    await reads.release();
    await expect(card(page, 't1').getByRole('checkbox', { name: 'Wake session 5eed0000' })).toBeChecked({ timeout: 10_000 });
    await expect(press(page, 't1', 'Done')).toBeEnabled();
    await press(page, 't1', 'Done').click();
    await expect.poll(() => board.board.acts().length).toBe(before + 1);
    expect(lineOf(board.board.acts().at(-1)!)).toMatchObject({ act: 'done', wake: true });
  });
});

// The Task Board's B6 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, W17): what the page keeps
// of the list's view.
const control = (page: Page, name: 'class' | 'tag' | 'sort') => page.locator(`[data-task-toolbar] [data-task-view="${name}"]`);
const searchField = (page: Page) => page.locator('[data-task-toolbar]').getByRole('searchbox', { name: 'Search tasks' });

async function choose(page: Page, name: 'class' | 'tag' | 'sort', item: string): Promise<void> {
  await control(page, name).click();
  await page.getByRole('menuitemradio', { name: item, exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}

test.describe('the kept view (B6: W17)', () => {
  test.use({ boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });

  test('a reload keeps each tab’s sort and class, and lets go of the tag and the search', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await choose(page, 'class', 'Needed');
    await choose(page, 'tag', 'keys');
    await choose(page, 'sort', 'Newest');
    await searchField(page).fill('signing');
    await page.getByRole('tab', { name: 'Closed' }).click();
    await choose(page, 'class', 'Blocking');
    await choose(page, 'sort', 'Oldest');

    await page.reload();
    await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 20_000 });
    await expect(control(page, 'class')).toHaveText('Needed');
    await expect(control(page, 'sort')).toHaveText('Sort: Newest');
    await expect(control(page, 'tag'), 'a tag lasts for the tab’s life alone').toHaveText('Tag');
    await expect(searchField(page)).toHaveValue('');
    await expect(row(page, 't2')).toBeVisible();
    await expect(row(page, 't1')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Closed' }).click();
    await expect(control(page, 'class')).toHaveText('Blocking');
    await expect(control(page, 'sort')).toHaveText('Sort: Oldest');
  });
});

// The Task Board's B7 M5 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M5's Proves; Z.g, K29, K31, Y8,
// Y18): a task's files drawn on the card from the stand-in's store at the set's version 7, their bytes the generated media
// under its `tasks/files/` (test/support/task-board-files.ts), fetched with the credential and drawn from memory, a
// video by an address of its own as it plays (docs/doperpowers/specs/2026-12-25-page-files-design.md). The browser suite's Chromium plays the WebM (it has no H.264).
test.describe('files on a card (B7 M5)', () => {
  test.use({ boardSet: 7, boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });
  const CONSOLE = media('console.png');
  const RUN = longVideo();

  test('a picture is drawn where the body places it, inside the list and in a paragraph, at its size; the video it does not place stands under Attached, asks for nothing before its press, then plays in its place as it loads (K31)', async ({ page, board }) => {
    storeWithFiles(board.home, [CONSOLE, RUN], (tasks) => void Object.assign(tasks.t1!, { body: PLACING_BODY, files: [recordOf(CONSOLE), recordOf(RUN)] }));
    const asked: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/api/tasks/files/')) asked.push(path.slice('/api/tasks/files/'.length));
    });
    const parts: number[] = [];
    page.on('response', (response) => void (new URL(response.url()).pathname.startsWith('/media/') && parts.push(response.status())));
    const placed = card(page, 't1').locator('[data-task-markdown] [data-attached-as="placed"]');
    const attached = card(page, 't1').getByRole('group', { name: 'Attached' });
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const inList = card(page, 't1').locator('[data-task-markdown] li').first().locator('[data-attached-as="placed"] img');
    await expect(inList).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect(inList).toHaveAttribute('alt', 'the console');
    expect(await inList.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight, Math.round(image.getBoundingClientRect().width)])).toEqual([160, 90, 160]);
    await expect(placed).toHaveCount(2);
    await expect(placed.nth(1).locator('img')).toHaveAttribute('alt', 'again');
    await expect(attached.locator('[data-attached-file]')).toHaveCount(1);

    const tile = attached.getByRole('button', { name: 'Play long.webm' });
    await expect(tile).toBeVisible();
    expect(asked).toContain(CONSOLE.id); // the pictures were read: the board is drawn
    expect(asked.filter((path) => path.startsWith(RUN.id))).toEqual([]);
    await tile.click();
    const video = attached.locator('video');
    await expect(video).toHaveAttribute('src', /^\/media\//, { timeout: 15_000 });
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
    expect(asked.filter((path) => path.startsWith(RUN.id))).toEqual([`${RUN.id}/play`]); // never read whole
    expect(parts.length).toBeGreaterThan(1); // it went on past the first part's end
    expect(new Set(parts)).toEqual(new Set([206]));
  });
});

// The Task Board's B7, M6 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M6's Proves; Z.h, K35): a block
// of HTML in a task's body runs in a sealed frame the page mints a ticket for (`POST /api/frames`) and frames from
// `sealed-frame.localhost`.
test.describe('HTML on a card (B7 M6)', () => {
  const framesOf = (page: Page, id: string) => card(page, id).locator('[data-task-markdown] iframe');
  const heightOf = (frame: Locator) => frame.evaluate((element) => Math.round(element.getBoundingClientRect().height));
  // what a frame's own document says of itself: its content's height, and its text's color and font
  const inside = (frame: Locator, selector = 'body') =>
    frame.contentFrame().locator(selector).evaluate((element) => ({ height: Math.ceil(document.documentElement.getBoundingClientRect().height), color: getComputedStyle(element).color, font: getComputedStyle(element).fontFamily }));

  test('a block runs in a frame where it stands, its script’s writing in it, as tall as its content within two seconds; one that grows grows its frame to 1,200 px; its colors and font are the board’s', async ({ page, board }) => {
    seedChanged(board, (tasks) => {
      tasks.t1!.body = ['Before the block.', '', reportingBlock({}), '', '1. A step', '', `   ${GROWING_BLOCK.split('\n').join('\n   ')}`, '', 'After the blocks.'].join('\n');
    });
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const frames = framesOf(page, 't1');
    await expect(frames).toHaveCount(2, { timeout: 15_000 });
    const [first, growing] = [frames.nth(0), frames.nth(1)];
    await expect(first).toHaveAttribute('src', new RegExp(`^http://sealed-frame\\.localhost:${board.port}/[A-Za-z0-9_-]{43}$`));
    await expect(first).toHaveAttribute('sandbox', 'allow-scripts');
    expect(await first.evaluate((element) => element.hasAttribute('srcdoc'))).toBe(false);
    await expect(card(page, 't1').locator('[data-task-markdown] li').first().locator('iframe')).toHaveCount(1); // the growing block, inside its item
    // the script's writing is in the frame, and the board's document holds none of the block
    await expect(first.contentFrame().locator('#report')).toContainText('"done":true', { timeout: 15_000 });
    expect(await card(page, 't1').locator('#report, #block, #growing, script').count()).toBe(0);
    // as tall as its content within two seconds of its writing
    await expect.poll(async () => (await heightOf(first)) === (await inside(first)).height, { timeout: 2_000 }).toBe(true);
    // the growing one grows, to 1,200 px
    await expect.poll(() => heightOf(growing), { timeout: 10_000 }).toBeGreaterThan(200);
    await expect.poll(() => heightOf(growing), { timeout: 10_000 }).toBe(1200);
    // the board's colors and font: its text in --fg, `var(--accent)` the board's accent
    const tokens = await page.evaluate(() => {
      const probe = document.createElement('span');
      document.body.append(probe);
      probe.style.color = 'var(--fg)';
      const fg = getComputedStyle(probe).color;
      probe.style.color = 'var(--accent)';
      const accent = getComputedStyle(probe).color;
      probe.remove();
      return { fg, accent, font: getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim() };
    });
    expect((await inside(first)).color).toBe(tokens.fg);
    expect((await inside(first, '#accent')).color).toBe(tokens.accent);
    expect((await inside(first)).font.replaceAll(' ', '')).toBe(tokens.font.replaceAll(' ', ''));
  });
});

// The Task Board's B7, M7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M7's Proves; Z.k, K38): the
// person attaches on the page, over the stand-in. A picked file is staged at once (`POST /api/tasks/files`, the stand-in's
// `task stage -` copying it into its store) and carried by the next act. The pin's door steps with files name the picture
// its `stage` step stages (28 bytes of PNG, `pinStaged`), so a line the page builds from it is a line the stand-in replays.
test.describe('the person attaches (B7 M7)', () => {
  test.use({ boardSet: 7, boardOptions: { store: 'comment-by-the-human-with-a-file', side: 'before', targets: { [ASKER]: RUNNING } } });
  const SHOT = pinStaged('shot.png');
  /** The picture picked for t1's draft in the browser's chooser, its tile then reading attached. */
  async function pick(page: Page): Promise<void> {
    const chooser = page.waitForEvent('filechooser');
    await press(page, 't1', 'Attach').click();
    await (await chooser).setFiles([{ name: 'shot.png', mimeType: 'image/png', buffer: SHOT.data }]);
    await expect(card(page, 't1').locator('[data-attaching-file="shot.png"]')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
  }

  test('a picture picked is staged at once, its tile named; Comment with words hands the door one comment line naming it, and within two seconds the comment and its picture are in the card’s history', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await pick(page);
    expect(board.board.heard().filter((call) => call.argv.join(' ') === 'task stage -')).toHaveLength(1);
    expect(readFileSync(join(board.home, 'tasks', 'files', `${SHOT.id}.${SHOT.extension}`)).equals(SHOT.data), 'the stand-in’s stage received its bytes').toBe(true);
    board.board.stage('comment-by-the-human-with-a-file');
    await field(page, 't1').fill('this is what I see');
    await press(page, 't1', 'Comment').click();
    await expect.poll(() => board.board.acts().length).toBe(1);
    const call = board.board.acts()[0]!;
    expect(lines(call)).toHaveLength(1);
    expect(lineOf(call)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'comment', task: 't1', text: 'this is what I see', wake: null, files: [{ id: SHOT.id, name: 'shot.png' }] });
    const comment = card(page, 't1').locator('[data-task-event="person"]').last();
    await expect(comment.locator(`[data-attached-file="${SHOT.id}"]`)).toBeVisible({ timeout: 2_000 });
    await expect(comment).toContainText('this is what I see');
    await expect(card(page, 't1').locator('[data-attaching-file]'), 'the draft’s files gone with its note').toHaveCount(0);
  });

  test('with a file staged and no words Comment can be pressed: the door is handed a comment whose text is empty and whose files name it, and the history shows the picture with no text (Y13); with no file and no words it cannot', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await expect(press(page, 't1', 'Comment')).toBeDisabled();
    await pick(page);
    await expect(press(page, 't1', 'Comment')).toBeEnabled();
    board.board.stage('comment-by-the-human-wordless');
    await press(page, 't1', 'Comment').click();
    await expect.poll(() => board.board.acts().length).toBe(1);
    expect(lineOf(board.board.acts()[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'comment', task: 't1', text: '', wake: null, files: [{ id: SHOT.id, name: 'shot.png' }] });
    const comment = card(page, 't1').locator('[data-task-event="person"]').last();
    await expect(comment.locator(`[data-attached-file="${SHOT.id}"]`)).toBeVisible({ timeout: 10_000 });
    await expect(comment.locator('p.whitespace-pre-wrap'), 'a wordless comment is its files alone').toHaveCount(0);
    await expect(comment).not.toContainText('(1 file)');
  });
});

// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M3's and M6's Proves; E.i, E.v): Defer
// and Dismiss on the page, over the stand-in staged with the pin's own steps.
const PIN_DAY = '2099-12-10'; // the pin's deferral's day: a Thursday, of a year not this one
const tab = (page: Page, name: 'Open' | 'Later' | 'Closed') => page.getByRole('tab', { name: new RegExp(`^${name}`) });
const deferred = (page: Page, id: string) => card(page, id).locator('[data-task-deferred]');
const actsRow = async (page: Page, id: string) => (await card(page, id).locator('[data-task-acts] button').allTextContents()).slice(-5);
const closing = (page: Page, id: string) => card(page, id).locator('[data-task-closing]');
const who = (page: Page, id: string) => row(page, id).locator('[data-task-who]');

test.describe('Defer (B8, M3)', () => {
  test.use({ boardSet: 8, boardOptions: { store: 'defer-to-a-day', side: 'before', targets: { [ASKER]: RUNNING } } });

  test('“Pick a date…” with the pin’s day typed sends nothing until Defer is pressed, then one line; within two seconds the task is under Later, its card says until when, its history the deferral; the list stays on Open (K45, K48, K49, K52; L23)', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await row(page, 't2').click();
    await expect(press(page, 't2', 'Defer')).toBeEnabled({ timeout: 10_000 });
    await expect(card(page, 't2').getByRole('checkbox'), 'a running asker: no box, so the line carries null').toHaveCount(0);
    board.board.stage('defer-to-a-day');
    await field(page, 't2').fill('after the release');
    await press(page, 't2', 'Defer').click();
    const menu = page.locator('[data-task-defer-menu="t2"]');
    await menu.locator('[data-task-defer="pick"]').click();
    await page.getByLabel('The day it comes back', { exact: true }).fill(PIN_DAY);
    expect(board.board.acts(), 'nothing sent before Defer').toEqual([]);
    await menu.locator('[data-task-defer-pick]').getByRole('button', { name: 'Defer', exact: true }).click();
    const by = Date.now() + 2_000;
    await expect.poll(() => board.board.acts().length).toBe(1);
    const call = board.board.acts()[0]!;
    expect(lines(call)).toHaveLength(1);
    expect(lineOf(call)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'defer', task: 't2', revision: 1, text: 'after the release', until: PIN_DAY, wake: null });
    expect(Object.keys(lineOf(call)), 'the door’s order').toEqual(['v', 'key', 'act', 'task', 'revision', 'text', 'until', 'wake']);
    await expect(tab(page, 'Later')).toHaveText('Later1', { timeout: Math.max(1, by - Date.now()) });
    await expect(tab(page, 'Open')).toHaveText('Open1');
    await expect(deferred(page, 't2')).toContainText('Deferred until Thu, Dec 10', { timeout: 10_000 });
    await expect(deferred(page, 't2')).toContainText('after the release');
    const event = card(page, 't2').locator('[data-task-event="deferred"]');
    await expect(event).toContainText('You');
    await expect(event).toContainText('deferred it until Dec 10');
    await expect(event).toContainText('after the release');
    await expect(field(page, 't2'), 'an applied deferral clears the note').toHaveValue('');
    await expect(tab(page, 'Open'), 'the list stays on Open').toHaveAttribute('aria-selected', 'true');
    await expect(row(page, 't2'), 'gone from Open').toHaveCount(0);
  });
});

test.describe('Dismiss (B8, M6)', () => {
  test.use({ boardSet: 9, boardOptions: { store: 'dismiss', side: 'before', targets: { [ASKER]: RUNNING } } });

  test('Dismiss stands directly before Done, pressable with the field empty; pressed with a note it hands the door exactly one line, and within two seconds the task is closed, reading "Dismissed" with its note and "Nobody was told.", the list still on Open (K53, K55, E.v)', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const dismiss = press(page, 't1', 'Dismiss');
    await expect(dismiss).toBeEnabled({ timeout: 10_000 });
    expect(await actsRow(page, 't1')).toEqual(['Decline', 'Defer', 'Comment', 'Dismiss', 'Done']);
    await expect(dismiss).toHaveAttribute('title', 'Close it as done. Nobody is told.');
    board.board.stage('dismiss');
    await field(page, 't1').fill('already merged');
    await dismiss.click();
    const by = Date.now() + 2_000;
    await expect.poll(() => board.board.acts().length).toBe(1);
    const call = board.board.acts()[0]!;
    expect(lines(call)).toHaveLength(1);
    expect(lineOf(call)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'dismiss', task: 't1', revision: 1, text: 'already merged' });
    expect(Object.keys(lineOf(call)), 'the door’s order, no wake and no files').toEqual(['v', 'key', 'act', 'task', 'revision', 'text']);
    await expect(closing(page, 't1')).toHaveAttribute('data-task-closer', 'dismissed', { timeout: Math.max(1, by - Date.now()) });
    await expect(row(page, 't1'), 'gone from Open').toHaveCount(0);
    await expect(closing(page, 't1')).toContainText('Dismissed');
    await expect(closing(page, 't1')).toContainText('already merged');
    await expect(closing(page, 't1').locator('[data-task-nobody-told]')).toHaveText('Nobody was told.');
    await expect(closing(page, 't1').locator('[data-task-sent]')).toHaveCount(0);
    await expect(tab(page, 'Open'), 'the list stays on the tab it was on').toHaveAttribute('aria-selected', 'true');
    await tab(page, 'Closed').click();
    await expect(who(page, 't1')).toHaveText(/^Dismissed · /, { timeout: 10_000 });
    await expect(who(page, 't1')).toHaveAttribute('data-task-closer', 'dismissed');
  });
});

// The Task Board's B9, M3 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, M3's Proves; Q.k, Q.l, K60 to
// K66): a link's copy on the page, over the stand-in at the set's version 11, which reads the task's `links` and serves a
// linked copy's bytes (`task file`) to the page's own route (`GET /api/tasks/links/<id>`). The page opens no file of the
// Mac, so a link with a copy opens the copy; a copy opens by its kind; and nothing an agent linked runs.
const COPIED = /Copied Dec [67], /; // when the copies were made, as the board writes it in the browser's zone
test.describe('linked copies on a card (B9 M3)', () => {
  test.use({ boardSet: 11, boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });
  const REPORT = linkedCopy('docs/report.md', LINKED_REPORT);
  const LOG = linkedCopy('logs/run.log', LINKED_LOG);
  const PAPER = linkedCopy('paper.pdf', LINKED_PDF);
  const OLD = linkedCopy('notes/old.md', 'a copy the store no longer holds\n'); // a record whose bytes are not held
  const TODAY = linkedCopy('shots/today.png', media('console.png').data, 'image/png');
  const HTML = linkedCopy('hostile/page.html', HOSTILE.html);
  const SVG = linkedCopy('hostile/drawing.svg', HOSTILE.svg);
  const NOTES = linkedCopy('hostile/notes.md', HOSTILE.markdown);
  const LONG = linkedCopy('logs/long.log', 'a'.repeat(1024 * 1024 + 1)); // one byte past the most the reader draws
  const seed = (mawsd: Mawsd) => {
    holdLinked(mawsd.home, [REPORT, LOG, PAPER, TODAY, HTML, SVG, NOTES, LONG]);
    storeWithFiles(mawsd.home, [], (tasks) => {
      Object.assign(tasks.t1!, {
        body: 'Read [the report](docs/report.md#L3), [the log](logs/run.log), [the paper](paper.pdf) and [the old notes](notes/old.md).\n\n![the console today](shots/today.png)',
        links: [REPORT, LOG, PAPER, OLD, TODAY].map((copy) => linkRecordOf(copy)),
      });
      Object.assign(tasks.t2!, {
        body: 'Markup: [the page](hostile/page.html), [the drawing](hostile/drawing.svg), [the notes](hostile/notes.md), and [the long log](logs/long.log).',
        links: [HTML, SVG, NOTES, LONG].map((copy) => linkRecordOf(copy)),
      });
    });
  };
  /** The page's requests for a linked copy's bytes, by id, in the order made. */
  function linkedReads(page: Page): string[] {
    const seen: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/api/tasks/links/')) seen.push(path.slice('/api/tasks/links/'.length));
    });
    return seen;
  }
  const body = (page: Page, id: string) => card(page, id).locator('[data-task-markdown]');
  const copyLink = (page: Page, id: string, name: string) => body(page, id).getByRole('button', { name, exact: true });

  test('a body’s link with a text copy asks for nothing before its press; pressed, one read, the reader with its name, size and when it was copied, the report drawn as Markdown; Escape closes it, the keyboard back on the link; a log’s copy opens as its text; a copy of another kind is saved under its link’s last name, with no navigation and no reader', async ({ page, board }) => {
    seed(board);
    const seen = linkedReads(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const link = copyLink(page, 't1', 'the report');
    await expect(link).toHaveAttribute('title', /^Opens a copy made Dec [67], /, { timeout: 15_000 });
    expect(await link.getAttribute('href')).toBeNull();
    await expect(body(page, 't1').locator('[data-attached-as="placed"] img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 }); // the body's picture read: the card is drawn
    expect(seen).toEqual([]);
    await link.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('[data-copy-markdown] h1')).toHaveText('The report', { timeout: 15_000 });
    await expect(dialog.getByRole('heading', { name: 'report.md', exact: true })).toBeVisible();
    await expect(dialog).toContainText(`${REPORT.bytes} bytes`);
    await expect(dialog).toContainText(COPIED);
    await expect(dialog.locator('[data-streamdown="strong"]')).toHaveText('held');
    expect(seen).toEqual([REPORT.id]);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(link).toBeFocused();

    await copyLink(page, 't1', 'the log').click({ timeout: 15_000 });
    await expect(dialog.locator('pre[data-copy-text]')).toHaveText(LINKED_LOG, { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    const before = page.url();
    const download = page.waitForEvent('download');
    await copyLink(page, 't1', 'the paper').click();
    expect((await download).suggestedFilename()).toBe('paper.pdf');
    expect(page.url()).toBe(before);
    expect(page.context().pages()).toHaveLength(1);
    await expect(dialog).toHaveCount(0);
  });

  test('nothing an agent linked runs: an HTML and an SVG copy open as their text, a Markdown copy draws its markup as text, its diagram as its code, its images as their words and its other links as text; no frame, no script, no request for anything a copy names; its web link opens a tab by a click or a middle click (Q.l)', async ({ page, board }) => {
    seed(board);
    const seen = linkedReads(page);
    const hostile: string[] = [];
    await page.context().route('https://hostile.example/**', (route) => (hostile.push(route.request().url()), route.abort()));
    await page.context().route('https://site.example/**', (route) => route.fulfill({ status: 200, contentType: 'text/plain', body: 'the site' }));
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t2');
    const dialog = page.getByRole('dialog');
    for (const [name, copy] of [['the page', HOSTILE.html], ['the drawing', HOSTILE.svg]] as const) {
      await copyLink(page, 't2', name).click({ timeout: 15_000 });
      await expect(dialog.locator('pre[data-copy-text]')).toHaveText(copy, { timeout: 15_000 });
      expect(await dialog.locator('script, iframe, img, svg:not([aria-hidden]), image, [onload], [onclick]').count()).toBe(0);
      await page.keyboard.press('Escape');
    }
    await copyLink(page, 't2', 'the notes').click();
    const notes = dialog.locator('[data-copy-markdown]');
    await expect(notes.locator('h1')).toHaveText('Notes with markup', { timeout: 15_000 });
    // the block is its text; the address inside it is a bare web link of the text's, drawn with its host and fetched by nothing
    await expect(notes).toContainText('<div onclick="document.title=\'ran\'"><img src="');
    await expect(notes).toContainText('block</div>');
    expect(await notes.locator('img, iframe, script, [onclick]').count()).toBe(0);
    expect(await notes.locator('[data-copy-image]').allTextContents()).toEqual(['the chart', 'a dot']);
    expect(await notes.locator('[data-link-refused]').evaluateAll((links) => links.map((link) => [link.textContent, link.getAttribute('title')]))).toEqual([
      ['the plan', 'Links inside a file don’t open here.'],
      ['write', 'Links inside a file don’t open here.'],
    ]);
    // the diagram is its code: nothing of it drawn, loaded or linked
    const fence = notes.locator('[data-streamdown="code-block"][data-language="mermaid"]');
    await expect(fence).toHaveCount(1);
    await expect(fence).toContainText('click A "https://hostile.example/away"');
    expect(await notes.locator('.transcript-mermaid, [data-streamdown="mermaid-block"], foreignObject, a[href]').count()).toBe(0);
    // the web link holds no destination of its own: a click and a middle click each open it through the host
    const site = notes.getByRole('link', { name: 'the site' });
    expect(await site.getAttribute('href')).toBeNull();
    const tab = page.waitForEvent('popup');
    await site.click();
    expect((await tab).url()).toBe('https://site.example/page');
    const middle = page.waitForEvent('popup');
    await site.click({ button: 'middle' });
    expect((await middle).url()).toBe('https://site.example/page');
    expect(await notes.locator('[data-link-host]').allTextContents()).toEqual(['(hostile.example)', '(site.example)']);
    expect(await page.title()).not.toBe('ran');
    expect(await page.locator('iframe').count()).toBe(0);
    expect(hostile).toEqual([]);
    expect(seen).toEqual([HTML.id, SVG.id, NOTES.id]);
  });

  test('a copy the store no longer holds says so (K65), and text one byte past the most shown says it is too long, above Download (K62)', async ({ page, board }) => {
    seed(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await copyLink(page, 't1', 'the old notes').click({ timeout: 15_000 });
    await expect(page.getByRole('dialog')).toContainText('This copy is no longer held.', { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await row(page, 't2').click();
    await copyLink(page, 't2', 'the long log').click({ timeout: 15_000 });
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('This copy is too long to show here.', { timeout: 15_000 });
    await expect(dialog.locator('[data-copy-text]')).toHaveCount(0);
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download', exact: true }).click();
    expect((await download).suggestedFilename()).toBe('long.log');
  });
});

// The Task Board's B10, M2 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54, K68 to K72; C.g, A18): the
// line under an act says what became of its notice, as the reader's `delivery` gives it, over the pin's `show-delivery`
// store, the stand-in printing each delivery as the pin's reader did (test/support/task-board-delivery.ts). A delivery
// moves no `seq` and writes no store: the page's own reads find it.
test.describe('what became of a notice (B10, M2)', () => {
  test.use({ boardSet: 11, boardOptions: { store: DELIVERY_STEP, side: 'before', targets: { [ASKER]: RUNNING } } });

  test('a notice owed reads waiting; once the receipt says delivered, the line says so with its time within the page’s reading interval, with no press and no request but the page’s own reads (C.g, A18)', async ({ page, board, playReceipts }) => {
    const pin = pinDeliveries();
    playReceipts(pin);
    await open(page, board, '/tasks/t1');
    const owed = card(page, 't1').locator('[data-task-event="person"] [data-task-sent]').nth(6); // t1.7: an event not settled
    await expect(owed).toHaveText(waitingLine(PIN_WHO), { timeout: 20_000 });
    const acts = board.board.acts().length;
    const store = board.board.store();
    const sent: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (request.method() !== 'GET' && pathname.startsWith('/api/')) sent.push(`${request.method()} ${pathname}`);
    });
    const at = new Date(Date.now() - 30_000).toISOString().replace(/\.\d{3}Z$/, '.000Z');
    playReceipts({ ...pin, 't1.7': { state: 'delivered', at, answer: 'sent' } });
    // a liveness bound, not a measurement: the page's reading interval (4 s) and a read's own time
    await expect(owed, 'redrawn at a read of the page’s, with no press').toHaveText(deliveredTo(PIN_WHO, at), { timeout: 10_000 });
    expect(sent, 'no request but the page’s own reads').toEqual([]);
    expect(board.board.acts().length, 'nothing sent to the door').toBe(acts);
    expect(board.board.store(), 'the store as it was: a delivery writes none').toBe(store);
  });
});
