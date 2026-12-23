// The Task Board drawn on the page (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md M4's Proves; B.a to
// B.i, K1 to K18, P13, P21), in a browser against a real daemon of the rig over the board's stand-in (e2e/board.ts).
// The stand-in replays the pin's own door steps and decides nothing, so a press's line is judged by what the stand-in
// was handed and by the store it left. A card touched while its task reads Updated sends a `seen` (P13): where a test
// presses an Updated task's card it sends that `seen` first, with nothing staged, before it stages the step it judges.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import type { Locator, Page, Route } from '@playwright/test';
import { stageChangedStep, storeOf } from '../../../test/support/task-board-records';
import { HOSTILE, holdLinked, LINKED_LOG, LINKED_PDF, LINKED_REPORT, linkedCopy, linkedMedia, linkRecordOf, media, PLACING_BODY, pinStaged, recordOf, storeWithFiles } from '../../../test/support/task-board-files';
import { GROWING_BLOCK, linkPoint, PICTURES_BODY, REPORT, reportingBlock, smallBlock, TAGS_SENTENCE, TO_HUMAN } from '../../../test/support/task-board-html';
import { httpServer, httpsServer } from './sealed-frame';
import { drawnToolbar, toolbarRowsProblems } from '../../../test/support/task-toolbar';
import { deliveredTo, DELIVERY_STEP, MASTER_LINES, PIN_WHO, pictureLines, pictureStore, pinDeliveries, pinLines, waitingLine } from '../../../test/support/task-board-delivery';
import { BAR } from './fixtures';
import { ASKER, boardRead, expect, test } from './board';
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

/** A store of the pin's `done-current` before its step (or of the step named), changed by `change`, put in place as the door replaces it. */
function seedChanged(mawsd: Mawsd, change: (tasks: Record<string, Record<string, unknown>>) => void, step = 'done-current'): void {
  const store = JSON.parse(storeOf(step, 'before')!) as { tasks: Record<string, Record<string, unknown>> };
  change(store.tasks);
  mkdirSync(join(mawsd.home, 'tasks'), { recursive: true });
  const path = join(mawsd.home, 'tasks', 'state.json');
  writeFileSync(`${path}.next`, JSON.stringify(store, null, 1));
  renameSync(`${path}.next`, path);
}

test.describe('the list and the card (B.a, K1, K18)', () => {
  test.use({ boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });

  test('each heading’s rows are the snapshot’s in the board’s order, each with what the command prints for it', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await expect(page.locator('[data-task-group="blocking"] [data-task-row]')).toHaveCount(1);
    await expect(page.locator('[data-task-group="needed"] [data-task-row]')).toHaveCount(1);
    await expect(row(page, 't1')).toContainText('Log in to the cloud console');
    await expect(row(page, 't1')).toContainText('Updated');
    await expect(row(page, 't1').locator('[data-task-who]')).toHaveText('quayside · session 5eed0000 · running');
    await expect(row(page, 't2').locator('[data-task-who]')).toHaveText('quayside · session 5eed0000 · running');
    await expect(row(page, 't2').locator('[data-task-due]')).toHaveText(/^due Jan 5/);
    await expect(row(page, 't2')).not.toContainText('Updated');
    await expect(page).toHaveTitle('(1) Tasks'); // K18: the open blocking tasks
    await expect(page.getByRole(BAR)).toContainText('Tasks');
    await expect(page.getByRole(BAR)).toContainText('This Mac');
    await expect(page.getByRole(BAR).getByRole('link', { name: 'Sheet' })).toBeVisible();

    // a sminos that prints no project's name: the row draws no project, never the id
    board.board.targets({ [ASKER]: { state: 'running' } });
    await expect(row(page, 't1').locator('[data-task-who]')).toHaveText('session 5eed0000 · running', { timeout: 6_000 });

    // at 1280 px the list stands beside the chosen task's card, the address naming it
    await row(page, 't2').click();
    await expect(page).toHaveURL(/\/tasks\/t2$/);
    await expect(card(page, 't2')).toBeVisible();
    await expect(row(page, 't1')).toBeVisible();
  });

  test('at 480 px the list stands alone, a row opens the task at its own address, and the bar leads back', async ({ page, board }) => {
    await page.setViewportSize({ width: 480, height: 860 });
    await open(page, board);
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
  });

  test('the sheet’s overview links to the board while it is on, and the board back to the overview (K18)', async ({ page, board }) => {
    await page.goto(`${board.url}/`);
    await board.pair(page);
    const tasks = page.getByRole(BAR).getByRole('link', { name: 'Tasks' });
    await expect(tasks).toBeVisible({ timeout: 10_000 });
    await tasks.click();
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(row(page, 't1')).toBeVisible({ timeout: 10_000 });
    await page.getByRole(BAR).getByRole('link', { name: 'Sheet' }).click();
    await expect(page).toHaveURL(new RegExp(`^${board.url}/$`));
  });
});

test.describe('the board follows the store (B.b, B.g)', () => {
  test.use({ boardOptions: { store: 'assign-a-second', side: 'before', targets: { [ASKER]: RUNNING } } });

  test('a task added by a replace of the store is drawn within two seconds, with no reload', async ({ page, board }) => {
    await open(page, board);
    await expect(row(page, 't1')).toBeVisible();
    await page.evaluate(() => void ((globalThis as { __same?: boolean }).__same = true));
    board.board.replace('assign-a-second', 'after');
    await expect(row(page, 't2')).toBeVisible({ timeout: 2_000 });
    expect(await page.evaluate(() => (globalThis as { __same?: boolean }).__same)).toBe(true);
  });

  test('the row and the open card read stopped within five seconds of the asker stopping, the store not written', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await expect(card(page, 't1').locator('[data-task-sentence]')).toHaveText('session 5eed0000 is running and hears of a Done or a comment at once.');
    const bytes = board.board.store();
    board.board.targets({ [ASKER]: STOPPED });
    const by = Date.now() + 5_000; // one deadline for the row and the card
    const left = () => Math.max(1, by - Date.now());
    await expect(row(page, 't1').locator('[data-task-who]')).toHaveText('quayside · session 5eed0000 · stopped', { timeout: left() });
    await expect(card(page, 't1').getByRole('checkbox', { name: 'Wake session 5eed0000' })).toBeChecked({ timeout: left() });
    await expect(card(page, 't1').locator('[data-task-sentence]')).toHaveText('session 5eed0000 is stopped. It is started in the background to read what you did.');
    expect(board.board.store()).toBe(bytes);
    expect(board.board.acts()).toEqual([]);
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

  test('Decline waits for text and Comment is inactive until there is some; a comment leaves the task open, drawn in its history', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await seeFirst(page, board, 't1');
    await expect(press(page, 't1', 'Decline')).toBeDisabled();
    await expect(press(page, 't1', 'Comment')).toBeDisabled();
    await expect(press(page, 't1', 'Done')).toBeEnabled();
    board.board.stage('comment-by-the-human');
    await field(page, 't1').fill('which account?');
    await expect(press(page, 't1', 'Decline')).toBeEnabled();
    await press(page, 't1', 'Comment').click();
    await expect(card(page, 't1').locator('[data-task-event="person"]')).toContainText('which account?', { timeout: 10_000 });
    await expect(card(page, 't1').locator('[data-task-event="person"]')).toContainText('commented');
    await expect(field(page, 't1')).toHaveValue('');
    await expect(press(page, 't1', 'Done')).toBeVisible();
    expect(storeTask(board, 't1').state).toBe('open');
  });

  test('on the pin’s `done-stale` step the card draws the refusal above the task’s new text, the note still in the field (B.f)', async ({ page, board }) => {
    board.board.replace('revise', 'before'); // t1 at its first revision, read by the card
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await expect(card(page, 't1')).toContainText('Log in to the console');
    await expect(press(page, 't1', 'Done')).toBeEnabled();
    const reads = await holdReads(page);
    board.board.replace('done-stale', 'before'); // revised meanwhile: the card still shows the first revision
    board.board.stage('done-stale');
    await field(page, 't1').fill('logged in with account B');
    await press(page, 't1', 'Done').click();
    await expect(card(page, 't1').locator('[data-task-stale]')).toHaveText('The task changed before your Done arrived, so nothing was applied. Your note is kept. Read it again, then choose Done.', { timeout: 10_000 });
    expect(lineOf(board.board.acts().at(-1)!)).toMatchObject({ act: 'done', revision: 1 });
    await reads.release();
    await expect(card(page, 't1')).toContainText('Log in to the cloud console', { timeout: 10_000 });
    await expect(card(page, 't1').locator('[data-task-stale]')).toBeVisible();
    await expect(field(page, 't1')).toHaveValue('logged in with account B');
    expect(storeTask(board, 't1').state).toBe('open');
  });

  test('an act the door failed is offered again, and the second call is handed the first’s line byte for byte (B.i)', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t2');
    board.board.stage('decline');
    board.board.fail(1);
    await field(page, 't2').fill('the key is not mine to rotate');
    await press(page, 't2', 'Decline').click();
    await expect(card(page, 't2').locator('[data-task-not-sent]')).toContainText('The answer to what you sent was not received.', { timeout: 10_000 });
    await press(page, 't2', 'Send again').click();
    await expect.poll(() => board.board.acts().length).toBe(2);
    const [first, second] = board.board.acts();
    expect(second!.stdin).toBe(first!.stdin);
    expect(lineOf(second!)).toMatchObject({ act: 'decline', task: 't2', revision: 1, text: 'the key is not mine to rotate', wake: null });
    await expect(card(page, 't2').locator('[data-task-closing="declined"]')).toBeVisible({ timeout: 10_000 });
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

  test('a task closed elsewhere while its card is open is drawn from the store, and an act on it leaves a note at the list’s head (K15)', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await seeFirst(page, board, 't1');
    const reads = await holdReads(page);
    board.board.replace('act-on-a-closed-task', 'before'); // t1 done on another surface
    board.board.stage('act-on-a-closed-task');
    await field(page, 't1').fill('logged in with account B');
    await press(page, 't1', 'Done').click();
    await expect(page.locator('[data-task-second="t1"]')).toHaveText('t1 was already completed', { timeout: 10_000 });
    await reads.release();
    await expect(card(page, 't1').locator('[data-task-closing="done"]')).toBeVisible({ timeout: 10_000 });
    await expect(row(page, 't1')).toHaveCount(0);
    await page.locator('[data-task-second="t1"]').getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('[data-task-second]')).toHaveCount(0);
  });

  test('the Closed tab lists the closed tasks, and their cards offer Reopen and no other act (K6, K14; B6’s K26)', async ({ page, board }) => {
    board.board.replace('done-current', 'after'); // t1 done
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await page.getByRole('tab', { name: 'Closed' }).click();
    await expect(row(page, 't1')).toBeVisible({ timeout: 10_000 });
    await expect(row(page, 't1').locator('[data-task-who]')).toHaveText('Done by you · quayside · session 5eed0000');
    await expect(page.getByText('A closed task is kept for 30 days.')).toBeVisible();
    await row(page, 't1').click();
    await expect(press(page, 't1', 'Reopen')).toBeVisible({ timeout: 10_000 }); // the stand-in plays a door of the set's version 6
    await expect(card(page, 't1').locator('[data-task-closing="done"] + p')).toHaveText('It is kept for 30 days.');
    for (const name of ['Decline', 'Comment', 'Done']) await expect(press(page, 't1', name)).toHaveCount(0);
    await expect(card(page, 't1').locator('textarea')).toHaveCount(0);
  });

  test('a tag chosen on a card sets the toolbar’s Tag filter, and Show all clears it (K17, B6’s K21)', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t2');
    await card(page, 't2').getByRole('button', { name: 'keys' }).click();
    await expect(page.locator('[data-task-row]')).toHaveCount(1);
    await expect(page.locator('[data-task-toolbar]').getByRole('button', { name: 'Tag: keys' })).toHaveText('keys');
    await page.locator('[data-task-hidden]').getByRole('button', { name: 'Show all' }).click();
    await expect(page.locator('[data-task-row]')).toHaveCount(2);
  });
});

test.describe('the wake (B.h; P12)', () => {
  test.use({ boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: STOPPED } } });

  test('for a stopped asker the box is drawn, ticked on a blocking task and clear on a needed one, and each act carries it as it stands', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await seeFirst(page, board, 't1');
    const box = card(page, 't1').getByRole('checkbox', { name: 'Wake session 5eed0000' });
    await expect(box).toBeChecked();

    // a comment with the box as it stands: ticked
    board.board.stage('comment-by-the-human');
    await field(page, 't1').fill('which account?');
    await press(page, 't1', 'Comment').click();
    await expect.poll(() => board.board.acts().length).toBe(2);
    expect(lineOf(board.board.acts()[1]!)).toMatchObject({ act: 'comment', wake: true });
    await expect(field(page, 't1')).toHaveValue('', { timeout: 10_000 });

    // a Done with the box cleared on the blocking task: false
    board.board.stage('done-current');
    await box.click();
    await expect(box).not.toBeChecked();
    await expect(card(page, 't1').locator('[data-task-sentence]')).toHaveText('session 5eed0000 is stopped. It reads what you did when it next resumes.');
    await field(page, 't1').fill('logged in with account B');
    await press(page, 't1', 'Done').click();
    await expect.poll(() => board.board.acts().length).toBe(3);
    expect(lineOf(board.board.acts()[2]!)).toMatchObject({ act: 'done', wake: false });

    // a decline on the needed task, its box clear by default and ticked by the person: true
    await row(page, 't2').click();
    const needed = card(page, 't2').getByRole('checkbox', { name: 'Wake session 5eed0000' });
    await expect(needed).not.toBeChecked();
    await needed.click();
    board.board.stage('decline');
    await field(page, 't2').fill('the key is not mine to rotate');
    await press(page, 't2', 'Decline').click();
    await expect.poll(() => board.board.acts().length).toBe(4);
    expect(lineOf(board.board.acts()[3]!)).toMatchObject({ act: 'decline', task: 't2', wake: true });
  });

  for (const [what, target, sentence] of [
    ['a running asker', RUNNING, 'session 5eed0000 is running and hears of a Done or a comment at once.'],
    ['a held wake', { ...STOPPED, wake: 'held', why: 'its permission mode asks for approval' }, 'session 5eed0000 is stopped, and this Mac holds its wake: its permission mode asks for approval. It reads what you did when it is next resumed.'],
    ['an ended asker', { state: 'ended', project_name: 'quayside' }, 'The conversation that asked has ended, so nobody is told. The task is still yours to close; one line goes to quayside’s log.'],
  ] as const) {
    test(`for ${what} there is no box, the card says so, and the line carries null`, async ({ page, board }) => {
      board.board.targets({ [ASKER]: target });
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t2');
      await expect(card(page, 't2').locator('[data-task-sentence]')).toHaveText(sentence);
      await expect(card(page, 't2').getByRole('checkbox')).toHaveCount(0);
      const sent = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/tasks/act');
      await press(page, 't2', 'Done').click();
      expect(JSON.parse((await sent).postData()!.trim())).toMatchObject({ act: 'done', task: 't2', wake: null });
    });
  }

  test('a MAWS-run asker that is not running: the sentence and no box, and a Done stored with no wake; with the read saying MAWS wakes, the box, ticked', async ({ page, board }) => {
    board.board.targets({ [ASKER]: { state: 'gone', runner: 'maws', project_name: 'quayside' } });
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await seeFirst(page, board, 't1');

    // the board's read saying MAWS wakes such a session (B3's, nothing of this page's): the same card draws the box. The
    // read is the stand-in's own list as the service would pass it on, with the word added
    const wakes = (url: URL) => url.pathname === '/api/tasks';
    await page.route(wakes, (route) => route.fulfill({ json: { ok: true, board: board.board.read('list'), wakesMaws: true } }));
    await page.reload();
    const box = card(page, 't1').getByRole('checkbox', { name: 'Wake session 5eed0000' });
    await row(page, 't1').click();
    await expect(box).toBeChecked({ timeout: 10_000 });
    const asked = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/tasks/act');
    await press(page, 't1', 'Done').click();
    expect(JSON.parse((await asked).postData()!.trim())).toMatchObject({ act: 'done', wake: true });
    await page.unroute(wakes);

    // as the page's own read says: no box, and the line carries false
    await page.reload();
    await row(page, 't1').click();
    await expect(card(page, 't1').locator('[data-task-sentence]')).toHaveText('MAWS runs session 5eed0000, and it is not running. It reads what you did when it is next opened.', { timeout: 10_000 });
    await expect(card(page, 't1').getByRole('checkbox')).toHaveCount(0);
    board.board.stage('done-current');
    await field(page, 't1').fill('logged in with account B');
    const before = board.board.acts().length;
    await press(page, 't1', 'Done').click();
    await expect.poll(() => board.board.acts().length).toBe(before + 1);
    expect(lineOf(board.board.acts().at(-1)!)).toMatchObject({ act: 'done', wake: false });
    await expect.poll(() => storeTask(board, 't1').state).toBe('done');
    const waiting = board.board.read('waiting') as { waiting: { task: string; kind: string; wake: boolean }[] };
    expect(waiting.waiting.filter((entry) => entry.task === 't1')).toEqual([expect.objectContaining({ kind: 'done', wake: false })]);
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

test.describe('seen, by navigation and by interaction, against the store (P13)', () => {
  test.use({ boardOptions: { store: 'reopen', side: 'after', targets: { [ASKER]: RUNNING } } });

  test('an address draws the card Updated and writes nothing; a press inside it sends one seen naming the snapshot’s seq', async ({ page, board }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await expect(card(page, 't1').locator('.transcript-badge')).toHaveText('Updated');
    await expect(card(page, 't1').locator('[data-task-new]')).toHaveText('new');
    const bytes = board.board.store();
    await page.waitForTimeout(10_000);
    expect(board.board.acts()).toEqual([]);
    expect(board.board.store()).toBe(bytes);
    await card(page, 't1').locator('[data-task-markdown]').click();
    await expect.poll(() => board.board.acts().length).toBe(1);
    expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'seen', task: 't1', seq: 5 });
    await expect.poll(() => storeTask(board, 't1').seenSeq).toBe(5);
    await expect(card(page, 't1').locator('.transcript-badge')).toHaveText('Updated'); // for this viewing (K11)
  });

  test('from the list: a press of an Updated row sends one seen, of a row that is not Updated none, and a second press none', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await row(page, 't2').click();
    await page.waitForTimeout(1_500);
    expect(board.board.acts()).toEqual([]);
    await row(page, 't1').click();
    await expect.poll(() => board.board.acts().length).toBe(1);
    await row(page, 't1').click();
    await page.waitForTimeout(1_500);
    expect(board.board.acts()).toHaveLength(1);
  });
});

test.describe('a board that is empty, cannot be read, or is away (K16)', () => {
  test.use({ boardOptions: { targets: { [ASKER]: RUNNING } } });

  test('nothing open draws its two lines', async ({ page, board }) => {
    await open(page, board);
    await expect(page.getByText('No open tasks on this Mac')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('A session’s tasks for you appear here when it assigns one.')).toBeVisible();
    await expect(page).toHaveTitle('Tasks');
  });

  test('a store that cannot be read says so', async ({ page, board }) => {
    seedChanged(board, () => {});
    writeFileSync(join(board.home, 'tasks', 'state.json'), '{ not a store');
    await open(page, board);
    await expect(page.locator('[data-task-list-note="unreadable"]')).toContainText('The task board on this Mac could not be read.', { timeout: 10_000 });
  });

  for (const [why, words] of [
    ['not-installed', 'sminos was not found on this Mac, so its tasks cannot be shown.'],
    ['not-runnable', 'sminos could not be started on this Mac, so its tasks cannot be shown.'],
    ['old-sminos', 'The sminos on this Mac is older than the task board. Update it to see tasks here.'],
    ['failed', 'sminos did not answer. Trying again.'],
  ] as const) {
    test(`a board read as ${why} draws its words`, async ({ page, board }) => {
      await page.route((url) => url.pathname === '/api/tasks', (route) => route.fulfill({ json: { ok: false, why, detail: 'The board could not be read.' } }));
      await open(page, board);
      await expect(page.locator(`[data-task-list-note="${why}"]`)).toContainText(words, { timeout: 10_000 });
    });
  }

  test('a board whose services are away says so, and returns by itself', async ({ page, board }) => {
    seedChanged(board, () => {});
    await open(page, board);
    await expect(row(page, 't1')).toBeVisible({ timeout: 10_000 });
    const away = (url: URL) => url.pathname === '/api/tasks';
    await page.route(away, (route) => route.fulfill({ status: 503, json: { why: 'spine-unavailable' } }));
    await expect(page.locator('[data-task-trouble="unavailable"]')).toBeVisible({ timeout: 10_000 });
    await expect(row(page, 't1')).toBeVisible(); // the board as it was stays
    await page.unroute(away);
    await expect(page.locator('[data-task-trouble]')).toHaveCount(0, { timeout: 10_000 });
  });

  test('an address naming a task the store does not hold says so', async ({ page, board }) => {
    seedChanged(board, () => {});
    await open(page, board, '/tasks/t99');
    await expect(page.getByText('This task is not on this Mac’s board.')).toBeVisible({ timeout: 10_000 });
  });

  test('at 480 px an address whose board or task cannot be read, or whose task read is not had, says why in the card’s place', async ({ page, board }) => {
    seedChanged(board, () => {});
    await page.setViewportSize({ width: 480, height: 860 });
    const unreadable = (url: URL) => url.pathname === '/api/tasks';
    await page.route(unreadable, (route) => route.fulfill({ json: { ok: false, why: 'not-installed', detail: '' } }));
    await page.goto(`${board.url}/tasks/t1`);
    await board.pair(page);
    await expect(page.locator('[data-task-list-note="not-installed"]')).toContainText('sminos was not found on this Mac, so its tasks cannot be shown.', { timeout: 20_000 });
    await page.unroute(unreadable);
    await page.route((url) => url.pathname === '/api/tasks/t9', (route) => route.fulfill({ json: { ok: false, why: 'failed', detail: 'sminos gave no answer in time.' } }));
    await page.goto(`${board.url}/tasks/t9`);
    await expect(page.locator('[data-task-list-note="failed"]')).toContainText('sminos did not answer. Trying again.', { timeout: 20_000 });
    await expect(page.locator('[data-task-list-note="failed"]')).toContainText('sminos gave no answer in time.');
    await page.route((url) => url.pathname === '/api/tasks/t8', (route) => route.fulfill({ status: 503, json: { why: 'spine-unavailable' } }));
    await page.goto(`${board.url}/tasks/t8`); // the page's own request for the task not had
    await expect(page.locator('[data-task-list-note="unavailable"]')).toContainText('MAWS’s session services are not available right now. Trying again.', { timeout: 20_000 });
  });

  test('a body’s links: a web link with its host beside it, every other link refused, raw HTML as text, no remote image', async ({ page, board }) => {
    seedChanged(board, (tasks) => {
      tasks.t1!.body = 'Open [the console](https://console.harbour-office.example/login). [mail](mailto:someone@example.com) [script](javascript:alert(1)) [file](docs/notes.md) <b class="x">bold</b> ![shot](https://images.example.com/x.png)';
    });
    const remote: string[] = [];
    page.on('request', (request) => void (new URL(request.url()).hostname.endsWith('example.com') && remote.push(request.url())));
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const body = card(page, 't1').locator('[data-task-markdown]');
    await expect(body.getByRole('link', { name: 'the console' })).toHaveAttribute('href', 'https://console.harbour-office.example/login');
    await expect(body.locator('[data-link-host]')).toHaveText('(console.harbour-office.example)');
    for (const name of ['mail', 'file']) {
      const link = body.locator('[data-link-refused]', { hasText: name });
      await expect(link).toHaveCount(1);
      expect(await link.getAttribute('href')).toBeNull();
    }
    await expect(body.getByText('script')).toBeVisible(); // a `javascript:` link is not even a link: the transcript's gate leaves its words
    expect(await body.locator('[href]').evaluateAll((all) => all.map((element) => element.getAttribute('href')))).toEqual(['https://console.harbour-office.example/login']);
    await expect(body.locator('b')).toHaveCount(0); // B7's M6 draws a listed pair with no attribute but `style`; this one has a class
    await expect(body).toContainText('<b class="x">bold</b>');
    expect(remote).toEqual([]);
  });
});

