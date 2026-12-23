// Tasks and Questions, a sleeping Mac's among them (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b;
// acceptance 12, and 8 with a card's own frame): two scripted machines of the rig's org serve the store (e2e/scripted.ts),
// studio the one that falls silent. Tasks shows both machines' open and closed tasks and Questions every session's open
// questions; a Done with a note and an answer pressed for studio read "Sent · waiting for studio", offer Take back while
// they wait and none once studio has them, and read as the door answered once studio answers; an address opens its
// record, a session's by S18's order and a question's (a notification's) at its question; on a 390-pixel screen each
// place is one pane with a way back; a block of HTML in a task runs on the frame host; studio's part, once it has been
// silent past H7's bound, says the time of its copy, and loft's, which still calls, does not; and nothing an agent
// wrote is drawn as a diagram. The page runs under the site's policy throughout.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { FRAMES, SITE } from './rig';
import type { Scripted } from './scripted';
import { loadScripted } from './scripted-load';
import { signedIn } from './signed';

const SILENT_MS = 11 * 60_000; // past H7's COPY_BEHIND_MS, ten minutes
const FENCE = '```mermaid\nflowchart LR\n  A --> B\n```';
const BLOCK = '<div id="from-the-agent"><b>a block that runs</b></div>';
const uuid = (n: number) => `5eed0000-0000-4000-8000-0000000f${String(n).padStart(4, '0')}`;

/** Every violation of the page's policy, from before its first script, kept here across every load of the page. */
async function watched(page: Page): Promise<() => unknown[]> {
  const seen: unknown[] = [];
  await page.exposeFunction('__violation', (violation: unknown) => void seen.push(violation));
  await page.addInitScript(() => {
    const report = (window as unknown as { __violation: (v: unknown) => void }).__violation;
    document.addEventListener('securitypolicyviolation', (event) => report({ directive: event.effectiveDirective, blocked: event.blockedURI, at: location.pathname }));
  });
  return () => seen;
}

