// The Fleet page over what sminos, the engine and the index hold on this Mac (support/fleet-scene.ts), never over seeded
// answers (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Acceptance"): one count on every surface, teams that
// hide nobody, a session moved by hand with its channels, questions answered by the keyboard, a task closed in its popup,
// messages read here and elsewhere, and the sidebar as it was left.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { invoke, value } from './support/c7-replay';
import { ASKING, ASKS, ASKS_OLD, AWAY, fleetScene, LEAD, LEAD_TWO, rowOf, SPEAKS, STOPPED, TELLING, TIMES } from './support/fleet-scene';
import { launchMaws } from './support/launch';
import { backToTabs, pageRegion } from './support/shell';

const fleet = (page: Page) => page.locator('[data-fleet]').filter({ visible: true });
const part = (page: Page, name: string) => page.locator('[data-fleet-bar]').filter({ visible: true }).getByRole('button', { name: new RegExp(`^${name}`) });
const block = (page: Page, name: string) => fleet(page).getByRole('region', { name, exact: true });
const list = (page: Page, project: string, name: string) => block(page, project).getByRole('grid', { name: new RegExp(`^${name},`) });
const rows = (page: Page, title: string) => fleet(page).locator(`[data-fleet-session][aria-label^="${title},"]`);
const team = (page: Page, lead: string) => fleet(page).locator('[data-fleet-team]').filter({ has: page.getByRole('row', { name: new RegExp(`^${lead},`) }) });
const status = (page: Page) => page.locator('[data-fleet-status]').filter({ visible: true });
const waiting = (page: Page) => rowOf(page).locator('[data-fleet-waiting]');
const unread = (page: Page) => rowOf(page).locator('[data-fleet-unread]');
const sidebar = (page: Page) => page.locator('[data-region="sidebar"]');
const behind = (page: Page) => page.evaluate(() => void (document.hasFocus = () => false)); // the window behind another: what is drawn is not read
const wide = [1440, 900] as const;