// The Task Board's B6, M4 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, M4's Proves; F.e, F.f,
// F.h; K19 to K25, W15 to W18): the times on a row and on the card's head, the toolbar's sorts, filters and search, what a
// view hides, and what the page keeps of its view, over the stand-in at the set's version 6 and at 5.
const MINUTE = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
/** A task unchanged since it was created: both times one instant, read once (two reads of the clock can differ by a millisecond, which a row draws as a change). */
const unchanged = (at: string) => ({ createdAt: at, updatedAt: at });
const FULL = String.raw`[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}\s[AP]M`;
const toolbar = (page: Page) => page.locator('[data-task-toolbar]');
const control = (page: Page, name: 'project' | 'class' | 'tag' | 'sort') => toolbar(page).locator(`[data-task-view="${name}"]`);
const searchField = (page: Page) => toolbar(page).getByRole('searchbox', { name: 'Search tasks' });
const groups = (page: Page) => page.locator('[data-task-group]').evaluateAll((all) => all.map((group) => [group.getAttribute('data-task-group'), [...group.querySelectorAll('[data-task-row]')].map((entry) => entry.getAttribute('data-task-row'))]));
const rowIds = (page: Page) => page.locator('[data-task-row]').evaluateAll((all) => all.map((entry) => entry.getAttribute('data-task-row')));
const keptView = (page: Page) => page.evaluate(() => localStorage.getItem('maws.sheet.board-view'));

async function choose(page: Page, name: 'project' | 'class' | 'tag' | 'sort', item: string): Promise<void> {
  await control(page, name).click();
  await page.getByRole('menuitemradio', { name: item, exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}

async function menuOf(page: Page, name: 'project' | 'class' | 'tag' | 'sort'): Promise<string[]> {
  await control(page, name).click();
  await expect(page.getByRole('menu')).toBeVisible();
  const items = await page.getByRole('menuitemradio').allTextContents();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  return items;
}

/** The store as it stands, changed by `change` and put in place as the door replaces it (a revise from the shell, as far as the board can tell). */
function changeStore(mawsd: Mawsd, change: (tasks: Record<string, Record<string, unknown>>) => void): void {
  const store = JSON.parse(mawsd.board.store()!) as { seq: number; tasks: Record<string, Record<string, unknown>> };
  change(store.tasks);
  store.seq += 1;
  const path = join(mawsd.home, 'tasks', 'state.json');
  writeFileSync(`${path}.next`, JSON.stringify(store, null, 1));
  renameSync(`${path}.next`, path);
}

/**
 * done-current's two tasks with times of their own, and three more of t2's asker: t1 blocking, revised 5 minutes ago and
 * Updated; t2 needed, unchanged since it was created 3 hours ago; t3 blocking, unchanged; t4 needed, earlier due and
 * tagged fare, changed 30 minutes ago; t5 optional, its body the one place "paper" is written.
 */
function seedFive(mawsd: Mawsd): void {
  seedChanged(mawsd, (tasks) => {
    Object.assign(tasks.t1!, { createdAt: ago(120 * MINUTE), updatedAt: ago(5 * MINUTE) });
    Object.assign(tasks.t2!, unchanged(ago(180 * MINUTE)));
    tasks.t3 = { ...tasks.t2!, id: 't3', born: 3, class: 'blocking', title: 'Pay the proof invoice', due: null, tags: [], ...unchanged(ago(100 * MINUTE)) };
    tasks.t4 = { ...tasks.t2!, id: 't4', born: 4, title: 'Renew the harbour key', due: '2026-12-20', tags: ['fare'], createdAt: ago(90 * MINUTE), updatedAt: ago(30 * MINUTE) };
    tasks.t5 = { ...tasks.t2!, id: 't5', born: 5, class: 'optional', title: 'Order a proof', body: 'A paper proof of the harbour map.', due: null, tags: [], ...unchanged(ago(80 * MINUTE)) };
  });
}

test.describe('the times, the toolbar and the kept view (B6: F.e, F.f; K19 to K25)', () => {
  test.use({ boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });

  test('a row says when its task was created and, once it changed, when; the card’s head both in full; a seen moves no time; a revise does (K22, K23)', async ({ page, board }) => {
    seedFive(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await expect(row(page, 't1').locator('.transcript-badge')).toHaveText(/^Updated [5-6]m$/);
    await expect(row(page, 't4').locator('[data-task-changed]')).toHaveText(/^updated (30|31)m$/);
    await expect(row(page, 't2').locator('[data-task-changed]'), 'unchanged since it was created').toHaveCount(0);
    await expect(row(page, 't2').locator('[data-task-age]')).toHaveText('created 3h');
    await expect(row(page, 't2').locator('[data-task-due]')).toHaveText(/^due Jan 5/);

    // the card's head: both in full, equal for a task never changed
    await row(page, 't2').click();
    const times = card(page, 't2').locator('[data-task-times]');
    await expect(times).toHaveText(new RegExp(`^Created ${FULL} · Updated ${FULL}$`));
    const [created, updated] = (await times.textContent())!.replace(/^Created /, '').split(' · Updated ');
    expect(updated, 'both drawn, though equal').toBe(created);

    // a seen clears the badge and leaves the time: the row then says "updated" and the same age
    await row(page, 't1').click();
    await expect.poll(() => board.board.acts().length).toBe(1);
    await expect(row(page, 't1').locator('.transcript-badge')).toHaveCount(0, { timeout: 5_000 });
    await expect(row(page, 't1').locator('[data-task-changed]')).toHaveText(/^updated [5-6]m$/);
    await expect(card(page, 't1').locator('[data-task-times]')).toHaveText(new RegExp(`^Created ${FULL} · Updated ${FULL}$`));
    const [t1Created, t1Updated] = (await card(page, 't1').locator('[data-task-times]').textContent())!.replace(/^Created /, '').split(' · Updated ');
    expect(t1Updated).not.toBe(t1Created);

    // revised from the shell: within two seconds its row says so
    changeStore(board, (tasks) => void Object.assign(tasks.t2!, { revision: 2, agentSeq: 5, updatedAt: new Date().toISOString() }));
    await expect(row(page, 't2').locator('[data-task-changed], .transcript-badge')).toHaveText(/^(updated|Updated) (now|\d+m)$/, { timeout: 2_000 });
  });

  test('each sort orders the rows under their headings; the Closed tab has its own, "Recently closed" its default (K20)', async ({ page, board }) => {
    seedFive(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await expect(control(page, 'sort')).toHaveText('Sort: Board order');
    await expect.poll(() => groups(page)).toEqual([['blocking', ['t1', 't3']], ['needed', ['t4', 't2']], ['optional', ['t5']]]);
    expect(await menuOf(page, 'sort')).toEqual(['Board order', 'Recently updated', 'Newest', 'Oldest', 'Due date']);
    await choose(page, 'sort', 'Newest');
    await expect.poll(() => groups(page)).toEqual([['blocking', ['t3', 't1']], ['needed', ['t4', 't2']], ['optional', ['t5']]]);
    await choose(page, 'sort', 'Oldest');
    await expect.poll(() => groups(page)).toEqual([['blocking', ['t1', 't3']], ['needed', ['t2', 't4']], ['optional', ['t5']]]);
    await choose(page, 'sort', 'Recently updated');
    await expect.poll(() => groups(page)).toEqual([['blocking', ['t1', 't3']], ['needed', ['t4', 't2']], ['optional', ['t5']]]);
    await choose(page, 'sort', 'Due date');
    await expect.poll(() => groups(page)).toEqual([['blocking', ['t1', 't3']], ['needed', ['t4', 't2']], ['optional', ['t5']]]);
    await expect(page.locator('[data-task-group="blocking"] h3')).toHaveText('□Blocking2');

    // the Closed tab: three closed in another order than their ids'
    changeStore(board, (tasks) => {
      for (const [id, seq] of [['t2', 9], ['t3', 7], ['t5', 8]] as const) Object.assign(tasks[id]!, { state: 'done', closed: { how: 'done', seq, at: ago(seq * MINUTE), text: '' } });
    });
    await page.getByRole('tab', { name: 'Closed' }).click();
    await expect(control(page, 'sort')).toHaveText('Sort: Recently closed');
    await expect.poll(() => rowIds(page)).toEqual(['t2', 't5', 't3']);
    await expect(row(page, 't2').locator('[data-task-age]')).toHaveText(/^created 3h · closed \d+m$/); // ages follow the board’s minute clock, which dates from before this closing
    expect(await menuOf(page, 'sort')).toEqual(['Recently closed', 'Newest', 'Oldest']);
    await choose(page, 'sort', 'Newest');
    await expect.poll(() => rowIds(page)).toEqual(['t5', 't3', 't2']);
  });

  test('a class and a tag chosen narrow the list, the search further; the line under the toolbar counts what is hidden; Show all clears all four (K21, K24, K25)', async ({ page, board }) => {
    seedFive(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await expect.poll(() => rowIds(page)).toHaveLength(5);
    expect(await menuOf(page, 'project')).toEqual(['All', 'quayside']);
    expect(await menuOf(page, 'class')).toEqual(['All', 'Blocking', 'Needed', 'Optional']);
    expect(await menuOf(page, 'tag')).toEqual(['All', 'fare', 'keys']);
    await choose(page, 'project', 'quayside');
    await choose(page, 'class', 'Needed');
    await expect.poll(() => rowIds(page)).toEqual(['t4', 't2']);
    await expect(page.locator('[data-task-hidden]')).toHaveText('2 of 5 shown□2 blocking hiddenShow all');
    await choose(page, 'tag', 'fare');
    await expect.poll(() => rowIds(page)).toEqual(['t4']);
    await searchField(page).fill('HARBOUR key');
    await expect.poll(() => rowIds(page)).toEqual(['t4']);
    await searchField(page).fill('paper');
    await expect(page.locator('[data-task-list-note="no-match"]')).toHaveText('No task matches.Show all');
    await expect(page.locator('[data-task-hidden]')).toHaveText('0 of 5 shown□2 blocking hidden');
    await expect(page.getByRole('tab', { name: /Open/ })).toHaveText('Open5'); // the tab counts every open task
    await page.locator('[data-task-list-note="no-match"]').getByRole('button', { name: 'Show all' }).click();
    await expect.poll(() => rowIds(page)).toEqual(['t1', 't3', 't4', 't2', 't5']);
    await expect(searchField(page)).toHaveValue('');
    await expect(toolbar(page).getByRole('button')).toHaveText(['Project', 'Priority', 'Tag', 'Sort: Board order']);
    await expect(page.locator('[data-task-hidden]')).toHaveCount(0);
    await searchField(page).fill('paper');
    await expect.poll(() => rowIds(page)).toEqual(['t5']);
    await expect(page.locator('[data-task-hidden]')).toHaveText('1 of 5 shown□2 blocking hiddenShow all');
    expect(board.board.acts(), 'nothing of the view wrote').toEqual([]);
  });

  test('the page keeps each tab’s sort and class across a reload, and nothing the board sent; an unreadable value is the default view; a refusal deletes nothing; Unpair deletes it (W17)', async ({ page, board }) => {
    test.setTimeout(120_000);
    seedFive(board);
    const errors: string[] = []; // what the page threw
    page.on('pageerror', (error) => void errors.push(error.message));
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await choose(page, 'project', 'quayside');
    await choose(page, 'class', 'Needed');
    await choose(page, 'tag', 'fare');
    await choose(page, 'sort', 'Newest');
    await searchField(page).fill('harbour');
    await expect.poll(() => rowIds(page)).toEqual(['t4']);
    await page.getByRole('tab', { name: 'Closed' }).click();
    await choose(page, 'class', 'Blocking');
    await choose(page, 'sort', 'Oldest');
    const kept = await keptView(page);
    expect(kept, 'the whole stored value, exactly').toBe(JSON.stringify({ version: 1, open: { class: 'needed', sort: 'newest' }, closed: { class: 'blocking', sort: 'oldest' } }));
    for (const sent of ['fare', 'quayside', 'harbour', 't4', 'Renew']) expect(kept, `the kept value holds no ${sent}`).not.toContain(sent);

    await page.reload();
    await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 20_000 });
    await expect(control(page, 'class')).toHaveText('Needed');
    await expect(control(page, 'sort')).toHaveText('Sort: Newest');
    await expect(control(page, 'tag'), 'a tag lasts for the tab’s life alone').toHaveText('Tag');
    await expect(control(page, 'project')).toHaveText('Project');
    await expect(searchField(page)).toHaveValue('');
    await expect.poll(() => groups(page)).toEqual([['needed', ['t4', 't2']]]);
    await page.getByRole('tab', { name: 'Closed' }).click();
    await expect(control(page, 'class')).toHaveText('Blocking');
    await expect(control(page, 'sort')).toHaveText('Sort: Oldest');

    // a value that cannot be read: the default view, and no error
    await page.evaluate(() => localStorage.setItem('maws.sheet.board-view', '{ not json'));
    await page.reload();
    await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 20_000 });
    await expect(toolbar(page).getByRole('button')).toHaveText(['Project', 'Priority', 'Tag', 'Sort: Board order']);
    await expect.poll(() => rowIds(page)).toEqual(['t1', 't3', 't4', 't2', 't5']);
    expect(errors).toEqual([]);

    // mawsd refuses this browser: the pairing screen, and the kept view stands
    await choose(page, 'sort', 'Due date');
    const value = await keptView(page);
    const [browser] = await board.browsers();
    expect((await board.cli('sheet', 'unpair', browser!.id)).code).toBe(0);
    await expect(page.getByRole('heading', { name: 'Pair this browser' })).toBeVisible({ timeout: 20_000 });
    expect(await keptView(page), 'a refusal deletes nothing').toBe(value);

    // paired again, the view as kept; the person's Unpair deletes it with every key of the page's prefix
    await board.pair(page);
    await expect(control(page, 'sort')).toHaveText('Sort: Due date', { timeout: 20_000 });
    await page.getByRole(BAR).getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('menuitem', { name: 'Unpair this browser' }).click();
    await expect(page.getByRole('heading', { name: 'Pair this browser' })).toBeVisible();
    expect(await keptView(page)).toBeNull();
  });
});

test.describe('over a sminos older than the set’s version 6 (B6: F.h; W18)', () => {
  test.use({ boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } }, boardSet: 5 });

  test('a store a newer sminos wrote: no row says when it changed, the card’s head says when it was created alone, no reopen is drawn, and no sort is by update', async ({ page, board }) => {
    seedChanged(board, (tasks) => {
      Object.assign(tasks.t1!, { createdAt: ago(120 * MINUTE), updatedAt: ago(5 * MINUTE), reopens: [{ seq: 2, at: ago(6 * MINUTE), text: 'the console still asks for a login', was: { how: 'done', seq: 1, at: ago(60 * MINUTE), text: 'logged in' } }] });
      Object.assign(tasks.t2!, { createdAt: ago(180 * MINUTE), updatedAt: ago(30 * MINUTE) });
    });
    expect(readFileSync(join(board.home, 'tasks', 'state.json'), 'utf8')).toContain('"reopens"');
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await expect(row(page, 't2')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-task-changed]')).toHaveCount(0);
    await expect(row(page, 't1').locator('.transcript-badge')).toHaveText('Updated');
    await expect(row(page, 't2').locator('[data-task-age]')).toHaveText('created 3h');
    await row(page, 't2').click();
    await expect(card(page, 't2').locator('[data-task-times]')).toHaveText(new RegExp(`^Created ${FULL}$`));
    await page.goto(`${board.url}/tasks/t1`);
    await expect(card(page, 't1').locator('[data-task-times]')).toHaveText(new RegExp(`^Created ${FULL}$`), { timeout: 20_000 });
    await expect(card(page, 't1')).not.toContainText('the console still asks for a login');
    await expect(card(page, 't1')).not.toContainText(/reopen/i);
    expect(await menuOf(page, 'sort')).toEqual(['Board order', 'Newest', 'Oldest', 'Due date']);
  });
});

// The Task Board's B6, M5 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §28; F.g, F.h; K26 to
// K28; W19): a closed card's Reopen over the stand-in staged with the pin's reopen steps. The stand-in decides nothing:
// a line must be the step's own, so a case whose card must show another revision than the step's `before` seeds a store
// of its own that reads at the line's revision, and the step's `after` then takes its place, as the door's write would.
test.describe('Reopen on the closed card (B6: F.g; K26 to K28)', () => {
  test.describe('a done task', () => {
    test.use({ boardOptions: { targets: { [ASKER]: RUNNING } } });

    test('Reopen with a typed reason hands the door exactly one line; within two seconds the task is under Open, its card the open card once read, its history the reopen with its reason (K26, K27)', async ({ page, board }) => {
      // the pin's `reopen-a-done` before its step, t1 seen: a closed card drawn from the closed list is never current
      // (P21), so a seen for it goes only once its own read lands, which would meet the staged step first
      seedChanged(board, (tasks) => void Object.assign(tasks.t1!, { seenSeq: tasks.t1!.agentSeq }), 'reopen-a-done');
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board);
      await page.getByRole('tab', { name: 'Closed' }).click();
      await expect(row(page, 't1')).toBeVisible({ timeout: 10_000 });
      await row(page, 't1').click();
      await expect(card(page, 't1').locator('[data-task-closing="done"]')).toBeVisible();
      await expect(card(page, 't1').locator('[data-task-closing="done"] + p')).toHaveText('It is kept for 30 days.');
      await expect(reasonField(page, 't1')).toHaveAttribute('placeholder', 'Why you reopen it (optional)');
      board.board.stage('reopen-a-done');
      const before = board.board.acts().length;
      await reasonField(page, 't1').fill('the console still asks for a login');
      await press(page, 't1', 'Reopen').click();
      const by = Date.now() + 2_000;
      await expect.poll(() => board.board.acts().length).toBe(before + 1);
      const call = board.board.acts().at(-1)!;
      expect(lines(call)).toHaveLength(1);
      expect(lineOf(call)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'reopen', task: 't1', revision: 2, text: 'the console still asks for a login' });
      expect(Object.keys(lineOf(call)), 'the door’s order, and no wake').toEqual(['v', 'key', 'act', 'task', 'revision', 'text']);
      expect(storeTask(board, 't1').state).toBe('open');

      // under Open within two seconds: the Open tab counts it with t2, which is what its list draws
      await expect(page.getByRole('tab', { name: /Open/ })).toHaveText('Open2', { timeout: Math.max(1, by - Date.now()) });
      await expect(press(page, 't1', 'Done')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('tab', { name: 'Closed' }), 'the tab it was chosen under stays').toHaveAttribute('aria-selected', 'true');
      await expect(row(page, 't1'), 'gone from the closed tasks').toHaveCount(0, { timeout: 5_000 });
      const reopened = card(page, 't1').locator('[data-task-event]').last();
      await expect(reopened).toContainText('You');
      await expect(reopened).toContainText('reopened it');
      await expect(reopened).toContainText('the console still asks for a login');
      await expect(card(page, 't1').locator('[data-task-closing]')).toHaveCount(0);
      await page.getByRole('tab', { name: /Open/ }).click();
      await expect(row(page, 't1')).toBeVisible();
    });
  });

  test.describe('a declined task', () => {
    test.use({ boardOptions: { store: 'reopen-a-declined', side: 'before', targets: { [ASKER]: RUNNING } } });

    test('Reopen with no reason: its line’s text is empty, the task is under Open within two seconds, and its history says the human reopened it', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t2');
      await expect(card(page, 't2').locator('[data-task-closing="declined"]')).toBeVisible({ timeout: 10_000 });
      board.board.stage('reopen-a-declined');
      await press(page, 't2', 'Reopen').click();
      const by = Date.now() + 2_000;
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'reopen', task: 't2', revision: 1, text: '' });
      await expect(page.getByRole('tab', { name: /Open/ })).toHaveText('Open2', { timeout: Math.max(1, by - Date.now()) });
      await expect(press(page, 't2', 'Done')).toBeVisible({ timeout: 10_000 });
      const events = card(page, 't2').locator('[data-task-event]');
      await expect(events).toHaveCount(2);
      await expect(events.nth(0)).toContainText('declined it');
      await expect(events.nth(1)).toContainText('reopened it');
      await page.getByRole('tab', { name: /Open/ }).click();
      await expect(row(page, 't2')).toBeVisible();
    });

    test('a reopen the stand-in was told to fail is offered again, and the second call is handed the first’s line byte for byte (P11)', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t2');
      board.board.stage('reopen-a-declined');
      board.board.fail(1);
      await press(page, 't2', 'Reopen').click();
      await expect(card(page, 't2').locator('[data-task-not-sent]')).toContainText('The answer to what you sent was not received.', { timeout: 10_000 });
      await expect(press(page, 't2', 'Reopen')).toHaveCount(0);
      await expect(reasonField(page, 't2')).toHaveCount(0);
      await press(page, 't2', 'Send again').click();
      await expect.poll(() => board.board.acts().length).toBe(2);
      const [first, second] = board.board.acts();
      expect(second!.stdin).toBe(first!.stdin);
      expect(lineOf(second!)).toMatchObject({ act: 'reopen', task: 't2', revision: 1, text: '' });
      await expect(press(page, 't2', 'Done')).toBeVisible({ timeout: 10_000 });
    });

    test('Reopen is offered only where a read of the present connection says the door takes it; a reopen pressed before a restart and not answered is held until one does, then goes again as its bytes (W19, X2)', async ({ page, board, playSet }) => {
      test.setTimeout(150_000);
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t2');
      await expect(press(page, 't2', 'Reopen')).toBeVisible({ timeout: 10_000 });
      const reopens: string[] = [];
      page.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/tasks/act' && (request.postData() ?? '').includes('reopen')) reopens.push(request.postData()!);
      });
      const noSet = (read: { ok: boolean; board?: object }) => read.ok && read.board !== undefined && !('set' in read.board);
      const atSix = (read: { ok: boolean; board?: object }) => read.ok && read.board !== undefined && (read.board as { set?: number }).set === 6;

      // the daemon restarted over a door moved to 5, the new connection's first board read held: no Reopen
      let reads = await holdReads(page);
      await board.stop();
      playSet(5);
      let heldBefore = reads.held();
      await board.restart();
      await expect.poll(() => reads.held(), { timeout: 20_000 }).toBeGreaterThan(heldBefore);
      await expect(press(page, 't2', 'Reopen')).toHaveCount(0, { timeout: 10_000 });
      await expect(reasonField(page, 't2')).toHaveCount(0);
      await expect(card(page, 't2').locator('[data-task-closing="declined"]')).toBeVisible();
      // the read released, and the one after it: the door said nothing of a reopen, and none is offered
      const released = boardRead(page, noSet, 20_000);
      await reads.release();
      await released;
      await boardRead(page, noSet, 20_000);
      await expect(press(page, 't2', 'Reopen')).toHaveCount(0);
      // moved back to 6 and read again: offered
      const six = boardRead(page, atSix, 20_000);
      playSet(6);
      await six;
      await expect(press(page, 't2', 'Reopen')).toBeVisible({ timeout: 10_000 });
      expect(reopens, 'no request carried a reopen while none was offered').toEqual([]);

      // a reopen pressed and never answered; the daemon restarted, the new connection's first read held: Send again sends
      // nothing to a door not known to take it, the line kept under its key; the read released on 6, it goes again as it was
      board.board.stage('reopen-a-declined');
      board.board.fail(1);
      await press(page, 't2', 'Reopen').click();
      await expect(card(page, 't2').locator('[data-task-not-sent]')).toBeVisible({ timeout: 10_000 });
      reads = await holdReads(page);
      await board.stop();
      heldBefore = reads.held();
      await board.restart();
      await expect.poll(() => reads.held(), { timeout: 20_000 }).toBeGreaterThan(heldBefore);
      await expect(press(page, 't2', 'Send again')).toBeVisible();
      await expect(reasonField(page, 't2'), 'the retry stands alone, the door not known on this connection').toHaveCount(0);
      await expect(press(page, 't2', 'Reopen')).toHaveCount(0);
      await press(page, 't2', 'Send again').click();
      await expect(card(page, 't2').locator('[data-task-not-sent]'), 'answered by the host, not the door').toContainText('Reading the board again before a Reopen can be sent.', { timeout: 10_000 });
      expect(board.board.acts(), 'no call reached the door').toHaveLength(1);
      expect(reopens, 'no request carried it').toHaveLength(1);
      const sixAgain = boardRead(page, atSix, 20_000);
      await reads.release();
      await sixAgain;
      await press(page, 't2', 'Send again').click();
      await expect.poll(() => board.board.acts().length).toBe(2);
      const [first, second] = board.board.acts();
      expect(second!.stdin, 'the same line, byte for byte, under its key').toBe(first!.stdin);
      expect(reopens).toHaveLength(2);
      await expect(press(page, 't2', 'Done')).toBeVisible({ timeout: 10_000 });
    });
  });

  test.describe('a withdrawn task', () => {
    test.use({ boardOptions: { store: 'reopen-a-withdrawn', side: 'before', targets: { [ASKER]: RUNNING } } });

    test('Reopen: its history has the withdrawal with its reason, then the reopen with its own (K27)', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t2');
      await expect(card(page, 't2').locator('[data-task-closing="withdrawn"]')).toContainText('Withdrawn by its session', { timeout: 10_000 });
      await expect(card(page, 't2').locator('[data-task-closing="withdrawn"] + p')).toHaveText('It is kept for 30 days.');
      board.board.stage('reopen-a-withdrawn');
      await reasonField(page, 't2').fill('it is needed after all'); // the pin's step carries this reason
      await press(page, 't2', 'Reopen').click();
      const by = Date.now() + 2_000;
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'reopen', task: 't2', revision: 1, text: 'it is needed after all' });
      await expect(page.getByRole('tab', { name: /Open/ })).toHaveText('Open2', { timeout: Math.max(1, by - Date.now()) });
      await expect(press(page, 't2', 'Done')).toBeVisible({ timeout: 10_000 });
      const events = card(page, 't2').locator('[data-task-event]');
      await expect(events).toHaveCount(2);
      await expect(events.nth(0)).toHaveAttribute('data-task-event', 'withdrawn');
      await expect(events.nth(0)).toContainText('Withdrawn by its session');
      await expect(events.nth(0)).toContainText('not needed after all');
      await expect(events.nth(1)).toContainText('reopened it');
      await expect(events.nth(1)).toContainText('it is needed after all');
    });
  });

  test.describe('what the door answered', () => {
    test.use({ boardOptions: { targets: { [ASKER]: RUNNING } } });

    test('open: the task was reopened already, and the list’s head says so (K28)', async ({ page, board }) => {
      // the card reads t1 done at revision 3, as the pin's `reopen-open` line names it; its door finds it open
      seedChanged(board, (tasks) => void Object.assign(tasks.t1!, { state: 'done', closed: (tasks.t1!.reopens as { was: unknown }[])[0]!.was, seenSeq: tasks.t1!.agentSeq }), 'reopen-open');
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      board.board.stage('reopen-open');
      await press(page, 't1', 'Reopen').click();
      await expect(page.locator('[data-task-second="t1"]')).toHaveText('t1 was already reopened', { timeout: 10_000 });
      expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'reopen', task: 't1', revision: 3, text: '' });
      await expect(press(page, 't1', 'Done')).toBeVisible({ timeout: 10_000 });
    });

    test('stale: the task was reopened and closed again since the card was read, and the card says so (K28)', async ({ page, board }) => {
      // the card reads t1 done at revision 1, as the pin's `reopen-stale` line names it; its door finds it at 2
      seedChanged(board, (tasks) => void Object.assign(tasks.t1!, { revision: 1, seenSeq: tasks.t1!.agentSeq }), 'reopen-stale');
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      board.board.stage('reopen-stale');
      await press(page, 't1', 'Reopen').click();
      await expect(card(page, 't1').locator('[data-task-stale]')).toHaveText('The task changed before your Reopen arrived, so nothing was applied. Read it again, then choose Reopen.', { timeout: 10_000 });
      expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'reopen', task: 't1', revision: 1 });
      await expect(card(page, 't1').locator('[data-task-closing="done"]')).toBeVisible();
      await expect(press(page, 't1', 'Reopen'), 'a new press is a new act, at the revision read again').toBeEnabled();
    });
  });
});

