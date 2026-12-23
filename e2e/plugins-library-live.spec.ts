// P2-B's acceptance run (the P2-B execution document §6.3, M6's last step; §4 items 1 to 10 as far as the landed
// siblings let them run): the built app against the installed engine behind ClaudeUsage's relay, in E8's live scratch
// layout (support/plugins-live.ts: a scratch root under /tmp holding the config home, the trusted repository and the
// log), so no step can reach ~/.claude. Setup runs the engine's own CLI against the scratch home only (`env -i` with
// HOME and CLAUDE_CONFIG_DIR inside the scratch root): the Anthropic marketplace added from GitHub (network-dependent: a
// refusal is recorded and the counts check is skipped with its words), code-review installed for the user,
// frontend-design for the scratch repository, supabase for another project only; a user skill and a project skill
// written. Then, through Playwright: one Haiku turn in the repository and the session stopped; `/plugins` at its library
// size with Esc handing the keyboard back; My items' groups; frontend-design's detail ("as of"); the loaded
// line on the exited session ("as of <relative>" with Refresh) with no engine started; `/skills` on the
// exited session in P2-A's dormant state, starting nothing until its Load now (which then reads the skills with no
// turn), the session stopped again; the loaded line's Refresh (its quiet spinner, then "Loaded now"); Discover plugins' counts
// and the other-projects card installing here (P4-AGG Decision Log 10); Manage marketplaces; `/skills`' groups with Use in chat, and `/sandbox`. Light
// and dark shots of each library. The owner's ~/.claude.json is only read: the A-15 reading before the run and after
// the app closed (§6.3's check, once a wrapper's around the run, now here). Run on purpose only; it spends usage (one
// one-line Haiku turn):
//   MAWS_HARNESS=1 pnpm exec electron-vite build && unset MAWS_E2E; MAWS_E8_LIVE=1 [MAWS_LIVE_MAX_USD=0.15] pnpm exec playwright test e2e/plugins-library-live.spec.ts --reporter=line
// In the gate it is the live group e2e:plugins-library-live (`ci-gate.sh --live`), its cap and the installed engine in
// its script.
// With MAWS_LIVE_MAX_USD set (at most 1), the engine is reached through support/live-budget.ts's forwarding script,
// which adds `--max-budget-usd <that cap>` to every session process (P2-F's re-run cap); unset, the engine itself.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import type { AppSessionId } from '@shared/graph/ids';
import { installCountWords } from '../src/renderer/src/customize/discover/present';
import { ENGINE_BIN, ENGINE_VERSION } from '../test/support/engine-pin';
import { redactJournal } from '../test/live/support/public-evidence.mjs';
import { invoke, value } from './support/c7-replay';
import { launchMaws } from './support/launch';
import { cappedEngine, capWords } from './support/live-budget';
import { promptsEnded, sessionJournal, writtenPrompts } from './support/live-turns';
import { pluginsLiveSkipReason, pluginsScratch, type PluginsScratch } from './support/plugins-live';
import { a15Line, a15Reading, type A15Reading } from './support/p1-live';
import { compareA15 } from '../test/support/owner-file';
import { backToTabs, pageRegion } from './support/shell';
import { chooseCustomize, customizePage, openDiscoverFromPlugins } from './support/customize';
import { expectNewChatInFront } from './support/screen-reader-only';
import { newChatIn } from './support/sidebar';

test.skip(process.env.MAWS_E8_LIVE !== '1', 'the P2-B acceptance runs only under MAWS_E8_LIVE=1');
const skip = process.env.MAWS_E8_LIVE === '1' ? pluginsLiveSkipReason() : null;
test.skip(skip !== null, skip ?? '');
test.describe.configure({ timeout: 1_800_000 });

const HAIKU = /^(Haiku|claude-haiku)/;
const OFFICIAL = 'claude-plugins-official';
const DIRECTORY = 'anthropic-plugin-directory';
const o = (name: string) => `${name}@${OFFICIAL}`;
const NETWORK_REFUSAL = /could not resolve host|unable to access|failed to connect|connection (refused|reset|timed out)|network is unreachable|operation timed out|timed out|getaddrinfo|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|SSL|TLS|offline/i;

let scratch: PluginsScratch;
let a15First: A15Reading; // the owner file before the run (A-15), read here since no wrapper around the gate's run reads it
let other: string; // a second project, trusted in the scratch home, where supabase is installed
let refusal: string | null = null; // the network's words when the marketplace could not be added
// an official plugin not installed here, counted in the millions, and the count of a directory entry of its name (the
// catalog joins into one card; logged beside Discover's own count)
let popular: { name: string; count: number; directoryCount: number | null } | null = null;
let directoryOnly: string | null = null; // a directory entry no official entry shares a name with