test('the Fleet page: teams hide nobody, a session moved by hand takes its channels along, and the sidebar comes back as it was', async () => {
  test.setTimeout(300_000);
  const scene = fleetScene();
  const userData = mkdtempSync(join(tmpdir(), 'maws-e2e-fleet-'));
  try {
    let maws = await launchMaws({ userData, env: scene.env, prepare: scene.prepare });
    try {
      let { page } = maws;
      const size = () => maws.app.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows()[0]!.setContentSize(to[0], to[1]), wide);
      await size();
      await scene.open(maws);
      await behind(page);
      const inSidebar = (await sidebar(page).locator('[data-tree-id="list:attention"]').textContent())!.replace(/\D/g, '');

      // the sidebar goes with the page, and every session that needs the person has a row under its block's Needs attention
      await expect(sidebar(page)).not.toHaveAttribute('inert', '');
      await rowOf(page).click();
      await expect(fleet(page)).toBeVisible();
      await expect(sidebar(page)).toHaveAttribute('inert', '');
      const needs = fleet(page).getByRole('grid', { name: /^Needs attention,/ }).locator(':scope > [data-fleet-session], :scope > [data-fleet-team] > [data-fleet-session]');
      await expect(needs).toHaveCount(Number(inSidebar));
      // the member that asks stands on its own with its lead's name; those that only told something are on the lead's line
      await expect(list(page, 'atlas', 'Needs attention').getByRole('row', { name: new RegExp(`^${ASKING},.*in ${LEAD}`) })).toBeVisible();
      for (const told of TELLING) await expect(rows(page, told)).toHaveCount(0);
      await expect(rows(page, LEAD)).toHaveAccessibleName(/Team of 8.*2 from its team/);
      // the lead that is put away leads nobody: its member speaks for itself
      await expect(list(page, 'orchard', 'Needs attention').getByRole('row', { name: new RegExp(`^${SPEAKS},`) })).toBeVisible();
      await expect(rows(page, AWAY)).toHaveCount(0);

      // opened, the team has its eight; the one that asks is drawn in both places
      await team(page, LEAD).locator('[data-team-fold]').click();
      await expect(team(page, LEAD).locator('[data-fleet-session]')).toHaveCount(9);
      await expect(rows(page, ASKING)).toHaveCount(2);

      // the arrows go from row to row with the status open, which marks nothing read
      await rows(page, LEAD).first().click();
      await expect(status(page)).toContainText('draws in half the time');
      await expect(status(page)).toContainText('Comparing two ways to draw the shore');
      // written again on a press alone; the engine here is a stand-in that writes nothing, and the status says so
      await status(page).getByRole('button', { name: 'Write again', exact: true }).click();
      await expect(status(page).getByRole('alert')).toContainText('It could not be written', { timeout: 60_000 });
      const first = await status(page).getAttribute('data-fleet-status');
      await rows(page, LEAD).first().focus();
      await page.keyboard.press('ArrowDown');
      await expect(status(page)).not.toHaveAttribute('data-fleet-status', first!);
      await page.keyboard.press('Escape');
      await expect(status(page)).toHaveCount(0);
      await expect(unread(page)).toHaveText('7');

      // from one team to another in one of the channels: it leaves the one the other lead is not in, and keeps the other
      await rows(page, 'river-audit').dragTo(rows(page, LEAD_TWO).first());
      await expect(page.getByText(`river-audit is in ${LEAD_TWO}’s team`).first()).toContainText('left #atlas-maps', { timeout: 15_000 });
      await expect.poll(() => scene.lines().map(({ act, channel, session }) => [act, String(channel).slice(-1), session])).toEqual([['remove', '2', scene.engine('river-audit')]]);
      await expect(rows(page, LEAD).first()).toHaveAccessibleName(/Team of 7/);
      await expect(rows(page, LEAD_TWO).first()).toHaveAccessibleName(/Team of 3/);
      await page.getByRole('button', { name: /^Undo/ }).last().click();
      await expect.poll(() => scene.lines().map(({ act, channel }) => [act, String(channel).slice(-1)]), { timeout: 15_000 }).toEqual([['remove', '2'], ['add', '2']]);
      expect(new Set(scene.lines().map(({ key }) => key)).size, 'a line taken back has a key of its own').toBe(2);
      await expect(rows(page, LEAD).first()).toHaveAccessibleName(/Team of 8/);

      // one session goes on in another while its row is carried: sminos has that one, and the door is not asked for it
      const sent = scene.lines().length;
      await rows(page, 'label-fit').hover();
      await page.mouse.down();
      await page.mouse.move(300, 320, { steps: 3 });
      scene.relist((all) => {
        const row = all.find(({ alias }) => alias === 'label-fit')!;
        Object.assign(row, { former: [row.session], session: '5e550000-0000-4000-8000-000000000999' });
      });
      const onto = block(page, 'atlas').getByRole('heading', { level: 2 });
      await onto.hover({ force: true });
      await onto.hover({ force: true, position: { x: 12, y: 8 } });
      await page.mouse.up();
      await expect(page.getByText('label-fit stands on its own in atlas').first()).toBeVisible({ timeout: 15_000 });
      await page.waitForTimeout(2_000);
      expect(scene.lines().length, 'no line for a session that was handed on').toBe(sent);

      // the whole team completed at once: the member that waits stays, and Undo brings all back
      await rows(page, LEAD).first().click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Complete the whole team', exact: true }).click();
      await expect(rows(page, LEAD)).toHaveCount(0);
      await expect(list(page, 'atlas', 'Needs attention').getByRole('row', { name: new RegExp(`^${ASKING},`) })).toHaveCount(1);
      await page.getByRole('button', { name: /^Undo/ }).last().click();
      await expect(rows(page, LEAD).first()).toHaveAccessibleName(/Team of 7/);

      // left and come to again after a restart, the page is there and the sidebar is as the person had it
      await maws.app.close();
      maws = await launchMaws({ userData, env: scene.env, keepConfigHome: true });
      page = maws.page;
      await size();
      await expect(fleet(page)).toBeVisible({ timeout: 60_000 });
      await expect(sidebar(page)).toHaveAttribute('inert', '');
      await expect(rows(page, LEAD_TWO).first()).toHaveAccessibleName(/Team of 2/, { timeout: 60_000 });
      await backToTabs(page);
      await expect(sidebar(page)).not.toHaveAttribute('inert', '');
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    } finally {
      await maws.cleanup();
    }
  } finally {
    scene.stop();
    rmSync(userData, { recursive: true, force: true });
  }
});