test.describe('Reopen over a sminos older than the set’s version 6 (B6: F.h; W18)', () => {
  test.use({ boardOptions: { store: 'reopen-a-declined', side: 'before', targets: { [ASKER]: RUNNING } }, boardSet: 5 });

  test('a closed card has no field and no Reopen, and the stand-in is handed no reopen (K14 as built)', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t2');
    await expect(card(page, 't2').locator('[data-task-closing="declined"]')).toBeVisible({ timeout: 10_000 });
    await expect(card(page, 't2').locator('[data-task-closing="declined"] + p')).toHaveText('It is kept for 30 days.');
    await boardRead(page, undefined, 10_000); // a read of this connection landed, and still none is offered
    await expect(press(page, 't2', 'Reopen')).toHaveCount(0);
    await expect(card(page, 't2').locator('input, textarea')).toHaveCount(0);
    expect(board.board.acts().filter((call) => call.stdin.includes('reopen'))).toEqual([]);
  });
});

// The Task Board's B6, M6 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, M6's Decisions; F.j):
// pictures of the built board for the owner's eye, each wide (1280 px: the list at its 340 px beside the card) and narrow
// (480 px: the list alone, a card in its place). The toolbar with a filter chosen and the sort's menu open, and with long
// chosen values; the rows with their times and what a view hides; a card's head with both times; a closed card with a
// reason typed and the reopened card's history; a board over an older sminos. Each is written under the suite's output
// directory, in `b6-pictures/`, which the gate keeps with the run's reports (gate.yml's e2e upload, under --evidence or a
// failure); none is committed. What a picture shows is asserted before it is taken, so none is of a board that did not
// draw it.
async function picture(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(test.info().project.outputDir, 'b6-pictures', `page-${name}.png`), animations: 'disabled', caret: 'hide' });
}

/** The toolbar's two rows as drawn (K19, the owner's ruling of 2026-12-02; test/support/task-toolbar.ts). */
async function twoRows(page: Page): Promise<void> {
  expect(toolbarRowsProblems(await toolbar(page).evaluate(drawnToolbar)), 'the toolbar’s two rows (K19)').toEqual([]);
}

test.describe('the pictures for the owner (B6, M6; F.j)', () => {
  const WIDE = { width: 1280, height: 860 };
  const NARROW = { width: 480, height: 900 };
  const allTasks = (page: Page) => page.getByRole(BAR).getByRole('link', { name: 'All tasks' });

  test.describe('the toolbar, the rows and a card’s head', () => {
    test.use({ boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });

    test('a filter chosen and the sort’s menu open; the rows with their times and what the view hides; a card’s head with both times', async ({ page, board }) => {
      seedFive(board);
      await page.setViewportSize(WIDE);
      await open(page, board);
      await expect.poll(() => rowIds(page)).toHaveLength(5);
      await choose(page, 'class', 'Needed');
      await expect(page.locator('[data-task-hidden]')).toHaveText('2 of 5 shown□2 blocking hiddenShow all');
      await row(page, 't4').click();
      await expect(row(page, 't4').locator('[data-task-changed]')).toHaveText(/^updated \d+m$/);
      await expect(row(page, 't2').locator('[data-task-age]')).toHaveText('created 3h');
      await expect(card(page, 't4').locator('[data-task-times]')).toHaveText(new RegExp(`^Created ${FULL} · Updated ${FULL}$`));
      await control(page, 'sort').click();
      await expect(page.getByRole('menu')).toBeVisible();
      await picture(page, '1-wide-toolbar-filter-and-sort-menu');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await picture(page, '2-wide-rows-times-hidden-and-card-head');

      // narrow: the chosen card in the list's place, then the list alone, its view as the tab left it
      await page.setViewportSize(NARROW);
      await expect(row(page, 't2')).toHaveCount(0);
      await expect(card(page, 't4').locator('[data-task-times]')).toHaveText(new RegExp(`^Created ${FULL} · Updated ${FULL}$`));
      await picture(page, '3-narrow-card-head');
      await allTasks(page).click();
      await expect(page).toHaveURL(/\/tasks$/);
      await expect(page.locator('[data-task-hidden]')).toHaveText('2 of 5 shown□2 blocking hiddenShow all');
      await twoRows(page);
      await control(page, 'sort').click();
      await expect(page.getByRole('menu')).toBeVisible();
      await picture(page, '1-narrow-toolbar-filter-and-sort-menu');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await picture(page, '2-narrow-rows-times-and-hidden');
    });
  });

  test.describe('long chosen values', () => {
    const LONG = { project: 'harbour-office-north-quayside', tag: 'quarterly-compliance-review' };
    test.use({ boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: { state: 'running', project_name: 'harbour-office-north-quayside' } } } });

    test('the toolbar at the list’s 340 px with a long project, a long tag and the longest sort chosen, in two rows, each value read whole on hover; the Closed tab’s sort (K19)', async ({ page, board }) => {
      seedFive(board);
      changeStore(board, (tasks) => void Object.assign(tasks.t4!, { tags: [LONG.tag] }));
      await page.setViewportSize(WIDE);
      await open(page, board);
      await expect.poll(() => rowIds(page)).toHaveLength(5);
      await choose(page, 'project', LONG.project);
      await choose(page, 'class', 'Needed');
      await choose(page, 'tag', LONG.tag);
      await choose(page, 'sort', 'Recently updated');
      await expect.poll(() => rowIds(page)).toEqual(['t4']);
      await expect(control(page, 'project')).toHaveAccessibleName(`Project: ${LONG.project}`);
      await expect(control(page, 'tag')).toHaveAccessibleName(`Tag: ${LONG.tag}`);
      await twoRows(page);
      await expect(control(page, 'project')).toHaveAttribute('title', LONG.project);
      await expect(control(page, 'tag')).toHaveAttribute('title', LONG.tag);
      await expect(control(page, 'sort')).toHaveAttribute('title', 'Sort: Recently updated');
      await row(page, 't4').click();
      await expect(card(page, 't4').locator('[data-task-times]')).toBeVisible();
      await picture(page, '4-wide-340px-long-chosen-values');
      // the Closed tab's own toolbar: its filters as they stand, its sort "Recently closed"
      await page.getByRole('tab', { name: 'Closed' }).click();
      await expect(control(page, 'sort')).toHaveText('Sort: Recently closed');
      await twoRows(page);
      await picture(page, '4-wide-340px-closed-tab-sort');
      await page.setViewportSize(NARROW);
      await allTasks(page).click();
      await expect(control(page, 'sort')).toHaveText('Sort: Recently closed');
      await twoRows(page);
      await picture(page, '4-narrow-closed-tab-sort');
      await page.getByRole('tab', { name: /^Open/ }).click();
      await expect.poll(() => rowIds(page)).toEqual(['t4']);
      await twoRows(page);
      await picture(page, '4-narrow-long-chosen-values');
    });
  });

  test.describe('a done task reopened', () => {
    test.use({ boardOptions: { targets: { [ASKER]: RUNNING } } });

    test('its closed card with a reason typed, and its card once reopened, the reopen in its history', async ({ page, board }) => {
      // the pin's `reopen-a-done` before its step, t1 seen (as the Reopen cases above)
      seedChanged(board, (tasks) => void Object.assign(tasks.t1!, { seenSeq: tasks.t1!.agentSeq }), 'reopen-a-done');
      await page.setViewportSize(WIDE);
      await open(page, board);
      await page.getByRole('tab', { name: 'Closed' }).click();
      await row(page, 't1').click();
      await expect(card(page, 't1').locator('[data-task-closing="done"]')).toBeVisible({ timeout: 10_000 });
      await reasonField(page, 't1').fill('the console still asks for a login');
      await picture(page, '5-wide-closed-card-reason-typed');
      await page.setViewportSize(NARROW);
      await expect(reasonField(page, 't1')).toHaveValue('the console still asks for a login');
      await picture(page, '5-narrow-closed-card-reason-typed');
      await page.setViewportSize(WIDE);
      board.board.stage('reopen-a-done');
      await press(page, 't1', 'Reopen').click();
      await expect(press(page, 't1', 'Done')).toBeVisible({ timeout: 10_000 });
      await expect(card(page, 't1').locator('[data-task-event]').last()).toContainText('the console still asks for a login');
      await expect(row(page, 't1'), 'the list drawn from the read the card was: t1 gone from Closed').toHaveCount(0, { timeout: 10_000 });
      await picture(page, '6-wide-reopened-card-history');
      await page.setViewportSize(NARROW);
      await expect(press(page, 't1', 'Done')).toBeVisible();
      await picture(page, '6-narrow-reopened-card-history');
    });
  });

  test.describe('a withdrawn task reopened', () => {
    test.use({ boardOptions: { store: 'reopen-a-withdrawn', side: 'before', targets: { [ASKER]: RUNNING } } });

    test('its card once reopened: the withdrawal with its reason, then the reopen with its own', async ({ page, board }) => {
      await page.setViewportSize(WIDE);
      await open(page, board, '/tasks/t2');
      await expect(card(page, 't2').locator('[data-task-closing="withdrawn"]')).toBeVisible({ timeout: 10_000 });
      board.board.stage('reopen-a-withdrawn');
      await reasonField(page, 't2').fill('it is needed after all'); // the pin's step carries this reason
      await press(page, 't2', 'Reopen').click();
      await expect(press(page, 't2', 'Done')).toBeVisible({ timeout: 10_000 });
      await expect(card(page, 't2').locator('[data-task-event]')).toHaveCount(2);
      await picture(page, '7-wide-reopened-withdrawn-history');
      await page.setViewportSize(NARROW);
      await expect(card(page, 't2').locator('[data-task-event="withdrawn"]')).toBeVisible();
      await picture(page, '7-narrow-reopened-withdrawn-history');
    });
  });

  test.describe('over a sminos older than the set’s version 6', () => {
    test.use({ boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } }, boardSet: 5 });

    test('no row says when it changed, and a card’s head says when it was created alone', async ({ page, board }) => {
      seedChanged(board, (tasks) => {
        Object.assign(tasks.t1!, { createdAt: ago(120 * MINUTE), updatedAt: ago(5 * MINUTE), reopens: [{ seq: 2, at: ago(6 * MINUTE), text: 'the console still asks for a login', was: { how: 'done', seq: 1, at: ago(60 * MINUTE), text: 'logged in' } }] });
        Object.assign(tasks.t2!, { createdAt: ago(180 * MINUTE), updatedAt: ago(30 * MINUTE) });
      });
      await page.setViewportSize(WIDE);
      await open(page, board);
      await row(page, 't2').click();
      await expect(card(page, 't2').locator('[data-task-times]')).toHaveText(new RegExp(`^Created ${FULL}$`), { timeout: 10_000 });
      await expect(page.locator('[data-task-changed]')).toHaveCount(0);
      await picture(page, '8-wide-older-sminos');
      await page.setViewportSize(NARROW);
      await expect(card(page, 't2').locator('[data-task-times]')).toHaveText(new RegExp(`^Created ${FULL}$`));
      await picture(page, '8-narrow-older-sminos-card');
      await allTasks(page).click();
      await expect(row(page, 't1')).toBeVisible();
      await picture(page, '8-narrow-older-sminos-list');
    });
  });
});