// The engine's CLI against the scratch home only: nothing of the runner's environment, HOME and the config home inside
// the scratch root (§6.3).
function cli(args: string[], cwd: string): { ok: boolean; out: string } {
  try {
    const out = execFileSync('/usr/bin/env', ['-i', `HOME=${scratch.root}`, `CLAUDE_CONFIG_DIR=${scratch.config}`, 'PATH=/usr/bin:/bin', 'DISABLE_AUTOUPDATER=1', 'TERM=dumb', ENGINE_BIN, 'plugin', ...args], { cwd, encoding: 'utf8', timeout: 300_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, out };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; message: string };
    return { ok: false, out: redactJournal(`${e.stdout ?? ''}${e.stderr ?? ''}`.trim() || e.message) };
  }
}

test.beforeAll(() => {
  a15First = a15Reading();
  scratch = pluginsScratch();
  scratch.log(a15Line('before the run', a15First, a15First, [scratch.root]));
  other = join(scratch.root, 'other');
  mkdirSync(other);
  const home = join(scratch.config, '.claude.json');
  const config = JSON.parse(readFileSync(home, 'utf8')) as { projects: Record<string, unknown> };
  config.projects[other] = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  writeFileSync(home, JSON.stringify(config, null, 2));
  scratch.log(`P2-B acceptance run · ${new Date().toISOString()} · engine ${ENGINE_VERSION} · CLAUDE_CONFIG_DIR=${scratch.config} · proj ${scratch.repo} · other ${other}`);

  const run = (what: string, args: string[], cwd: string) => {
    const r = cli(args, cwd);
    scratch.log(`setup · ${what}: ${r.ok ? 'ok' : 'FAILED'} · ${r.out.split('\n').filter((l) => l.trim() !== '').slice(-2).join(' ⏎ ').slice(0, 400)}`);
    return r;
  };
  const added = run(`plugin marketplace add anthropics/${OFFICIAL}`, ['marketplace', 'add', `anthropics/${OFFICIAL}`], scratch.root);
  if (!added.ok) {
    if (!NETWORK_REFUSAL.test(added.out)) throw new Error(`marketplace add failed other than by the network: ${added.out}`);
    refusal = added.out;
    scratch.log('the network refused the marketplace: the counts check is skipped with these words');
  } else {
    expect(run('install code-review --scope user', ['install', o('code-review'), '--scope', 'user'], scratch.root).ok).toBe(true);
    expect(run('install frontend-design --scope project (proj)', ['install', o('frontend-design'), '--scope', 'project'], scratch.repo).ok).toBe(true);
    expect(run('install supabase --scope project (other)', ['install', o('supabase'), '--scope', 'project'], other).ok).toBe(true);
    // what Discover should show, from the engine's own catalogue listing (a listing: catalogue caches only)
    const listed = cli(['list', '--json', '--available'], scratch.repo);
    const available = (JSON.parse(listed.out) as { available: { name: string; marketplaceName: string; installCount?: unknown }[] }).available;
    const official = available.filter((p) => p.marketplaceName === OFFICIAL);
    const positive = (n: unknown): number | null => (typeof n === 'number' && n > 0 ? n : null);
    const counted = official.filter((p) => (positive(p.installCount) ?? 0) >= 1_000_000).sort((a, b) => (b.installCount as number) - (a.installCount as number));
    if (counted.length > 0) {
      const { name } = counted[0];
      popular = { name, count: counted[0].installCount as number, directoryCount: positive(available.find((p) => p.marketplaceName === DIRECTORY && p.name === name)?.installCount) };
    }
    const names = new Set(official.map((p) => p.name));
    directoryOnly = available.find((p) => p.marketplaceName === DIRECTORY && !names.has(p.name))?.name ?? null;
    scratch.log(`setup · the catalogue: ${official.length} official entries, ${available.filter((p) => p.marketplaceName === DIRECTORY).length} directory entries; most popular not installed: ${popular ? `${popular.name} (${popular.count}; its directory entry ${popular.directoryCount ?? 'uncounted or absent'})` : 'none'}; a directory-only entry: ${directoryOnly ?? 'none'}`);
  }
  mkdirSync(join(scratch.config, 'skills', 'p2b-user'), { recursive: true });
  writeFileSync(join(scratch.config, 'skills', 'p2b-user', 'SKILL.md'), '---\nname: p2b-user\ndescription: A skill of your own, for the P2-B acceptance run.\n---\nReply with exactly: user skill.\n');
  mkdirSync(join(scratch.repo, '.claude', 'skills', 'p2b-project'), { recursive: true });
  writeFileSync(join(scratch.repo, '.claude', 'skills', 'p2b-project', 'SKILL.md'), '---\nname: p2b-project\ndescription: A skill this project keeps, for the P2-B acceptance run.\n---\nReply with exactly: project skill.\n');
});

