// The hosted store's H7, M2 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The pictures"; M2's
// Decisions): pictures of every drawn state of "The look" for ux-wave's and the owner's eye, taken of the real board and
// sheet over fixtures on a harness page of its own (./store-drawn/), with M1's fixture hosts, which send nothing.
//
// The spec builds the harness itself with Vite's `build` under the page's configuration (its aliases, Tailwind, the
// React plugin), the harness's HTML the one input, into a scratch directory of its own (the configuration's `outDir` is
// out/sheet-page, which the daemon serves and the Mac app's archive holds), and leaves out the page's chunk gate
// (`sheet-page:gate-dynamic-imports`), which rewrites every dynamic import to a gate the harness does not install; the
// configuration does not export it, so it is dropped by its name. The output is served from loopback.
//
// Each state at two sizes: wide, a 1440 px window where the list stands beside the card, as the app draws it; narrow,
// 390 px, one pane, as a phone draws the hosted page. All in the light theme; the list of two machines, a waiting card, a
// press not applied and a sheet's waiting answer in the dark one too. What a picture shows is asserted before it is
// taken. Each is written under the suite's output directory, in `h7-pictures/`, named
// `<wide|narrow>-<light|dark>-<n>-<subject>.png`; the gate keeps it with the run's reports under --evidence, and none is
// committed.
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { build, loadConfigFromFile, type PluginOption } from 'vite';

const PAGE = resolve(import.meta.dirname, '..');
const HARNESS = resolve(import.meta.dirname, 'store-drawn');
const GATE = 'sheet-page:gate-dynamic-imports';

/** The page's plugins less the chunk gate, which must be there to be left out: a renamed gate fails here, not in a picture. */
function withoutGate(options: PluginOption[]): { plugins: PluginOption[]; dropped: number } {
  let dropped = 0;
  const walk = (list: PluginOption[]): PluginOption[] =>
    list.flatMap<PluginOption>((option) => {
      if (Array.isArray(option)) return [walk(option)];
      if (option && typeof option === 'object' && 'name' in option && option.name === GATE) return (dropped += 1), [];
      return [option];
    });
  return { plugins: walk(options), dropped };
}

async function buildHarness(outDir: string): Promise<void> {
  const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, resolve(PAGE, 'vite.config.ts'), PAGE, 'warn');
  if (loaded === null) throw new Error('the page has no Vite configuration');
  const { config } = loaded;
  const { plugins, dropped } = withoutGate(config.plugins ?? []);
  expect(dropped, `the page's configuration holds ${GATE} once`).toBe(1);
  await build({
    ...config,
    configFile: false,
    root: HARNESS,
    logLevel: 'error', // its warnings are the page's own build's, which the same job prints
    plugins,
    build: { ...config.build, outDir, emptyOutDir: true, chunkSizeWarningLimit: 1e6, rollupOptions: { ...config.build?.rollupOptions, input: resolve(HARNESS, 'index.html') } },
  });
}

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json' };

/** The built harness, served from loopback. */
function serve(dir: string): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://harness').pathname);
    const file = normalize(join(dir, path === '/' ? 'index.html' : path));
    if (!file.startsWith(dir + sep) || !existsSync(file) || !statSync(file).isFile()) return void response.writeHead(404).end();
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  return new Promise((ready) =>
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      ready({ url: `http://127.0.0.1:${port}`, close: () => new Promise((closed) => server.close(() => closed())) });
    }),
  );
}

const WIDTHS = { wide: { width: 1440, height: 900 }, narrow: { width: 390, height: 844 } } as const;
type Width = keyof typeof WIDTHS;
type Look = 'light' | 'dark';

let scratch = '';
let harness: { url: string; close(): Promise<void> } | null = null;
const errors: string[] = [];

test.beforeAll(async () => {
  test.setTimeout(300_000);
  scratch = mkdtempSync(join(tmpdir(), 'h7-harness-'));
  await buildHarness(scratch);
  harness = await serve(scratch);
});

test.afterAll(async () => {
  await harness?.close();
  if (scratch !== '') rmSync(scratch, { recursive: true, force: true });
});

