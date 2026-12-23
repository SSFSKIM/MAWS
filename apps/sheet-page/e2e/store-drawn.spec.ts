// The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The look"): the second lines of
// the board's rows, laid out by a real browser where they have the least room: a press's words and two dates beside a Mac
// of a long name, in the 340 px list a wide window draws and in a phone's one pane. The real board over fixtures on a harness
// page of its own (./store-drawn/); a press is pressed on the card as a person presses it, through its host, and the hub's
// next move is a scene's step the spec runs (`window.h7`, ./store-drawn/live.ts). What the board draws of a press, a copy, a
// stub and a part, and the sheet and the overview, is the components' own suites' (TaskBoard.store.test.tsx,
// TaskBoard.parts.test.tsx, store-host.test.tsx, SheetOverview.parts.test.tsx, under src/renderer/src/).
//
// The spec builds the harness itself with Vite's `build` under the page's configuration (its aliases, Tailwind, the
// React plugin), the harness's HTML the one input, into a scratch directory of its own (the configuration's `outDir` is
// out/sheet-page, which the daemon serves and the Mac app's archive holds), and leaves out the page's chunk gate
// (`sheet-page:gate-dynamic-imports`), which rewrites every dynamic import to a gate the harness does not install; the
// configuration does not export it, so it is dropped by its name. The output is served from loopback.
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { build, loadConfigFromFile, type PluginOption } from 'vite';

const PAGE = resolve(import.meta.dirname, '..');
const HARNESS = resolve(import.meta.dirname, 'store-drawn');
const GATE = 'sheet-page:gate-dynamic-imports';

/** The page's plugins less the chunk gate, which must be there to be left out: a renamed gate fails here, not in a case. */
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

// The page's clock stands still, so a date the rows name reads the same whatever the day
const DRAWN_AT = new Date('2026-12-07T03:00:00Z');
test.use({ timezoneId: 'UTC' });

const WORK = 'work-macbook-0000000c3';
const row = (page: Page, id: string) => page.locator(`[data-task-row="${id}"][data-task-machine="${WORK}"]`);
const pressDone = (page: Page) => page.locator('[data-task-card]').getByRole('button', { name: 'Done', exact: true }).click();
/** Runs a scene's step: what the hub or the copy does next. */
const step = (page: Page, name: string) => page.evaluate((named) => window.h7.step(named), name);
/** Back to the list with no card chosen, as a surface's Back does on a narrow board. */
const toList = (page: Page) => page.evaluate(() => window.h7.list());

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

/** A waiting row's words stand inside the row with the dates after them: "Sent · waiting" never cut, and the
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

for (const width of ['wide', 'narrow'] as const) {
  const wide = width === 'wide';

  test(`${width}: a waiting Done on a task with a due date, on a Mac with a long name, and an applied one on Later with two dates: the words and the dates stand whole in the row`, async ({ page }) => {
    await page.setViewportSize(WIDTHS[width]);
    await page.clock.setFixedTime(DRAWN_AT);
    await page.goto(`${harness!.url}/?scene=waiting-due&theme=light&pane=list`);
    await expect(page.locator('#root[data-harness="ready"]')).toBeAttached({ timeout: 20_000 });
    // a Done with a note on t2, and on Later a Done on t4, which its Mac applies before the copy shows it
    await row(page, 't2').locator('a, button').first().click();
    await page.locator('[data-task-card] textarea').fill('Rotated.');
    await pressDone(page);
    await toList(page);
    await page.getByRole('tab', { name: /^Later/ }).click();
    await row(page, 't4').locator('a, button').first().click();
    await pressDone(page);
    await step(page, 'applied');
    await toList(page);
    await page.getByRole('tab', { name: /^Open/ }).click();
    const waiting = row(page, 't2');
    await expect(waiting).toHaveAttribute('data-task-waiting', /.*/);
    await expect(waiting.locator('[data-task-mac]')).toHaveText('work-macbook-pro · ');
    await expect(waiting.locator('[data-task-due]')).toHaveText(/^due Jan 5/);
    const named = await standsWhole(waiting, 'Sent · waiting for work-macbook-pro');
    if (wide) expect(named, 'in the 340 px list the words’ Mac part gives way').toBe(false);
    await wholes(page);

    // on Later, an applied Done on a deferred task with a due date and a day: the words' lead and tail and both dates
    // stand whole inside the row, the dates on a line of their own where the line cannot hold them all
    await page.getByRole('tab', { name: /^Later/ }).click();
    const applied = row(page, 't4');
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
  });
}