// ---- the page ------------------------------------------------------------------------------------------------------

const status = async (page: Page, id: string) => value(await invoke(page, 'session.status', { appSessionId: id as AppSessionId }));
// The submitted turn's end: every prompt written after `before` (counted before the gesture) ended at the engine
// (support/live-turns.ts), then the session with no open turn and no pending request.
async function settle(page: Page, userData: string, id: string, before: number): Promise<void> {
  await expect.poll(() => promptsEnded(writtenPrompts(sessionJournal(userData, id)), before), { timeout: 240_000, intervals: [500] }).toBe(true);
  await expect.poll(async () => {
    const s = await status(page, id);
    return s.turn === null && s.pendingRequests === 0;
  }, { timeout: 240_000, intervals: [500] }).toBe(true);
}
const composer = (page: Page) => page.locator('[data-region="main"]').getByRole('textbox', { name: 'Message' });
async function closeWidgets(page: Page): Promise<void> {
  if (await page.getByRole('dialog', { name: 'Model and effort' }).isVisible()) await page.keyboard.press('Escape');
  for (const w of await page.locator('[data-widget]').all()) await w.getByRole('button', { name: /^Close / }).first().click().catch(() => undefined);
}
async function send(page: Page, text: string): Promise<void> {
  await closeWidgets(page);
  await composer(page).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}
// Back to the session after Discover: Discover plugins leaves Customize open, and the embedded library has no Close, so the
// composer steps leave it first (none open: nothing to do). UX wave U7b (O-40): Customize is a page beside the sidebar,
// left by its Back in the title bar; the session's tab, kept behind it, is shown again.
async function backToSession(page: Page): Promise<void> {
  if ((await pageRegion(page).count()) === 0) return;
  await expect(pageRegion(page)).toHaveAttribute('data-destination', 'customize');
  await backToTabs(page);
  await expect(composer(page)).toBeVisible();
}
async function openWidget(page: Page, name: string): Promise<Locator> {
  await closeWidgets(page);
  await composer(page).click();
  await page.keyboard.type(`/${name}`);
  await expect(page.getByRole('listbox', { name: 'Commands' }).locator('[role="option"][aria-selected="true"]')).toContainText(`/${name}`);
  await page.keyboard.press('Enter');
  const w = page.locator(`[data-widget="${name}"]`);
  await expect(w).toBeVisible();
  return w;
}
const myItems = (w: Locator) => w.locator('[data-plugins-section="my-items"]');
const idsIn = (scope: Locator, group: string, attr: 'plugin' | 'skill') => scope.locator(`[data-${attr === 'plugin' ? 'plugins' : 'skills'}-group="${group}"] [data-${attr}-row]`).evaluateAll((rows, a) => rows.map((r) => r.getAttribute(`data-${a}-row`)), attr);
async function show(w: Locator, filter: string): Promise<void> {
  await w.getByRole('button', { name: 'Filter' }).click(); // "Show" until UX wave U11c
  await w.page().getByRole('menuitemradio', { name: filter, exact: true }).click();
}
// Counts the invokes main answers for each command, by wrapping their handlers where Electron keeps them (as
// support/plugins-live.ts's read tracker does), so "starts no engine" and "sends nothing" are read from main itself,
// not from a status that a fast turn could leave unchanged. A command main does not answer fails the run.
type Tracked = 'session.start' | 'session.acquire' | 'session.send' | 'session.steer';
async function trackInvokes(app: ElectronApplication): Promise<(commands: readonly Tracked[]) => Promise<number>> {
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>> })._invokeHandlers;
    const log: Record<string, number> = {};
    (globalThis as unknown as { __p2bInvokes: typeof log }).__p2bInvokes = log;
    for (const command of ['session.start', 'session.acquire', 'session.send', 'session.steer']) {
      const handler = handlers.get(`maws:cmd:${command}`);
      if (!handler) throw new Error(`main answers no ${command}: nothing to count`);
      log[command] = 0;
      handlers.set(`maws:cmd:${command}`, (event, ...args) => {
        log[command] += 1;
        return handler(event, ...args);
      });
    }
  });
  return async (commands) => {
    const log = await app.evaluate(() => (globalThis as unknown as { __p2bInvokes: Record<string, number> }).__p2bInvokes);
    return commands.reduce((sum, command) => sum + (log[command] ?? 0), 0);
  };
}