test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on('pageerror', (error) => errors.push(error.message));
});

test.afterEach(() => {
  expect(errors, 'the harness raised no error').toEqual([]);
});

/** A scene of the harness at `width` in `look`; `list`: a board's scene on its list, with no card chosen. */
async function open(page: Page, width: Width, scene: string, { look = 'light', list = false }: { look?: Look; list?: boolean } = {}): Promise<void> {
  await page.setViewportSize(WIDTHS[width]);
  await page.goto(`${harness!.url}/?scene=${scene}&theme=${look}${list ? '&pane=list' : ''}`);
  await expect(page.locator('#root[data-harness="ready"]')).toBeAttached({ timeout: 20_000 });
  await expect(page.locator('html')).toHaveAttribute('data-theme', look);
}

const shot = (page: Page, width: Width, look: Look, n: number, subject: string) =>
  page.screenshot({ path: join(test.info().project.outputDir, 'h7-pictures', `${width}-${look}-${n}-${subject}.png`), animations: 'disabled', caret: 'hide' });

const STUDIO = 'studio-0000000000a1';
const LOFT = 'loft-00000000000000b2';
const row = (page: Page, id: string, machine: string) => page.locator(`[data-task-row="${id}"][data-task-machine="${machine}"]`);
const card = (page: Page) => page.locator('[data-task-card]');
const cardButton = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true });
const openTab = (page: Page) => page.getByRole('tab', { name: /^Open/ });
const note = (page: Page) => card(page).getByLabel('Your note on t1');
const question = (page: Page, id: string) => page.locator(`[data-sheet-question="${id}"]`);
const into = async (locator: Locator) => locator.scrollIntoViewIfNeeded();

const DONE_NOTE = 'Signed in and the dashboard loads.';
const STALE_DONE = 'The task changed before your Done arrived, so nothing was applied. Your note is kept. Read it again, then choose Done.';