// The Task Board's B7 M5 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M5's Proves; Z.g, Z.l, K29 to
// K34, Y8, Y18, Y31): a task's files drawn on the card from the stand-in's store at the set's version 7, their bytes the
// generated media under its `tasks/files/` (test/support/task-board-files.ts), fetched with the credential and drawn from
// memory. The browser suite's Chromium plays the WebM (it has no H.264).
test.describe('files on a card (B7 M5)', () => {
  test.use({ boardSet: 7, boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });
  const CONSOLE = media('console.png');
  const RUN = media('run.webm');
  const GONE = { id: 'f'.repeat(64), name: 'gone.png', kind: 'image/png', bytes: 512 }; // a record whose bytes the store does not hold
  const AGENT = { agent: null, alias: 'importer', session: ASKER };
  const seed = (mawsd: Mawsd) =>
    storeWithFiles(mawsd.home, [CONSOLE, RUN], (tasks) => {
      Object.assign(tasks.t1!, {
        body: PLACING_BODY,
        files: [recordOf(CONSOLE), recordOf(RUN)],
        comments: [{ at: '2026-11-27T16:05:00.000Z', by: AGENT, files: [recordOf(CONSOLE)], n: 1, outcome: null, seq: 2, text: 'the page after step 2' }],
      });
      Object.assign(tasks.t2!, { files: [GONE] });
      tasks.t3 = { ...tasks.t2!, id: 't3', title: 'Proof of the rotation', state: 'done', files: [], closed: { at: '2026-11-27T16:10:00.000Z', how: 'done', seq: 3, text: 'rotated' }, outcomes: [{ at: '2026-11-27T16:10:00.000Z', endedLine: null, files: [recordOf(CONSOLE)], form: 3, key: 't3.1', kind: 'done', revision: 1, send: null, seq: 3, shown: null, text: 'rotated', wake: false }] };
    });
  const fileRequests = (page: Page) => {
    const paths: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/api/tasks/files/')) paths.push(path.slice('/api/tasks/files/'.length));
    });
    return paths;
  };
  const placed = (page: Page, id: string) => card(page, id).locator('[data-task-markdown] [data-attached-as="placed"]');
  const attached = (page: Page, id: string) => card(page, id).getByRole('group', { name: 'Attached' });

  test('a picture is drawn where the body places it, inside the list and in a paragraph, at its size; the file it does not place stands under Attached; an image of no file is as before', async ({ page, board }) => {
    seed(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const firstItem = card(page, 't1').locator('[data-task-markdown] li').first();
    const inList = firstItem.locator('[data-attached-as="placed"] img');
    await expect(inList).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect(inList).toHaveAttribute('alt', 'the console');
    expect(await inList.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight, Math.round(image.getBoundingClientRect().width)])).toEqual([160, 90, 160]);
    await expect(card(page, 't1').locator('[data-task-markdown] li').nth(1).locator('[data-attached-file]')).toHaveCount(0);
    await expect(placed(page, 't1')).toHaveCount(2);
    await expect(placed(page, 't1').nth(1).locator('img')).toHaveAttribute('alt', 'again');
    await expect(attached(page, 't1').locator('[data-attached-file]')).toHaveCount(1);
    await expect(attached(page, 't1').locator(`[data-attached-file="${RUN.id}"]`)).toContainText('run.webm');
    await expect(card(page, 't1').locator('[data-task-markdown] [data-link-refused]')).toHaveText('elsewhere'); // B2's drawing of an image of no file
  });

  test('a picture pressed opens at full size, and Escape closes it with the keyboard back on the picture (K30)', async ({ page, board }) => {
    seed(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const picture = card(page, 't1').locator('[data-task-markdown] li').first().getByRole('button', { name: 'the console' });
    await expect(picture.locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await picture.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('console.png');
    await expect(dialog).toContainText('445 bytes');
    await expect(dialog.locator('img')).toHaveAttribute('src', /^blob:/);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(picture).toBeFocused();
  });

  test('a video asks for nothing before its press, then is read and plays in its place (K31)', async ({ page, board }) => {
    seed(board);
    const asked = fileRequests(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const tile = attached(page, 't1').getByRole('button', { name: 'Play run.webm' });
    await expect(tile).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => asked.includes(CONSOLE.id)).toBe(true); // the pictures were read: the board is drawn
    expect(asked).not.toContain(RUN.id);
    await tile.click();
    const video = attached(page, 't1').locator('video');
    await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(asked.filter((id) => id === RUN.id)).toHaveLength(1);
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
  });

  test('a card left for another revokes every object URL it made and ends its video’s read; opened again, it asks for its picture again (Y31)', async ({ page, board }) => {
    seed(board);
    await page.addInitScript(() => {
      const made: string[] = [];
      const revoked: string[] = [];
      const create = URL.createObjectURL.bind(URL);
      const revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = (blob: Blob | MediaSource) => {
        const url = create(blob);
        made.push(url);
        return url;
      };
      URL.revokeObjectURL = (url: string) => {
        revoked.push(url);
        revoke(url);
      };
      (window as unknown as { objectUrls: unknown }).objectUrls = { made, revoked };
    });
    const asked = fileRequests(page);
    const urls = () => page.evaluate(() => (window as unknown as { objectUrls: { made: string[]; revoked: string[] } }).objectUrls);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await expect(placed(page, 't1').first().locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    // the video's read held on the wire, so it is still out when the card is left
    let held: Route | null = null;
    await page.route(`**/api/tasks/files/${RUN.id}`, (route) => void (held = route));
    const ended = page.waitForEvent('requestfailed', (request) => request.url().endsWith(RUN.id));
    await attached(page, 't1').getByRole('button', { name: 'Play run.webm' }).click();
    await expect.poll(() => held !== null).toBe(true);
    const before = await urls();
    expect(before.made.length).toBeGreaterThan(0);
    await row(page, 't2').click();
    await expect(card(page, 't2')).toBeVisible();
    await ended;
    const after = await urls();
    expect(before.made.filter((url) => !after.revoked.includes(url))).toEqual([]);
    await (held as Route | null)?.continue().catch(() => {});
    const reads = asked.filter((id) => id === CONSOLE.id).length;
    await row(page, 't1').click();
    await expect(placed(page, 't1').first().locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(asked.filter((id) => id === CONSOLE.id).length).toBeGreaterThan(reads);
  });

  test('an agent’s comment and a done draw their files under their words, and a file the store no longer holds is said by its name (K33, K34)', async ({ page, board }) => {
    seed(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const comment = card(page, 't1').locator('[data-task-event="agent"]');
    await expect(comment).toContainText('the page after step 2', { timeout: 15_000 });
    await expect(comment.locator(`[data-attached-files] [data-attached-file="${CONSOLE.id}"] img`)).toHaveAttribute('src', /^blob:/);
    await row(page, 't2').click();
    await expect(attached(page, 't2').locator('[data-attached-cannot]')).toHaveText('gone.pngThis file can’t be shown here.', { timeout: 20_000 });
    await page.getByRole('tab', { name: 'Closed' }).click();
    await row(page, 't3').click();
    const closing = card(page, 't3').locator('[data-task-closing="done"]');
    await expect(closing).toContainText('rotated', { timeout: 20_000 });
    await expect(closing.locator(`[data-attached-file="${CONSOLE.id}"] img`)).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
  });

  test('over a sminos older than the set’s version 7 whose store holds files, no file is drawn, the body’s image is as before, and no file is asked for (Z.l)', async ({ page, board, playSet }) => {
    seed(board);
    playSet(6);
    const asked = fileRequests(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await expect(card(page, 't1').locator('[data-task-markdown] li').first()).toContainText('the console', { timeout: 15_000 });
    await expect(card(page, 't1').locator('[data-task-markdown] li').first().locator('[data-link-refused]')).toHaveText('the console');
    await expect(card(page, 't1').locator('[data-attached-file]')).toHaveCount(0);
    await expect(card(page, 't1').locator('[data-task-event="agent"]')).toContainText('the page after step 2');
    await page.waitForTimeout(1_000); // a read the page would make for a file it drew
    expect(asked).toEqual([]);
  });
});

// The Task Board's B7c (MAWS issue 1055): a link on a card to a file. A link whose path is the name of one of the task's files,
// or of an agent's comment's, opens that file as its tile does, a picture at full size and a video playing, read through
// the page's own file route; every other path link is refused, since a tab cannot open a file on the Mac and the page
// serves none, its title naming the app.
test.describe('links to files on a card (B7c)', () => {
  test.use({ boardSet: 7, boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });
  const CONSOLE = media('console.png');
  const RUN = media('run.webm');
  const AGENT = { agent: null, alias: 'importer', session: ASKER };
  const seed = (mawsd: Mawsd) =>
    storeWithFiles(mawsd.home, [CONSOLE, RUN], (tasks) => {
      Object.assign(tasks.t1!, {
        body: 'Compare [console](console.png) with [the run](run.webm), and read [the notes](/Users/someone/notes.md) or [the log](logs/run.log). ![the old shot](/Users/someone/old.png)',
        files: [recordOf(CONSOLE), recordOf(RUN)],
        comments: [{ at: '2026-11-27T16:05:00.000Z', by: AGENT, files: [recordOf(CONSOLE)], n: 1, outcome: null, seq: 2, text: 'As it looked: [its shot](console.png), **after** step 2' }],
      });
    });
  const body = (page: Page) => card(page, 't1').locator('[data-task-markdown]');

  test('a link naming a picture of the task opens it at full size, and Escape closes it with the keyboard back on the link', async ({ page, board }) => {
    seed(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const link = body(page).getByRole('button', { name: 'console', exact: true });
    await link.click({ timeout: 15_000 });
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('console.png');
    const image = dialog.locator('img');
    await expect(image).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(await image.evaluate((element: HTMLImageElement) => [element.naturalWidth, element.naturalHeight])).toEqual([160, 90]);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(link).toBeFocused();
  });

  test('a link naming a video of the task plays it', async ({ page, board }) => {
    seed(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await body(page).getByRole('button', { name: 'the run', exact: true }).click({ timeout: 15_000 });
    const video = page.getByRole('dialog').locator('video');
    await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
  });

  test('an agent’s comment is Markdown, and a link naming its own file opens it at full size', async ({ page, board }) => {
    seed(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const comment = card(page, 't1').locator('[data-task-event="agent"]');
    await expect(comment.locator('[data-streamdown="strong"]')).toHaveText('after', { timeout: 15_000 });
    await expect(comment.locator(`[data-attached-files] [data-attached-file="${CONSOLE.id}"]`)).toHaveCount(1);
    await comment.getByRole('button', { name: 'its shot', exact: true }).click();
    await expect(page.getByRole('dialog').locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
  });

  test('an absolute path link, a relative one and an image’s path are refused, their title naming the app; a press opens nothing and asks for nothing', async ({ page, board }) => {
    seed(board);
    const asked: string[] = [];
    page.on('request', (request) => void (/notes|old\.png|run\.log/.test(new URL(request.url()).pathname) && asked.push(request.url())));
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    for (const name of ['the notes', 'the log', 'the old shot']) {
      const link = body(page).locator('[data-link-refused]', { hasText: name });
      await expect(link).toHaveCount(1, { timeout: 15_000 });
      await expect(link).toHaveAttribute('title', 'Opens in the MAWS app');
      expect(await link.getAttribute('href')).toBeNull();
      await link.click();
    }
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(page.context().pages()).toHaveLength(1);
    expect(asked).toEqual([]);
  });
});

// The Task Board's B7, M6 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M6's Proves; Z.h, Z.i, Z.j,
// K35 to K37, Y27 to Y31): HTML in a task's body on the page, over the stand-in. A block runs in a sealed frame the page
// mints a ticket for (`POST /api/frames`) and frames from `sealed-frame.localhost`; what a block could reach is its own
// report, read from its frame's console and its text (test/support/task-board-html.ts); what it opened is the browser's
// tabs and the rig's servers' requests. A press is the mouse's, at a point read before it: a press inside a frame makes
// it the active element, and nothing else this suite does would.
test.describe('HTML on a card (B7 M6)', () => {
  const blockReport = (page: Page) => {
    const reports: Record<string, unknown>[] = [];
    page.on('console', (message) => {
      if (message.text().startsWith(REPORT)) reports.push(JSON.parse(message.text().slice(REPORT.length)) as Record<string, unknown>);
    });
    return reports;
  };
  const mints = (page: Page) => {
    const minted: string[] = [];
    page.on('request', (request) => void (new URL(request.url()).pathname === '/api/frames' && request.method() === 'POST' && minted.push(request.url())));
    return minted;
  };
  const framesOf = (page: Page, id: string) => card(page, id).locator('[data-task-markdown] iframe');
  const heightOf = (frame: Locator) => frame.evaluate((element) => Math.round(element.getBoundingClientRect().height));
  // what a frame's own document says of itself: its content's height, and its text's color and font
  const inside = (frame: Locator, selector = 'body') =>
    frame.contentFrame().locator(selector).evaluate((element) => ({ height: Math.ceil(document.documentElement.getBoundingClientRect().height), color: getComputedStyle(element).color, font: getComputedStyle(element).fontFamily }));

  test('a block runs in a frame where it stands, its script’s writing in it, as tall as its content within two seconds; one that grows grows its frame to 1,200 px and no further; its colors and font are the board’s, and made again with the theme', async ({ page, board }) => {
    test.setTimeout(60_000);
    seedChanged(board, (tasks) => {
      tasks.t1!.body = ['Before the block.', '', reportingBlock({}), '', '1. A step', '', `   ${GROWING_BLOCK.split('\n').join('\n   ')}`, '', 'After the blocks.'].join('\n');
    });
    const minted = mints(page);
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
    const started = Date.now();
    await expect.poll(async () => (await heightOf(first)) === (await inside(first)).height, { timeout: 2_000 }).toBe(true);
    expect(Date.now() - started).toBeLessThan(2_500);
    // the growing one grows, to 1,200 px and no further
    await expect.poll(() => heightOf(growing), { timeout: 10_000 }).toBeGreaterThan(200);
    await expect.poll(() => heightOf(growing), { timeout: 10_000 }).toBe(1200);
    await page.waitForTimeout(1_000);
    expect(await heightOf(growing)).toBe(1200);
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
    // the theme changed: each frame is made again, under a new ticket, in the new colors
    const before = await first.getAttribute('src');
    const mintedBefore = minted.length;
    await page.evaluate(() => void (document.documentElement.dataset.theme = 'dark'));
    await expect(first).not.toHaveAttribute('src', before!, { timeout: 10_000 });
    expect(minted.length).toBeGreaterThanOrEqual(mintedBefore + 2);
    const dark = await page.evaluate(() => {
      const probe = document.createElement('span');
      document.body.append(probe);
      probe.style.color = 'var(--fg)';
      const fg = getComputedStyle(probe).color;
      probe.remove();
      return fg;
    });
    expect(dark).not.toBe(tokens.fg);
    await expect.poll(async () => (await inside(first)).color, { timeout: 10_000 }).toBe(dark);
  });

  test('the seal from the card: the frame reaches the web over https alone and nothing of the board; a web link pressed opens as a new tab with no opener, and a mailto, a local link and an unasked post open nothing', async ({ board, playwright }) => {
    test.setTimeout(90_000);
    const PUBLIC = 'public.example';
    const browser = await playwright.chromium.launch({ ...(process.env.SHEET_E2E_CHANNEL && { channel: process.env.SHEET_E2E_CHANNEL }), args: [`--host-resolver-rules=MAP ${PUBLIC} 127.0.0.1`] });
    const https = await httpsServer(PUBLIC);
    const http = await httpServer();
    try {
      const httpsOrigin = `https://${PUBLIC}:${https.port}`;
      const links = ['mailto:someone@example.com', `http://localhost:${http.port}/local-link`, 'https://box.tail1234.ts.net/x', `${httpsOrigin}/opened`];
      seedChanged(board, (tasks) => {
        tasks.t1!.body = ['The block:', '', reportingBlock({ links, tries: { page: board.url, https: httpsOrigin, http: `http://${PUBLIC}:${http.port}` }, unasked: `${httpsOrigin}/unasked` })].join('\n');
      });
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      const reports = blockReport(page);
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      const pageUrl = page.url();
      const frame = framesOf(page, 't1');
      await expect(frame).toHaveCount(1, { timeout: 15_000 });
      await expect.poll(() => reports.length, { timeout: 20_000 }).toBe(1);
      const report = reports[0] as Record<string, string | string[]>;
      expect(report.origin).toBe('null');
      for (const name of ['parentDocument', 'topLocationRead', 'localStorage', 'cookie']) expect(report[name], name).toMatch(/^refused: SecurityError/);
      expect(report.windowOpen).toBe('gave null');
      expect(report.pageTasks).toMatch(/^failed: /);
      expect(report.https).toBe('answered 200 ok');
      expect(report.http).toMatch(/^failed: /);
      expect(report.violations).toEqual(expect.arrayContaining([expect.stringMatching(/^connect-src http:\/\/public\.example/), expect.stringMatching(/^connect-src http:\/\/sheet\.localhost/)]));
      // the board's own document holds no element, attribute or script of the block's
      expect(await page.locator('#block, #report, #link-0, [onclick]').count()).toBe(0);
      expect(await page.evaluate(() => [...document.scripts].filter((script) => script.textContent?.includes('sealedFrame')).length)).toBe(0);

      // the unasked post, made right after the frame loaded, opened nothing
      await page.waitForTimeout(1_000);
      expect(context.pages()).toHaveLength(1);
      expect(https.paths).not.toContain('/unasked');

      // presses on the mailto, the local and the tailnet link open nothing; the web link opens one tab, with no opener
      const box = (await frame.boundingBox())!;
      const press = (i: number) => page.mouse.click(box.x + linkPoint(i).x, box.y + linkPoint(i).y);
      for (const i of [0, 1, 2]) await press(i);
      await page.waitForTimeout(1_000);
      expect(context.pages()).toHaveLength(1);
      const opening = context.waitForEvent('page');
      await press(3);
      const tab = await opening;
      await tab.waitForLoadState();
      expect(tab.url()).toBe(`${httpsOrigin}/opened`);
      expect(await tab.evaluate(() => ({ opener: window.opener as unknown, referrer: document.referrer }))).toEqual({ opener: null, referrer: '' });
      await tab.close();
      expect(page.url()).toBe(pageUrl);
      await expect(frame).toHaveAttribute('src', /^http:\/\/sealed-frame\.localhost:/);
      expect(page.frames().some((each) => each.url().startsWith(`${httpsOrigin}`))).toBe(false); // the frame did not follow it
      expect(https.paths.filter((path) => path !== '/favicon.ico').sort()).toEqual(['/ok', '/opened']);
      expect(http.paths).toEqual([]);
      await context.close();
    } finally {
      await browser.close();
      await https.close();
      await http.close();
    }
  });

  test('tags in a sentence draw as their elements and nothing else of a tag does; a placeholder and the transcript’s case are text; 13 blocks draw 12 frames and the last as its source', async ({ page, board }) => {
    test.setTimeout(60_000);
    seedChanged(board, (tasks) => {
      tasks.t1!.body = [TAGS_SENTENCE, '', '<your-token>', '', TO_HUMAN, '', ...Array.from({ length: 13 }, (_, i) => [smallBlock(i + 1), '']).flat()].join('\n');
    });
    const remote: string[] = [];
    page.on('request', (request) => void (new URL(request.url()).hostname.endsWith('example.com') && remote.push(request.url())));
    const minted = mints(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const body = card(page, 't1').locator('[data-task-markdown]');
    const span = body.locator('p span[style]').first();
    await expect(span).toHaveText('red', { timeout: 15_000 });
    expect(await span.evaluate((element) => [getComputedStyle(element).color, (element as HTMLElement).style.position, element.getAttribute('style')])).toEqual(['rgb(204, 0, 0)', '', 'color: rgb(204, 0, 0);']);
    await expect(body.locator('p b')).toHaveText('bold');
    for (const text of ['<span onclick="alert(1)">clicked</span>', '<img src="https://images.example.com/x.png">', '<a href="https://example.com/a">a link</a>', '<your-token>', '<to-human>', '</to-human>']) await expect(body).toContainText(text);
    await expect(body.locator('[onclick], img, a[href^="https://example.com"]')).toHaveCount(0);
    await expect(body.locator('[data-streamdown="strong"]')).toHaveText('bold');
    await expect(body.locator('iframe')).toHaveCount(12, { timeout: 15_000 });
    const notRun = body.locator('[data-frame-not-run]');
    await expect(notRun).toHaveCount(1);
    await expect(notRun).toContainText('Not run here.');
    await expect(notRun.locator('code')).toHaveText(smallBlock(13));
    expect(minted).toHaveLength(12);
    await page.waitForTimeout(1_000);
    expect(remote).toEqual([]);
  });

  test('a frame scrolled well out of view is unmounted and made again on its return, under a new ticket, and reports its height', async ({ page, board }) => {
    test.setTimeout(60_000);
    seedChanged(board, (tasks) => {
      tasks.t1!.body = [reportingBlock({}), '', ...Array.from({ length: 150 }, (_, i) => [`Paragraph ${i + 1} of the long body.`, '']).flat(), 'The end of the body.'].join('\n');
    });
    const minted = mints(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const frame = framesOf(page, 't1');
    await expect(frame).toHaveCount(1, { timeout: 15_000 });
    await expect.poll(() => heightOf(frame), { timeout: 10_000 }).toBeGreaterThan(16);
    const first = await frame.getAttribute('src');
    await card(page, 't1').getByText('The end of the body.').scrollIntoViewIfNeeded();
    await expect(frame).toHaveCount(0, { timeout: 10_000 });
    await card(page, 't1').getByText('Paragraph 1 of the long body.').scrollIntoViewIfNeeded();
    await expect(frame).toHaveCount(1, { timeout: 10_000 });
    await expect(frame).not.toHaveAttribute('src', first!);
    expect(minted).toHaveLength(2);
    await expect(frame.contentFrame().locator('#report')).toContainText('"done":true', { timeout: 15_000 });
    await expect.poll(async () => (await heightOf(frame)) === (await inside(frame)).height, { timeout: 5_000 }).toBe(true);
  });

  test('a frame whose ticket answers 404 is minted again once and then reports; one whose host never serves it is drawn as its source after its second wait', async ({ page, board }) => {
    test.setTimeout(90_000);
    seedChanged(board, (tasks) => {
      tasks.t1!.body = reportingBlock({});
    });
    let served = 0;
    let refuseAll = false;
    await page.route(
      (url) => url.hostname === 'sealed-frame.localhost',
      (route) => {
        served += 1;
        return refuseAll || served === 1 ? route.fulfill({ status: 404, body: '' }) : route.continue();
      },
    );
    const minted = mints(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const frame = framesOf(page, 't1');
    await expect(frame).toHaveCount(1, { timeout: 15_000 });
    await expect(frame.contentFrame().locator('#report')).toContainText('"done":true', { timeout: 30_000 });
    expect(minted).toHaveLength(2);
    expect(await frame.evaluate((element) => [element.hasAttribute('srcdoc'), element.getAttribute('src')!.startsWith('http://sealed-frame.localhost:')])).toEqual([false, true]);

    refuseAll = true;
    await row(page, 't2').click();
    await expect(card(page, 't2')).toBeVisible();
    await row(page, 't1').click();
    const notRun = card(page, 't1').locator('[data-frame-not-run]');
    await expect(notRun).toHaveCount(1, { timeout: 30_000 });
    await expect(notRun.locator('code')).toContainText('<div id="block"');
    await expect(framesOf(page, 't1')).toHaveCount(0);
    expect(minted).toHaveLength(4);
  });
});

// The Task Board's B7, M7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M7's Proves; Z.k, Z.l, Y13,
// Y23, Y32, Y35, K38 to K41): the person attaches on the page, over the stand-in. A picked or pasted file is staged at
// once (`POST /api/tasks/files`, the stand-in's `task stage -` copying it into its store) and carried by the next act.
// The pin's door steps with files name the picture its `stage` step stages (28 bytes of PNG, `pinStaged`), under the
// names the steps give, so a line the page builds from it is a line the stand-in replays. A press of Attach opens the
// browser's chooser, which the test answers.
test.describe('the person attaches (B7 M7)', () => {
  const SHOT = pinStaged('shot.png');
  const tile = (page: Page, id: string, name: string) => card(page, id).locator(`[data-attaching-file="${name}"]`);
  const stagings = (page: Page) => {
    const sent: number[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/tasks/files' && request.method() === 'POST') sent.push(request.postDataBuffer()?.length ?? 0);
    });
    return sent;
  };
  const actsSent = (page: Page) => {
    const sent: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/tasks/act') sent.push(request.postData() ?? '');
    });
    return sent;
  };
  async function pick(page: Page, id: string, files: { name: string; mimeType: string; buffer: Buffer }[]): Promise<void> {
    const chooser = page.waitForEvent('filechooser');
    await press(page, id, 'Attach').click();
    await (await chooser).setFiles(files);
  }
  // a paste into the note field, as the engine hands it a picture from the clipboard
  async function paste(page: Page, id: string, bytes: Buffer): Promise<void> {
    await field(page, id).evaluate((element, data) => {
      const pasted = new DataTransfer();
      pasted.items.add(new File([new Uint8Array(data)], 'image.png', { type: 'image/png' }));
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: pasted, bubbles: true, cancelable: true }));
    }, [...bytes]);
  }
  const stagedCalls = (mawsd: Mawsd) => mawsd.board.heard().filter((call) => call.argv.join(' ') === 'task stage -');
  const held = (mawsd: Mawsd, file: { id: string; extension: string }) => readFileSync(join(mawsd.home, 'tasks', 'files', `${file.id}.${file.extension}`));
  const storeT1 = (mawsd: Mawsd) => (JSON.parse(mawsd.board.store()!) as { tasks: Record<string, { state: string; comments: { by: unknown; text: string }[]; outcomes: { form?: number; text: string; files?: unknown[] }[] }> }).tasks.t1!;

  test.describe('a comment with a picture', () => {
    test.use({ boardSet: 7, boardOptions: { store: 'comment-by-the-human-with-a-file', side: 'before', targets: { [ASKER]: RUNNING } } });

    test('a picture picked is staged at once, its tile named; Comment with words hands the door one comment line naming it, and within two seconds the comment and its picture are in the card’s history', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await pick(page, 't1', [{ name: 'shot.png', mimeType: 'image/png', buffer: SHOT.data }]);
      await expect(tile(page, 't1', 'shot.png')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
      expect(stagedCalls(board)).toHaveLength(1);
      expect(held(board, SHOT).equals(SHOT.data), 'the stand-in’s stage received its bytes').toBe(true);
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

    test('a picture pasted into the note field is attached as pasted-1.png', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await paste(page, 't1', SHOT.data);
      await expect(tile(page, 't1', 'pasted-1.png')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
      expect(stagedCalls(board)).toHaveLength(1);
      await expect(field(page, 't1')).toHaveValue('');
    });

    test('with a file staged and no words Comment can be pressed: the door is handed a comment whose text is empty and whose files name it, and the history shows the picture with no text (Y13); with no file and no words it cannot', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await expect(press(page, 't1', 'Comment')).toBeDisabled();
      await pick(page, 't1', [{ name: 'shot.png', mimeType: 'image/png', buffer: SHOT.data }]);
      await expect(tile(page, 't1', 'shot.png')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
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

    test('a text file, and a picture one byte past 16 MiB, each show their sentence on the tile, and no byte of either was sent', async ({ page, board }) => {
      const sent = stagings(page);
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      const huge = Buffer.concat([SHOT.data, Buffer.alloc(16 * 1024 * 1024 + 1 - SHOT.data.length)]);
      await pick(page, 't1', [
        { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('the steps, as notes') },
        { name: 'huge.png', mimeType: 'image/png', buffer: huge },
      ]);
      await expect(tile(page, 't1', 'notes.txt')).toHaveAttribute('data-attaching-state', 'refused', { timeout: 10_000 });
      await expect(tile(page, 't1', 'notes.txt')).toContainText('Not a picture or a video the board takes.');
      await expect(tile(page, 't1', 'huge.png')).toHaveAttribute('data-attaching-state', 'refused', { timeout: 10_000 });
      await expect(tile(page, 't1', 'huge.png')).toContainText('Larger than 16 MB.');
      expect(sent).toEqual([]);
      expect(stagedCalls(board)).toEqual([]);
    });

    test('an act the stand-in was told to fail is offered again, and its second line is byte for byte the first, its files among it', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await pick(page, 't1', [{ name: 'shot.png', mimeType: 'image/png', buffer: SHOT.data }]);
      await expect(tile(page, 't1', 'shot.png')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
      board.board.stage('comment-by-the-human-with-a-file');
      board.board.fail(1);
      await field(page, 't1').fill('this is what I see');
      await press(page, 't1', 'Comment').click();
      await expect(card(page, 't1').locator('[data-task-not-sent]')).toBeVisible({ timeout: 10_000 });
      await press(page, 't1', 'Send again').click();
      await expect.poll(() => board.board.acts().length).toBe(2);
      const [first, second] = board.board.acts();
      expect(second!.stdin).toBe(first!.stdin);
      expect(lineOf(second!)).toMatchObject({ act: 'comment', files: [{ id: SHOT.id, name: 'shot.png' }] });
      await expect(card(page, 't1').locator('[data-task-not-sent]')).toHaveCount(0, { timeout: 10_000 });
      expect(storeT1(board).comments).toHaveLength(1);
    });

    test('a lost answer across an older door: the line is held, not sent, while the door takes no files, and goes once as its bytes when it does (Y35, K41)', async ({ page, board, playSet }) => {
      test.setTimeout(150_000);
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await pick(page, 't1', [{ name: 'shot.png', mimeType: 'image/png', buffer: SHOT.data }]);
      await expect(tile(page, 't1', 'shot.png')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
      board.board.stage('comment-by-the-human-with-a-file');
      await loseNextAnswer(page, board);
      const sent = actsSent(page);
      await field(page, 't1').fill('this is what I see');
      await press(page, 't1', 'Comment').click();
      await expect(card(page, 't1').locator('[data-task-not-sent]')).toBeVisible({ timeout: 10_000 });
      expect(storeT1(board).comments, 'the door applied it').toHaveLength(1);
      const line = lines(board.board.acts()[0]!)[0]!;

      // the daemon back over a door of the set's version 6: the card waits, and no line for it goes
      await board.stop();
      playSet(6);
      await board.restart();
      await boardRead(page, (read) => read.ok, 30_000);
      await expect(card(page, 't1').locator('[data-task-waiting]')).toHaveText('Waiting to send: the board here can’t take files right now.', { timeout: 10_000 });
      await expect(press(page, 't1', 'Send again')).toHaveCount(0);
      for (const name of ['Done', 'Comment', 'Decline']) await expect(press(page, 't1', name)).toHaveCount(0);
      await boardRead(page, (read) => read.ok, 20_000); // a second read at 6 with the card as it was
      expect(sent, 'only the first went, which the page saw fail').toHaveLength(1);
      expect(board.board.acts()).toHaveLength(1);

      // back at 7 and read again: the same bytes go once, answered with the first verdict
      await board.stop();
      playSet(7);
      board.board.stage('comment-by-the-human-with-a-file');
      await board.restart();
      await expect.poll(() => board.board.acts().length, { timeout: 30_000 }).toBe(2);
      expect(lines(board.board.acts()[1]!)).toEqual([line]);
      await expect(card(page, 't1').locator('[data-task-waiting]')).toHaveCount(0, { timeout: 10_000 });
      await expect(press(page, 't1', 'Comment')).toBeVisible({ timeout: 10_000 });
      expect(sent).toHaveLength(2);
      expect(sent.every((body) => body.includes('"files":[')), 'no line under its key went without its files').toBe(true);
      expect(storeT1(board).comments, 'one comment').toHaveLength(1);
    });
  });

  test.describe('a done with a video', () => {
    test.use({ boardSet: 7, boardOptions: { store: 'done-with-a-staged-file', side: 'before', targets: { [ASKER]: RUNNING } } });

    test('a done with a video picked and no note is applied; the store holds the file on the outcome, its form 3', async ({ page, board }) => {
      const RUN = media('run.mp4');
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await pick(page, 't1', [{ name: 'run.mp4', mimeType: 'video/mp4', buffer: RUN.data }]);
      await expect(tile(page, 't1', 'run.mp4')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
      expect(held(board, RUN).equals(RUN.data)).toBe(true);
      // the pin's done with a staged file, made the done with this video and no note
      stageChangedStep(board.home, 'done-with-a-staged-file', (step, after) => {
        const pinned = JSON.parse(step.stdin!.trim()) as Record<string, unknown>;
        step.stdin = `${JSON.stringify({ ...pinned, text: '', files: [{ id: RUN.id, name: 'run.mp4' }] })}\n`;
        const t1 = after.tasks.t1 as { closed: { text: string }; outcomes: { text: string; files: unknown[] }[] };
        t1.closed.text = '';
        t1.outcomes[0]!.text = '';
        t1.outcomes[0]!.files = [recordOf(RUN)];
      });
      await press(page, 't1', 'Done').click();
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'done', task: 't1', revision: 1, text: '', wake: null, files: [{ id: RUN.id, name: 'run.mp4' }] });
      await expect(card(page, 't1').locator('[data-task-closing="done"]')).toBeVisible({ timeout: 10_000 });
      const t1 = storeT1(board);
      expect(t1.state).toBe('done');
      expect(t1.outcomes[0]).toMatchObject({ form: 3, files: [recordOf(RUN)] });
      await expect(card(page, 't1').locator(`[data-task-closing="done"] [data-attached-file="${RUN.id}"]`)).toBeVisible({ timeout: 10_000 });
    });
  });

  test.describe('a done whose file the store no longer holds', () => {
    test.use({ boardSet: 7, boardOptions: { store: 'file-missing', side: 'before', targets: { [ASKER]: RUNNING } } });

    test('a done answered file-missing draws its note, the tiles gone and the note kept (K39)', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await pick(page, 't1', [{ name: 'proof.png', mimeType: 'image/png', buffer: SHOT.data }]);
      await expect(tile(page, 't1', 'proof.png')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
      board.board.stage('file-missing');
      await field(page, 't1').fill('rotated');
      await press(page, 't1', 'Done').click();
      await expect(card(page, 't1').locator('[data-task-stale]')).toHaveText('A file was no longer held, so nothing was applied. Attach it again, then choose again.', { timeout: 10_000 });
      await expect(card(page, 't1').locator('[data-attaching-file]')).toHaveCount(0);
      await expect(field(page, 't1')).toHaveValue('rotated');
      expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'done', text: 'rotated', files: [{ id: SHOT.id, name: 'proof.png' }] });
    });
  });

  test.describe('both must take files (Y23)', () => {
    test.use({ boardSet: 6, boardOptions: { store: 'comment-by-the-human-with-a-file', side: 'before', targets: { [ASKER]: RUNNING } } });

    test('with the stand-in at 6 no Attach is drawn and a paste attaches nothing; moved to 7 and read again on a new connection, Attach is offered', async ({ page, board, playSet }) => {
      test.setTimeout(120_000);
      const sent = stagings(page);
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await expect(field(page, 't1')).toBeVisible({ timeout: 10_000 });
      await boardRead(page, (read) => read.ok, 20_000);
      await expect(press(page, 't1', 'Attach')).toHaveCount(0);
      await paste(page, 't1', SHOT.data);
      await expect(card(page, 't1').locator('[data-attaching-file]')).toHaveCount(0);
      await board.stop();
      playSet(7);
      await board.restart();
      await expect(press(page, 't1', 'Attach')).toBeVisible({ timeout: 30_000 });
      expect(sent).toEqual([]);
      expect(stagedCalls(board)).toEqual([]);
    });
  });
});

// The Task Board's B7, M8 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M8's Decisions; Z.o): the
// page's pictures of the built files, frames and attaching for the owner's eye, each wide (1280 px: the list beside the
// card) and narrow (480 px: the card alone), in the light theme, and the frame in the dark one too. Each is written under
// the suite's output directory, in `b7-pictures/`, named by surface, width, theme and subject; the gate keeps it with the
// run's reports (gate.yml's e2e upload, under --evidence or a failure), and none is committed. What a picture shows is
// asserted before it is taken.
test.describe('the pictures for the owner (B7, M8; Z.o)', () => {
  const WIDTHS = { wide: { width: 1280, height: 860 }, narrow: { width: 480, height: 900 } } as const;
  type Width = keyof typeof WIDTHS;
  const shot = (page: Page, width: Width, look: 'light' | 'dark', subject: string) =>
    page.screenshot({ path: join(test.info().project.outputDir, 'b7-pictures', `page-${width}-${look}-${subject}.png`), animations: 'disabled', caret: 'hide' });
  // the root's theme set (C1's signal, which every frame follows)
  const theme = (page: Page, name: 'light' | 'dark') => page.evaluate((next) => void (document.documentElement.dataset.theme = next), name);
  const CONSOLE = media('console.png');
  const AFTER = media('console.png', 'after.png'); // the same bytes under a second name: a second thumbnail in the row
  const RUN = media('run.webm');
  const GONE = { id: 'f'.repeat(64), name: 'gone.png', kind: 'image/png', bytes: 512 };
  const AGENT = { agent: null, alias: 'importer', session: ASKER };
  const seed = (mawsd: Mawsd) =>
    storeWithFiles(mawsd.home, [CONSOLE, RUN], (tasks) => {
      Object.assign(tasks.t1!, {
        body: PICTURES_BODY,
        files: [recordOf(CONSOLE), recordOf(AFTER), recordOf(RUN)],
        comments: [{ at: '2026-11-27T16:05:00.000Z', by: AGENT, files: [recordOf(CONSOLE)], n: 1, outcome: null, seq: 2, text: 'the page after step 2' }],
      });
      Object.assign(tasks.t2!, { body: ['Thirteen blocks: the last is not run.', '', ...Array.from({ length: 13 }, (_, i) => [smallBlock(i + 1), '']).flat()].join('\n'), files: [GONE] });
      tasks.t3 = { ...tasks.t2!, id: 't3', title: 'Proof of the rotation', state: 'done', body: '', files: [], closed: { at: '2026-11-27T16:10:00.000Z', how: 'done', seq: 3, text: 'rotated' }, outcomes: [{ at: '2026-11-27T16:10:00.000Z', endedLine: null, files: [recordOf(CONSOLE)], form: 3, key: 't3.1', kind: 'done', revision: 1, send: null, seq: 3, shown: null, text: 'rotated', wake: false }] };
    });
  const body = (page: Page, id: string) => card(page, id).locator('[data-task-markdown]');
  const attached = (page: Page, id: string) => card(page, id).getByRole('group', { name: 'Attached' });
  /** A task's address opened and paired wide, where the list stands beside the card, then at `width`: at 480 px the card stands alone. */
  const openAt = async (page: Page, mawsd: Mawsd, width: Width, path: string) => {
    await page.setViewportSize(WIDTHS.wide);
    await open(page, mawsd, path);
    await page.setViewportSize(WIDTHS[width]);
  };
  /** t1's body drawn whole: its picture read, its frame reporting its height, its coloured word. */
  const bodyDrawn = async (page: Page) => {
    await expect(body(page, 't1').locator('li').first().locator('[data-attached-as="placed"] img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    const frame = body(page, 't1').locator('iframe');
    await expect(frame).toHaveCount(1, { timeout: 15_000 });
    await expect.poll(() => frame.evaluate((element) => Math.round(element.getBoundingClientRect().height)), { timeout: 10_000 }).toBeGreaterThan(40);
    await expect(frame.contentFrame().locator('table')).toContainText('rotated');
    await expect(body(page, 't1').locator('p span[style]')).toHaveText('active');
  };

  test.describe('files and frames on a card', () => {
    test.use({ boardSet: 7, boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });

    for (const width of ['wide', 'narrow'] as const) {
      test(`${width}: a body with a picture between two steps, a frame and a coloured word, in both themes; the row of unplaced files; a picture at full size; a video’s tile and the video playing; a comment’s files`, async ({ page, board }) => {
        test.setTimeout(90_000);
        seed(board);
        await openAt(page, board, width, '/tasks/t1');
        await theme(page, 'light'); // whatever the browser's own preference
        await bodyDrawn(page);
        const frame = body(page, 't1').locator('iframe');
        const scheme = () => frame.contentFrame().locator('body').evaluate((element) => getComputedStyle(element).colorScheme);
        await expect.poll(scheme, { timeout: 10_000 }).toBe('light');
        await body(page, 't1').locator('li').first().scrollIntoViewIfNeeded();
        await shot(page, width, 'light', '1-body-picture-frame-word');
        // the frame made again in the dark theme, in its colours
        const lightSrc = await frame.getAttribute('src');
        await theme(page, 'dark');
        await expect(frame).not.toHaveAttribute('src', lightSrc!, { timeout: 10_000 });
        await expect(frame.contentFrame().locator('table')).toContainText('rotated', { timeout: 10_000 });
        await expect.poll(scheme, { timeout: 10_000 }).toBe('dark');
        await shot(page, width, 'dark', '1-body-picture-frame-word');
        await theme(page, 'light');
        await expect.poll(scheme, { timeout: 10_000 }).toBe('light');

        // the row of unplaced files under Attached: a second picture and the video's tile
        await expect(attached(page, 't1').locator('[data-attached-file]')).toHaveCount(2);
        await expect(attached(page, 't1').locator(`[data-attached-file="${AFTER.id}"] img`)).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
        const tile = attached(page, 't1').getByRole('button', { name: 'Play run.webm' });
        await tile.scrollIntoViewIfNeeded();
        await shot(page, width, 'light', '2-unplaced-row-and-video-tile');
        await tile.click();
        const video = attached(page, 't1').locator('video');
        await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
        await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
        await shot(page, width, 'light', '3-video-playing');

        // a comment's files under its words
        const comment = card(page, 't1').locator('[data-task-event="agent"]');
        await expect(comment.locator(`[data-attached-file="${CONSOLE.id}"] img`)).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
        await comment.scrollIntoViewIfNeeded();
        await shot(page, width, 'light', '4-comment-with-a-file');

        // the picture at full size
        const picture = body(page, 't1').locator('li').first().getByRole('button', { name: 'the console' });
        await picture.scrollIntoViewIfNeeded();
        await picture.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toContainText('console.png');
        await expect(dialog.locator('img')).toHaveAttribute('src', /^blob:/);
        await expect.poll(() => dialog.locator('img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
        await shot(page, width, 'light', '5-picture-at-full-size');
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
      });

      test(`${width}: a done with a file; a file that can’t be shown (K34) and a block not run (K37)`, async ({ page, board }) => {
        test.setTimeout(90_000);
        seed(board);
        await openAt(page, board, width, '/tasks/t2');
        await theme(page, 'light');
        const notRun = body(page, 't2').locator('[data-frame-not-run]');
        await expect(notRun).toContainText('Not run here.', { timeout: 15_000 });
        await expect(body(page, 't2').locator('iframe')).toHaveCount(12, { timeout: 15_000 });
        await expect(attached(page, 't2').locator('[data-attached-cannot]')).toHaveText('gone.pngThis file can’t be shown here.', { timeout: 20_000 });
        await notRun.scrollIntoViewIfNeeded();
        await shot(page, width, 'light', '6-block-not-run-and-file-not-shown');

        await page.goto(`${board.url}/tasks/t3`);
        await theme(page, 'light');
        const closing = card(page, 't3').locator('[data-task-closing="done"]');
        await expect(closing).toContainText('rotated', { timeout: 20_000 });
        await expect(closing.locator(`[data-attached-file="${CONSOLE.id}"] img`)).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
        await closing.scrollIntoViewIfNeeded();
        await shot(page, width, 'light', '7-done-with-a-file');
      });
    }
  });

  test.describe('attaching', () => {
    test.use({ boardSet: 7, boardOptions: { store: 'comment-by-the-human-with-a-file', side: 'before', targets: { [ASKER]: RUNNING } } });
    const SHOT = pinStaged('shot.png');

    for (const width of ['wide', 'narrow'] as const) {
      test(`${width}: the note field with a staged picture and a refused file`, async ({ page, board }) => {
        await openAt(page, board, width, '/tasks/t1');
        const chooser = page.waitForEvent('filechooser');
        await press(page, 't1', 'Attach').click();
        await (await chooser).setFiles([
          { name: 'shot.png', mimeType: 'image/png', buffer: SHOT.data },
          { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('the steps, as notes') },
        ]);
        const tile = (name: string) => card(page, 't1').locator(`[data-attaching-file="${name}"]`);
        await expect(tile('shot.png')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
        await expect(tile('notes.txt')).toHaveAttribute('data-attaching-state', 'refused', { timeout: 10_000 });
        await expect(tile('notes.txt')).toContainText('Not a picture or a video the board takes.');
        await field(page, 't1').fill('this is what I see');
        await theme(page, 'light');
        await field(page, 't1').scrollIntoViewIfNeeded();
        await shot(page, width, 'light', '8-note-field-staged-and-refused');
      });
    }
  });
});

// The Task Board's B8, M3 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M3's Proves; E.i, E.j, E.k, E.m;
// K43 to K52, L16 to L23): the Later tab, Defer and Move to Open on the page, over the stand-in playing the set's version
// 8 and staged with the pin's own `defer-*`, `undefer` and `done-on-a-deferred` steps. The stand-in applies a step only
// for its own staged line, so "Pick a date…" and "No date" are the cases it applies; "Tomorrow" and "Next week" are judged
// on the request it heard, which no step stages (it answers exit 1, and the card draws the act not sent).
const PIN_DAY = '2099-12-10'; // the pin's deferral's day: a Thursday, of a year not this one
const deferMenu = (page: Page, id: string) => page.locator(`[data-task-defer-menu="${id}"]`);
const tabNames = (page: Page) => page.getByRole('tab').allTextContents();
const tab = (page: Page, name: 'Open' | 'Later' | 'Closed') => page.getByRole('tab', { name: new RegExp(`^${name}`) });
const deferred = (page: Page, id: string) => card(page, id).locator('[data-task-deferred]');
/** A control the card does not offer: not drawn, or drawn and not pressable. */
const notOffered = async (control: Locator, what: string) => expect.poll(async () => (await control.count()) === 0 || (await control.isDisabled()), { message: what, timeout: 10_000 }).toBe(true);
/** Defer's menu opened on a card, its days read when it opened. */
async function openDefer(page: Page, id: string): Promise<Locator> {
  await press(page, id, 'Defer').click();
  await expect(deferMenu(page, id)).toBeVisible();
  return deferMenu(page, id);
}
/** "Pick a date…" chosen, `day` typed into the field, and the menu's own Defer pressed, unless `send` is false. */
async function pickDay(page: Page, id: string, day: string, send = true): Promise<void> {
  const menu = await openDefer(page, id);
  await menu.locator('[data-task-defer="pick"]').click();
  await page.getByLabel('The day it comes back', { exact: true }).fill(day);
  if (send) await menu.locator('[data-task-defer-pick]').getByRole('button', { name: 'Defer', exact: true }).click();
}
/** Every act the page posted whose line is a defer or an undefer. */
const deferralsSent = (page: Page) => {
  const sent: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/tasks/act' && /"act":"(un)?defer"/.test(request.postData() ?? '')) sent.push(request.postData()!);
  });
  return sent;
};
type SetRead = { ok: boolean; defers?: boolean; board?: { set?: number } };
const atSet = (set: number) => (read: SetRead) => read.ok && read.board?.set === set;

test.describe('Later, Defer and Move to Open (B8, M3)', () => {
  test.use({ boardSet: 8, boardOptions: { store: 'defer-to-a-day', side: 'before', targets: { [ASKER]: RUNNING } } });

  test.describe('a deferred blocking task', () => {
    test.use({ boardOptions: { store: 'defer-blocking-wake-null', side: 'after', targets: { [ASKER]: RUNNING } } });

    test('the tabs are three, each of Open and Later with its count; the task is under Later with its day, and neither the Open tab nor the title counts it; its address opens it under Later (K43, K47, K48, E.m)', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board);
      await expect.poll(() => tabNames(page), { timeout: 10_000 }).toEqual(['Open1', 'Later1', 'Closed']);
      await expect(page).toHaveTitle('Tasks'); // t1, the one blocking task, is deferred
      await expect(row(page, 't1'), 'not under Open').toHaveCount(0);
      await tab(page, 'Later').click();
      await expect(row(page, 't1').locator('[data-task-until]')).toContainText('until Dec 10');
      await expect(row(page, 't2')).toHaveCount(0);

      await page.goto(`${board.url}/tasks/t1`);
      await expect(deferred(page, 't1')).toContainText('Deferred until Thu, Dec 10', { timeout: 20_000 });
      await expect(tab(page, 'Later')).toHaveAttribute('aria-selected', 'true');
      await expect(row(page, 't1')).toBeVisible();
      await expect(deferred(page, 't1').getByRole('button', { name: 'Move to Open' })).toBeEnabled();
    });

    test('the day’s turn: the stand-in’s date moved to the task’s day and no line sent, the task is under Open within the page’s reading interval, counted and in the title (K51)', async ({ page, board, playToday }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board);
      await expect.poll(() => tabNames(page), { timeout: 10_000 }).toEqual(['Open1', 'Later1', 'Closed']);
      await expect(page).toHaveTitle('Tasks');
      playToday(PIN_DAY);
      const by = Date.now() + 4_000 + 2_000; // BOARD_EVERY_MS, and a read's own time
      await expect(tab(page, 'Open')).toHaveText('Open2', { timeout: by - Date.now() });
      await expect(row(page, 't1')).toBeVisible();
      await expect(page).toHaveTitle('(1) Tasks');
      await expect(tab(page, 'Later')).toHaveText('Later0');
      expect(board.board.acts(), 'no line was sent').toEqual([]);
    });
  });

  test('“Pick a date…” with the pin’s day typed sends nothing until Defer is pressed, then one line; within two seconds the task is under Later, its card says until when, its history the deferral; the list stays on Open (K45, K48, K49, K52; L23)', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await row(page, 't2').click();
    await expect(press(page, 't2', 'Defer')).toBeEnabled({ timeout: 10_000 });
    await expect(card(page, 't2').getByRole('checkbox'), 'a running asker: no box, so the line carries null').toHaveCount(0);
    board.board.stage('defer-to-a-day');
    await field(page, 't2').fill('after the release');
    await pickDay(page, 't2', PIN_DAY, false);
    expect(board.board.acts(), 'nothing sent before Defer').toEqual([]);
    await deferMenu(page, 't2').locator('[data-task-defer-pick]').getByRole('button', { name: 'Defer', exact: true }).click();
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

  test('“No date” sends one line at once, its `until` null; the row and the card say no date (K45, K47, K48)', async ({ page, board }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t2');
    board.board.stage('defer-no-date');
    const menu = await openDefer(page, 't2');
    await menu.locator('[data-task-defer="no-date"]').click();
    await expect.poll(() => board.board.acts().length).toBe(1);
    expect(lineOf(board.board.acts()[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'defer', task: 't2', revision: 1, text: '', until: null, wake: null });
    await expect(deferred(page, 't2')).toContainText('Deferred, no date', { timeout: 10_000 });
    await expect(card(page, 't2').locator('[data-task-event="deferred"]')).toContainText('deferred it, no date');
    await tab(page, 'Later').click();
    await expect(row(page, 't2').locator('[data-task-until]')).toHaveText('no date');
  });

  for (const [choice, label] of [
    ['tomorrow', 'Tomorrow'],
    ['next-week', 'Next week'],
  ] as const) {
    test(`“${label}” sends one line whose day is the one the menu showed beside it, from the browser’s own date (K45)`, async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t2');
      await expect(press(page, 't2', 'Defer')).toBeEnabled({ timeout: 10_000 });
      const menu = await openDefer(page, 't2');
      // the day after the browser's date, and the first Monday after it, as the browser's calendar has them
      const days = await page.evaluate(() => {
        const now = new Date();
        const on = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
        const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const shown = (d: Date) => new Intl.DateTimeFormat('en-US', d.getFullYear() === now.getFullYear() ? { weekday: 'short', month: 'short', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(d);
        const tomorrow = on(1);
        const nextWeek = on((8 - now.getDay()) % 7 || 7);
        return { tomorrow: { day: key(tomorrow), shown: shown(tomorrow) }, 'next-week': { day: key(nextWeek), shown: shown(nextWeek) } };
      });
      const item = menu.locator(`[data-task-defer="${choice}"]`);
      await expect(item).toHaveText(`${label}${days[choice].shown}`);
      await item.click();
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'defer', task: 't2', revision: 1, text: '', until: days[choice].day, wake: null });
    });
  }

  test.describe('for a stopped asker (L19)', () => {
    test.use({ boardOptions: { store: 'defer-to-a-day', side: 'before', targets: { [ASKER]: STOPPED } } });

    test('the menu’s box is its own: untouched, the deferral carries false; a Done afterwards still carries the card’s box, ticked', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      const box = card(page, 't1').getByRole('checkbox', { name: 'Wake session 5eed0000' });
      await expect(box, 'a blocking task: ticked').toBeChecked({ timeout: 10_000 });
      board.board.stage('defer-blocking-wake-null');
      const menu = await openDefer(page, 't1');
      await expect(menu.locator('[data-task-defer-wake]')).toHaveAttribute('aria-checked', 'false');
      await expect(menu.locator('[data-task-defer-wake]')).toHaveText('Wake session 5eed0000 to tell it');
      await menu.locator('[data-task-defer="pick"]').click();
      await page.getByLabel('The day it comes back', { exact: true }).fill(PIN_DAY);
      await menu.locator('[data-task-defer-pick]').getByRole('button', { name: 'Defer', exact: true }).click();
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'defer', task: 't1', until: PIN_DAY, wake: false });
      await expect(deferred(page, 't1')).toBeVisible({ timeout: 10_000 });
      await expect(box, 'the card’s box unmoved').toBeChecked();
      await press(page, 't1', 'Done').click();
      await expect.poll(() => board.board.acts().length).toBe(2);
      expect(lineOf(board.board.acts()[1]!)).toMatchObject({ act: 'done', task: 't1', wake: true });
    });

    test('the menu’s box ticked: the deferral carries true, and the card’s box is as it was', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      const box = card(page, 't1').getByRole('checkbox', { name: 'Wake session 5eed0000' });
      await expect(box).toBeChecked({ timeout: 10_000 });
      await box.click(); // the card's own box cleared: the menu's is not read from it
      await expect(box).not.toBeChecked();
      board.board.stage('defer-blocking-wake-null');
      const menu = await openDefer(page, 't1');
      await menu.locator('[data-task-defer-wake]').click();
      await expect(menu.locator('[data-task-defer-wake]'), 'the menu stays').toHaveAttribute('aria-checked', 'true');
      await menu.locator('[data-task-defer="pick"]').click();
      await page.getByLabel('The day it comes back', { exact: true }).fill(PIN_DAY);
      await menu.locator('[data-task-defer-pick]').getByRole('button', { name: 'Defer', exact: true }).click();
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'defer', task: 't1', until: PIN_DAY, wake: true });
      await expect(deferred(page, 't1')).toBeVisible({ timeout: 10_000 });
      await expect(box).not.toBeChecked();
    });
  });

  test.describe('a deferred task', () => {
    test.use({ boardOptions: { store: 'undefer', side: 'before', targets: { [ASKER]: RUNNING } } });

    test('Move to Open hands the door one undefer line and nothing else; within two seconds the task is under Open and counted (K48, E.j)', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t2');
      await expect(tab(page, 'Later')).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
      await expect(tab(page, 'Open')).toHaveText('Open1');
      board.board.stage('undefer');
      await deferred(page, 't2').getByRole('button', { name: 'Move to Open' }).click();
      const by = Date.now() + 2_000;
      await expect.poll(() => board.board.acts().length).toBe(1);
      const call = board.board.acts()[0]!;
      expect(lines(call)).toHaveLength(1);
      expect(lineOf(call)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'undefer', task: 't2' });
      await expect(tab(page, 'Open')).toHaveText('Open2', { timeout: Math.max(1, by - Date.now()) });
      await expect(tab(page, 'Later')).toHaveText('Later0');
      await expect(deferred(page, 't2')).toHaveCount(0);
      await expect(page.locator('[data-task-second]'), 'an applied undefer says nothing').toHaveCount(0);
      await tab(page, 'Open').click();
      await expect(row(page, 't2')).toBeVisible();
    });

    test('a Done on its card closes it as from Open', async ({ page, board }) => {
      board.board.replace('done-on-a-deferred', 'before');
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t2');
      await expect(deferred(page, 't2')).toBeVisible({ timeout: 10_000 });
      board.board.stage('done-on-a-deferred');
      await field(page, 't2').fill('rotated');
      await press(page, 't2', 'Done').click();
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'done', task: 't2', revision: 1, text: 'rotated', wake: null });
      await expect(card(page, 't2').locator('[data-task-closing="done"]')).toContainText('Done by you', { timeout: 10_000 });
      await expect(tab(page, 'Later')).toHaveText('Later0');
    });

    test('a lost connection hides nothing: Later and its task stay, and its card offers no Move to Open until a read of the new connection says the door takes one; read from a door at 7, the tabs are two and the task is under Open (L16)', async ({ page, board, playSet }) => {
      test.setTimeout(150_000);
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board);
      await tab(page, 'Later').click();
      await row(page, 't2').click();
      const move = deferred(page, 't2').getByRole('button', { name: 'Move to Open' });
      await expect(move).toBeEnabled({ timeout: 10_000 });
      const sent = deferralsSent(page);
      const same = async (what: string) => {
        expect(await tabNames(page), what).toEqual(['Open1', 'Later1', 'Closed']);
        await expect(tab(page, 'Later')).toHaveAttribute('aria-selected', 'true');
        await expect(row(page, 't2')).toBeVisible();
        await expect(deferred(page, 't2')).toBeVisible();
        await expect(move).toHaveCount(0);
        await expect(press(page, 't2', 'Defer')).toHaveCount(0);
      };

      // the connection dropped
      let reads = await holdReads(page);
      await board.stop();
      await expect(move).toHaveCount(0, { timeout: 15_000 });
      await same('the connection dropped');
      // back, its first board read held
      let heldBefore = reads.held();
      await board.restart();
      await expect.poll(() => reads.held(), { timeout: 20_000 }).toBeGreaterThan(heldBefore);
      await same('back, its first read held');
      // released from a door at 8: offered again
      const eight = boardRead(page, atSet(8), 20_000);
      await reads.release();
      await eight;
      await expect(move).toBeEnabled({ timeout: 10_000 });

      // again, released from a door at 7: two tabs, the picked tab Open, the task under it
      reads = await holdReads(page);
      await board.stop();
      playSet(7);
      heldBefore = reads.held();
      await board.restart();
      await expect.poll(() => reads.held(), { timeout: 20_000 }).toBeGreaterThan(heldBefore);
      await same('back over a door at 7, its first read held');
      const seven = boardRead(page, atSet(7), 20_000);
      await reads.release();
      await seven;
      await expect.poll(() => tabNames(page), { timeout: 10_000 }).toEqual(['Open2', 'Closed']);
      await expect(tab(page, 'Open')).toHaveAttribute('aria-selected', 'true');
      await expect(row(page, 't2')).toBeVisible();
      expect(sent, 'nothing was sent').toEqual([]);
    });

    test('the door’s version and the service’s word are read on the present connection: over a door at 7, and from a daemon of before B8, the tabs are two, no card offers Defer, the deferred task is under Open and counted, its card and history draw no deferral, and no line is a deferral (L16, E.k)', async ({ page, board, playSet }) => {
      test.setTimeout(150_000);
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await expect(press(page, 't1', 'Defer')).toBeEnabled({ timeout: 10_000 });
      await expect.poll(() => tabNames(page)).toEqual(['Open1', 'Later1', 'Closed']);
      const sent = deferralsSent(page);
      const twoTabs = async (what: string) => {
        await expect.poll(() => tabNames(page), { message: what, timeout: 10_000 }).toEqual(['Open2', 'Closed']);
        await expect(row(page, 't2'), 'under Open').toBeVisible();
        await notOffered(press(page, 't1', 'Defer'), `${what}: no Defer`);
        await row(page, 't2').click();
        await expect(card(page, 't2')).toBeVisible();
        await expect(deferred(page, 't2'), `${what}: no deferred line`).toHaveCount(0);
        await expect(card(page, 't2').locator('[data-task-event="deferred"]'), `${what}: no deferral in the history`).toHaveCount(0);
        await notOffered(press(page, 't2', 'Defer'), `${what}: no Defer on t2`);
        await row(page, 't1').click();
      };

      // the daemon restarted over a door at 7, a store that holds a deferral
      await board.stop();
      playSet(7);
      const seven = boardRead(page, atSet(7), 30_000);
      await board.restart();
      await seven;
      await twoTabs('a door at 7');

      // a daemon of before this child over a door at 8: its reads say `set` 8 and nothing of `defers`, and its model, which
      // has no `deferred`, keeps none of a task's or an outcome's (its object schemas drop a member they do not name)
      const reads = (url: URL) => url.pathname === '/api/tasks' || /^\/api\/tasks\/t[0-9]+$/.test(url.pathname);
      type Task = Record<string, unknown> & { outcomes?: Record<string, unknown>[] };
      const older = (task: Task) => {
        delete task.deferred;
        for (const outcome of task.outcomes ?? []) delete outcome.deferred;
      };
      await page.route(reads, async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const response = await route.fetch();
        const read = (await response.json()) as { defers?: boolean; board?: { tasks: Task[] }; task?: Task | null };
        delete read.defers;
        for (const task of read.board?.tasks ?? []) older(task);
        if (read.task) older(read.task);
        await route.fulfill({ response, json: read });
      });
      const before = boardRead(page, (read: SetRead) => atSet(8)(read) && !('defers' in read), 20_000);
      playSet(8);
      await before;
      await twoTabs('a daemon of before B8');
      expect(sent, 'no request carried a deferral').toEqual([]);
      expect(board.board.acts()).toEqual([]);
    });
  });

  test.describe('what the door answered', () => {
    test('stale: the card draws its note, the note’s text still in the field (K50)', async ({ page, board }) => {
      // the card reads t1 at revision 2, as the pin's `defer-stale` line names it; its door finds it at 1
      seedChanged(board, (tasks) => void Object.assign(tasks.t1!, { revision: 2 }), 'defer-stale');
      stageChangedStep(board.home, 'defer-stale', (step) => void (step.stdin = step.stdin!.replace('"text":""', '"text":"not before the audit"')));
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await field(page, 't1').fill('not before the audit');
      await pickDay(page, 't1', PIN_DAY);
      await expect(card(page, 't1').locator('[data-task-stale]')).toHaveText('The task or its deferral changed before your Defer arrived, so nothing was applied. Look at it again, then choose Defer.', { timeout: 10_000 });
      expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'defer', task: 't1', revision: 2, text: 'not before the audit' });
      await expect(field(page, 't1')).toHaveValue('not before the audit');
      await expect(deferred(page, 't1')).toHaveCount(0);
    });

    test('until-past: the card says the day has come, the menu’s field taking a day before its earliest (K50)', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      board.board.stage('defer-until-past');
      await pickDay(page, 't1', '2026-11-26');
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'defer', task: 't1', revision: 1, until: '2026-11-26' });
      await expect(card(page, 't1')).toContainText('That day has already come. Pick a later one.', { timeout: 10_000 });
      await expect(deferred(page, 't1')).toHaveCount(0);
    });

    test('closed: the task was closed elsewhere, and the list’s head says so (K15)', async ({ page, board }) => {
      // t1 read open at revision 2, then closed on another surface while the card's reads are held
      seedChanged(board, (tasks) => void Object.assign(tasks.t1!, { state: 'open', closed: null, outcomes: [], seenSeq: tasks.t1!.agentSeq }), 'defer-closed');
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await expect(press(page, 't1', 'Defer')).toBeEnabled({ timeout: 10_000 });
      const reads = await holdReads(page);
      board.board.replace('defer-closed', 'before');
      board.board.stage('defer-closed');
      await pickDay(page, 't1', PIN_DAY);
      await expect(page.locator('[data-task-second="t1"]')).toHaveText('t1 was already completed', { timeout: 10_000 });
      expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'defer', task: 't1', revision: 2 });
      await reads.release();
      await expect(card(page, 't1').locator('[data-task-closing="done"]')).toBeVisible({ timeout: 10_000 });
    });

    test('a deferral the stand-in was told to fail is offered again, and its second line is byte for byte the first', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t2');
      board.board.stage('defer-to-a-day');
      board.board.fail(1);
      await field(page, 't2').fill('after the release');
      await pickDay(page, 't2', PIN_DAY);
      await expect(card(page, 't2').locator('[data-task-not-sent]')).toContainText('The answer to what you sent was not received.', { timeout: 10_000 });
      await expect(press(page, 't2', 'Defer')).toHaveCount(0);
      await press(page, 't2', 'Send again').click();
      await expect.poll(() => board.board.acts().length).toBe(2);
      const [first, second] = board.board.acts();
      expect(second!.stdin).toBe(first!.stdin);
      expect(lineOf(second!)).toMatchObject({ act: 'defer', task: 't2', until: PIN_DAY });
      await expect(deferred(page, 't2')).toBeVisible({ timeout: 10_000 });
    });
  });

  test.describe('a draft is kept (L23)', () => {
    const SHOT = pinStaged('shot.png');
    async function attach(page: Page, id: string): Promise<void> {
      const chooser = page.waitForEvent('filechooser');
      await press(page, id, 'Attach').click();
      await (await chooser).setFiles([{ name: 'shot.png', mimeType: 'image/png', buffer: SHOT.data }]);
      await expect(card(page, id).locator('[data-attaching-file="shot.png"]')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
    }

    test('a deferral applied empties the field and keeps the attached file, and the menu had said so', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t2');
      await attach(page, 't2');
      await field(page, 't2').fill('after the release');
      board.board.stage('defer-to-a-day');
      const menu = await openDefer(page, 't2');
      await expect(menu.locator('[data-task-files-stay]')).toHaveText('Attached files stay on the card.');
      await page.keyboard.press('Escape');
      await pickDay(page, 't2', PIN_DAY);
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!), 'a deferral carries no files').not.toHaveProperty('files');
      await expect(deferred(page, 't2')).toBeVisible({ timeout: 10_000 });
      await expect(field(page, 't2')).toHaveValue('');
      await expect(card(page, 't2').locator('[data-attaching-file="shot.png"]')).toHaveAttribute('data-attaching-state', 'attached');
    });

    test.describe('on a deferred task', () => {
      test.use({ boardOptions: { store: 'undefer', side: 'before', targets: { [ASKER]: RUNNING } } });

      test('Move to Open applied leaves the field and the attached file as they were', async ({ page, board }) => {
        await page.setViewportSize({ width: 1280, height: 860 });
        await open(page, board, '/tasks/t2');
        await attach(page, 't2');
        await field(page, 't2').fill('rotating it after all');
        board.board.stage('undefer');
        await deferred(page, 't2').getByRole('button', { name: 'Move to Open' }).click();
        await expect.poll(() => board.board.acts().length).toBe(1);
        await expect(deferred(page, 't2')).toHaveCount(0, { timeout: 10_000 });
        await expect(field(page, 't2')).toHaveValue('rotating it after all');
        await expect(card(page, 't2').locator('[data-attaching-file="shot.png"]')).toHaveAttribute('data-attaching-state', 'attached');
      });
    });
  });
});