test('Tasks and Questions draw every Mac’s copy, press for a sleeping one, open an address, and say when a copy is old', async ({ browser, admin, rig }) => {
  test.setTimeout(240_000);
  const scripted = await loadScripted();
  const org = await scripted.scriptedOrg(rig.hub, admin.keys);
  const machines: Scripted[] = [];
  const studio = await org.machine('studio');
  const loft = await org.machine('loft');
  machines.push(studio, loft);
  const t1 = scripted.pinTask({ body: `Sign in, then confirm.\n\n${FENCE}\n\n${BLOCK}` }, 't1');
  const studioTasks = [t1, scripted.pinTask({}, 't5')];
  const loftTasks = [scripted.pinTask({}, 't2'), scripted.pinTask({}, 't6')];
  // studio's sheets: S1 stored under its own session; S2 kept by J, which stores nothing; K stores S3 and keeps S4
  const S1 = scripted.pinSheet('answer-applied');
  const J = uuid(1);
  const K = uuid(2);
  const S2 = scripted.pinSheet('batch', uuid(3));
  const S3 = scripted.pinSheet('mixed', K);
  const S4 = scripted.pinSheet('mixed', uuid(4));
  const studioSheets = [{ model: S1 }, { model: S2, keeper: J }, { model: S3 }, { model: S4, keeper: K }];
  const loftSheets = [{ model: scripted.pinSheet('mixed', uuid(5)) }];
  await studio.tasks(studioTasks, 11);
  await studio.sheets(studioSheets);
  await loft.tasks(loftTasks, 11);
  await loft.sheets(loftSheets);

  const { context, page } = await signedIn(browser, admin);
  try {
    const violations = await watched(page);
    await page.goto(`${SITE}/tasks`); // the landing is the fleet (FV4); Tasks is a place of its own

    await test.step('Tasks shows both machines’ open tasks, and their closed ones under Closed', async () => {
      await expect(page.getByText('Log in to the cloud console').first()).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText('Rotate the signing key').first()).toBeVisible();
      await expect(page.getByText('Pick the account').first()).toBeVisible();
      await page.getByRole('tab', { name: /^Closed/ }).click();
      await expect(page.getByText('Sign the release').first()).toBeVisible();
      await page.getByRole('tab', { name: /^Open/ }).click();
    });

    await test.step('Questions shows every session’s sheet of both machines', async () => {
      await page.getByRole('navigation', { name: 'Places' }).getByRole('link', { name: 'Questions' }).click();
      await expect(page.locator(`[data-sheet-machine="${studio.ref}"][data-sheet-session="${S1.session}"]`)).toBeVisible({ timeout: 20_000 });
      await expect(page.locator(`[data-sheet-machine="${loft.ref}"]`)).toHaveCount(1);
    });

    await test.step('a task’s address opens it; its mermaid fence is code, and its block of HTML runs on the frame host', async () => {
      await page.goto(`${SITE}/machines/${studio.ref}/tasks/t1`);
      const card = page.locator('[data-task-markdown]').first();
      await expect(card).toContainText('A --> B', { timeout: 20_000 });
      await expect(card.locator('[data-streamdown="code-block"][data-language="mermaid"]')).toHaveCount(1);
      await expect(page.locator('.transcript-mermaid-diagram')).toHaveCount(0);
      const frame = page.locator('iframe').first();
      await expect(frame).toHaveAttribute('src', new RegExp(`^${FRAMES}/#`));
      await expect(page.frameLocator('iframe').first().locator('#from-the-agent')).toContainText('a block that runs', { timeout: 15_000 });
    });

    await test.step('a Done with a note for the sleeping Mac waits, is taken back no longer once handed, and reads as the door answered', async () => {
      await page.getByRole('textbox', { name: 'Your note on t1' }).fill('Signed in; the dashboard loads.');
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await expect(page.getByText('Sent · waiting for studio').first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'Take back' })).toBeVisible();
      // the card's viewing sent a `seen` of t1 too (H7's S11): the Done is the press whose line is one
      const handed = (await studio.handed()).find((h) => h.press.record === 't1' && h.press.lines[0]?.act === 'done')!;
      await expect(page.getByText('Sent · studio has it').first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'Take back' })).toHaveCount(0);
      const line = handed.press.lines[0]!.key;
      const receipt = { v: 1, key: line, act: 'done', verdict: 'applied', task: 't1', revision: t1.revision + 1, state: 'done', outcome: 't1.1', told: 'now' };
      await studio.answer([{ v: 1, key: handed.press.key, at: new Date().toISOString(), part: 'receipt', receipt }]);
      await expect(page.getByText(/Applied on studio/).first()).toBeVisible({ timeout: 15_000 });
    });

    await test.step('a question’s address opens its sheet at its question; an answer waits, is handed, and reads as the door answered', async () => {
      await page.goto(`${SITE}/machines/${studio.ref}/s/${S1.session}?q=q2`);
      const q2 = page.locator('[data-sheet-question="q2"]');
      await expect(q2).toBeVisible({ timeout: 20_000 });
      await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-sheet-question]')?.getAttribute('data-sheet-question') ?? null)).toBe('q2');
      await q2.getByText('No', { exact: true }).click();
      await page.getByRole('button', { name: /^Send/ }).click();
      await expect(page.getByText('Sent · waiting for studio').first()).toBeVisible({ timeout: 15_000 });
      await expect(q2.getByRole('button', { name: 'Take back' })).toBeVisible();
      const handed = (await studio.handed()).find((h) => h.press.record === S1.session)!;
      await expect(q2.getByText('Sent · studio has it')).toBeVisible({ timeout: 15_000 });
      // unlike a task's, a handed answer is still taken back (H7's KS11): its Take back is a retract line of its own
      await expect(q2.getByRole('button', { name: 'Take back' })).toBeVisible();
      const at = new Date().toISOString();
      const line = handed.press.lines[0]!.key;
      await studio.answer([
        { v: 1, key: handed.press.key, at, part: 'receipt', receipt: { sheet: 'appended', lines: 1 } },
        { v: 1, key: handed.press.key, at, part: 'verdict', line, verdict: { verdict: 'applied', kind: 'answer', at, id: 'q2' } },
      ]);
      await expect(page.getByText(/Applied on studio/).first()).toBeVisible({ timeout: 15_000 });
    });

    await test.step('a session’s address opens the record stored under it, else the one it keeps, else one it formerly kept', async () => {
      const opened = async (id: string) => {
        await page.goto(`${SITE}/machines/${studio.ref}/s/${id}`);
        const sheet = page.locator('[data-sheet-page] [data-sheet-session]');
        await expect(sheet).toBeVisible({ timeout: 20_000 });
        return sheet.getAttribute('data-sheet-session');
      };
      expect(await opened(S2.session)).toBe(S2.session);
      expect(await opened(J)).toBe(S2.session);
      expect(await opened(K)).toBe(K); // K stores S3 and keeps S4: the record stored under it
      // and the conversation's other sheet, S4, is one tap away
      await expect(page.getByRole('navigation', { name: 'Other sheets of this conversation' }).getByRole('link')).toHaveAttribute('href', `/machines/${studio.ref}/s/${S4.session}`);
    });

    await test.step('on a 390-pixel screen each place is one pane, with a way back', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${SITE}/tasks`);
      await expect(page.locator('[data-task-board="narrow"]')).toBeVisible({ timeout: 20_000 });
      await page.getByText('Rotate the signing key').first().click();
      await expect(page).toHaveURL(`${SITE}/machines/${loft.ref}/tasks/t2`);
      await expect(page.getByRole('tab', { name: /^Open/ })).toHaveCount(0); // the list is not drawn beside the card
      await page.getByRole('navigation', { name: 'Where you are' }).getByRole('link', { name: 'Tasks' }).click();
      await expect(page).toHaveURL(`${SITE}/tasks`);
      await expect(page.getByRole('tab', { name: /^Open/ })).toBeVisible();
      await page.getByRole('navigation', { name: 'Places' }).getByRole('link', { name: 'Questions' }).click();
      await page.locator(`[data-sheet-machine="${loft.ref}"] a`).click();
      await expect(page.locator('[data-sheet-page] [data-sheet-session]')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('[data-fleet-foot]')).toHaveCount(0);
      await page.getByRole('navigation', { name: 'Where you are' }).getByRole('link', { name: 'Questions' }).click();
      await expect(page).toHaveURL(`${SITE}/questions`);
      await page.setViewportSize({ width: 1280, height: 800 });
    });

    await test.step('a Mac silent past the bound says the time of its copy, on both places; one still calling does not', async () => {
      // loft calls again eleven minutes on; studio has not called since it answered
      await loft.clockOn(SILENT_MS);
      await loft.tasks(loftTasks, 11);
      await loft.sheets(loftSheets);
      await page.clock.install({ time: Date.now() + SILENT_MS });
      await page.goto(`${SITE}/tasks`);
      await expect(page.getByText(/^studio · copy from \d+\s?m(in)? ago$/).first()).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(/^loft · copy from/)).toHaveCount(0);
      await page.goto(`${SITE}/questions`);
      await expect(page.getByText(/^studio · copy from \d+\s?m(in)? ago$/).first()).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(/^loft · copy from/)).toHaveCount(0);
    });

    expect(violations()).toEqual([]);
  } finally {
    await context.close();
    for (const m of machines) m.close();
  }
});
