// The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The pictures"; M2's and
// M5's Decisions): pictures of every drawn state of "The look", taken of the real board and sheet over fixtures on a
// harness page of its own (./store-drawn/), with M1's fixture hosts. M2 took them for ux-wave's and the owner's eye; since
// M5 the hosts answer, so a press is pressed on the card as a person presses it, through its host, and the hub's next
// move (handed, the door's answer, a copy that changed) is a scene's step the spec runs (`window.h7`, ./store-drawn/live.ts).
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

// The page's own build warns of four things the harness's build meets too, and nothing else of them is let through:
// Lightning CSS, under Tailwind, of the renderer's two `::highlight(…)` rules (transcript.css), which it does not know,
// printed to the console as one message; and Rollup of the two comments in zod's sources it cannot place.
const KNOWN_CSS = /^Found 2 warnings while optimizing generated CSS:/;
const KNOWN_CSS_ISSUE = /\^-- 'highlight' is not recognized as a valid pseudo-element/g;
const KNOWN_ROLLUP = [/[\\/]node_modules[\\/]zod[\\/]v4[\\/]core[\\/]util\.js$/, /[\\/]node_modules[\\/]zod[\\/]v4[\\/]core[\\/]regexes\.js$/];
// eslint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '');

async function buildHarness(outDir: string): Promise<void> {
  const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, resolve(PAGE, 'vite.config.ts'), PAGE, 'warn');
  if (loaded === null) throw new Error('the page has no Vite configuration');
  const { config } = loaded;
  const { plugins, dropped } = withoutGate(config.plugins ?? []);
  expect(dropped, `the page's configuration holds ${GATE} once`).toBe(1);
  const warn = console.warn;
  console.warn = (...args: unknown[]) => {
    const text = args.length === 1 && typeof args[0] === 'string' ? plain(args[0]) : null;
    if (text !== null && KNOWN_CSS.test(text) && text.match(KNOWN_CSS_ISSUE)?.length === 2) return;
    warn(...args);
  };
  try {
    await build({
      ...config,
      configFile: false,
      root: HARNESS,
      logLevel: 'warn',
      plugins,
      build: {
        ...config.build,
        outDir,
        emptyOutDir: true,
        chunkSizeWarningLimit: 1e6,
        rollupOptions: {
          ...config.build?.rollupOptions,
          input: resolve(HARNESS, 'index.html'),
          onwarn: (warning, next) => (warning.code === 'INVALID_ANNOTATION' && KNOWN_ROLLUP.some((path) => path.test(warning.id ?? '')) ? undefined : next(warning)),
        },
      },
    });
  } finally {
    console.warn = warn;
  }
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

// The page's clock stands at the moment the owner's approved pictures were taken, so every age a picture draws reads as it
// did then (the pin's questions, asked Nov 23, are 13d old; its tasks, updated Nov 27, 1w) and a picture taken on another
// day draws the same pixels. Pinned in UTC, the zone those pictures were drawn in.
const DRAWN_AT = new Date('2026-12-07T03:00:00Z');
/** When state 7's Tomorrow is pressed: on Nov 30, so the day it names is Dec 1, the day those pictures name. */
const DEFER_PRESSED_AT = new Date('2026-11-30T12:00:00Z');
test.use({ timezoneId: 'UTC' });

/** A scene of the harness at `width` in `look`; `list`: a board's scene on its list, with no card chosen. */
async function open(page: Page, width: Width, scene: string, { look = 'light', list = false }: { look?: Look; list?: boolean } = {}): Promise<void> {
  await page.setViewportSize(WIDTHS[width]);
  await page.clock.setFixedTime(DRAWN_AT);
  await page.goto(`${harness!.url}/?scene=${scene}&theme=${look}${list ? '&pane=list' : ''}`);
  await expect(page.locator('#root[data-harness="ready"]')).toBeAttached({ timeout: 20_000 });
  await expect(page.locator('html')).toHaveAttribute('data-theme', look);
}