// The Task Board's B8, M3 (M3's Decisions): the page's pictures of Later, Defer and Move to Open for the owner's eye, each
// wide (1280 px: the list beside the card) and narrow (480 px: the list alone, a card in its place): the three tabs; a
// card's row of four acts with Defer's menu open, and with the date field shown; the menu's wake box on a stopped
// asker's card; the Later tab with a dated and an undated row; a deferred task's card with its note and Move to Open; a
// deferral in a card's history; a board over an older sminos. Each is written under the suite's output directory, in
// `b8-pictures/`, named by surface, width and subject; the gate keeps it with the run's reports (gate.yml's e2e upload,
// under --evidence or a failure), and none is committed. What a picture shows is asserted before it is taken.
test.describe('the pictures for the owner (B8, M3)', () => {
  test.use({ boardSet: 8, boardOptions: { store: 'undefer', side: 'before', targets: { [ASKER]: RUNNING } } });
  const WIDTHS = { wide: { width: 1280, height: 860 }, narrow: { width: 480, height: 900 } } as const;
  const shot = (page: Page, width: keyof typeof WIDTHS, subject: string) =>
    page.screenshot({ path: join(test.info().project.outputDir, 'b8-pictures', `page-${width}-${subject}.png`), animations: 'disabled', caret: 'hide' });
  // t1 open and blocking; t2 deferred to the pin's day with its note; t3 deferred with no date and no note
  const seed = (mawsd: Mawsd) =>
    seedChanged(
      mawsd,
      (tasks) => {
        const t2 = tasks.t2!;
        const outcome = (t2.outcomes as Record<string, unknown>[])[0]!;
        tasks.t3 = {
          ...t2,
          id: 't3',
          born: 3,
          title: 'Order a paper proof of the harbour map',
          due: null,
          tags: [],
          deferred: { at: '2026-11-27T16:12:00.000Z', outcome: 't3.1', seq: 3, text: '', until: null },
          outcomes: [{ ...outcome, at: '2026-11-27T16:12:00.000Z', key: 't3.1', text: '', deferred: { until: null } }],
          updatedAt: '2026-11-27T16:12:00.000Z',
        };
      },
      'undefer',
    );

  for (const width of ['wide', 'narrow'] as const) {
    test(`${width}: the three tabs; the acts with Defer’s menu, its date field and its wake box; Later’s rows; a deferred card, its history; over an older sminos`, async ({ page, board, playSet }) => {
      test.setTimeout(120_000);
      seed(board);
      await page.setViewportSize(WIDTHS.wide);
      await open(page, board);
      await page.setViewportSize(WIDTHS[width]);

      // the three tabs
      await expect.poll(() => tabNames(page), { timeout: 10_000 }).toEqual(['Open1', 'Later2', 'Closed']);
      await expect(row(page, 't1')).toBeVisible();
      await shot(page, width, '1-three-tabs');

      // an open card's four acts, Defer's menu open, then its date field
      await page.goto(`${board.url}/tasks/t1`);
      for (const name of ['Decline', 'Defer', 'Comment', 'Done']) await expect(press(page, 't1', name)).toBeVisible({ timeout: 20_000 });
      let menu = await openDefer(page, 't1');
      for (const choice of ['tomorrow', 'next-week', 'pick', 'no-date']) await expect(menu.locator(`[data-task-defer="${choice}"]`)).toBeVisible();
      await expect(menu.locator('[data-task-defer-wake]'), 'a running asker: no box').toHaveCount(0);
      await shot(page, width, '2-acts-and-defer-menu');
      await menu.locator('[data-task-defer="pick"]').click();
      await page.getByLabel('The day it comes back', { exact: true }).fill(PIN_DAY);
      await expect(menu.locator('[data-task-defer-pick]').getByRole('button', { name: 'Defer', exact: true })).toBeEnabled();
      await shot(page, width, '3-defer-date-field');
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);

      // the asker stopped: the card's box, and the menu's own
      board.board.targets({ [ASKER]: STOPPED });
      await expect(card(page, 't1').getByRole('checkbox', { name: 'Wake session 5eed0000' })).toBeChecked({ timeout: 15_000 });
      menu = await openDefer(page, 't1');
      await expect(menu.locator('[data-task-defer-wake]')).toHaveAttribute('aria-checked', 'false');
      await shot(page, width, '4-defer-menu-wake-box');
      await page.keyboard.press('Escape');
      board.board.targets({ [ASKER]: RUNNING });
      await expect(card(page, 't1').getByRole('checkbox')).toHaveCount(0, { timeout: 15_000 });

      // Later: a dated row and an undated one
      await page.goto(`${board.url}/tasks`);
      await tab(page, 'Later').click();
      await expect(row(page, 't2').locator('[data-task-until]')).toContainText('until Dec 10', { timeout: 20_000 });
      await expect(row(page, 't3').locator('[data-task-until]')).toHaveText('no date');
      // each row's second line within the row: who asked kept before the age, the due date and the day whole
      for (const id of ['t2', 't3']) {
        const line = row(page, id).locator('[data-task-who]').locator('..');
        const fits = await line.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const inside = (selector: string) => {
            const part = element.querySelector(selector);
            if (part === null) return true;
            const at = part.getBoundingClientRect();
            return at.left >= box.left - 0.5 && at.right <= box.right + 0.5 && (part as HTMLElement).scrollWidth <= Math.ceil(at.width) + 1;
          };
          const width = (selector: string) => element.querySelector(selector)?.getBoundingClientRect().width ?? 0;
          return { until: inside('[data-task-until]'), due: inside('[data-task-due]'), who: width('[data-task-who]'), age: width('[data-task-age]') };
        });
        expect(fits.until && fits.due, `${id}: the due date and the day whole, inside the row`).toBe(true);
        expect(fits.who, `${id}: who asked is not the first to go`).toBeGreaterThan(fits.age > 0 ? 0 : 20);
      }
      await shot(page, width, '5-later-dated-and-undated');

      // a deferred card: until when, its note, Move to Open; and the deferral in its history
      await page.goto(`${board.url}/tasks/t2`);
      await expect(deferred(page, 't2')).toContainText('Deferred until Thu, Dec 10', { timeout: 20_000 });
      await expect(deferred(page, 't2')).toContainText('after the release');
      await expect(deferred(page, 't2').getByRole('button', { name: 'Move to Open' })).toBeEnabled();
      await shot(page, width, '6-deferred-card');
      const event = card(page, 't2').locator('[data-task-event="deferred"]');
      await expect(event).toContainText('deferred it until Dec 10');
      await event.scrollIntoViewIfNeeded();
      await shot(page, width, '7-deferral-in-history');

      // over an older sminos: two tabs, no deferral drawn, no Defer
      const seven = boardRead(page, atSet(7), 20_000);
      playSet(7);
      await seven;
      await expect(deferred(page, 't2')).toHaveCount(0, { timeout: 10_000 });
      await expect(press(page, 't2', 'Defer')).toHaveCount(0);
      await expect(press(page, 't2', 'Done')).toBeVisible();
      await shot(page, width, '8-older-sminos-card');
      await page.goto(`${board.url}/tasks`);
      await expect.poll(() => tabNames(page), { timeout: 20_000 }).toEqual(['Open3', 'Closed']);
      for (const id of ['t1', 't2', 't3']) await expect(row(page, id)).toBeVisible();
      await expect(page.locator('[data-task-until]')).toHaveCount(0);
      await shot(page, width, '9-older-sminos-list');
    });
  }
});

