// Tasks and Questions over a hub's copy (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b; acceptance
// 12, and 8 with a card's own frame): two scripted machines of the rig's org serve the store (e2e/scripted.ts). Tasks
// shows both machines' open and closed tasks and Questions every session's open questions; a Done with a note and an
// answer pressed for studio read "Sent · waiting for studio", offer Take back while they wait, and read as the door
// answered once studio answers; a question's address (a notification's) opens at its question, and a session's opens
// its record by S18's order; and a block of HTML in a task runs on the frame host. The page runs under the site's policy
// throughout. The narrow layout is shell.spec.ts's; the ways back and a copy that is behind are src/shell/Shell.test.tsx's;
// a diagram's fence drawn as code is src/places/places.test.tsx's.
import { createHash } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { FRAMES, SITE } from './rig';
import type { Scripted } from './scripted';
import { loadScripted } from './scripted-load';
import { signedIn } from './signed';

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

/** Every count a page of `context` puts on the app's icon, from before its first script. */
async function badges(context: BrowserContext): Promise<number[]> {
  const counts: number[] = [];
  await context.exposeBinding('__badge', (_source, count: number) => void counts.push(count));
  await context.addInitScript(() => {
    const value = async (count: number) => (window as unknown as { __badge(count: number): void }).__badge(count);
    Object.defineProperty(Navigator.prototype, 'setAppBadge', { configurable: true, value });
  });
  return counts;
}