const shot = (page: Page, width: Width, look: Look, n: number, subject: string) =>
  page.screenshot({ path: join(test.info().project.outputDir, 'h7-pictures', `${width}-${look}-${n}-${subject}.png`), animations: 'disabled', caret: 'hide' });
/** The same, of a state a person's press led to, with the pointer moved off and the focus let go: the state, not the hover
 *  or the focus ring the press left on the control it last touched, as the pictures the owner approved show it. */
async function shotAtRest(page: Page, width: Width, look: Look, n: number, subject: string) {
  await page.mouse.move(1, WIDTHS[width].height - 1);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await shot(page, width, look, n, subject);
}

const STUDIO = 'studio-0000000000a1';
const LOFT = 'loft-00000000000000b2';
const WORK = 'work-macbook-0000000c3';
const row = (page: Page, id: string, machine: string) => page.locator(`[data-task-row="${id}"][data-task-machine="${machine}"]`);
const card = (page: Page) => page.locator('[data-task-card]');
const cardButton = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true });
const openTab = (page: Page) => page.getByRole('tab', { name: /^Open/ });
const note = (page: Page) => card(page).getByLabel('Your note on t1');
const question = (page: Page, id: string) => page.locator(`[data-sheet-question="${id}"]`);
const into = async (locator: Locator) => locator.scrollIntoViewIfNeeded();
/** Runs a scene's step: what the hub or the copy does next. */
const step = (page: Page, name: string) => page.evaluate((named) => window.h7.step(named), name);
/** Back to the list with no card chosen, as a surface's Back does on a narrow board. */
const toList = (page: Page) => page.evaluate(() => window.h7.list());
/** Presses one of the card's acts as a person does: `text` typed into the field first, where given. */
async function pressAct(page: Page, name: string, text?: string): Promise<void> {
  if (text !== undefined) await card(page).locator('textarea').fill(text);
  await cardButton(page, name).click();
}
/** Defers the chosen card to tomorrow with `text`, through the Defer menu. */
async function deferTomorrow(page: Page, text: string): Promise<void> {
  await card(page).locator('textarea').fill(text);
  await cardButton(page, 'Defer').click();
  await page.locator('[data-task-defer="tomorrow"]').click();
}

const DONE_NOTE = 'Signed in and the dashboard loads.';
const CHANGED_BODY = 'then confirm the second factor on your phone';
const STALE_DONE = 'Not applied: the task changed before your Done arrived. Your note is kept. Read the task again, then choose Done.';
const WAITING = 'Sent · waiting for studio';
const HANDED = 'Sent · studio has it';

/** Every part of the rows' second lines that stands whole or not at all (the age, the session's state word, a waiting
 *  row's Mac part) stands whole inside its line box, on the line's baseline, or out of view below it, never cut. */
async function wholes(page: Page): Promise<void> {
  const drawn = await page.locator('[data-task-whole]').evaluateAll((parts) =>
    parts.flatMap((element) => {
      const box = element.closest('[data-task-line]')!.getBoundingClientRect();
      const words = element.getBoundingClientRect();
      const who = element.closest('[data-task-line]')!.querySelector('[data-task-who]')!.getBoundingClientRect();
      if (words.top >= box.bottom - 0.5) return []; // out of view
      const whole = words.left >= box.left - 0.5 && words.right <= box.right + 0.5;
      const level = Math.abs(words.top - who.top) <= 0.5;
      return whole && level ? [] : [`${element.textContent}: ${whole ? 'off the line' : 'cut'}`];
    }),
  );
  expect(drawn, 'no part that stands whole is cut or off the line').toEqual([]);
}