// The Task Board's B8, M6 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M6's Proves; E.v, E.w, K53 to K59;
// L36, L38, L39): Dismiss on the card, and who closed a task on the Closed row, a closed card's head and its history,
// over the stand-in playing the set's version 9 and replaying the pin's `dismiss-*` and `reopen-*` steps; a store that
// holds every kind of closing is written from the pin's own `session-done-needed` (`closers`).
const RELAY = { alias: 'relay-fix', project: '1c0de000-0000-5000-8000-0000000000aa', session: '5eed0000-0000-4000-8000-0000000000a2', thread: null };
const OWN = { alias: null, project: '1c0de000-0000-5000-8000-0000000000aa', session: ASKER, thread: '7d000000-0000-4000-8000-0000000000b1' };
const GAMMA = { alias: 'gamma', project: '1c0de000-0000-5000-8000-0000000000aa', session: '5eed0000-0000-4000-8000-0000000000a3', thread: null };
const NOTE = 'Ran the migration; see [the run notes](notes/run.md).';
const dismissalsSent = (page: Page) => {
  const sent: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/tasks/act' && /"act":"dismiss"/.test(request.postData() ?? '')) sent.push(request.postData()!);
  });
  return sent;
};
const actsRow = async (page: Page, id: string) => (await card(page, id).locator('[data-task-acts] button').allTextContents()).slice(-5);
const closing = (page: Page, id: string) => card(page, id).locator('[data-task-closing]');
const who = (page: Page, id: string) => row(page, id).locator('[data-task-who]');
const stamp = (minute: number) => `2026-11-27T16:${String(minute).padStart(2, '0')}:00.000Z`;
/** A read of one task the page made, answered 200, whose answer says the set's version `set`. */
const taskRead = (page: Page, id: string, set: number) =>
  page.waitForResponse(
    async (response) => {
      if (new URL(response.url()).pathname !== `/api/tasks/${id}` || response.request().method() !== 'GET' || response.status() !== 200) return false;
      try {
        return ((await response.json()) as { set?: number }).set === set;
      } catch {
        return false;
      }
    },
    { timeout: 30_000 },
  );

/**
 * A store of every closing (B8's M6), from the pin's `session-done-needed`, its t2 as the step left it: t1 open and blocking; t2 done
 * by another session, relay-fix, and told, its note holding a path link; t3 done by its asker itself, which told nobody
 * and stands in `closings`; t4 dismissed; t5 done by the person. And three reopened, open again: t6 done by relay-fix,
 * then reopened by gamma, whose comment names the outcome that told the asker (K59); t7 dismissed, then reopened by the
 * person; t8 done by its asker itself, then reopened by it, its comment naming no outcome.
 */
function closers(mawsd: Mawsd): void {
  seedChanged(
    mawsd,
    (tasks) => {
      // t2 as the step left it: done by relay-fix, its outcome told
      const t2 = Object.assign(tasks.t2!, (JSON.parse(storeOf('session-done-needed', 'after')!) as { tasks: Record<string, Record<string, unknown>> }).tasks.t2!);
      const told = (t2.outcomes as Record<string, unknown>[])[0]!;
      const like = (id: string, born: number, title: string, more: Record<string, unknown>) => ({ ...t2, id, born, title, tags: [], comments: [], outcomes: [], updatedAt: stamp(born + 10), ...more });
      const done = (seq: number, text: string, more: Record<string, unknown> = {}) => ({ at: stamp(seq + 10), how: 'done', seq, text, ...more });
      Object.assign(t2, { title: 'Run the fare database migration', closed: done(3, NOTE, { by: RELAY }), outcomes: [{ ...told, at: stamp(13), text: NOTE }] });
      tasks.t3 = like('t3', 3, 'Merge the harbour map branch', { closed: done(4, 'merged it myself', { by: OWN }), closings: [done(4, 'merged it myself', { by: OWN })] });
      tasks.t4 = like('t4', 4, 'Renew the harbour data API key', { closed: done(5, 'already renewed', { dismissed: true }), closings: [done(5, 'already renewed', { dismissed: true })] });
      tasks.t5 = like('t5', 5, 'Pay the printer’s proof invoice', { closed: done(6, 'Paid, receipt R-77120.'), outcomes: [{ ...told, key: 't5.1', seq: 6, at: stamp(16), text: 'Paid, receipt R-77120.', by: null, form: 1 }] });
      tasks.t6 = like('t6', 6, 'Check the fare API after the migration', {
        state: 'open',
        closed: null,
        revision: 2,
        outcomes: [{ ...told, key: 't6.1', seq: 7, at: stamp(17), text: NOTE }, { ...told, key: 't6.2', seq: 9, at: stamp(19), kind: 'comment', text: '', wake: false, form: 6, by: GAMMA, revision: 2, send: { ...(told.send as object), at: stamp(19) } }],
        comments: [{ at: stamp(19), by: { agent: null, alias: 'gamma', session: GAMMA.session }, n: 1, outcome: 't6.2', seq: 9, text: 'The migration did not run on the replica.' }],
        agentSeq: 9,
        seenSeq: 9,
      });
      tasks.t7 = like('t7', 7, 'Order a paper proof of the harbour map', { state: 'open', closed: null, revision: 2, closings: [done(10, 'already ordered', { dismissed: true })], reopens: [{ at: stamp(21), seq: 11, text: 'the order did not go through', was: done(10, 'already ordered', { dismissed: true }) }] });
      tasks.t8 = like('t8', 8, 'Tag the release', {
        state: 'open',
        closed: null,
        revision: 2,
        closings: [done(12, 'tagged it', { by: OWN })],
        comments: [{ at: stamp(23), by: { agent: null, alias: null, session: ASKER }, n: 1, outcome: null, seq: 13, text: 'The tag points at the wrong commit.' }],
        agentSeq: 13,
        seenSeq: 13,
      });
    },
    'session-done-needed',
  );
}

