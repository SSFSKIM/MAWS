// The Inbox over what sminos, the engine and the index hold on this Mac (support/inbox-scene.ts), never over seeded
// answers (docs/doperpowers/specs/2026-12-25-inbox-design.md, "Acceptance"): one count on every surface, a question
// answered and a task closed where they stand, a message read here and one read elsewhere, and the page as it was left.
import { expect, test, type Page } from '@playwright/test';
import { invoke, value } from './support/c7-replay';
import { ASKS, inboxScene, rowOf, STOPPED, TIMES } from './support/inbox-scene';
import { launchMaws } from './support/launch';
import { pageRegion } from './support/shell';

const inbox = (page: Page) => page.locator('[data-inbox]').filter({ visible: true });
const kind = (page: Page, name: string) => inbox(page).getByRole('group', { name: 'Show', exact: true }).getByRole('button', { name: new RegExp(`^${name}`) });
const project = (page: Page, name: string) => inbox(page).getByRole('navigation', { name: 'Projects', exact: true }).getByRole('button', { name: new RegExp(`^${name}`) });
const cards = (page: Page) => inbox(page).locator('[data-inbox-item]');
const waiting = (page: Page) => rowOf(page).locator('[data-inbox-waiting]');
const unread = (page: Page) => rowOf(page).locator('[data-inbox-unread]');

test('the Inbox: the same counts on every surface, and what is settled or read in it is so everywhere', async () => {
  test.setTimeout(240_000);
  const scene = inboxScene();
  try {
    const maws = await launchMaws({ env: scene.env, prepare: scene.prepare });
    const { page } = maws;
    try {
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1380, 860));
      await scene.open(maws);
      await page.evaluate(() => void (document.hasFocus = () => false)); // the window behind another: what is drawn is not read

      // the row, "All projects", the kinds and the list; and the longest wait of what holds a session up first
      await rowOf(page).click();
      await expect(project(page, 'All projects').locator('[data-inbox-waiting]')).toHaveText((await waiting(page).textContent())!);
      await expect(kind(page, 'Questions').locator('[data-inbox-count]')).toHaveText('4');
      await expect(kind(page, 'Tasks').locator('[data-inbox-count]')).toHaveText('3');
      expect(await cards(page).evaluateAll((items) => items.map((item) => item.getAttribute('data-inbox-kind')))).toEqual(['task', 'questions', 'questions', 'stopped', 'task', 'task']);
      await project(page, 'atlas').click();
      await expect(cards(page)).toHaveCount(3);

      // answered there, as from its sheet; closed there, as on the board
      const asked = cards(page).filter({ hasText: 'Which view should open first' });
      await asked.getByRole('radio', { name: 'The changed corner' }).click();
      await asked.getByRole('button', { name: /^Send/ }).click();
      await expect.poll(() => scene.answers(ASKS), { timeout: 15_000 }).toMatchObject([{ kind: 'answer', id: 'q1', picks: ['The changed corner'] }]);
      await expect(waiting(page)).toHaveText('6', { timeout: 15_000 });
      // the card has moved up under the pointer, where a press counts for nothing until it has stood still
      await expect(async () => {
        if (scene.closed().length === 0) await cards(page).filter({ hasText: 'new disk' }).getByRole('button', { name: 'Done', exact: true }).click({ timeout: 1_000 });
        expect(scene.closed()).toEqual(['done t2']);
      }).toPass({ timeout: 15_000 });

      // read here once its end has been before the person, in its place; and read elsewhere within five seconds
      const told = inbox(page).locator('[data-message]');
      const first = told.filter({ hasText: 'The map tiles now build' });
      const exports = told.filter({ hasText: 'A full atlas exports' });
      await expect(first).toHaveAttribute('data-unread', '');
      const order = await told.evaluateAll((all) => all.map((one) => one.getAttribute('data-message')));
      await page.evaluate(() => void Reflect.deleteProperty(document, 'hasFocus')); // and in front again
      await inbox(page).locator('[data-inbox-list]').evaluate((list) => list.scrollTo(0, list.scrollHeight));
      for (const each of [first, exports]) await expect(each).not.toHaveAttribute('data-unread', '', { timeout: 15_000 });
      expect(await told.evaluateAll((all) => all.map((one) => one.getAttribute('data-message')))).toEqual(order);
      await page.evaluate(() => void (document.hasFocus = () => false)); // the rest stays unread, for the marks made elsewhere
      await project(page, 'orchard').click();
      const { projects } = value(await invoke(page, 'messages.overview', undefined));
      const left = projects.reduce((n, each) => n + each.unread, 0);
      await expect(unread(page)).toHaveText(String(left), { timeout: 15_000 });
      const other = projects.find(({ name }) => name === 'harbour')!;
      value(await invoke(page, 'messages.read', { projects: [{ id: other.id, through: other.lastAt }] }));
      await expect(unread(page)).toHaveText(String(left - other.unread), { timeout: 5_000 });

      // a session stopped at its terminal opens there; the page comes back at its project
      await project(page, 'harbour').click();
      await cards(page).filter({ hasText: STOPPED }).getByRole('button', { name: `Open ${STOPPED}`, exact: true }).last().click();
      await expect(pageRegion(page)).toHaveCount(0);
      await rowOf(page).click();
      await expect(project(page, 'harbour')).toHaveAttribute('aria-current', 'true');

      // a file a message links opens beside the session that said it
      await project(page, 'atlas').click();
      await exports.getByRole('button', { name: /^A full atlas exports/ }).click(); // read before: one line that opens
      await exports.getByRole('button', { name: 'the times' }).click();
      await expect(pageRegion(page)).toHaveCount(0);
      await expect(page.locator('[data-file-viewer]').filter({ visible: true })).toContainText(TIMES, { timeout: 15_000 });
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    } finally {
      await maws.cleanup();
    }
  } finally {
    scene.stop();
  }
});