test('Messages, Questions and Tasks: what is settled or read in them is so everywhere', async () => {
  test.setTimeout(240_000);
  const scene = fleetScene();
  try {
    const maws = await launchMaws({ env: scene.env, prepare: scene.prepare });
    const { page } = maws;
    try {
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900));
      await scene.open(maws);
      await behind(page);
      await rowOf(page).click();
      await expect(part(page, 'Messages').locator('[data-fleet-count]')).toHaveText('7');
      await expect(part(page, 'Questions').locator('[data-fleet-count]')).toHaveText('7');
      await expect(part(page, 'Tasks').locator('[data-fleet-count]')).toHaveText('7');
      const counted = async (n: number) => expect.poll(async () => Number(await waiting(page).textContent()), { timeout: 15_000 }).toBe(n);

      // Questions by the keyboard alone: one session's sheet answered and sent, and the next one's comes
      await part(page, 'Questions').click();
      const asked = page.locator('[data-asked]');
      const to = (title: string) => fleet(page).locator('[data-asking]').filter({ hasText: title }).getByRole('button');
      // a question longer than the window opens at its start, and the arrows go to its choices
      await to(ASKING).click();
      await expect(asked.getByText('Should the northern sheets keep their old numbers?')).toBeInViewport();
      await expect(asked.getByRole('radio', { name: 'Keep them' })).not.toBeInViewport();
      await page.keyboard.press('ArrowDown');
      await expect(asked.getByRole('radio', { name: 'Keep them' })).toBeInViewport();
      await to(ASKS).click();
      await expect(asked).toContainText('Which view should open first');
      await page.keyboard.press('Enter');
      await expect(asked.getByRole('radio', { name: 'The changed corner' })).toBeChecked();
      await page.keyboard.press('Meta+Enter');
      await expect.poll(() => scene.answers(ASKS), { timeout: 15_000 }).toMatchObject([{ kind: 'answer', id: 'q1', picks: ['The changed corner'] }]);
      await expect(asked).not.toContainText('Which view should open first');
      await counted(13);
      // the older tool's two questions are answered in one, over the session's bridge
      await to(ASKS_OLD).click();
      const old = page.locator('[data-ask]').filter({ hasText: 'Which piers' });
      await old.getByRole('checkbox', { name: 'The fish pier' }).click();
      await old.getByRole('radio', { name: 'Name the next one' }).click();
      await page.keyboard.press('Meta+Enter');
      await expect.poll(() => scene.decided(), { timeout: 15_000 }).toMatchObject([{ request: 'toolu_tides', body: { behavior: 'allow', updatedInput: { answers: { 'Which piers should the tide table cover?': 'The fish pier', 'What should the table say on a day with no low tide?': 'Name the next one' } } } }]);
      await counted(11);
      // one stopped at its terminal is in the list too, and opens there
      await to(STOPPED).click();
      await expect(asked).toContainText(STOPPED);

      // a task's card is a popup over its column; Esc and Done close it
      await part(page, 'Tasks').click();
      const task = (id: string) => fleet(page).locator(`[data-task-row="${id}"]`).getByRole('button');
      const popup = page.locator('[data-task-popup]');
      await task('t2').click();
      await expect(popup).toContainText('The order waits in the shop.');
      await page.keyboard.press('Escape');
      await expect(popup).toHaveCount(0);
      await expect(task('t2')).toBeFocused();
      await task('t2').click();
      await popup.getByRole('button', { name: 'Done', exact: true }).click();
      await expect.poll(() => scene.closed(), { timeout: 15_000 }).toEqual(['done t2']);
      if ((await popup.count()) > 0) await page.keyboard.press('Escape');

      // Messages: members' are one line; what is read here has its end before the person, and what is read elsewhere goes too
      await part(page, 'Messages').click();
      const project = (name: string) => fleet(page).locator('[data-messages-project]').filter({ hasText: name }).getByRole('button');
      await project('atlas').click();
      const told = fleet(page).locator('[data-message]');
      await expect(told.filter({ hasText: 'The new water draws' })).toHaveAttribute('data-unread', '');
      await expect(told.filter({ hasText: 'The darker ink holds' })).toHaveCount(0);
      const inside = fleet(page).locator('[data-messages-inside]').getByRole('button').first();
      await inside.click();
      await expect(told.filter({ hasText: 'The darker ink holds' })).toBeVisible();
      await inside.click();
      await fleet(page).getByRole('button', { name: 'Mark all read', exact: true }).click(); // of this project: the leads' and the others'
      await expect(unread(page)).toHaveText('4', { timeout: 15_000 });
      await expect(fleet(page).locator('[data-messages-inside]')).toContainText('2');
      const { projects } = value(await invoke(page, 'messages.overview', undefined));
      const other = projects.find(({ name }) => name === 'harbour')!;
      value(await invoke(page, 'messages.read', { projects: [{ id: other.id, through: other.lastAt }] }));
      await expect(unread(page)).toHaveText(String(4 - other.unread), { timeout: 5_000 });

      // a question told in a message is answered under Questions, and the message leads to it there
      await project('orchard').click();
      await told.filter({ hasText: 'Which rows should be picked first?' }).getByRole('button', { name: 'Answer it under Questions' }).click();
      await expect(asked).toContainText('What should the crates be labelled with', { timeout: 10_000 });

      // a file a message links opens beside the session that said it
      await part(page, 'Messages').click();
      await project('atlas').click();
      const exports = told.filter({ hasText: 'A full atlas exports' });
      if ((await exports.getAttribute('data-unread')) === null) await exports.getByRole('button', { name: /^A full atlas exports/ }).click(); // read before: one line that opens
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