// ---- the run -------------------------------------------------------------------------------------------------------

test('P2-B acceptance: the plugin and skills libraries on the installed engine, in a scratch home', async () => {
  // One launch over a fresh profile: the forwarding script's budget is the whole cap (support/live-budget.ts).
  const engine = await cappedEngine({ root: scratch.root, real: ENGINE_BIN });
  scratch.log(`engine cap: ${capWords(engine)}`);
  console.log(`P2-B live: engine ${ENGINE_VERSION} (${ENGINE_BIN}), cap ${capWords(engine)}, log ${join(scratch.root, 'live-run.txt')}`);
  const maws = await launchMaws({ defaultRoute: 'gateway', env: { MAWS_E2E_ENGINE_BIN: engine.bin, MAWS_HARNESS: '0', CLAUDE_CONFIG_DIR: scratch.config } });
  const { page, app } = maws;
  const invokes = await trackInvokes(app);
  const starts = () => invokes(['session.start', 'session.acquire']);
  const failures: string[] = [];
  let n = 0;
  const shot = (name: string) => page.screenshot({ path: join(scratch.root, `acceptance-${name}.png`) }).catch(() => undefined);
  const theme = async (t: 'light' | 'dark') => {
    value(await invoke(page, 'settings.set', { theme: t }));
    await expect(page.locator('html')).toHaveAttribute('data-theme', t);
    await page.waitForTimeout(200);
  };
  const bothThemes = async (name: string) => {
    await shot(`${name}-light`);
    await theme('dark');
    await shot(`${name}-dark`);
    await theme('light');
  };
  const step = (name: string, title: string, body: () => Promise<void>) =>
    test.step(title, async () => {
      n += 1;
      const label = `${String(n).padStart(2, '0')}-${name}`;
      scratch.log('');
      scratch.log(`=== ${label} · ${title}`);
      try {
        await body();
      } catch (error) {
        const message = error instanceof Error ? error.message.split('\n').slice(0, 6).join(' | ') : String(error);
        failures.push(`${label}: ${message}`);
        scratch.log(`FAILED: ${message}`);
        scratch.observe(`${label}.failed`, message);
      }
      await shot(label);
    });
  const needsCatalogue = () => {
    if (refusal !== null) {
      scratch.log(`skipped: the network refused the marketplace (${refusal.split('\n').at(-1)})`);
      return false;
    }
    return true;
  };

  try {
    await expect(page.locator('[data-region="main"]')).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 960));
    let id = '';
    let launched = 0; // the engine starts main answered by the end of the first step (the session's own launch)

    await step('start', 'a session in proj on Haiku, one turn ("Reply with OK"), then stopped', async () => {
      const projects = value(await invoke(page, 'session.projects.list', undefined)).projects;
      if (!projects.some((p) => p.directory === scratch.repo)) value(await invoke(page, 'session.projects.add', { directory: scratch.repo }));
      await newChatIn(page, 'e8-repo');
      await expectNewChatInFront(page, 'e8-repo');
      id = value(await invoke(page, 'session.intent.list', undefined)).intents.at(-1)!.appSessionId;
      const model = await openWidget(page, 'model');
      await model.getByRole('menuitemradio', { name: HAIKU }).click();
      await expect.poll(async () => value(await invoke(page, 'session.intent.list', undefined)).intents.find((i) => i.appSessionId === id)?.model ?? '').toMatch(/haiku/);
      const written = writtenPrompts(sessionJournal(maws.userData, id)).length;
      await send(page, 'Reply with OK');
      await settle(page, maws.userData, id, written);
      const s = await status(page, id);
      scratch.log(`session ${id}: ${s.process} · model ${s.model.resolved} · gateway ${s.gateway.verified} · plugins loaded: ${s.plugins.map((p) => p.source ?? p.name).join(', ')}`);
      scratch.observe('start', { id, model: s.model.resolved, plugins: s.plugins.map((p) => p.source ?? p.name) });
      expect(s.gateway.verified).toBe('routed');
      value(await invoke(page, 'session.stop', { appSessionId: id as AppSessionId, reason: 'stop' }));
      await expect.poll(async () => (await status(page, id)).process, { timeout: 60_000 }).not.toBe('ready');
      scratch.log(`stopped: ${(await status(page, id)).process}`);
      launched = await starts();
    });

    await step('size', '/plugins: the library box at a 1440 by 960 window; Esc closes it and the composer has the keyboard', async () => {
      const before = await starts();
      const w = await openWidget(page, 'plugins');
      const viewport = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
      const box = (await page.locator('[data-widget-dialog="plugins"]').boundingBox())!;
      scratch.log(`window ${viewport.width}×${viewport.height}; the dialog ${box.width}×${box.height}`);
      scratch.observe('size', { viewport, dialog: { width: box.width, height: box.height } });
      expect(Math.round(box.width)).toBe(Math.min(960, viewport.width - 48));
      expect(Math.round(box.height)).toBe(Math.round(Math.min(viewport.height * 0.85, 800)));
      await expect(myItems(w)).toBeVisible();
      await w.focus();
      await page.keyboard.press('Escape');
      await expect(w).toBeHidden();
      await expect(composer(page)).toBeFocused();
      expect(await starts()).toBe(before); // opening /plugins started no engine
    });

    await step('my-items', 'My items: code-review under From Anthropic & Partners, frontend-design under In this project, supabase only under Other projects', async () => {
      if (!needsCatalogue()) return;
      const w = await openWidget(page, 'plugins');
      await expect.poll(() => idsIn(myItems(w), 'here', 'plugin'), { timeout: 60_000 }).toContain(o('frontend-design'));
      expect(await idsIn(myItems(w), 'anthropic', 'plugin')).toContain(o('code-review'));
      await expect(myItems(w).locator(`[data-plugin-row="${o('supabase')}"]`)).toHaveCount(0);
      await show(w, 'Other projects');
      expect(await idsIn(myItems(w), 'otherProjects', 'plugin')).toEqual([o('supabase')]);
      await show(w, 'All plugins');
      scratch.log(`My items: ${(await myItems(w).innerText()).replaceAll('\n', ' · ')}`);
      scratch.log(`loaded line: ${await w.locator('[data-plugins-loaded]').innerText()}`);
      await bothThemes('my-items');
    });

    await step('detail', 'frontend-design’s detail: enabled for this project (no fact drawn), the loaded fact, What’s inside with its skill', async () => {
      if (!needsCatalogue()) return;
      const w = page.locator('[data-widget="plugins"]');
      await myItems(w).locator(`[data-plugin-row="${o('frontend-design')}"]`).click();
      const detail = w.locator('[data-plugin-detail]');
      await expect(detail).toHaveAttribute('data-plugin-detail', o('frontend-design'));
      // the word cut (G235): enabled here draws no fact; its switch says it, and the fact stands only for "Not enabled"
      await expect(detail.locator('[data-plugin-fact="enabled"]')).toHaveCount(0);
      await expect(detail.getByRole('switch', { name: 'Enable plugin' })).toHaveAttribute('aria-checked', 'true');
      const loaded = await detail.locator('[data-plugin-fact="loaded"]').innerText();
      scratch.log(`loaded fact: ${loaded}`);
      scratch.observe('detail.loaded', loaded);
      // P2-A's observed facts: the stopped session's list, labelled with when it was loaded
      expect(loaded).toMatch(/^Loaded in this session · as of \S/); // the word cut (P664)
      const inside = detail.getByRole('region', { name: 'What’s inside' }); // the word cut (P712): its name, no heading drawn
      await expect(inside.getByRole('heading', { name: 'What’s inside' })).toHaveCount(0);
      await expect(inside).toContainText('Skills');
      await expect(inside).toContainText('frontend-design');
      scratch.log(`what's inside: ${(await inside.innerText()).replaceAll('\n', ' · ')}`);
      await bothThemes('detail');
      await w.getByRole('button', { name: /^Back to / }).click();
    });

    await step('loaded-line', 'the loaded line on the stopped session: N plugins loaded · as of, with Refresh; no engine started by /plugins', async () => {
      const plugins = await openWidget(page, 'plugins');
      const line = plugins.locator('[data-plugins-loaded]');
      await expect(line).toHaveAttribute('data-loaded-freshness', 'last');
      const text = (await line.textContent()) ?? '';
      scratch.log(`loaded line: ${text}`);
      scratch.observe('loadedLine', text);
      expect(text).toMatch(/^[1-9]\d* plugins? loaded in this session·as of \S/); // the word cut (P664)
      // the word cut (P522): the line's Refresh is the circular arrow, the word its name
      await expect(line.getByRole('button', { name: 'Start the session to refresh this' })).toBeVisible();
      await expect(line.getByRole('button', { name: 'Start the session to refresh this' })).toHaveText('');
      expect(await starts()).toBe(launched); // nothing since the stop: /plugins, the detail and the line started no engine
      expect((await status(page, id)).process).not.toBe('ready');
    });

    await step('skills-dormant', '/skills on the stopped session: Load now alone, nothing started until it is clicked; Load now reads the skills with no turn; stopped again', async () => {
      const sent = await invokes(['session.send', 'session.steer']);
      const w = await openWidget(page, 'skills');
      // the word cut (P519): a dormant dialog with no earlier answer draws Load now alone, no "Not read yet."
      await expect(w.getByRole('button', { name: 'Start the session to read this' })).toBeVisible();
      await expect(w.locator('[data-dormant-gesture] button')).toHaveText('Start the session to read this');
      await page.waitForTimeout(1_000);
      expect(await starts()).toBe(launched); // opening /skills started nothing
      await shot('skills-dormant');
      await w.getByRole('button', { name: 'Start the session to read this' }).click();
      // the word cut (P523): the start's wait is the quiet spinner, drawn once the start outlasts its half second; a start
      // quicker than that goes straight to its result, asserted next (the paced replay in sessions-available proves the spinner)
      const skillRow = w.locator('[data-skill-row="p2b-project"]');
      await expect.poll(async () => (await w.getByRole('progressbar', { name: 'Starting…' }).isVisible()) || (await skillRow.isVisible()), { timeout: 10_000, message: 'the start’s spinner, or its result' }).toBe(true);
      await expect(skillRow).toBeVisible({ timeout: 120_000 });
      expect(await starts()).toBe(launched + 1); // one acquisition, the click's
      expect(await invokes(['session.send', 'session.steer'])).toBe(sent); // no prompt to read them
      scratch.log(`after Load now: ${(await status(page, id)).process}; skills rows ${await w.locator('[data-skill-row]').count()}`);
      // a start with no turn reports no plugins: the ready session's line keeps the last observed list, never "Loaded now"
      // over an empty one (the architect's ruling of 2026-10-10, now A's precedence). Asserted whatever the status says:
      // the start sent no prompt (above) and Load now reloads no plugins, and the engine emits no system/init before a
      // user frame (U1, `spikes/protocol-probe/fixtures/pass3/p2-no-prompt-resume-1.jsonl`), so a "now" here would be
      // the no-prompt handshake taken for an observation.
      const s = await status(page, id);
      const plugins = await openWidget(page, 'plugins');
      const line = plugins.locator('[data-plugins-loaded]');
      scratch.log(`ready with no turn: pluginsObservedAt ${s.pluginsObservedAt ?? 'null'}, ${s.plugins.length} plugins in the status; loaded line: ${(await line.textContent()) ?? ''}`);
      await expect(line).toHaveAttribute('data-loaded-freshness', 'last');
      await expect(line).not.toContainText('Loaded now');
      expect((await line.textContent()) ?? '').toMatch(/^[1-9]\d* plugins? loaded in this session·as of \S/); // the word cut (P664)
      await closeWidgets(page);
      value(await invoke(page, 'session.stop', { appSessionId: id as AppSessionId, reason: 'stop' }));
      await expect.poll(async () => (await status(page, id)).process, { timeout: 60_000 }).not.toBe('ready');
      launched = await starts();
    });

    await step('refresh', 'the loaded line’s Refresh on the stopped session: its quiet spinner, then Loaded now (acquire, then reload_plugins; no turn)', async () => {
      const sent = await invokes(['session.send', 'session.steer']);
      const plugins = await openWidget(page, 'plugins');
      const line = plugins.locator('[data-plugins-loaded]');
      await expect(line).toHaveAttribute('data-loaded-freshness', 'last');
      expect(await starts()).toBe(launched);
      await line.getByRole('button', { name: 'Start the session to refresh this' }).click();
      // the word cut (P523): the quiet spinner while the start outlasts its half second, else straight to the result below
      await expect.poll(async () => (await line.getByRole('progressbar', { name: 'Starting…' }).isVisible()) || (await line.getAttribute('data-loaded-freshness')) === 'now', { timeout: 10_000, message: 'the start’s spinner, or its result' }).toBe(true);
      scratch.log(`after the click: ${(await line.textContent()) ?? ''}`);
      await expect(line).toHaveAttribute('data-loaded-freshness', 'now', { timeout: 120_000 });
      await expect(line).toContainText('Loaded now');
      await expect(line.getByRole('button', { name: 'Reload plugins' })).toBeVisible();
      const text = (await line.textContent()) ?? '';
      scratch.log(`loaded line: ${text}`);
      scratch.observe('refresh', text);
      expect(text).toMatch(/^[1-9]\d* plugins? loaded in this session·Loaded now/);
      expect(await starts()).toBe(launched + 1); // one acquisition, the click's
      expect(await invokes(['session.send', 'session.steer'])).toBe(sent); // no turn
      expect((await status(page, id)).process).toBe('ready');
      await bothThemes('refresh');
      if (!needsCatalogue()) return;
      await myItems(plugins).locator(`[data-plugin-row="${o('frontend-design')}"]`).click();
      await expect(plugins.locator('[data-plugin-detail] [data-plugin-fact="loaded"]')).toHaveText('Loaded in this session · Loaded now');
      await plugins.getByRole('button', { name: /^Back to / }).click();
    });

    // P4-AGG Decision Log 10: new plugins are found in Discover; `/plugins`' Add › Discover plugins (the word cut's P655) opens Customize › Plugins ›
    // Discover for the session's directory. Its counts are the catalog's (plugin-details for official plugins), so the
    // CLI's count is logged beside the card's rather than required equal.
    await step('discover', 'Discover plugins from /plugins: counts on official cards, none on a directory-only card; supabase In another project, installed here', async () => {
      if (!needsCatalogue()) return;
      await openDiscoverFromPlugins(page.locator('[data-widget="plugins"]'));
      const w = customizePage(page); // Customize's page (UX wave U7b), on Discover with Show: Plugins (UX wave U11c)
      const discover = w.locator('[data-discover="plugins"]');
      await expect(discover.locator('[data-catalog-card]').first()).toBeVisible({ timeout: 120_000 });
      const search = w.getByRole('searchbox', { name: 'Search all sources' });
      const named = (name: string) => discover.locator('[data-catalog-results]').last().locator(`[data-catalog-grid] [data-catalog-card][data-install-name="${name}"]`);
      // the marketplace was added, so the catalog must list both candidates: a count left unproved is a failure
      if (!popular) throw new Error('the catalogue offers no official plugin counted in the millions: the counts went unproved');
      if (!directoryOnly) throw new Error('the catalogue offers no directory-only entry: the uncounted card went unproved');
      await search.fill(popular.name);
      const counted = named(popular.name).filter({ has: page.locator('[data-catalog-metric]') }).first();
      await expect(counted).toBeVisible({ timeout: 60_000 });
      const shown = await counted.locator('[data-catalog-metric]').innerText();
      expect(shown).toMatch(/^\d+(?:\.\d)?[KM]? installs$/);
      scratch.log(`${popular.name}: ${await counted.getAttribute('data-catalog-card')} · ${shown} (the CLI's ${popular.count}, ${installCountWords(popular.count)} installs; its directory entry's ${popular.directoryCount ?? 'none'})`);
      await search.fill(directoryOnly);
      const uncounted = named(directoryOnly).first();
      await expect(uncounted).toBeVisible({ timeout: 60_000 });
      await expect(uncounted.locator('[data-catalog-metric]')).toHaveCount(0);
      scratch.log(`${directoryOnly}: ${await uncounted.getAttribute('data-catalog-card')} · no count`);
      await search.fill('');
      await bothThemes('discover');
      await search.fill('supabase');
      const supabase = named('supabase').and(discover.locator(`[data-install-marketplace="${OFFICIAL}"]`));
      await expect(supabase).toHaveAttribute('data-installed', 'elsewhere', { timeout: 60_000 });
      await expect(supabase).toContainText('In another project'); // the word cut (G278)
      await supabase.locator('[data-catalog-add]').click();
      const sheet = page.locator('[data-plugins-sheet="install"]');
      await sheet.getByRole('radio', { name: 'Project' }).check();
      await expect(sheet.getByRole('button', { name: 'Details', exact: true })).toBeVisible({ timeout: 30_000 }); // plugins.env answered
      await shot('discover-install-sheet'); // as it opens: the command behind a closed Details (the owner's ruling, 2026-10-25)
      await sheet.getByRole('button', { name: 'Details', exact: true }).click();
      const argv = await sheet.locator('[data-plugins-argv]').innerText();
      scratch.log(`sheet: ${argv}`);
      await sheet.getByRole('button', { name: 'Install', exact: true }).click();
      await expect(supabase).toHaveAttribute('data-installed', 'here', { timeout: 120_000 });
      await expect(supabase.getByRole('img', { name: 'Installed', exact: true })).toBeVisible(); // the word cut (G278): the check alone
      // the session is running since Refresh, so E8's reload of the running sessions follows the install before its result
      await expect(supabase.getByRole('status')).toContainText(`Successfully installed plugin: ${o('supabase')} (scope: project)`, { timeout: 120_000 });
      scratch.log(`result: ${await supabase.getByRole('status').innerText()}`);
      await chooseCustomize(page, { view: 'My items' }); // Show kept: Plugins
      await expect.poll(() => idsIn(myItems(w), 'here', 'plugin'), { timeout: 60_000 }).toContain(o('supabase'));
    });

    await step('manage', 'Add › Manage marketplaces lists claude-plugins-official', async () => {
      if (!needsCatalogue()) return;
      const w = customizePage(page); // the Add menu of My items, Plugins in the page's head (UX wave U11c)
      await w.getByRole('button', { name: 'Add', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Manage marketplaces', exact: true }).click();
      const manage = page.locator('[data-marketplaces-dialog="manage"]');
      await expect(manage.locator(`[data-marketplace-row="${OFFICIAL}"]`)).toContainText(`anthropics/${OFFICIAL}`);
      scratch.log(`Manage marketplaces: ${(await manage.innerText()).replaceAll('\n', ' · ')}`);
      await bothThemes('manage');
      await manage.getByRole('button', { name: 'Done' }).click();
    });

    await step('back', 'Back from Customize’s page: the session is the main tab again, its composer shown', async () => {
      await backToSession(page);
    });

    await step('skills', '/skills: p2b-project and frontend-design’s skill under In this project, p2b-user under Created by you; Use in chat inserts and sends nothing', async () => {
      const w = await openWidget(page, 'skills');
      await expect(w.locator('[data-skill-row="p2b-project"]')).toBeVisible({ timeout: 30_000 });
      const groups = await w.locator('[data-skills-group]').evaluateAll((gs) => gs.map((g) => `${g.getAttribute('data-skills-group')}: ${Array.from(g.querySelectorAll('[data-skill-row]'), (r) => r.getAttribute('data-skill-row')).join(', ')}`));
      scratch.log(`skills: ${groups.join(' · ')}`);
      scratch.observe('skills', groups);
      expect(await idsIn(w, 'here', 'skill')).toContain('p2b-project');
      expect(await idsIn(w, 'yours', 'skill')).toContain('p2b-user');
      await bothThemes('skills');
      if (!needsCatalogue()) return;
      const design = w.locator('[data-skills-group="here"] [data-skill-row="frontend-design:frontend-design"]');
      await expect(design).toBeVisible();
      await expect(design.locator('[data-skill-badge]')).not.toHaveText('');
      scratch.log(`frontend-design's skill: ${(await design.innerText()).replaceAll('\n', ' · ')}`);
      const sends = () => invokes(['session.send', 'session.steer', 'session.start', 'session.acquire']);
      const sentBefore = await sends();
      // the word cut (P746): a row's Use in chat is drawn on pointing or focus within the row
      await design.hover();
      await expect(design.getByRole('button', { name: 'Use in chat' })).toHaveCSS('opacity', '1');
      await design.getByRole('button', { name: 'Use in chat' }).click();
      await expect(w).toBeHidden();
      await expect(composer(page)).toContainText('/frontend-design:frontend-design');
      await page.waitForTimeout(1_000);
      expect(await sends()).toBe(sentBefore); // nothing sent: no send, steer or start reached main
      await shot('skills-inserted');
      await composer(page).click();
      await page.keyboard.press('Meta+A');
      await page.keyboard.press('Backspace');
    });

    await step('sandbox', '/sandbox reads Sandbox off and offers no control that writes settings', async () => {
      const w = await openWidget(page, 'sandbox');
      await expect(w).toContainText('Sandbox off', { timeout: 30_000 });
      await expect(w).toContainText('Not turned on in your settings');
      expect(await w.getByRole('switch').count()).toBe(0);
      expect(await w.getByRole('checkbox').count()).toBe(0);
      scratch.log(`sandbox: ${(await w.innerText()).replaceAll('\n', ' · ')}`);
      await bothThemes('sandbox');
    });

    scratch.observe('consoleErrors', maws.consoleErrors());
    scratch.log('');
    scratch.log(`console errors: ${JSON.stringify(maws.consoleErrors())}`);
    scratch.log(failures.length === 0 ? 'result: every step passed' : `result: ${failures.length} step(s) failed:\n${failures.join('\n')}`);
  } finally {
    await shot('final');
    await maws.cleanup();
    const a15After = a15Reading();
    scratch.log(a15Line('after the app closed', a15First, a15After, [scratch.root]));
    expect.soft(compareA15(a15First.keys, a15After.keys, [scratch.root]).breach, 'A-15: no project of the run’s scratch in the owner file').toEqual([]);
  }
  expect(failures, failures.join('\n')).toEqual([]);
});