test.describe('Dismiss, and who closed a task (B8, M6)', () => {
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

  test.describe('a deferred task', () => {
    test.use({ boardOptions: { store: 'dismiss-deferred', side: 'before', targets: { [ASKER]: RUNNING } } });

    test('its card offers Dismiss directly before Done; dismissed from Later, it is closed and Later stays picked (E.v)', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t2');
      await expect(tab(page, 'Later')).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
      await expect(press(page, 't2', 'Dismiss')).toBeEnabled({ timeout: 10_000 });
      expect((await actsRow(page, 't2')).slice(-2)).toEqual(['Dismiss', 'Done']);
      board.board.stage('dismiss-deferred');
      await field(page, 't2').fill('already merged');
      await press(page, 't2', 'Dismiss').click();
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'dismiss', task: 't2', revision: 1, text: 'already merged' });
      await expect(closing(page, 't2')).toHaveAttribute('data-task-closer', 'dismissed', { timeout: 10_000 });
      await expect(deferred(page, 't2')).toHaveCount(0);
      await expect(tab(page, 'Later')).toHaveText('Later0');
      await expect(tab(page, 'Later')).toHaveAttribute('aria-selected', 'true');
    });
  });

  test.describe('for a stopped asker (L39)', () => {
    test.use({ boardOptions: { store: 'dismiss', side: 'before', targets: { [ASKER]: STOPPED } } });

    test('the wake box is not Dismiss’s: the card’s box ticked, the dismiss line carries no wake, and a Done on another such card still carries true', async ({ page, board }) => {
      // t2 blocking too, before the step and after it, so a second card draws the box ticked
      seedChanged(board, (tasks) => void (tasks.t2!.class = 'blocking'), 'dismiss');
      stageChangedStep(board.home, 'dismiss', (_step, after) => void (after.tasks.t2!.class = 'blocking'));
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await expect(card(page, 't1').getByRole('checkbox', { name: 'Wake session 5eed0000' })).toBeChecked({ timeout: 10_000 });
      await field(page, 't1').fill('already merged');
      await press(page, 't1', 'Dismiss').click();
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!)).not.toHaveProperty('wake');
      await expect(closing(page, 't1')).toBeVisible({ timeout: 10_000 });
      await page.goto(`${board.url}/tasks/t2`);
      await expect(card(page, 't2').getByRole('checkbox', { name: 'Wake session 5eed0000' })).toBeChecked({ timeout: 20_000 });
      await press(page, 't2', 'Done').click();
      await expect.poll(() => board.board.acts().length).toBe(2);
      expect(lineOf(board.board.acts()[1]!)).toMatchObject({ act: 'done', task: 't2', wake: true });
    });
  });

  test('no file is dropped in silence: with a file attached Dismiss cannot be pressed and its title says why; the file removed, it can (L39, K53)', async ({ page, board }) => {
    const SHOT = pinStaged('shot.png');
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const dismiss = press(page, 't1', 'Dismiss');
    await expect(dismiss).toBeEnabled({ timeout: 10_000 });
    const chooser = page.waitForEvent('filechooser');
    await press(page, 't1', 'Attach').click();
    await (await chooser).setFiles([{ name: 'shot.png', mimeType: 'image/png', buffer: SHOT.data }]);
    await expect(card(page, 't1').locator('[data-attaching-file="shot.png"]')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
    await expect(dismiss).toBeDisabled();
    await expect(dismiss).toHaveAttribute('title', 'A dismissal carries no file. Remove it, or choose Done.');
    await card(page, 't1').getByRole('button', { name: 'Remove shot.png' }).click();
    await expect(dismiss).toBeEnabled();
    await expect(dismiss).toHaveAttribute('title', 'Close it as done. Nobody is told.');
    expect(board.board.acts()).toEqual([]);
  });

  test.describe('what the door answered', () => {
    test('stale: the card draws its note, the note’s text still in the field (K57)', async ({ page, board }) => {
      // the card reads t1 at revision 2, as the pin's `dismiss-stale` line names it; its door finds it at 1
      seedChanged(board, (tasks) => void Object.assign(tasks.t1!, { revision: 2 }), 'dismiss-stale');
      stageChangedStep(board.home, 'dismiss-stale', (step) => void (step.stdin = step.stdin!.replace('"text":""', '"text":"already merged"')));
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await field(page, 't1').fill('already merged');
      await press(page, 't1', 'Dismiss').click();
      await expect(card(page, 't1').locator('[data-task-stale]')).toHaveText('The task changed before your Dismiss arrived, so nothing was applied. Your note is kept. Read it again, then choose Dismiss.', { timeout: 10_000 });
      expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'dismiss', task: 't1', revision: 2, text: 'already merged' });
      await expect(field(page, 't1')).toHaveValue('already merged');
      await expect(closing(page, 't1')).toHaveCount(0);
    });

    test('closed: the task was closed elsewhere, and the list’s head says so (K15)', async ({ page, board }) => {
      // t1 read open at revision 2, then closed on another surface while the card's reads are held
      seedChanged(board, (tasks) => void Object.assign(tasks.t1!, { state: 'open', closed: null, outcomes: [], seenSeq: tasks.t1!.agentSeq }), 'dismiss-closed');
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await expect(press(page, 't1', 'Dismiss')).toBeEnabled({ timeout: 10_000 });
      const reads = await holdReads(page);
      board.board.replace('dismiss-closed', 'before');
      board.board.stage('dismiss-closed');
      await press(page, 't1', 'Dismiss').click();
      await expect(page.locator('[data-task-second="t1"]')).toHaveText('t1 was already completed', { timeout: 10_000 });
      expect(lineOf(board.board.acts()[0]!)).toMatchObject({ act: 'dismiss', task: 't1', revision: 2 });
      await reads.release();
      await expect(closing(page, 't1')).toBeVisible({ timeout: 10_000 });
    });

    test('a dismissal the stand-in was told to fail is offered again, and its second line is byte for byte the first', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      board.board.stage('dismiss');
      board.board.fail(1);
      await field(page, 't1').fill('already merged');
      await press(page, 't1', 'Dismiss').click();
      await expect(card(page, 't1').locator('[data-task-not-sent]')).toContainText('The answer to what you sent was not received.', { timeout: 10_000 });
      await expect(press(page, 't1', 'Dismiss')).toHaveCount(0);
      await press(page, 't1', 'Send again').click();
      await expect.poll(() => board.board.acts().length).toBe(2);
      const [first, second] = board.board.acts();
      expect(second!.stdin).toBe(first!.stdin);
      expect(lineOf(second!)).toMatchObject({ act: 'dismiss', task: 't1', text: 'already merged' });
      await expect(closing(page, 't1')).toHaveAttribute('data-task-closer', 'dismissed', { timeout: 10_000 });
    });
  });

  test('who closed a task: the Closed row and the card’s closing read "Done by" the session’s name, "Dismissed" or "Done by you"; a session’s note is drawn as its words, its path link refused on the page, with what was sent where the done was told (K54, K55, E.v)', async ({ page, board }) => {
    closers(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board);
    await tab(page, 'Closed').click();
    await expect(who(page, 't2')).toHaveText(/^Done by relay-fix · /, { timeout: 10_000 });
    await expect(who(page, 't3')).toHaveText(/^Done by session 5eed0000 · /);
    await expect(who(page, 't4')).toHaveText(/^Dismissed · /);
    await expect(who(page, 't5')).toHaveText(/^Done by you · /);
    expect(await Promise.all(['t2', 't3', 't4', 't5'].map((id) => who(page, id).getAttribute('data-task-closer')))).toEqual(['session', 'session', 'dismissed', 'person']);

    await row(page, 't2').click();
    await expect(closing(page, 't2')).toHaveAttribute('data-task-closer', 'session', { timeout: 10_000 });
    await expect(closing(page, 't2').locator('span').first()).toHaveText('Done by relay-fix');
    const link = closing(page, 't2').locator('[data-link-refused]', { hasText: 'the run notes' });
    await expect(link, 'the note is drawn as Markdown, its path link refused on the page').toHaveAttribute('title', 'Opens in the MAWS app');
    await expect(closing(page, 't2').locator('[data-task-sent]')).toHaveText('Sent to session 5eed0000');
    await expect(card(page, 't2')).toContainText('Reopen');

    await row(page, 't3').click();
    await expect(closing(page, 't3').locator('span').first()).toHaveText('Done by session 5eed0000', { timeout: 10_000 });
    await expect(closing(page, 't3')).toContainText('merged it myself');
    await expect(closing(page, 't3').locator('[data-task-sent]'), 'its own done told nobody').toHaveCount(0);

    await row(page, 't4').click();
    await expect(closing(page, 't4').locator('span').first()).toHaveText('Dismissed', { timeout: 10_000 });
    await expect(closing(page, 't4').locator('[data-task-nobody-told]')).toHaveText('Nobody was told.');

    await row(page, 't5').click();
    await expect(closing(page, 't5').locator('span').first()).toHaveText('Done by you', { timeout: 10_000 });
  });

  test('after a reopen the history keeps who had closed it: "‹name› marked it done" and "You dismissed it", each with its note; under the comment of a session’s reopen that told the asker, what was sent, and under its own none (K56, K59)', async ({ page, board }) => {
    closers(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t6');
    const events = (id: string) => card(page, id).locator('[data-task-event]');
    await expect(events('t6')).toHaveCount(2, { timeout: 10_000 });
    const relay = events('t6').nth(0);
    await expect(relay).toHaveAttribute('data-task-event', 'closed');
    await expect(relay).toHaveAttribute('data-task-closer', 'session');
    await expect(relay.locator('span').first()).toHaveText('relay-fix');
    await expect(relay).toContainText('marked it done');
    await expect(relay.locator('[data-link-refused]')).toHaveText('the run notes');
    await expect(relay.locator('[data-task-sent]')).toHaveText('Sent to session 5eed0000');
    const gamma = events('t6').nth(1);
    await expect(gamma).toHaveAttribute('data-task-event', 'agent');
    await expect(gamma).toContainText('The migration did not run on the replica.');
    await expect(gamma.locator('[data-task-sent]'), 'the reopen that was told').toHaveText('Sent to session 5eed0000');

    await page.goto(`${board.url}/tasks/t7`);
    await expect(events('t7')).toHaveCount(2, { timeout: 20_000 });
    await expect(events('t7').nth(0)).toHaveAttribute('data-task-closer', 'dismissed');
    await expect(events('t7').nth(0)).toContainText('dismissed it');
    await expect(events('t7').nth(0)).toContainText('already ordered');
    await expect(events('t7').nth(1)).toContainText('reopened it');

    await page.goto(`${board.url}/tasks/t8`);
    await expect(events('t8')).toHaveCount(2, { timeout: 20_000 });
    await expect(events('t8').nth(0).locator('span').first()).toHaveText('session 5eed0000');
    await expect(events('t8').nth(0)).toContainText('marked it done');
    await expect(events('t8').nth(0)).toContainText('tagged it');
    await expect(events('t8').nth(1)).toHaveAttribute('data-task-event', 'agent');
    await expect(events('t8').nth(1).locator('[data-task-sent]'), 'its own reopen told nobody').toHaveCount(0);
  });

  test.describe('a dismissed task', () => {
    test.use({ boardOptions: { store: 'reopen-a-dismissed', side: 'before', targets: { [ASKER]: RUNNING } } });

    test('reopened from its card: its history holds "You dismissed it" with the note, then the reopen (K56)', async ({ page, board }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await expect(closing(page, 't1')).toHaveAttribute('data-task-closer', 'dismissed', { timeout: 10_000 });
      board.board.stage('reopen-a-dismissed');
      await press(page, 't1', 'Reopen').click();
      await expect.poll(() => board.board.acts().length).toBe(1);
      expect(lineOf(board.board.acts()[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'reopen', task: 't1', revision: 1, text: '' });
      const events = card(page, 't1').locator('[data-task-event]');
      await expect(events).toHaveCount(2, { timeout: 10_000 });
      await expect(events.nth(0)).toHaveAttribute('data-task-closer', 'dismissed');
      await expect(events.nth(0)).toContainText('dismissed it');
      await expect(events.nth(0)).toContainText('already merged');
      await expect(events.nth(1)).toContainText('reopened it');
      await expect(closing(page, 't1')).toHaveCount(0);
    });
  });

  test('where no Reopen is offered, a done card says any session can reopen it over a door at 9, and that the asker can over a door at 8 (K58)', async ({ page, board, playSet }) => {
    test.setTimeout(120_000);
    closers(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t5');
    await expect(press(page, 't5', 'Reopen')).toBeVisible({ timeout: 10_000 });
    await expect(card(page, 't5')).toContainText('It is kept for 30 days.');
    await board.stop(); // the connection lost: no Reopen is offered
    await expect(press(page, 't5', 'Reopen')).toHaveCount(0, { timeout: 15_000 });
    await expect(card(page, 't5')).toContainText('Any session can reopen it. It is kept for 30 days.');
    playSet(8);
    const eight = taskRead(page, 't5', 8);
    await board.restart();
    await eight;
    await expect(press(page, 't5', 'Reopen')).toBeVisible({ timeout: 15_000 });
    await board.stop();
    await expect(press(page, 't5', 'Reopen')).toHaveCount(0, { timeout: 15_000 });
    await expect(card(page, 't5')).toContainText('The asker can reopen it. It is kept for 30 days.');
  });

  test('the door’s version and the service’s word are read on the present connection: over a door at 8, and from a daemon of B8a, no card offers Dismiss and no line is a dismissal; through that daemon a closing whose maker it dropped reads "Done by you" (L36, L38, E.w)', async ({ page, board, playSet }) => {
    test.setTimeout(150_000);
    closers(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await expect(press(page, 't1', 'Dismiss')).toBeEnabled({ timeout: 10_000 });
    const sent = dismissalsSent(page);

    // the daemon restarted over a door at 8, a store that holds a session's done and a dismissal
    await board.stop();
    playSet(8);
    const eight = boardRead(page, atSet(8), 30_000);
    await board.restart();
    await eight;
    await expect(press(page, 't1', 'Done')).toBeEnabled({ timeout: 15_000 });
    await notOffered(press(page, 't1', 'Dismiss'), 'a door at 8: no Dismiss');

    // a daemon of B8a over a door at 9: its reads say `set` 9 and nothing of `dismisses`, and its model, which has no
    // closer, keeps none of a closing's `by` or `dismissed`, an outcome's `by` or a task's `closings`
    const reads = (url: URL) => url.pathname === '/api/tasks' || url.pathname === '/api/tasks/closed' || /^\/api\/tasks\/t[0-9]+$/.test(url.pathname);
    type Task = Record<string, unknown> & { closed?: Record<string, unknown> | null; outcomes?: Record<string, unknown>[] };
    const older = (task: Task) => {
      delete task.closings;
      if (task.closed) {
        delete task.closed.by;
        delete task.closed.dismissed;
      }
      for (const outcome of task.outcomes ?? []) delete outcome.by;
    };
    await page.route(reads, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const read = (await response.json()) as { dismisses?: boolean; board?: { tasks: Task[] }; task?: Task | null };
      delete read.dismisses;
      for (const task of read.board?.tasks ?? []) older(task);
      if (read.task) older(read.task);
      await route.fulfill({ response, json: read });
    });
    const before = boardRead(page, (read: SetRead & { dismisses?: boolean }) => atSet(9)(read) && !('dismisses' in read), 20_000);
    playSet(9);
    await before;
    await expect(press(page, 't1', 'Done')).toBeEnabled({ timeout: 15_000 });
    await notOffered(press(page, 't1', 'Dismiss'), 'a daemon of B8a: no Dismiss');
    await page.goto(`${board.url}/tasks/t2`);
    await expect(closing(page, 't2').locator('span').first()).toHaveText('Done by you', { timeout: 20_000 });
    expect(sent, 'no request carried a dismissal').toEqual([]);
    expect(board.board.acts()).toEqual([]);
    await page.unrouteAll({ behavior: 'ignoreErrors' }); // a read the page makes as the test ends is not this test's
  });

  test.describe('over a sminos older than the set’s version 9', () => {
    test.use({ boardSet: 8 });

    test('a store that holds a session’s done and a dismissal: each card draws its closing with the name or the mark the store holds, and no card offers Dismiss (E.w)', async ({ page, board }) => {
      closers(board);
      await page.setViewportSize({ width: 1280, height: 860 });
      await open(page, board, '/tasks/t1');
      await expect(press(page, 't1', 'Done')).toBeEnabled({ timeout: 10_000 });
      await expect(press(page, 't1', 'Dismiss')).toHaveCount(0);
      await page.goto(`${board.url}/tasks/t2`);
      await expect(closing(page, 't2').locator('span').first()).toHaveText('Done by relay-fix', { timeout: 20_000 });
      await page.goto(`${board.url}/tasks/t4`);
      await expect(closing(page, 't4').locator('span').first()).toHaveText('Dismissed', { timeout: 20_000 });
      await page.goto(`${board.url}/tasks/t7`);
      await expect(card(page, 't7').locator('[data-task-event="closed"]')).toContainText('dismissed it', { timeout: 20_000 });
      await expect(press(page, 't7', 'Dismiss')).toHaveCount(0);
    });
  });
});

// The Task Board's B8, M6 (M6's Decisions): the page's pictures of Dismiss and of who closed a task for the owner's eye,
// beside M3's in `b8-pictures/`, wide and narrow: the card's row of five acts; Dismiss disabled with a file attached; a
// Closed tab with a row a session closed and a dismissed one; the closed card of each, the session's note holding a link;
// a card's history after each was reopened; a board over an older sminos. What a picture shows is asserted before it is
// taken.
test.describe('the pictures for the owner (B8, M6)', () => {
  test.use({ boardSet: 9, boardOptions: { store: 'session-done-needed', side: 'after', targets: { [ASKER]: RUNNING } } });
  const WIDTHS = { wide: { width: 1280, height: 860 }, narrow: { width: 480, height: 900 } } as const;
  const shot = (page: Page, width: keyof typeof WIDTHS, subject: string) =>
    page.screenshot({ path: join(test.info().project.outputDir, 'b8-pictures', `page-${width}-m6-${subject}.png`), animations: 'disabled', caret: 'hide' });

  for (const width of ['wide', 'narrow'] as const) {
    test(`${width}: the row of five acts; Dismiss with a file attached; the Closed tab; the closed cards; the histories after a reopen; over an older sminos`, async ({ page, board, playSet }) => {
      test.setTimeout(120_000);
      closers(board);
      await page.setViewportSize(WIDTHS.wide);
      await open(page, board);
      await page.setViewportSize(WIDTHS[width]);

      // an open card's five acts
      await page.goto(`${board.url}/tasks/t1`);
      await expect(press(page, 't1', 'Dismiss')).toBeEnabled({ timeout: 20_000 });
      expect(await actsRow(page, 't1')).toEqual(['Decline', 'Defer', 'Comment', 'Dismiss', 'Done']);
      await shot(page, width, '1-acts');

      // a file attached: Dismiss cannot be pressed, its title says why
      const chooser = page.waitForEvent('filechooser');
      await press(page, 't1', 'Attach').click();
      await (await chooser).setFiles([{ name: 'shot.png', mimeType: 'image/png', buffer: pinStaged('shot.png').data }]);
      await expect(card(page, 't1').locator('[data-attaching-file="shot.png"]')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
      await expect(press(page, 't1', 'Dismiss')).toBeDisabled();
      await press(page, 't1', 'Dismiss').scrollIntoViewIfNeeded();
      await shot(page, width, '2-dismiss-disabled');
      await card(page, 't1').getByRole('button', { name: 'Remove shot.png' }).click();

      // the Closed tab: a row a session closed, one its asker closed, a dismissed one, and the person's
      await page.goto(`${board.url}/tasks`);
      await tab(page, 'Closed').click();
      await expect(who(page, 't2')).toHaveText(/^Done by relay-fix/, { timeout: 20_000 });
      await expect(who(page, 't4')).toHaveText(/^Dismissed/);
      await expect(who(page, 't5')).toHaveText(/^Done by you/);
      await shot(page, width, '3-closed-tab');

      // the closed card a session closed, its note holding a link; the dismissed one
      await page.goto(`${board.url}/tasks/t2`);
      await expect(closing(page, 't2').locator('[data-link-refused]')).toHaveText('the run notes', { timeout: 20_000 });
      await expect(closing(page, 't2').locator('[data-task-sent]')).toBeVisible();
      await closing(page, 't2').scrollIntoViewIfNeeded();
      await shot(page, width, '4-closed-by-session');
      await page.goto(`${board.url}/tasks/t4`);
      await expect(closing(page, 't4').locator('[data-task-nobody-told]')).toBeVisible({ timeout: 20_000 });
      await closing(page, 't4').scrollIntoViewIfNeeded();
      await shot(page, width, '5-dismissed-card');

      // the histories after a reopen: a session's done another session reopened, and a dismissal the person reopened
      await page.goto(`${board.url}/tasks/t6`);
      await expect(card(page, 't6').locator('[data-task-event="agent"] [data-task-sent]')).toBeVisible({ timeout: 20_000 });
      await card(page, 't6').locator('[data-task-event="closed"]').scrollIntoViewIfNeeded();
      await shot(page, width, '6-history-session-done-reopened');
      await page.goto(`${board.url}/tasks/t7`);
      await expect(card(page, 't7').locator('[data-task-event="closed"]')).toContainText('dismissed it', { timeout: 20_000 });
      await card(page, 't7').locator('[data-task-event="closed"]').scrollIntoViewIfNeeded();
      await shot(page, width, '7-history-dismissed-reopened');

      // over an older sminos: no Dismiss, the closings as the store holds them
      const eight = boardRead(page, atSet(8), 20_000);
      playSet(8);
      await eight;
      await page.goto(`${board.url}/tasks/t1`);
      await expect(press(page, 't1', 'Done')).toBeEnabled({ timeout: 20_000 });
      await expect(press(page, 't1', 'Dismiss')).toHaveCount(0);
      await shot(page, width, '8-older-sminos');
    });
  }
});

// The Task Board's B9, M3 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, M3's Proves; Q.k to Q.n, K60 to
// K67, N17, N21 to N25): a link's copy on the page, over the stand-in at the set's version 11, which reads the task's
// `links` and serves a linked copy's bytes (`task file`) to the page's own route (`GET /api/tasks/links/<id>`). The page
// opens no file of the Mac, so a link with a copy opens the copy; a copy opens by its kind; a body's image with a
// picture's copy is placed; nothing an agent linked runs; and over an older sminos every link is drawn as before.
const COPIED = /Copied Dec [67], /; // when the copies were made, as the board writes it in the browser's zone
const pictureOf = (tail: string) => Buffer.concat([media('console.png').data, Buffer.from(tail)]); // a PNG, its bytes its own
const B9 = (() => {
  const CONSOLE = media('console.png');
  const REPORT = linkedCopy('docs/report.md', LINKED_REPORT);
  const LOG = linkedCopy('logs/run.log', LINKED_LOG);
  const PAPER = linkedCopy('paper.pdf', LINKED_PDF);
  const OLD = linkedCopy('notes/old.md', 'a copy the store no longer holds\n'); // a record whose bytes are not held
  const TODAY = linkedCopy('shots/today.png', pictureOf('today'), 'image/png');
  const BEFORE = linkedCopy('before/view.png', pictureOf('before'), 'image/png');
  const AFTER = linkedCopy('after/view.png', pictureOf('after'), 'image/png');
  const CLIP = linkedMedia('run.webm', '/scratch/clip.webm');
  const SAME = linkedCopy('console.png', pictureOf('same'), 'image/png'); // a record for the attached file's own path
  const HTML = linkedCopy('hostile/page.html', HOSTILE.html);
  const SVG = linkedCopy('hostile/drawing.svg', HOSTILE.svg);
  const NOTES = linkedCopy('hostile/notes.md', HOSTILE.markdown);
  const LONG = linkedCopy('logs/long.log', 'a'.repeat(1024 * 1024 + 1)); // one byte past the most the reader draws
  const SCRATCH = linkedCopy('/scratch/report.md', 'the scratch report\n');
  const GONE_SHOT = linkedCopy('shots/gone.png', pictureOf('gone'), 'image/png'); // a picture's record whose bytes are not held
  const SAID = linkedCopy('shots/said.txt', pictureOf('said'), 'text/plain'); // a record that says text over a picture's bytes
  const AGENT = { agent: null, alias: 'importer', session: ASKER };
  const BODY = [
    'Read [the report](docs/report.md#L3), [the log](logs/run.log), [the paper](paper.pdf), [the old notes](notes/old.md) and [gone](notes/gone.md). The [recording](/scratch/clip.webm), and [the attached shot](console.png).',
    '',
    '![the console today](shots/today.png)',
    '',
    '![before](before/view.png) ![after](after/view.png)',
  ].join('\n');
  const MARKUP = [
    'Markup: [the page](hostile/page.html), [the drawing](hostile/drawing.svg), [the notes](hostile/notes.md), and [the long log](logs/long.log).',
    '',
    'By address: [the scratch report](file:///scratch/report.md), ![the scratch image](file:///scratch/report.md), and [another](file:///scratch/other.md).',
    '',
    'As its bytes are: [the said text](shots/said.txt).',
    '',
    '![the run in place](/scratch/clip.webm)',
    '',
    '![the gone shot](shots/gone.png)',
  ].join('\n');
  const seed = (mawsd: Mawsd) => {
    holdLinked(mawsd.home, [REPORT, LOG, PAPER, TODAY, BEFORE, AFTER, CLIP, SAME, HTML, SVG, NOTES, LONG, SCRATCH, SAID]);
    storeWithFiles(mawsd.home, [CONSOLE], (tasks) => {
      Object.assign(tasks.t1!, {
        body: BODY,
        files: [recordOf(CONSOLE)],
        links: [REPORT, LOG, PAPER, OLD, CLIP, SAME, TODAY, BEFORE, AFTER].map((copy) => linkRecordOf(copy)),
        comments: [{ at: '2026-12-06T14:05:00.000Z', by: AGENT, files: [], links: [linkRecordOf(LOG), linkRecordOf(TODAY)], n: 1, outcome: null, seq: 2, text: 'The log as it ended: [run](logs/run.log), and ![the shot](shots/today.png)' }],
      });
      Object.assign(tasks.t2!, {
        body: MARKUP,
        links: [HTML, SVG, NOTES, LONG, SCRATCH, SAID, CLIP, GONE_SHOT].map((copy) => linkRecordOf(copy)),
        comments: [{ at: '2026-12-06T14:06:00.000Z', by: AGENT, files: [], links: [linkRecordOf(SCRATCH)], n: 1, outcome: null, seq: 3, text: 'From the scratch: [its report](file:///scratch/report.md)' }],
      });
    });
  };
  return { CONSOLE, REPORT, LOG, PAPER, OLD, TODAY, BEFORE, AFTER, CLIP, SAME, HTML, SVG, NOTES, LONG, SCRATCH, GONE_SHOT, SAID, seed };
})();

// The page's requests for a linked copy's bytes and for a file's, by id, in the order made
function copyRequests(page: Page): { linked: string[]; files: string[] } {
  const seen = { linked: [] as string[], files: [] as string[] };
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/tasks/links/')) seen.linked.push(path.slice('/api/tasks/links/'.length));
    else if (path.startsWith('/api/tasks/files/')) seen.files.push(path.slice('/api/tasks/files/'.length));
  });
  return seen;
}