for (const width of ['wide', 'narrow'] as const) {
  const wide = width === 'wide';

  test.describe(`${width}: the board of two machines`, () => {
    /** 1: both machines' rows, studio's copy behind at the list's head, loft's private count and unread record at its foot. */
    const listDrawn = async (page: Page) => {
      await expect(row(page, 't1', STUDIO)).toContainText('Log in to the cloud console');
      await expect(row(page, 't1', LOFT)).toContainText('Renew the backup drive’s key');
      await expect(row(page, 't1', STUDIO).locator('[data-task-mac]')).toHaveText('studio · ');
      await expect(page.locator('[data-task-part="behind"]')).toHaveText(['studio · copy from 2h ago']);
      await expect(page.locator('[data-task-part="private"], [data-task-part="unread"]')).toHaveText(['2 more on loft, from private sessions', '1 task on loft cannot be read by this version.']);
      await expect(page.locator('[data-task-row] [data-task-behind]')).toHaveCount(0); // on no row
      if (wide) await expect(card(page).locator('[data-task-behind]')).toHaveText('studio · copy from 2h ago');
    };

    test('1: the list of two machines, a part behind and a private count, in both themes', async ({ page }) => {
      for (const look of ['light', 'dark'] as const) {
        await open(page, width, 'list', { look, list: !wide });
        await listDrawn(page);
        await shot(page, width, look, 1, 'two-macs-behind-private');
      }
    });

    test('2: the Mac filter open, and loft chosen', async ({ page }) => {
      await open(page, width, 'filter', { list: !wide });
      const filter = page.locator('[data-task-view="machine"]');
      await expect(filter).toHaveText('All Macs');
      await filter.click();
      await expect(page.getByRole('menuitemradio')).toHaveText(['All Macs', 'studio', 'loft']);
      await shot(page, width, 'light', 2, 'mac-filter-open');
      await page.getByRole('menuitemradio', { name: 'loft' }).click();
      await expect(page.getByRole('menuitemradio')).toHaveCount(0);
      await expect(filter).toHaveText('loft');
      await expect(row(page, 't1', STUDIO)).toHaveCount(0);
      await expect(row(page, 't1', LOFT)).toBeVisible();
      await expect(page.locator('[data-task-hidden]')).toContainText('2 of 5 shown');
      if (wide) await expect(card(page)).toContainText('Renew the backup drive’s key');
      await shot(page, width, 'light', 2, 'mac-filter-chosen');
    });

    /** 3, 4: studio's t1 drawn waiting in its row, out of its tab's and its heading's count. */
    const waitingRow = async (page: Page) => {
      await expect(row(page, 't1', STUDIO)).toHaveAttribute('data-task-waiting', /.*/);
      const words = row(page, 't1', STUDIO).locator('[data-task-age]');
      await expect(words).toHaveText('Sent · waiting for studio');
      expect(await words.evaluate((element) => element.scrollWidth <= element.clientWidth), 'the words stand whole').toBe(true);
      await expect(openTab(page)).toHaveText('Open4');
      await expect(page.locator('[data-task-group="blocking"] h3')).toHaveText(/Blocking1$/);
    };
    /** 3, 4: the waiting Done above the card's acts, with what was sent; Cancel while it waits; no closing act. */
    const waitingCard = async (page: Page, cancel: boolean) => {
      const line = card(page).locator('[data-task-press-is="open"]');
      await expect(line).toContainText('Done');
      await expect(line).toContainText(DONE_NOTE);
      await expect(line.locator('[data-task-press-standing]')).toHaveText('Sent · waiting for studio');
      await expect(line.getByRole('button', { name: 'Cancel' })).toHaveCount(cancel ? 1 : 0);
      for (const name of ['Done', 'Decline', 'Dismiss']) await expect(cardButton(page, name)).toHaveCount(0);
      await expect(cardButton(page, 'Comment')).toBeVisible();
      await expect(note(page)).toHaveValue('');
      await into(line);
    };

    test('3: a waiting Done’s row and card, with Cancel, and its counts, the card in both themes', async ({ page }) => {
      if (wide) {
        for (const look of ['light', 'dark'] as const) {
          await open(page, width, 'waiting', { look });
          await waitingRow(page);
          await waitingCard(page, true);
          await shot(page, width, look, 3, 'waiting-done');
        }
        return;
      }
      await open(page, width, 'waiting', { list: true });
      await waitingRow(page);
      await shot(page, width, 'light', 3, 'waiting-done-row');
      await row(page, 't1', STUDIO).locator('a, button').first().click();
      await waitingCard(page, true);
      await shot(page, width, 'light', 3, 'waiting-done-card');
      await open(page, width, 'waiting', { look: 'dark' });
      await waitingCard(page, true);
      await shot(page, width, 'dark', 3, 'waiting-done-card');
    });

    test('4: the same Done, handed: the same words and no Cancel', async ({ page }) => {
      await open(page, width, 'handed');
      if (wide) await waitingRow(page);
      await waitingCard(page, false);
      await shot(page, width, 'light', 4, wide ? 'handed-done' : 'handed-done-card');
    });

    test('5: an arrival not known: the sentence and Send again, and no other act', async ({ page }) => {
      await open(page, width, 'unknown');
      const line = card(page).locator('[data-task-press-is="unknown"]');
      await expect(line).toContainText('It is not known whether this reached the hub. If it did, studio applies it as usual.');
      await expect(line).toContainText(DONE_NOTE);
      await expect(line.getByRole('button', { name: 'Send again' })).toBeVisible();
      for (const name of ['Done', 'Decline', 'Comment']) await expect(cardButton(page, name)).toHaveCount(0);
      await expect(card(page)).not.toContainText('Not sent');
      if (wide) await expect(openTab(page)).toHaveText('Open5'); // still the owner's to do
      await into(line);
      await shot(page, width, 'light', 5, 'arrival-not-known');
    });

    /** 6, 7: a press not applied as a note above the task, with its reason and what was sent, and the task counted again. */
    const notApplied = async (page: Page, reason: string, sent: string, field: string, putBack: boolean) => {
      const shown = card(page).locator('[data-task-press-note]');
      await expect(shown).toContainText(reason);
      await expect(shown.locator('[data-task-press-sent]')).toHaveText(sent);
      await expect(shown.getByRole('button', { name: 'Close' })).toBeVisible();
      await expect(shown.getByRole('button', { name: 'Put it back' })).toHaveCount(putBack ? 1 : 0);
      await expect(note(page)).toHaveValue(field);
      if (wide) await expect(openTab(page)).toHaveText('Open5');
      await into(shown);
    };

    test('6: a Done not applied as stale, its note given back to the empty field (in both themes) or offered over other words; one refused read-only', async ({ page }) => {
      for (const look of ['light', 'dark'] as const) {
        await open(page, width, 'stale-given-back', { look });
        await notApplied(page, STALE_DONE, `Done ${DONE_NOTE}`, DONE_NOTE, false);
        await shot(page, width, look, 6, 'stale-note-given-back');
      }
      await open(page, width, 'stale-other-words');
      await notApplied(page, STALE_DONE, `Done ${DONE_NOTE}`, 'The console asks for a second factor now.', true);
      await shot(page, width, 'light', 6, 'stale-other-words-in-field');
      await open(page, width, 'refused-read-only');
      await notApplied(page, 'Not applied: studio is set read-only.', `Done ${DONE_NOTE}`, DONE_NOTE, false);
      await shot(page, width, 'light', 6, 'refused-read-only');
    });

    test('7: a deferral refused until-past, and Later from a copy', async ({ page }) => {
      await open(page, width, 'until-past');
      await notApplied(page, 'That day has already come. Pick a later one.', 'Defer After the printer reopens.', 'After the printer reopens.', false);
      await shot(page, width, 'light', 7, 'defer-refused-until-past');

      await open(page, width, 'later', { list: !wide });
      const later = page.getByRole('tab', { name: /^Later/ });
      if (!wide) await later.click();
      await expect(later).toHaveAttribute('aria-selected', 'true');
      await expect(row(page, 't4', STUDIO)).toContainText('Renew the domain');
      await expect(row(page, 't8', STUDIO)).toContainText('Book the van for the move');
      if (wide) {
        await expect(card(page).locator('[data-task-deferred]')).toBeVisible();
        await expect(cardButton(page, 'Move to Open')).toBeVisible();
      }
      await shot(page, width, 'light', 7, 'later-from-a-copy');
    });

    test('8: a stub’s row and card, a blocking one’s among them', async ({ page }) => {
      const rows = async () => {
        await expect(page.locator('[data-task-group="blocking"] [data-task-stub="t12"]')).toContainText('Reconcile the year’s receipts');
        await expect(page.locator('[data-task-stubs] [data-task-stub="t14"]')).toContainText('Read the long import log');
        await expect(page.locator('[data-task-group="blocking"] h3')).toHaveText(/Blocking3$/);
        await expect(page.locator('[data-task-stub="t12"] [data-task-mac]')).toHaveText('studio'); // its Mac alone, nothing after it
      };
      const stubCard = async () => {
        await expect(card(page)).toContainText('Reconcile the year’s receipts');
        await expect(card(page)).toContainText('Too large to show here. Open it on studio.');
        await expect(card(page).getByRole('button')).toHaveCount(0);
      };
      await open(page, width, 'stub', { list: !wide });
      await rows();
      if (wide) {
        await stubCard();
        await shot(page, width, 'light', 8, 'stub-row-and-card');
        return;
      }
      await shot(page, width, 'light', 8, 'stub-rows');
      await page.locator('[data-task-stub="t12"] button').click();
      await stubCard();
      await shot(page, width, 'light', 8, 'stub-card');
    });

    test('9: a read-only part’s card, and a part that is gone', async ({ page }) => {
      await open(page, width, 'read-only');
      await expect(card(page).locator('[data-task-cannot]')).toHaveText('Nothing can be sent to studio from here: it is set read-only.');
      for (const name of ['Done', 'Decline', 'Comment']) await expect(cardButton(page, name)).toHaveCount(0);
      await into(card(page).locator('[data-task-cannot]'));
      await shot(page, width, 'light', 9, 'read-only-card');

      await open(page, width, 'gone', { list: !wide });
      await expect(page.locator(`[data-task-part="gone"][data-task-machine="${LOFT}"]`)).toHaveText('Nothing is kept of loft: it has not been heard from for 30 days.');
      await expect(page.locator(`[data-task-part="behind"][data-task-machine="${LOFT}"]`)).toHaveCount(0);
      await expect(row(page, 't1', STUDIO)).toBeVisible();
      await shot(page, width, 'light', 9, 'part-gone');
    });
  });

  test.describe(`${width}: the sheet and the overview`, () => {
    /** 10: the answer to q2 read back from its press, F4's words in the place of "Queued…", Take back and no Edit. */
    const sheetWaiting = async (page: Page) => {
      const q2 = question(page, 'q2');
      await expect(q2).toContainText('Sent · waiting for studio');
      await expect(q2).toContainText('No');
      await expect(q2.getByRole('button', { name: 'Take back' })).toBeVisible();
      await expect(q2.getByRole('button', { name: 'Edit' })).toHaveCount(0);
      await into(q2);
    };

    test('10: a sheet’s waiting answer (in both themes) and one handed', async ({ page }) => {
      for (const look of ['light', 'dark'] as const) {
        await open(page, width, 'sheet-waiting', { look });
        await sheetWaiting(page);
        await shot(page, width, look, 10, 'sheet-answer-waiting');
      }
      await open(page, width, 'sheet-handed');
      await sheetWaiting(page);
      await shot(page, width, 'light', 10, 'sheet-answer-handed');
    });

    test('11: a sheet’s answer not applied, and one that waits for its session’s next start', async ({ page }) => {
      await open(page, width, 'sheet-not-applied');
      const shown = page.locator('[data-sheet-note="desk-3301a001"]');
      await expect(shown).toContainText('Not applied: already answered at studio');
      await expect(shown.locator('[data-sheet-sent-answer]')).toContainText('OAuth');
      await expect(question(page, 'q1')).toHaveCount(0);
      await expect(question(page, 'q2')).toBeVisible();
      await shot(page, width, 'light', 11, 'sheet-answer-not-applied');

      await open(page, width, 'sheet-next-start');
      const q2 = question(page, 'q2');
      await expect(q2).toContainText('Queued · waits for this session’s next start on studio.');
      await expect(q2.getByRole('button', { name: 'Take back' })).toBeVisible();
      await into(q2);
      await shot(page, width, 'light', 11, 'sheet-answer-waits-next-start');
    });

    test('12: the overview of two machines, a stub’s row among it', async ({ page }) => {
      await open(page, width, 'overview');
      const rows = page.locator('li[data-sheet-session]:not([data-sheet-stub])');
      await expect(rows).toHaveCount(3);
      await expect(rows.locator('[data-sheet-mac]')).toHaveCount(3); // each names its Mac: there are two
      await expect(page.locator(`li[data-sheet-machine="${STUDIO}"]:not([data-sheet-stub])`)).toHaveCount(2);
      // one session id on both machines: two rows, two addresses
      const login = page.locator('li[data-sheet-session="5eed0000-0000-4000-8000-000000000002"] a');
      await expect(login).toHaveCount(2);
      await expect(login.first()).toHaveAttribute('href', `/machines/${STUDIO}/s/5eed0000-0000-4000-8000-000000000002`);
      await expect(login.last()).toHaveAttribute('href', `/machines/${LOFT}/s/5eed0000-0000-4000-8000-000000000002`);
      await expect(page.locator('li[data-sheet-stub]')).toContainText('Winter timetable import');
      await expect(page.locator('li[data-sheet-stub]')).toContainText('Too large to show here.');
      await expect(page.locator('[data-sheet-overview-line="head"]')).toHaveText(['studio · copy from 2h ago']);
      await expect(page.locator('[data-sheet-overview-line="foot"]')).toHaveText(['2 more on studio, from private sessions']);
      await shot(page, width, 'light', 12, 'overview-two-macs');
    });
  });
}