test('Tasks and Questions draw every Mac’s copy, press for one and read its door’s answer, and open an address', async ({ browser, admin, rig }) => {
  test.setTimeout(180_000);
  const scripted = await loadScripted();
  const org = await scripted.scriptedOrg(rig.hub, admin.keys);
  const machines: Scripted[] = [];
  const studio = await org.machine('studio');
  const loft = await org.machine('loft');
  machines.push(studio, loft);
  const t1 = scripted.pinTask({ body: `Sign in, then confirm.\n\n${BLOCK}` }, 't1');
  // studio's sheets: S1 stored under its own session; S2 kept by J, which stores nothing; K stores S3 and keeps S4
  const S1 = scripted.pinSheet('answer-applied');
  const [J, K] = [uuid(1), uuid(2)];
  const S2 = scripted.pinSheet('batch', uuid(3));
  const S3 = scripted.pinSheet('mixed', K);
  const S4 = scripted.pinSheet('mixed', uuid(4));
  await studio.tasks([t1, scripted.pinTask({}, 't5')], 11, 1);
  await studio.sheets([{ model: S1 }, { model: S2, keeper: J }, { model: S3 }, { model: S4, keeper: K }], 2);
  await loft.tasks([scripted.pinTask({}, 't2'), scripted.pinTask({}, 't6')], 11, 0);
  await loft.sheets([{ model: scripted.pinSheet('mixed', uuid(5)) }], 1);

  let counts: number[] = [];
  const { context, page } = await signedIn(browser, admin, {}, async (context) => void (counts = await badges(context)));
  try {
    const violations = await watched(page);
    await page.goto(`${SITE}/tasks`);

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

    await test.step('a task’s address opens it, and its block of HTML runs on the frame host', async () => {
      await page.goto(`${SITE}/machines/${studio.ref}/tasks/t1`);
      await expect(page.locator('[data-task-markdown]').first()).toContainText('Sign in, then confirm.', { timeout: 20_000 });
      await expect(page.locator('iframe').first()).toHaveAttribute('src', new RegExp(`^${FRAMES}/#`));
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

    await test.step('a session’s address opens the record stored under it, else the one it keeps', async () => {
      const opened = async (id: string) => {
        await page.goto(`${SITE}/machines/${studio.ref}/s/${id}`);
        const sheet = page.locator('[data-sheet-page] [data-sheet-session]');
        await expect(sheet).toBeVisible({ timeout: 20_000 });
        return sheet.getAttribute('data-sheet-session');
      };
      expect(await opened(J)).toBe(S2.session);
      expect(await opened(K)).toBe(K); // K stores S3 and keeps S4: the record stored under it
      // and the conversation's other sheet, S4, is one tap away
      await expect(page.getByRole('navigation', { name: 'Other sheets of this conversation' }).getByRole('link')).toHaveAttribute('href', `/machines/${studio.ref}/s/${S4.session}`);
    });

    await test.step('the icon says how many wait, and says again as one is answered', async () => {
      await expect.poll(() => counts, { timeout: 15_000 }).toContain(4);
      await loft.sheets([], 0);
      await expect.poll(() => counts.at(-1), { timeout: 15_000 }).toBe(3);
    });

    expect(violations()).toEqual([]);
  } finally {
    await context.close();
    for (const m of machines) m.close();
  }
});

// docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, section 2 (acceptance 2)
test('a task’s linked Markdown opens as words, a picture goes with a comment, and Dismiss closes a task by its own act', async ({ browser, admin, rig }) => {
  test.setTimeout(120_000);
  const scripted = await loadScripted();
  const studio = await (await scripted.scriptedOrg(rig.hub, admin.keys)).machine('atelier');
  const notes = Buffer.from('# What was found\n\nThe **queue** drains.\n\n<img src="/api/x" onerror="window.__ran = true"><script>window.__ran = true</script>\n');
  const id = createHash('sha256').update(notes).digest('hex');
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const t1 = scripted.pinTask({ body: 'Read [the notes](/work/notes.md), then confirm.', links: [{ path: '/work/notes.md', id, kind: 'text/plain', bytes: notes.byteLength, at: '2026-12-30T10:00:00.000Z' }] }, 't1');
  await studio.tasks([t1], 12, 1, new Map([[id, notes]]));
  const { context, page } = await signedIn(browser, admin, {});
  try {
    const violations = await watched(page);
    await page.goto(`${SITE}/machines/${studio.ref}/tasks/t1`);

    await test.step('the linked file is drawn by the page’s own Markdown, its tags words', async () => {
      await page.getByRole('button', { name: 'the notes' }).click({ timeout: 20_000 });
      const copy = page.locator('[data-copy-markdown]');
      await expect(copy.getByRole('heading', { name: 'What was found' })).toBeVisible({ timeout: 15_000 });
      await expect(copy.getByText('queue', { exact: true })).toBeVisible(); // a word of its own, its asterisks gone
      await expect(copy.locator('img, script, iframe')).toHaveCount(0);
      await page.keyboard.press('Escape');
      expect(await page.evaluate(() => '__ran' in window)).toBe(false);
    });

    await test.step('a comment brings its picture', async () => {
      await page.locator('input[type="file"]').setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: picture });
      await page.getByRole('textbox', { name: 'Your note on t1' }).fill('This is what I see.');
      await page.getByRole('button', { name: 'Comment', exact: true }).click();
      await expect(page.getByText('Sent · waiting for atelier').first()).toBeVisible({ timeout: 15_000 });
      const { press } = (await studio.handed()).find((h) => h.press.lines[0]?.act === 'comment')!;
      const sha256 = createHash('sha256').update(picture).digest('hex');
      expect(press).toMatchObject({ record: 't1', bytes: [sha256], lines: [{ text: 'This is what I see.', files: [{ id: sha256, name: 'screen.png' }] }] });
    });

    await test.step('Dismiss is pressed as itself, and the task stops waiting for the person', async () => {
      await page.getByRole('textbox', { name: 'Your note on t1' }).fill('Merged already.');
      await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
      await expect(page.getByRole('tab', { name: /^Open/ })).not.toContainText('1', { timeout: 15_000 });
      const { press } = (await studio.handed()).find((h) => h.press.lines[0]?.act === 'dismiss')!;
      expect(press).toMatchObject({ record: 't1', bytes: [], lines: [{ act: 'dismiss', task: 't1', revision: t1.revision, text: 'Merged already.' }] });
    });

    expect(violations()).toEqual([]);
  } finally {
    await context.close();
    studio.close();
  }
});