test.describe('linked copies on a card (B9 M3)', () => {
  test.use({ boardSet: 11, boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });
  const body = (page: Page, id: string) => card(page, id).locator('[data-task-markdown]');
  const comment = (page: Page, id: string) => card(page, id).locator('[data-task-event="agent"]');
  const copyLink = (page: Page, id: string, name: string) => body(page, id).getByRole('button', { name, exact: true });

  test('a body’s link with a text copy is pressable and asks for nothing before its press; pressed, one read, the reader with its name, size and when it was copied, the report drawn as Markdown; Escape closes it, the keyboard back on the link', async ({ page, board }) => {
    B9.seed(board);
    const seen = copyRequests(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const link = copyLink(page, 't1', 'the report');
    await expect(link).toHaveAttribute('title', /^Opens a copy made Dec [67], /, { timeout: 15_000 });
    expect(await link.getAttribute('href')).toBeNull();
    await page.waitForTimeout(1_000); // a read the page would make for a copy it drew
    expect(seen.linked).toEqual([]);
    await link.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('[data-copy-markdown] h1')).toHaveText('The report', { timeout: 15_000 });
    await expect(dialog.getByRole('heading', { name: 'report.md', exact: true })).toBeVisible();
    await expect(dialog).toContainText(`${B9.REPORT.bytes} bytes`);
    await expect(dialog).toContainText(COPIED);
    await expect(dialog.locator('[data-streamdown="strong"]')).toHaveText('held');
    expect(seen.linked).toEqual([B9.REPORT.id]);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(link).toBeFocused();
  });

  test('a link with no copy is refused as before, its title naming the app (K67)', async ({ page, board }) => {
    B9.seed(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const gone = body(page, 't1').locator('[data-link-refused]', { hasText: 'gone' });
    await expect(gone).toHaveAttribute('title', 'Opens in the MAWS app', { timeout: 15_000 });
    expect(await gone.getAttribute('href')).toBeNull();
  });

  test('a log’s copy opens as its text; a copy of another kind is saved under its link’s last name, with no navigation and no reader', async ({ page, board }) => {
    B9.seed(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await copyLink(page, 't1', 'the log').click({ timeout: 15_000 });
    await expect(page.getByRole('dialog').locator('pre[data-copy-text]')).toHaveText(LINKED_LOG, { timeout: 15_000 });
    await page.keyboard.press('Escape');
    const before = page.url();
    const download = page.waitForEvent('download');
    await copyLink(page, 't1', 'the paper').click();
    expect((await download).suggestedFilename()).toBe('paper.pdf');
    expect(page.url()).toBe(before);
    expect(page.context().pages()).toHaveLength(1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a picture’s copy opens at full size and a recording’s plays, each through the files’ road, never the linked one; a picture’s dialog says when it was copied (K64)', async ({ page, board }) => {
    B9.seed(board);
    const seen = copyRequests(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await copyLink(page, 't1', 'recording').click({ timeout: 15_000 });
    const video = page.getByRole('dialog').locator('video');
    await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
    await expect(page.getByRole('dialog')).toContainText(COPIED);
    expect(seen.files).toContain(B9.CLIP.id);
    await page.keyboard.press('Escape');
    await comment(page, 't1').getByRole('button', { name: 'the shot', exact: true }).click();
    await expect(page.getByRole('dialog').locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect(page.getByRole('dialog')).toContainText(COPIED);
    expect(seen.files).toContain(B9.TODAY.id);
    expect(seen.linked).toEqual([]);
  });

  test('a body’s image with a picture’s copy is drawn in place at its size; two of one last name draw their own pictures; the attached file stays in its row, and a link naming it opens it, a record for the same path present', async ({ page, board }) => {
    B9.seed(board);
    const seen = copyRequests(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    const placed = body(page, 't1').locator('[data-attached-as="placed"]');
    await expect(placed).toHaveCount(3, { timeout: 15_000 });
    expect(await placed.evaluateAll((places) => places.map((place) => place.getAttribute('data-attached-file')))).toEqual([B9.TODAY.id, B9.BEFORE.id, B9.AFTER.id]);
    const today = placed.first().locator('img');
    await expect(today).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(await today.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight, Math.round(image.getBoundingClientRect().width)])).toEqual([160, 90, 160]);
    await expect(placed.nth(1).locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect(placed.nth(2).locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(await placed.nth(1).locator('img').getAttribute('src')).not.toBe(await placed.nth(2).locator('img').getAttribute('src'));
    await placed.first().getByRole('button').click();
    await expect(page.getByRole('dialog')).toContainText(COPIED);
    await page.keyboard.press('Escape');
    const attached = card(page, 't1').getByRole('group', { name: 'Attached' });
    await expect(attached.locator(`[data-attached-file="${B9.CONSOLE.id}"]`)).toHaveCount(1);
    const named = copyLink(page, 't1', 'the attached shot');
    await expect(named).toHaveAttribute('data-attached-link', B9.CONSOLE.id);
    await named.click();
    await expect(page.getByRole('dialog').locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(seen.linked).toEqual([]);
    expect(seen.files).not.toContain(B9.SAME.id);
  });

  test('nothing an agent linked runs: an HTML and an SVG copy open as their text, a Markdown copy draws its markup as text, its diagram as its code, its images as their words and its other links as text; no frame, no script, no request for anything a copy names; its web link opens a tab by a click or a middle click (Q.l)', async ({ page, board }) => {
    B9.seed(board);
    const seen = copyRequests(page);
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
      ['the plan', 'Links inside a copy don’t open here.'],
      ['write', 'Links inside a copy don’t open here.'],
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
    expect(seen.linked).toEqual([B9.HTML.id, B9.SVG.id, B9.NOTES.id]);
  });

  test('a copy opens as its bytes are, not as its record says; a recording placed in a body says when it was copied as it plays; a picture’s copy no longer held says so where it is placed (N19, K64, K65)', async ({ page, board }) => {
    B9.seed(board);
    const seen = copyRequests(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t2');
    const dialog = page.getByRole('dialog');
    // a record that says text, over a picture's bytes: read whole once, and shown at full size from them
    await copyLink(page, 't2', 'the said text').click({ timeout: 15_000 });
    await expect(dialog.locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(await dialog.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await expect(dialog).toContainText(COPIED);
    expect(seen.linked).toEqual([B9.SAID.id]);
    expect(seen.files).not.toContain(B9.SAID.id);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    // the gone picture's place says so
    const gone = body(page, 't2').locator(`[data-attached-as="placed"][data-attached-file="${B9.GONE_SHOT.id}"]`);
    await expect(gone).toContainText('This copy is no longer held.', { timeout: 15_000 });
    // the recording plays in its place, saying when it was copied
    const place = body(page, 't2').locator(`[data-attached-as="placed"][data-attached-file="${B9.CLIP.id}"]`);
    await expect(place.locator('[data-attached-caption]')).toHaveCount(0);
    await place.getByRole('button', { name: 'Play the run in place' }).click();
    const video = place.locator('video');
    await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect(place.locator('[data-attached-caption]')).toHaveText(COPIED);
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
    expect(seen.linked).toEqual([B9.SAID.id]);
  });

  test('a copy the store no longer holds says so (K65), and text one byte past the most shown says it is too long, above Download (K62)', async ({ page, board }) => {
    B9.seed(board);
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

  test('a `file:` link with a copy opens it on the page, in a body and in a comment, and as an image’s chip; one with no copy is as the page draws it (N25)', async ({ page, board }) => {
    B9.seed(board);
    const seen = copyRequests(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t2');
    for (const [holder, name] of [[body(page, 't2'), 'the scratch report'], [body(page, 't2'), 'the scratch image'], [comment(page, 't2'), 'its report']] as const) {
      await holder.getByRole('button', { name, exact: true }).click({ timeout: 15_000 });
      await expect(page.getByRole('dialog').locator('[data-copy-markdown]')).toHaveText('the scratch report', { timeout: 15_000 }); // its path ends .md
      await page.keyboard.press('Escape');
    }
    expect(seen.linked).toEqual([B9.SCRATCH.id, B9.SCRATCH.id, B9.SCRATCH.id]);
    await expect(body(page, 't2').locator('[data-linked-copy]', { hasText: 'another' })).toHaveCount(0);
    await expect(body(page, 't2')).toContainText('another');
  });

  test('over the stand-in at the set’s version 10 whose store carries linked copies, every link is drawn as before B9 and no copy is asked for (N17)', async ({ page, board, playSet }) => {
    B9.seed(board);
    playSet(10);
    const seen = copyRequests(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await expect(body(page, 't1').locator('[data-link-refused]', { hasText: 'the report' })).toHaveAttribute('title', 'Opens in the MAWS app', { timeout: 15_000 });
    await expect(card(page, 't1').locator('[data-linked-copy]')).toHaveCount(0);
    await expect(body(page, 't1').locator('[data-attached-as="placed"]')).toHaveCount(0);
    await page.waitForTimeout(1_000);
    expect(seen.linked).toEqual([]);
    expect(seen.files.filter((id) => id !== B9.CONSOLE.id)).toEqual([]);
  });

  test('a card kept across a reconnection to a service that gives none offers no copy, closes its reader, and asks for no copy’s bytes (N17)', async ({ page, board, playSet }) => {
    test.setTimeout(120_000);
    B9.seed(board);
    const seen = copyRequests(page);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await expect(body(page, 't1').locator('[data-attached-as="placed"] img').first()).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await copyLink(page, 't1', 'the report').click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 15_000 });
    // from the drop on, no copy asked for by either road: the attached file's own read alone may be made again
    const linked = seen.linked.length;
    const files = seen.files.length;
    await board.stop();
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 });
    await expect(body(page, 't1'), 'the card kept through the drop').toBeVisible();
    playSet(10);
    const answered: number[] = [];
    page.on('response', (response) => {
      if (response.status() === 200 && /^\/api\/tasks(?:\/t[0-9]+)?$/.test(new URL(response.url()).pathname)) answered.push(Date.now());
    });
    await board.restart();
    await expect.poll(() => answered.length, { timeout: 30_000, message: 'the new connection read the board' }).toBeGreaterThan(0);
    await expect(body(page, 't1').locator('[data-link-refused]', { hasText: 'the report' })).toHaveCount(1, { timeout: 30_000 });
    await expect(card(page, 't1').locator('[data-linked-copy]')).toHaveCount(0);
    await expect(body(page, 't1').locator('[data-attached-as="placed"]')).toHaveCount(0);
    await page.waitForTimeout(1_500);
    expect(seen.linked.slice(linked)).toEqual([]);
    expect(seen.files.slice(files).filter((id) => id !== B9.CONSOLE.id)).toEqual([]);
  });
});

// The Task Board's B9, M3's Decisions: the page's pictures of the built links for the owner's eye, at a phone's width
// (390 px), in `b9-pictures/` under the suite's output directory, named `page-phone-<n>-<subject>.png`; the gate keeps them
// with the run's reports (gate.yml's e2e upload, under --evidence or a failure), and none is committed. What a picture
// shows is asserted before it is taken.
test.describe('the pictures for the owner (B9, M3; Q.n)', () => {
  test.use({ boardSet: 11, boardOptions: { store: 'done-current', side: 'before', targets: { [ASKER]: RUNNING } } });
  const PHONE = { width: 390, height: 844 };
  const shot = (page: Page, subject: string) => page.screenshot({ path: join(test.info().project.outputDir, 'b9-pictures', `page-phone-${subject}.png`), animations: 'disabled', caret: 'hide' });
  const body = (page: Page, id: string) => card(page, id).locator('[data-task-markdown]');

  test('a body with links that open their copies and one with none; the reader with a Markdown report, a log and a copy no longer held; pictures placed from their copies and one at full size; a recording’s copy playing; a comment whose link opens its copy', async ({ page, board }) => {
    test.setTimeout(120_000);
    B9.seed(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t1');
    await page.setViewportSize(PHONE);
    const dialog = page.getByRole('dialog');
    const close = async () => {
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    };

    await expect(body(page, 't1').locator('[data-linked-copy]').first()).toBeVisible({ timeout: 15_000 });
    await expect(body(page, 't1').locator('[data-link-refused]', { hasText: 'gone' })).toBeVisible();
    await shot(page, '1-body-links-with-and-without-a-copy');

    await body(page, 't1').getByRole('button', { name: 'the report', exact: true }).click();
    await expect(dialog.locator('[data-copy-markdown] h1')).toHaveText('The report', { timeout: 15_000 });
    await shot(page, '2-reader-markdown-report');
    await close();

    await body(page, 't1').getByRole('button', { name: 'the log', exact: true }).click();
    await expect(dialog.locator('pre[data-copy-text]')).toHaveText(LINKED_LOG, { timeout: 15_000 });
    await shot(page, '3-reader-log');
    await close();

    await body(page, 't1').getByRole('button', { name: 'the old notes', exact: true }).click();
    await expect(dialog).toContainText('This copy is no longer held.', { timeout: 15_000 });
    await shot(page, '4-reader-no-longer-held');
    await close();

    const placed = body(page, 't1').locator('[data-attached-as="placed"] img');
    await expect(placed).toHaveCount(3, { timeout: 15_000 });
    for (let i = 0; i < 3; i += 1) await expect(placed.nth(i)).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await placed.first().scrollIntoViewIfNeeded();
    await shot(page, '5-pictures-placed-from-their-copies');
    await placed.first().click();
    await expect(dialog).toContainText(COPIED);
    await shot(page, '6-picture-copy-full-size');
    await close();

    await body(page, 't1').getByRole('button', { name: 'recording', exact: true }).click();
    const video = dialog.locator('video');
    await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
    await video.evaluate((element: HTMLVideoElement) => element.pause());
    await shot(page, '7-recording-copy-playing');
    await close();

    const words = card(page, 't1').locator('[data-task-event="agent"]');
    await words.scrollIntoViewIfNeeded();
    await expect(words.getByRole('button', { name: 'run', exact: true })).toBeVisible();
    await shot(page, '8-comment-whose-link-opens-its-copy');
  });

  test('the reader with too long a text, a Markdown copy whose markup is drawn as text and whose diagram is its code; a recording placed and playing; a picture’s copy no longer held', async ({ page, board }) => {
    test.setTimeout(120_000);
    B9.seed(board);
    await page.setViewportSize({ width: 1280, height: 860 });
    await open(page, board, '/tasks/t2');
    await page.setViewportSize(PHONE);
    const dialog = page.getByRole('dialog');
    await body(page, 't2').getByRole('button', { name: 'the long log', exact: true }).click({ timeout: 15_000 });
    await expect(dialog).toContainText('This copy is too long to show here.', { timeout: 15_000 });
    await shot(page, '9-reader-too-long');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await body(page, 't2').getByRole('button', { name: 'the notes', exact: true }).click();
    await expect(dialog.locator('[data-copy-markdown] h1')).toHaveText('Notes with markup', { timeout: 15_000 });
    await shot(page, '10-reader-markdown-with-markup-as-text');
    const fence = dialog.locator('[data-streamdown="code-block"][data-language="mermaid"]');
    await expect(fence).toContainText('click A', { timeout: 15_000 });
    await fence.scrollIntoViewIfNeeded();
    await shot(page, '13-reader-mermaid-fence-as-code');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // a recording placed in the body, playing in its place with when it was copied; a picture's copy no longer held
    const place = body(page, 't2').locator(`[data-attached-as="placed"][data-attached-file="${B9.CLIP.id}"]`);
    await place.getByRole('button', { name: 'Play the run in place' }).click();
    const video = place.locator('video');
    await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect(place.locator('[data-attached-caption]')).toHaveText(COPIED);
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
    await video.evaluate((element: HTMLVideoElement) => element.pause());
    await place.scrollIntoViewIfNeeded();
    await shot(page, '11-recording-placed-playing');
    const gone = body(page, 't2').locator(`[data-attached-as="placed"][data-attached-file="${B9.GONE_SHOT.id}"]`);
    await expect(gone).toContainText('This copy is no longer held.');
    await gone.scrollIntoViewIfNeeded();
    await shot(page, '12-picture-copy-no-longer-held');
  });
});

// The Task Board's B10, M2 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54, T9, K68 to K72; C.g,
// A18): the line under an act says what became of its notice, as the reader's `delivery` gives it, over the pin's
// `show-delivery` store, whose t1 holds one notice of each row of the readers' rule, the stand-in printing each delivery
// as the pin's reader did (test/support/task-board-delivery.ts). A delivery moves no `seq` and writes no store: the page's
// own reads find it.
test.describe('what became of a notice (B10, M2)', () => {
  test.use({ boardSet: 11, boardOptions: { store: DELIVERY_STEP, side: 'before', targets: { [ASKER]: RUNNING } } });
  // what each line reads: the one table both suites share (test/support/task-board-delivery.ts)
  const lines = (page: Page, id: string) => card(page, id).locator('[data-task-event="person"] [data-task-sent]');
  /** The store put in place as the door replaces it. */
  const seedText = (mawsd: Mawsd, text: string) => {
    mkdirSync(join(mawsd.home, 'tasks'), { recursive: true });
    const path = join(mawsd.home, 'tasks', 'state.json');
    writeFileSync(`${path}.next`, text);
    renameSync(`${path}.next`, path);
  };
  const pin = pinDeliveries();

  test('each act’s line says what the reader’s `delivery` gives: delivered and woken with the time, not delivered, no longer waiting, waiting; and what it said before where the read carries none (C.g)', async ({ page, board, playReceipts }) => {
    playReceipts(pin);
    await open(page, board, '/tasks/t1');
    await expect(lines(page, 't1')).toHaveCount(9, { timeout: 20_000 });
    for (const [i, line] of pinLines(pin).entries()) await expect(lines(page, 't1').nth(i), `t1.${i + 1}`).toHaveText(line);
  });

  test('a notice not delivered whose act a start has shown says the start showed it; delivered and woken still say so with a start beside them', async ({ page, board, playReceipts }) => {
    const pictures = pictureStore(Date.now());
    seedText(board, pictures.store);
    playReceipts(pictures.receipts);
    await open(page, board, '/tasks/t2');
    await expect(lines(page, 't2')).toHaveCount(3, { timeout: 20_000 });
    for (const [i, line] of pictureLines(pictures.receipts).t2.entries()) await expect(lines(page, 't2').nth(i), `t2.${i + 1}`).toHaveText(line);
  });

  test('a notice owed reads waiting; once the receipt says delivered, the line says so with its time within the page’s reading interval, with no press and no request but the page’s own reads (C.g, A18)', async ({ page, board, playReceipts }) => {
    playReceipts(pin);
    await open(page, board, '/tasks/t1');
    const owed = lines(page, 't1').nth(6); // t1.7: an event not settled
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

  test.describe('over a sminos of before the delivery version', () => {
    test.use({ boardSet: 9 });

    test('every line is what master draws for the same store: no `delivery` is printed, whatever sminos’s receipts say (C.g)', async ({ page, board, playReceipts }) => {
      playReceipts(pin);
      await open(page, board, '/tasks/t1');
      await expect(lines(page, 't1')).toHaveCount(9, { timeout: 20_000 });
      for (const [i, line] of MASTER_LINES.entries()) await expect(lines(page, 't1').nth(i), `t1.${i + 1}`).toHaveText(line);
    });
  });

  // M2's Decisions: the page's two pictures for the owner's eye, at a phone's 480 px (the card in the list's place): a
  // card whose acts' lines read K68, K69 and the start that showed one, and a card whose lines read K70, K71 and K72.
  // Each is written under the suite's output directory, in `b10-pictures/`; the gate keeps it with the run's reports
  // (gate.yml's e2e upload, under --evidence or a failure), and none is committed. What a picture shows is asserted
  // before it is taken.
  test('the pictures for the owner: delivered, woken and shown at a start; waiting, not delivered and no longer waiting (M2)', async ({ page, board, playReceipts }) => {
    const pictures = pictureStore(Date.now());
    seedText(board, pictures.store);
    playReceipts(pictures.receipts);
    const shot = (name: string) => page.screenshot({ path: join(test.info().project.outputDir, 'b10-pictures', `page-narrow-${name}.png`), animations: 'disabled', caret: 'hide' });
    // paired over the list, then narrowed: at a phone's width a card stands in the list's place
    await open(page, board, '/tasks');
    await page.setViewportSize({ width: 480, height: 900 });
    await page.goto(`${board.url}/tasks/t2`);
    const want = pictureLines(pictures.receipts);
    await expect(lines(page, 't2')).toHaveCount(3, { timeout: 20_000 });
    for (const [i, line] of want.t2.entries()) await expect(lines(page, 't2').nth(i), `t2.${i + 1}`).toHaveText(line);
    await card(page, 't2').locator('[data-task-event="person"]').first().scrollIntoViewIfNeeded();
    await shot('1-delivered-woken-shown');
    await page.goto(`${board.url}/tasks/t3`);
    await expect(lines(page, 't3')).toHaveCount(3, { timeout: 20_000 });
    for (const [i, line] of want.t3.entries()) await expect(lines(page, 't3').nth(i), `t3.${i + 1}`).toHaveText(line);
    await card(page, 't3').locator('[data-task-event="person"]').first().scrollIntoViewIfNeeded();
    await shot('2-waiting-not-delivered-no-longer-waiting');
  });
});