for (const width of ['wide', 'narrow'] as const) {
  const wide = width === 'wide';

  test.describe(`${width}: the board of two machines`, () => {
    /** 1: both machines' rows, studio's copy behind at the list's head, loft's private count and unread record at its foot. */
    const listDrawn = async (page: Page) => {
      await expect(row(page, 't1', STUDIO)).toContainText('Log in to the cloud console');
      await expect(row(page, 't1', LOFT)).toContainText('Renew the backup drive’s key');
      await expect(row(page, 't1', STUDIO).locator('[data-task-mac]')).toHaveText('studio · ');
      await expect(page.locator('[data-task-part="behind"]')).toHaveText(['studio · copy from 2h ago']);
      await expect(page.locator('[data-task-part="private"], [data-task-part="unread"]')).toHaveText(['2 more on loft, from private sessions', '1 task on loft can’t be shown here. Open it on loft.']);
      await expect(page.locator('[data-task-row] [data-task-behind]')).toHaveCount(0); // on no row
      await wholes(page);
      if (wide) {
        await expect(card(page).locator('[data-task-card-mac]')).toHaveText('studio'); // the card names its Mac: there are two
        await expect(card(page).locator('[data-task-behind]')).toHaveText('studio · copy from 2h ago');
        await expect(cardButton(page, 'Defer')).toBeVisible(); // a writable part whose set takes a deferral offers it (S14)
      }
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
      await expect(page.locator('[data-task-part="behind"]')).toHaveText(['studio · copy from 2h ago']);
      await filter.click();
      await expect(page.getByRole('menuitemradio')).toHaveText(['All Macs', 'studio', 'loft']);
      await shot(page, width, 'light', 2, 'mac-filter-open');
      await page.getByRole('menuitemradio', { name: 'loft' }).click();
      await expect(page.getByRole('menuitemradio')).toHaveCount(0);
      await expect(filter).toHaveText('loft');
      await expect(row(page, 't1', STUDIO)).toHaveCount(0);
      await expect(row(page, 't1', LOFT)).toBeVisible();
      await expect(page.locator('[data-task-hidden]')).toContainText('2 of 5 shown');
      await expect(page.locator('[data-task-part="behind"]')).toHaveCount(0); // studio's copy is behind, and studio is not shown
      if (wide) await expect(card(page)).toContainText('Renew the backup drive’s key');
      await shot(page, width, 'light', 2, 'mac-filter-chosen');
    });

    /** 3, 4: a waiting row's words stand inside the row with the dates after them: "Sent · waiting" never cut, and the
     *  words' Mac part ("for ‹Mac›") whole or left out whole (ux-wave). Answers whether that part is shown. */
    const standsWhole = async (waiting: Locator, words: string): Promise<boolean> => {
      await expect(waiting.locator('[data-task-age]')).toHaveText(words);
      const drawn = await waiting.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const within = (rect: DOMRect) => rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5;
        const room = element.querySelector('[data-task-line]')!.getBoundingClientRect();
        const lead = element.querySelector('[data-task-awaiting-lead]')!;
        const mac = element.querySelector('[data-task-awaiting-mac]')!.getBoundingClientRect();
        const due = element.querySelector('[data-task-due]');
        return {
          lead: within(lead.getBoundingClientRect()) && lead.getBoundingClientRect().top < room.bottom - 0.5 && lead.getBoundingClientRect().right <= room.right + 0.5,
          due: due === null || within(due.getBoundingClientRect()),
          macShown: mac.top < room.bottom - 0.5,
          macWhole: mac.top >= room.bottom - 0.5 || (mac.right <= room.right + 0.5 && within(mac)),
        };
      });
      expect(drawn.lead, '"Sent · waiting" stands whole inside the row').toBe(true);
      expect(drawn.due, 'the due date stands inside the row').toBe(true);
      expect(drawn.macWhole, 'the words\' Mac part is whole or out of view').toBe(true);
      return drawn.macShown;
    };
    /** 3, 4: studio's t1 drawn waiting (or handed) in its row, out of its tab's and its heading's count. */
    const waitingRow = async (page: Page, words: string) => {
      await expect(row(page, 't1', STUDIO)).toHaveAttribute('data-task-waiting', /.*/);
      expect(await standsWhole(row(page, 't1', STUDIO), words), 'with room for it, the words name the Mac').toBe(true);
      await wholes(page);
      await expect(openTab(page)).toHaveText('Open4');
      await expect(page.locator('[data-task-group="blocking"] h3')).toHaveText(/Blocking1$/);
    };
    /** 3, 4: the waiting (or handed) Done above the card's acts, with what was sent; Take back while it waits at the hub;
     *  no closing act, the field a comment's, and no word of what the asker hears at once while the Done is out. */
    const waitingCard = async (page: Page, handed: boolean) => {
      const line = card(page).locator('[data-task-press-is="open"]');
      await expect(line).toContainText('Done');
      await expect(line).toContainText(DONE_NOTE);
      await expect(line.locator('[data-task-press-standing]')).toHaveText(handed ? HANDED : WAITING);
      await expect(line.getByRole('button', { name: 'Take back' })).toHaveCount(handed ? 0 : 1);
      for (const name of ['Done', 'Decline', 'Defer', 'Dismiss']) await expect(cardButton(page, name)).toHaveCount(0);
      await expect(cardButton(page, 'Comment')).toBeVisible();
      await expect(note(page)).toHaveValue('');
      await expect(note(page)).toHaveAttribute('placeholder', 'A comment');
      await expect(card(page).locator('[data-task-sentence]')).toHaveCount(0);
      await into(line);
    };

    test('3: a Done pressed with a note waits: its row and card, with Take back, and its counts, the card in both themes', async ({ page }) => {
      for (const look of ['light', 'dark'] as const) {
        await open(page, width, 'waiting', { look });
        await pressAct(page, 'Done', DONE_NOTE);
        await waitingCard(page, false);
        if (wide) {
          await waitingRow(page, WAITING);
          await shotAtRest(page, width, look, 3, 'waiting-done');
          continue;
        }
        await shotAtRest(page, width, look, 3, 'waiting-done-card');
        if (look === 'dark') continue;
        await toList(page);
        await waitingRow(page, WAITING);
        await shotAtRest(page, width, 'light', 3, 'waiting-done-row');
      }
    });

    test('3: a waiting Done on a task with a due date, on a Mac with a long name, and an applied one on Later with two dates: the words and the dates stand whole in the row', async ({ page }) => {
      await open(page, width, 'waiting-due', { list: true });
      // a Done with a note on t2, and on Later a Done on t4, which its Mac applies before the copy shows it
      await row(page, 't2', WORK).locator('a, button').first().click();
      await pressAct(page, 'Done', 'Rotated.');
      await toList(page);
      await page.getByRole('tab', { name: /^Later/ }).click();
      await row(page, 't4', WORK).locator('a, button').first().click();
      await pressAct(page, 'Done');
      await step(page, 'applied');
      await toList(page);
      await openTab(page).click();
      const waiting = row(page, 't2', WORK);
      await expect(waiting).toHaveAttribute('data-task-waiting', /.*/);
      await expect(waiting.locator('[data-task-mac]')).toHaveText('work-macbook-pro · ');
      await expect(waiting.locator('[data-task-due]')).toHaveText(/^due Jan 5/);
      const named = await standsWhole(waiting, 'Sent · waiting for work-macbook-pro');
      if (wide) expect(named, 'in the 340 px list the words’ Mac part gives way').toBe(false);
      await wholes(page);
      await shot(page, width, 'light', 3, 'waiting-done-due-long-mac-name');

      // on Later, an applied Done on a deferred task with a due date and a day: the words' lead and tail and both dates
      // stand whole inside the row, the dates on a line of their own where the line cannot hold them all
      await page.getByRole('tab', { name: /^Later/ }).click();
      const applied = row(page, 't4', WORK);
      await expect(applied).toHaveAttribute('data-task-waiting', /.*/);
      await expect(applied.locator('[data-task-age]')).toHaveText(/^Applied( on work-macbook-pro)?$/);
      await expect(applied.locator('[data-task-awaiting-tail]')).toHaveText(' · updating');
      await expect(applied.locator('[data-task-due]')).toHaveText(/^due Jan 5/);
      await expect(applied.locator('[data-task-until]')).toBeVisible();
      const placed = await applied.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const inside = (selector: string) => {
          const rect = element.querySelector(selector)!.getBoundingClientRect();
          return rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5 && rect.bottom <= box.bottom + 0.5;
        };
        const top = (selector: string) => element.querySelector(selector)!.getBoundingClientRect().top;
        return { inside: ['[data-task-awaiting-lead]', '[data-task-awaiting-tail]', '[data-task-due]', '[data-task-until]'].filter((selector) => !inside(selector)), wrapped: top('[data-task-until]') > top('[data-task-awaiting-lead]') + 0.5 };
      });
      expect(placed.inside, 'every fixed part stands inside the row').toEqual([]);
      if (wide) expect(placed.wrapped, 'in the 340 px list the dates take a line of their own').toBe(true);
      await wholes(page);
      await shot(page, width, 'light', 3, 'applied-later-two-dates');
    });

    test('4: the same Done, handed to its Mac: its row and counts, its Mac’s words and no Take back', async ({ page }) => {
      await open(page, width, 'waiting');
      await pressAct(page, 'Done', DONE_NOTE);
      await waitingCard(page, false);
      await step(page, 'handed');
      await waitingCard(page, true);
      if (wide) {
        await waitingRow(page, HANDED);
        await shotAtRest(page, width, 'light', 4, 'handed-done');
        return;
      }
      await shotAtRest(page, width, 'light', 4, 'handed-done-card');
      await toList(page);
      await waitingRow(page, HANDED);
      await shotAtRest(page, width, 'light', 4, 'handed-done-row');
    });

    /** 5 to 7: a row whose press still needs the owner says so in its age's place, in the accent. */
    const flagged = async (page: Page, words: string) => {
      await expect(row(page, 't1', STUDIO).locator('[data-task-flag]')).toHaveText(words);
      await expect(row(page, 't1', STUDIO).locator('[data-task-awaiting-lead]')).toHaveClass(/text-accent/);
    };

    test('5: an arrival not known: the sentence and Send again, and no other act or field', async ({ page }) => {
      await open(page, width, 'unknown');
      await pressAct(page, 'Done', DONE_NOTE); // the connection drops as the store layer sends it
      if (wide) await flagged(page, 'Not confirmed');
      const line = card(page).locator('[data-task-press-is="unknown"]');
      await expect(line).toContainText('The connection dropped, so it is not known whether this was sent. Sending again is safe.');
      await expect(line).toContainText(DONE_NOTE);
      await expect(line.getByRole('button', { name: 'Send again' })).toBeVisible();
      for (const name of ['Done', 'Decline', 'Defer', 'Comment']) await expect(cardButton(page, name)).toHaveCount(0);
      await expect(card(page).locator('textarea')).toHaveCount(0);
      await expect(card(page).locator('[data-task-sentence]')).toHaveCount(0);
      await expect(card(page)).not.toContainText('Not sent');
      if (wide) await expect(openTab(page)).toHaveText('Open5'); // still the owner's to do
      await into(line);
      await shotAtRest(page, width, 'light', 5, wide ? 'arrival-not-known' : 'arrival-not-known-card');
      if (wide) {
        // Send again: the card is drawn anew when the retry's answer moves the press to waiting, not before
        await line.getByRole('button', { name: 'Send again' }).click();
        await step(page, 'retry-answers');
        await expect(card(page).locator('[data-task-press-is="open"]')).toContainText(WAITING);
        await expect(card(page).locator('[data-task-press-is="unknown"]')).toHaveCount(0);
        return;
      }
      await toList(page);
      await flagged(page, 'Not confirmed');
      await shotAtRest(page, width, 'light', 5, 'arrival-not-known-row');
    });

    /** 6, 7: a press not applied as a note above the task, with its reason, what was sent where the field does not hold
     *  it already (`sent` null: the field holds it), Use this note where the field holds other words, and the task
     *  counted again, the owner's to act on, its row flagged. */
    const notApplied = async (page: Page, reason: string | RegExp, sent: string | null, field: string) => {
      const shown = card(page).locator('[data-task-press-note]');
      if (typeof reason === 'string') await expect(shown).toContainText(reason);
      else await expect(shown.locator('p').first()).toHaveText(reason);
      if (sent === null) await expect(shown.locator('[data-task-press-sent]')).toHaveCount(0);
      else await expect(shown.locator('[data-task-press-sent]')).toHaveText(sent);
      await expect(shown.getByRole('button', { name: 'Close' })).toBeVisible();
      await expect(shown.getByRole('button', { name: 'Use this note' })).toHaveCount(sent !== null && field !== '' ? 1 : 0);
      await expect(note(page)).toHaveValue(field);
      await expect(cardButton(page, 'Done')).toBeVisible();
      await expect(cardButton(page, 'Defer')).toBeVisible();
      if (wide) {
        await expect(openTab(page)).toHaveText('Open5');
        await flagged(page, 'Not applied');
      }
      await into(shown);
    };

    test('6: a Done not applied as stale, its note given back to the empty field (in both themes) or offered over other words; one refused read-only', async ({ page }) => {
      for (const look of ['light', 'dark'] as const) {
        await open(page, width, 'answered', { look });
        await pressAct(page, 'Done', DONE_NOTE);
        await step(page, 'stale'); // the task changed on studio before the Done arrived
        await notApplied(page, STALE_DONE, null, DONE_NOTE);
        await expect(card(page)).toContainText(CHANGED_BODY); // the task as it now reads, under the note
        await shotAtRest(page, width, look, 6, 'stale-note-given-back');
        if (wide || look === 'dark') continue;
        await toList(page);
        await flagged(page, 'Not applied');
        await shotAtRest(page, width, 'light', 6, 'stale-row');
      }
      await open(page, width, 'answered');
      await pressAct(page, 'Done', DONE_NOTE);
      await card(page).locator('textarea').fill('The console asks for a second factor now.'); // newer words while it waits
      await step(page, 'stale');
      await notApplied(page, STALE_DONE, `Done ${DONE_NOTE}`, 'The console asks for a second factor now.');
      await expect(card(page)).toContainText(CHANGED_BODY);
      await shotAtRest(page, width, 'light', 6, 'stale-other-words-in-field');

      // refused read-only, and set read-only since: state 9's card under the note, no field, so what was sent is shown
      await open(page, width, 'answered');
      await pressAct(page, 'Done', DONE_NOTE);
      await step(page, 'refused-read-only');
      const shown = card(page).locator('[data-task-press-note]');
      await expect(shown).toContainText('Not applied: studio is set read-only.');
      await expect(shown.locator('[data-task-press-sent]')).toHaveText(`Done ${DONE_NOTE}`);
      await expect(shown.getByRole('button', { name: 'Use this note' })).toHaveCount(0);
      await expect(card(page).locator('[data-task-cannot]')).toHaveText('Nothing can be sent to studio from here: it is set read-only.');
      for (const name of ['Done', 'Decline', 'Defer', 'Comment']) await expect(cardButton(page, name)).toHaveCount(0);
      await expect(card(page).locator('textarea')).toHaveCount(0);
      await into(shown);
      await shotAtRest(page, width, 'light', 6, 'refused-read-only');
    });

    test('7: a deferral refused until-past, and Later from a copy', async ({ page }) => {
      await open(page, width, 'answered');
      await page.clock.setFixedTime(DEFER_PRESSED_AT); // Tomorrow pressed on Nov 30 names Dec 1
      await deferTomorrow(page, 'After the printer reopens.');
      await page.clock.setFixedTime(DRAWN_AT);
      await step(page, 'until-past'); // the Mac woke after that day
      // the day the Defer named, as the app writes a date; the field holds the note, so the sent line is not drawn
      await notApplied(page, /^Not applied: Dec 1 has already come\. Pick a later day\.$/, null, 'After the printer reopens.');
      await shotAtRest(page, width, 'light', 7, 'defer-refused-until-past');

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

    test('13 (M3): a Done answered by a receipt this version cannot read: the row says its answer is unread, the card why', async ({ page }) => {
      await open(page, width, 'answered');
      await pressAct(page, 'Done', DONE_NOTE);
      await step(page, 'unreadable');
      const shown = card(page).locator('[data-task-press-note]');
      await expect(shown).toContainText('studio answered, and this version cannot read the answer. The task below is as studio has it.');
      if (wide) await flagged(page, 'Answer unread');
      await into(shown);
      await shotAtRest(page, width, 'light', 13, wide ? 'answer-unread' : 'answer-unread-card');
      if (wide) return;
      await toList(page);
      await flagged(page, 'Answer unread');
      await shotAtRest(page, width, 'light', 13, 'answer-unread-row');
    });

    test('8: a stub’s row and card, a blocking one’s among them', async ({ page }) => {
      const rows = async () => {
        await expect(page.locator('[data-task-group="blocking"] [data-task-stub="t12"]')).toContainText('Reconcile the year’s receipts');
        await expect(page.locator('[data-task-group="stubs"] [data-task-stub="t14"]')).toContainText('Read the long import log');
        await expect(page.locator('[data-task-group="stubs"] h3')).toHaveText(/^Too large to show1$/); // after the class headings
        await expect(page.locator('[data-task-group]').last()).toHaveAttribute('data-task-group', 'stubs');
        await expect(page.locator('[data-task-group="blocking"] h3')).toHaveText(/Blocking3$/);
        await expect(page.locator('[data-task-stub="t12"] [data-task-stub-line]')).toHaveText('studio · too large to show here');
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
      for (const name of ['Done', 'Decline', 'Defer', 'Comment']) await expect(cardButton(page, name)).toHaveCount(0);
      await expect(card(page).locator('textarea')).toHaveCount(0);
      await into(card(page).locator('[data-task-cannot]'));
      await shot(page, width, 'light', 9, 'read-only-card');

      await open(page, width, 'gone', { list: !wide });
      await expect(page.locator(`[data-task-part="gone"][data-task-machine="${LOFT}"]`)).toHaveText('loft is not shown: not heard from for 30 days. It is shown again once loft is on and online.');
      await expect(page.locator(`[data-task-part="behind"][data-task-machine="${LOFT}"]`)).toHaveCount(0);
      await expect(row(page, 't1', STUDIO)).toBeVisible();
      await shot(page, width, 'light', 9, 'part-gone');
    });
  });

  test.describe(`${width}: the sheet and the overview`, () => {
    /** 10, 11: the owner answers `id` with `pick` (and `text`) on the sheet and sends it, as a person does. */
    const answer = async (page: Page, id: string, pick: string, text?: string, send = true) => {
      const asked = question(page, id);
      await asked.getByRole('radio', { name: pick, exact: true }).click();
      if (text !== undefined) await asked.locator('textarea').fill(text);
      if (send) await page.getByRole('button', { name: /^Send/ }).click();
    };
    /** 10: the answer to q2 drawn from its press, F4's words (or its Mac's, handed) in the place of "Queued…", Take back
     *  and no Edit. */
    const sheetWaiting = async (page: Page, words: string) => {
      const q2 = question(page, 'q2');
      await expect(q2).toContainText(words);
      await expect(q2).toContainText('No');
      await expect(q2.getByRole('button', { name: 'Take back' })).toBeVisible();
      await expect(q2.getByRole('button', { name: 'Edit' })).toHaveCount(0);
      await into(q2);
    };

    test('10: a sheet’s waiting answer (in both themes) and one handed', async ({ page }) => {
      for (const look of ['light', 'dark'] as const) {
        await open(page, width, 'sheet-answer', { look });
        await answer(page, 'q2', 'No', 'Not before the backup finishes.');
        await sheetWaiting(page, WAITING);
        await shotAtRest(page, width, look, 10, 'sheet-answer-waiting');
        if (look === 'dark') continue;
        await step(page, 'handed');
        await sheetWaiting(page, HANDED);
        await shotAtRest(page, width, 'light', 10, 'sheet-answer-handed');
      }
    });

    test('11: a sheet’s answer not applied, and one that waits for its session’s next start', async ({ page }) => {
      await open(page, width, 'sheet-both');
      await answer(page, 'q1', 'OAuth');
      await expect(question(page, 'q1')).toContainText(WAITING);
      await step(page, 'closed'); // another page's answer to q1 was applied first, and q1 left the sheet
      const shown = page.locator('[data-sheet-note]');
      await expect(shown).toContainText('Not applied: already answered at studio');
      await expect(shown.locator('[data-sheet-sent-answer]')).toHaveText('Auth method → OAuth'); // the question named
      await expect(question(page, 'q1')).toHaveCount(0);
      await expect(question(page, 'q2')).toBeVisible();
      await shotAtRest(page, width, 'light', 11, 'sheet-answer-not-applied');

      await open(page, width, 'sheet-answer');
      await answer(page, 'q2', 'No', 'Not before the backup finishes.');
      await step(page, 'next-start'); // queued for a session whose running step cannot apply a press's line
      const q2 = question(page, 'q2');
      await expect(q2).toContainText('Queued · waits for this session’s next start on studio.');
      await expect(q2.getByRole('button', { name: 'Take back' })).toBeVisible();
      await into(q2);
      await shotAtRest(page, width, 'light', 11, 'sheet-answer-waits-next-start');
    });

    test('14 (M4): Take back of one answer of a waiting Send of two says first that the other goes back with it', async ({ page }) => {
      await open(page, width, 'sheet-both');
      await answer(page, 'q1', 'OAuth', undefined, false);
      await answer(page, 'q2', 'No', 'Not before the backup finishes.');
      await expect(question(page, 'q1')).toContainText(WAITING);
      const q2 = question(page, 'q2');
      await expect(q2).toContainText(WAITING);
      await q2.getByRole('button', { name: 'Take back' }).click();
      await expect(q2).toContainText('This was sent with 1 other answer, which goes back with it.');
      await expect(q2.getByRole('button', { name: 'Take back all' })).toBeVisible();
      await expect(q2.getByRole('button', { name: 'Keep' })).toBeVisible();
      await into(q2);
      await shotAtRest(page, width, 'light', 14, 'sheet-take-back-of-two');
    });

    test('15 (M4): a Send answered fell-back links the session the conversation moved to', async ({ page }) => {
      await open(page, width, 'sheet-both');
      await answer(page, 'q1', 'OAuth');
      await step(page, 'fell-back');
      const shown = page.locator('[data-sheet-note]');
      await expect(shown).toContainText('Not sent: the conversation moved to another session.');
      await expect(shown.locator('[data-sheet-successor]')).toHaveAttribute('href', `/machines/${STUDIO}/s/5eed0000-0000-4000-8000-0000000000ab`);
      await expect(shown.locator('[data-sheet-successor]')).toHaveText('Open the sheet it moved to');
      await shotAtRest(page, width, 'light', 15, 'sheet-moved-on');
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
      await expect(page.locator('li[data-sheet-stub]')).toContainText('Too large to show here');
      await expect(page.locator('li[data-sheet-stub]')).not.toContainText('here.');
      await expect(page.locator('[data-sheet-overview-line="head"]')).toHaveText(['studio · copy from 2h ago']);
      await expect(page.locator(`li[data-sheet-machine="${STUDIO}"]:not([data-sheet-stub])`)).toContainText(['13d', '13d']); // asked Nov 23
      await expect(page.locator('[data-sheet-overview-line="foot"]')).toHaveText(['2 more on studio, from private sessions']);
      await shot(page, width, 'light', 12, 'overview-two-macs');
    });
  });
}
