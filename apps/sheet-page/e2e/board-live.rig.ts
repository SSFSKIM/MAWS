// The Task Board's live run (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, M5, its Decisions and its
// Concrete Steps 0 to 11): the board's acceptance (B.a to B.k) seen with a real terminal session, a real model and the
// real `sminos`, the board served by a private `mawsd` built from this checkout and driven in Playwright's Chromium,
// the terminal in a tmux server of the run's own. A driver, not a test of any group: this file is not a *.spec.ts, so
// the page's suite and the gate never collect it; its own config, board-live.config.ts, is the whole selection. It
// spends model calls (a few short turns of a small model, under its own cap), so it runs on demand only, on a Mac with
// tmux and git, once, with no retry:
//
//   pnpm install && pnpm e2e:board-live
//
// Every variable has a default (test/support/board-live.ts, BoardLiveConfig): BOARD_LIVE_DOPERPOWERS (the git source
// cloned, the public repository), BOARD_LIVE_DOPERPOWERS_REF (main), BOARD_LIVE_OUT (test-results/board-live, a new
// directory), BOARD_LIVE_CLAUDE (`claude` on PATH, else ~/.local/bin/claude), BOARD_LIVE_MODEL (haiku), BOARD_LIVE_BUDGET
// (US$1.00), BOARD_LIVE_PORT (47592), BOARD_LIVE_UNTIL (the last step). The model is the run's own variables where its
// environment carries a credential (MODEL_KEYS), else ClaudeUsage's relay, probed first; no file names a credential.
//
// Everything is scratch: a new root under /tmp holds HOME (whose .claude is the engine's configuration, with the sminos
// and `task` plugins installed at user scope from a clone of doperpowers' own marketplace, and no session given
// --plugin-dir), the sminos home, the project, MAWS's profile and the clone; the run refuses before it writes a
// configuration if any of them is or holds a real home. Each step asserts what the store, the transcript, the terminal
// and the page show, and leaves under BOARD_LIVE_OUT its picture or text and a line of steps.jsonl with its evidence and
// the spend so far. The run stops at the first step that fails; at step 0, or at step 9 if the woken session cannot be
// shown to have run inside the scratch, that is a fault of the setup and says so. Before a model step it stops once the
// spend has passed 85% of BOARD_LIVE_BUDGET, and after one it fails past the budget. However it ends, its teardown
// ends the woken session (once shown to be the run's), the terminals, the daemon and every process whose environment
// names the scratch, and only then removes the scratch.
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { expect, test, type BrowserContext, type Page, type Request, type Route } from '@playwright/test';
import { BOARD_WORDS } from '../../../src/renderer/src/task-board/copy';
import { RELAY_URL } from '../../../src/engine-host/relay-url';
import { relaySkipReason } from '../../../test/support/relay-health';
import { bashCallsFrom, firstMessageFrom, hookContextFrom, isNoticeTo, modelCalls, newEvents, taskLine, textsOf, type BoardLiveConfig, type LogEvent } from '../../../test/support/board-live';
import { PAIRING } from '../src/copy';
import {
  BOARD_BARRIER, boardConfig, boardSminos, chatSince, openTasks, PERMISSION_MODE, provenRun, registrations, ROTATED, rowsOf, sessionsOf, SetupFault, sminosJson, storeBytes, storeStamp,
  taskOf, writeBoardScratch, type BoardScratch, type StoreTask,
} from './board-live';
import { Daemon, idle, presences, psLine, removeScratch, scratchProcesses, spendOf, sweepScratch, Terminals, until } from './live';
import { observe } from './observe';
import { secondOrigin } from './second-origin.mjs';

const TURN_MS = 300_000; // one model turn under a loaded machine
const STAND_IN = '5ab1e000-0000-4000-8000-00000000d0e5'; // the id step 9's daemon carries as CLAUDE_CODE_SESSION_ID (B.j)
const TITLES = { console: 'Log in to the console', rotate: 'Rotate the key', invoice: 'Approve the invoice' };
const REVISED = 'Rotate the signing key';
const TYPED = { comment: 'Which account should I use?', stale: 'Rotated on the old schedule.', decline: 'The invoice is not mine to approve.', done: 'logged in with account B', refused: 'refused' };
const ONE_CALL = (command: string, reply: string) => `Run exactly this in one Bash call, changing nothing, then reply with only ${reply}: ${command}`;

const row = (page: Page, id: string) => page.locator(`[data-task-row="${id}"]`);
const card = (page: Page, id: string) => page.locator(`[data-task-card="${id}"]`);
const field = (page: Page, id: string) => page.getByLabel(BOARD_WORDS.fieldName(id));
const press = (page: Page, id: string, name: string) => card(page, id).getByRole('button', { name, exact: true });
const isAct = (r: Request) => new URL(r.url()).pathname === '/api/tasks/act' && r.method() === 'POST';
const whoOf = (t: StoreTask) => t.askers[0]?.alias ?? BOARD_WORDS.session(t.askers[0]!.session);
const heldCount = (s: BoardScratch) => (existsSync(`${s.barrier}.held`) ? readFileSync(`${s.barrier}.held`, 'utf8').split('\n').filter(Boolean).length : 0);
const dueIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** A wait polled every 50 ms, for the bounds a step times (two seconds, five). */
async function soon<T>(what: string, ms: number, check: () => T | null | undefined | false): Promise<T> {
  for (const end = Date.now() + ms; ; await new Promise((wake) => setTimeout(wake, 50))) {
    const got = check();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
}

/** Holds the page's board reads on the wire until `release` (board-drawn.spec.ts's): a card stays as drawn until then. */
async function holdReads(page: Page): Promise<{ release(): Promise<void> }> {
  const held: Route[] = [];
  let holding = true;
  const reads = (url: URL) => url.pathname === '/api/tasks' || /^\/api\/tasks\/t[0-9]+$/.test(url.pathname);
  await page.route(reads, (route) => (holding && route.request().method() === 'GET' ? void held.push(route) : route.continue()));
  return {
    async release() {
      holding = false;
      for (const route of held.splice(0)) await route.continue();
      await page.unroute(reads);
    },
  };
}

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('the board live: a terminal session assigns the human tasks and is answered on the page (B2, M5: B.a to B.k)', async ({ browser }) => {
  test.setTimeout(80 * 60_000);
  const releases: { what: string; run: () => unknown }[] = [];
  const own = (what: string, run: () => unknown) => releases.push({ what, run });
  const teardownFaults: string[] = []; // what the teardown could not do that it must report
  let failure: unknown = null;
  let cfg: BoardLiveConfig | null = null;
  // what step 0 makes, which the steps after it, the failure's evidence and the teardown read
  const made: { s: BoardScratch | null; daemon: Daemon | null; terminals: Terminals | null } = { s: null, daemon: null, terminals: null };
  const started = new Date().toISOString();
  try {
    cfg = boardConfig();
    mkdirSync(cfg.out, { recursive: true });
    const config = cfg;
    const origin = `http://sheet.localhost:${config.port}`;
    const board = `${origin}/tasks`;
    const spend = () => (made.s ? spendOf(made.s) : { usd: 0, models: [] });
    const log = (step: string, evidence: Record<string, unknown>) => appendFileSync(join(config.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step, load: loadavg().map((n) => n.toFixed(2)), spend: spend().usd, ...evidence })}\n`);
    const picture = async (page: Page, name: string) => void (await page.screenshot({ path: join(config.out, `${name}.png`), animations: 'disabled', caret: 'hide' }));
    const pane = 'main';
    const keepPane = (name: string) => made.terminals && writeFileSync(join(config.out, `${name}-pane.txt`), made.terminals.pane(pane));
    let shown: Page | null = null; // the person's tab, pictured on a failure
    const step = async (n: number, name: string, body: () => Promise<Record<string, unknown>>, { model = false } = {}) => {
      if (n > config.until) return false;
      const label = `${n}-${name}`;
      try {
        if (model) {
          const { usd } = spend();
          if (usd === null) throw new Error(`the spend cannot be priced: ${JSON.stringify(spend())}`);
          if (usd > config.budget * 0.85) throw new Error(`stopped before step ${n}: the spend, US$${usd.toFixed(4)}, is past 85% of the budget (US$${config.budget})`);
        }
        const evidence = await test.step(label, body);
        if (model && (spend().usd ?? 0) > config.budget) throw new Error(`the spend, US$${spend().usd!.toFixed(4)}, passed the budget (US$${config.budget}) during step ${n}`);
        log(label, { ok: true, ...evidence });
      } catch (error) {
        const setup = error instanceof SetupFault;
        log(label, { ok: false, setup, error: String(error).slice(0, 4_000) });
        const page = shown;
        const kept = [() => page && picture(page, `${label}-FAILED`), () => keepPane(`${label}-FAILED`), () => made.daemon && writeFileSync(join(config.out, `${label}-FAILED-mawsd.log`), made.daemon.log().slice(-20_000))];
        for (const keep of kept) await Promise.resolve().then(keep).catch(() => undefined);
        throw error instanceof SetupFault ? new Error(`the run stopped at step ${n}, a fault of its setup, which proves nothing of the board: ${error.message}`) : error;
      }
      return true;
    };
    log('admission', { route: config.route, model: config.model, budget: config.budget, port: config.port, doperpowers: config.doperpowers, ref: config.ref });

    // the daemon's environment over live.ts's: the board on, the barrier in front of the installed sminos, the model
    // the sessions use (a session the door wakes inherits the door's), and the engine on PATH for that wake
    const daemonEnv = (scratch: BoardScratch, extra: Record<string, string> = {}) => ({
      ...config.modelEnv,
      PATH: [dirname(config.claude), process.env.PATH ?? '/usr/bin:/bin'].join(delimiter),
      MAWS_TASK_BOARD: '1',
      MAWS_SMINOS_CLI: BOARD_BARRIER,
      SMINOS_REAL: scratch.sminos,
      SMINOS_BARRIER: scratch.barrier,
      ...extra,
    });

    // ---- 0. the setup, checked before anything is read off it ---------------------------------------------------
    let sid = '';
    await step(0, 'setup', async () => {
      if (config.route === 'relay') {
        const down = relaySkipReason(RELAY_URL);
        if (down !== null) throw new SetupFault(`no model: the run's environment carries no credential, and ${down}`);
      }
      const scratch = (made.s = writeBoardScratch(config));
      own('the scratch', () => removeScratch(scratch));
      own('the scratch’s processes', async () => {
        const { ended, left } = await sweepScratch(scratch.marks);
        appendFileSync(join(config.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'sweep', ended, left })}\n`);
        if (left.length > 0) teardownFaults.push(`processes of the scratch still run: ${left.map((p) => `${p.pid} ${p.command}`).join(', ')}`);
      });
      const d = (made.daemon = new Daemon(config, scratch));
      own('the daemon', () => d.stop());
      const t = (made.terminals = new Terminals(config, scratch, PERMISSION_MODE));
      own('the terminals', () => t.closeAll());
      writeFileSync(scratch.barrier, ''); // open: the barrier holds an act only while a step removes this file
      ({ sid } = await t.open(pane)); // its presence under the scratch configuration, its bridge under the scratch sminos home
      await t.say(pane, ONE_CALL('command -v sminos task', 'its output'));
      const call = await until('the session’s `command -v`', TURN_MS, () => bashCallsFrom(rowsOf(scratch, sid), 0).find((c) => c.command.includes('command -v') && c.result !== null), () => t.pane(pane));
      await idle(scratch, sid);
      const guide = hookContextFrom(rowsOf(scratch, sid), 0).find((c) => /sminos/i.test(c.text));
      if (guide === undefined) throw new SetupFault('the session started with no --plugin-dir shows no start guide of sminos’s: the installed plugin did not load');
      // each command the session's shell finds is the installed plugin's own, under the scratch configuration
      const found = call.result!.split('\n').map((l) => l.trim()).filter(Boolean);
      const installed = (name: string) => found.some((path) => path.endsWith(`/bin/${name}`) && path.startsWith(`${scratch.config}/plugins/`));
      if (!installed('sminos') || !installed('task')) throw new SetupFault(`the session’s shell does not run the installed plugins’ commands: it found ${JSON.stringify(found)}, not ${scratch.sminos} and ${scratch.task}`);
      keepPane('0-setup');
      return { commit: scratch.commit, session: sid, guide: guide.hook, found, permissionMode: PERMISSION_MODE };
    }, { model: true });
    if (made.s === null || made.daemon === null || made.terminals === null) return;
    const scratch: BoardScratch = made.s;
    const d: Daemon = made.daemon;
    const t: Terminals = made.terminals;
    const rows = () => rowsOf(scratch, sid);
    // the session's process once its terminal has closed: its presence record under the scratch configuration, else a
    // process whose environment names that configuration and whose arguments name the session
    const wokenPid = (): number | null =>
      presences(scratch).find((p) => p.sid === sid)?.pid ?? scratchProcesses([`CLAUDE_CONFIG_DIR=${scratch.config}`]).find((p) => psLine(p.pid)?.includes(sid))?.pid ?? null;

    // ---- 1. D: the board's registration beside the sheet's (B.k) ------------------------------------------------
    await step(1, 'daemon', async () => {
      await d.start(daemonEnv(scratch));
      const status = await d.status();
      const tasks = await until('the board’s registration', 30_000, () => {
        const got = registrations(scratch, 'tasks/surfaces');
        return got.length === 1 ? got : null;
      });
      expect(tasks[0], 'the board’s address, reach local').toMatchObject({ url: board, reach: 'local' });
      expect(registrations(scratch, 'sheet/surfaces'), 'the sheet’s own registration beside it').toHaveLength(1);
      writeFileSync(join(config.out, '1-registrations.json'), JSON.stringify({ tasks: tasks[0], sheet: registrations(scratch, 'sheet/surfaces')[0] }, null, 2));
      return { sheetPage: status?.sheetPage, pid: d.pid, board: tasks[0] };
    });

    // ---- 2. three tasks assigned in one Bash call; the terminal's line names the board (A1; B.k) ----------------
    const ids = { console: '', rotate: '', invoice: '' };
    const listed = () => Object.fromEntries(openTasks(scratch).map((task) => [task.id, task])) as Record<string, StoreTask>;
    await step(2, 'assigned', async () => {
      const before = bashCallsFrom(rows(), 0).length;
      const assign = [`task assign-human --class blocking --title "${TITLES.console}" --body-file console.md`, `task assign-human --class needed --due ${dueIn(30)} --title "${TITLES.rotate}"`, `task assign-human --class blocking --title "${TITLES.invoice}"`].join(' && ');
      await t.say(pane, ONE_CALL(assign, 'the three ids it printed'));
      const call = await until('the three assignments', TURN_MS, () => bashCallsFrom(rows(), 0).slice(before).find((c) => c.command.includes('assign-human') && c.result !== null), () => t.pane(pane));
      const tasks = await until('three open tasks', 30_000, () => (openTasks(scratch).length === 3 ? openTasks(scratch) : null));
      for (const [k, title] of Object.entries(TITLES) as [keyof typeof ids, string][]) ids[k] = tasks.find((task) => task.title === title)!.id;
      for (const id of Object.values(ids)) expect(call.result, `${id} printed`).toContain(id);
      await idle(scratch, sid);
      const line = taskLine(3, 2, board);
      await until('the terminal’s line with the board', 60_000, () => t.pane(pane).includes(line), () => t.pane(pane));
      const status = sminosJson<{ board: { url: string } | null }>(scratch, ['task', 'status', '--session', sid, '--json']);
      expect(status.board, 'the command’s own reader took the registration').toEqual({ url: board });
      keepPane('2-assigned');
      return { ids, result: call.result, line, status };
    }, { model: true });

    // ---- 3. the board, unpaired then paired; its rows as the command prints them; a card's links (B.a, B.e) -------
    const person: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    own('the person’s browser', () => person.close());
    const page = (shown = await person.newPage());
    const said: string[] = [];
    page.on('console', (message) => void said.push(message.text()));
    await step(3, 'board', async () => {
      await page.goto(board);
      await expect(page.getByRole('heading', { name: PAIRING.heading })).toBeVisible({ timeout: 20_000 });
      await picture(page, '3a-pairing');
      const paired = await d.cli('sheet', 'pair');
      expect(paired.code, paired.err).toBe(0);
      await page.getByLabel(PAIRING.type).fill(paired.out.split('\n')[0]!);
      await page.getByRole('button', { name: PAIRING.pair, exact: true }).click();
      await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 30_000 });
      expect(new URL(page.url()).pathname, 'the board, at the same address').toBe('/tasks');
      await expect(page.locator('[data-task-group="blocking"] [data-task-row]')).toHaveCount(2, { timeout: 15_000 });
      await expect(page.locator('[data-task-group="needed"] [data-task-row]')).toHaveCount(1);
      const order = await page.locator('[data-task-row]').evaluateAll((all) => all.map((e) => e.getAttribute('data-task-row')));
      const blocking = [ids.console, ids.invoice].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
      expect(order, 'the blocking ones first, then the needed one').toEqual([...blocking, ids.rotate]);
      const tasks = listed();
      for (const id of Object.values(ids)) {
        const task = tasks[id]!;
        await expect(row(page, id)).toContainText(task.title);
        await expect(row(page, id).locator('[data-task-who]')).toHaveText([task.project_name, whoOf(task), BOARD_WORDS.states.running].filter(Boolean).join(' · '));
      }
      await expect(row(page, ids.rotate).locator('[data-task-due]')).toHaveText(/^due /);
      const text = boardSminos(scratch, ['task', 'list']).stdout;
      writeFileSync(join(config.out, '3-list.txt'), text);
      for (const title of Object.values(TITLES)) expect(text, `the command lists ${title}`).toContain(title);
      await row(page, ids.console).click();
      const body = card(page, ids.console).locator('[data-task-markdown]');
      await expect(body.getByRole('link', { name: 'the console' })).toHaveAttribute('href', 'https://console.harbour-office.example/login');
      await expect(body.locator('[data-link-host]')).toHaveText('(console.harbour-office.example)');
      await expect(body.locator('[data-link-refused]', { hasText: 'the office' })).not.toHaveAttribute('href');
      await picture(page, '3b-board');
      return { order, rows: await page.locator('[data-task-who]').allInnerTexts() };
    });

    // ---- 4. revised by the agent: drawn within two seconds; Updated until a press inside its card (B.b, P13) -----
    await step(4, 'updated', async () => {
      const stamp = storeStamp(scratch);
      await t.say(pane, ONE_CALL(`task revise ${ids.rotate} --title "${REVISED}"`, 'the word done'));
      await soon('the store replaced by the revise', TURN_MS, () => storeStamp(scratch) !== stamp);
      const replaced = Date.now(); // the command's return, as the store shows it, within this wait's 50 ms
      const left = () => Math.max(1, 2_000 - (Date.now() - replaced));
      await expect(row(page, ids.rotate)).toContainText(REVISED, { timeout: left() });
      await expect(row(page, ids.rotate)).toContainText(BOARD_WORDS.updated, { timeout: left() });
      const drawnMs = Date.now() - replaced;
      await picture(page, '4a-updated');
      await idle(scratch, sid);
      await page.goto(`${board}/${ids.rotate}`);
      await expect(card(page, ids.rotate)).toContainText(REVISED, { timeout: 20_000 });
      await expect(card(page, ids.rotate)).toContainText(BOARD_WORDS.updated);
      await page.waitForTimeout(10_000);
      expect(listed()[ids.rotate]!.updated, 'an address wrote nothing: still Updated').toBe(true);
      await card(page, ids.rotate).click({ position: { x: 8, y: 8 } }); // a press inside the card, on its edge
      await until('the press inside the card seen', 15_000, () => listed()[ids.rotate]!.updated === false);
      await picture(page, '4b-seen');
      return { drawnMs, list: boardSminos(scratch, ['task', 'list']).stdout };
    }, { model: true });

    // ---- 5. the strangers, while the daemon is known to answer (B.d) --------------------------------------------
    const curlEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: scratch.home };
    const curl = (args: string[], full = false) => new Promise<string>((done) => execFile('curl', ['-q', '-s', ...(full ? [] : ['-i']), '--max-time', '40', ...args], { env: curlEnv }, (_, out) => done(full ? out : (out.split('\r\n')[0] ?? ''))));
    const P = ['--resolve', `sheet.localhost:${config.port}:127.0.0.1`];
    const O = ['-H', `Origin: ${origin}`];
    let A: string[] = [];
    await step(5, 'strangers', async () => {
      const code = (await d.cli('sheet', 'pair')).out.split('\n')[0]!;
      const { credential } = JSON.parse(await curl([...P, '-X', 'POST', ...O, '-H', 'Content-Type: application/json', '-d', JSON.stringify({ code }), `${origin}/api/pair`], true)) as { credential: string };
      A = ['-H', `Authorization: Bearer ${credential}`];
      const lines: Record<string, string> = {};
      lines.answers = await curl([...P, ...A, `${origin}/api/tasks`]);
      expect(lines.answers, 'the daemon answers: what follows is refusal').toMatch(/^HTTP\/1\.1 200/);
      const bytes = storeBytes(scratch);
      lines.readNoCredential = await curl([...P, `${origin}/api/tasks`]);
      lines.hostAddress = await curl([...A, '-H', `Host: 127.0.0.1:${config.port}`, `http://127.0.0.1:${config.port}/api/tasks`]);
      lines.readForeignOrigin = await curl([...P, ...A, '-H', 'Origin: http://localhost:5173', `${origin}/api/tasks`]);
      lines.actNoOrigin = await curl([...P, ...A, '-X', 'POST', '--data-binary', '{}', `${origin}/api/tasks/act`]);
      expect(lines).toMatchObject({ readNoCredential: 'HTTP/1.1 401 Unauthorized', hostAddress: 'HTTP/1.1 421 Misdirected Request', readForeignOrigin: 'HTTP/1.1 403 Forbidden', actNoOrigin: 'HTTP/1.1 403 Forbidden' });
      const revision = taskOf(scratch, ids.console).revision;
      const two = `{"v":1,"key":"${randomUUID()}","act":"done","task":"${ids.console}","revision":${revision}.0,"text":"${TYPED.refused}","wake":null}`;
      const shownLine = `{"v":1,"key":"${randomUUID()}","act":"shown","task":"${ids.console}","session":"${sid}","keys":[]}`;
      const answers: Record<string, unknown> = {};
      for (const [what, body] of [['revisionWritten2.0', two], ['shown', shownLine]] as const) {
        answers[what] = JSON.parse(await curl([...P, ...A, ...O, '-X', 'POST', '-H', 'Content-Type: text/plain', '--data-binary', `${body}\n`, `${origin}/api/tasks/act`], true));
        expect(answers[what], `${what}: refused, no command run`).toMatchObject({ ok: false, why: 'refused' });
      }
      expect(taskOf(scratch, ids.console).state, 'the task still open').toBe('open');
      const stranger = await secondOrigin();
      own('the second origin', () => stranger.close());
      const at = await person.newPage();
      const { wire, sent } = await observe(at, origin);
      await at.goto(stranger.pageFor(stranger.sameName, origin, undefined, undefined, { tries: true }));
      await expect(at.locator('body[data-done="1"]')).toBeAttached({ timeout: 30_000 });
      const of = (method: string, path: string) => () => wire.filter((e) => e.method === method && e.path === path).map((e) => e.status);
      await expect.poll(of('GET', '/api/tasks'), { timeout: 15_000 }).toEqual([401]);
      await expect.poll(of('GET', '/api/tasks/closed')).toEqual([401]);
      await expect.poll(of('GET', `/api/tasks/t1`)).toEqual([401]);
      await expect.poll(of('OPTIONS', '/api/tasks')).toEqual([405]);
      await expect.poll(of('POST', '/api/tasks/act')).toEqual([403]);
      expect(sent().filter((e) => e.path === '/api/tasks' && e.method === 'GET'), 'both reads were tried').toHaveLength(2);
      await picture(at, '5-strangers');
      await at.close();
      await stranger.close();
      expect(storeBytes(scratch), 'the store as it was').toBe(bytes);
      return { lines, answers, wire };
    });

    // ---- 6. a comment sent twice under one key, both held at the barrier: applied once (B.i) --------------------
    await step(6, 'once', async () => {
      rmSync(scratch.barrier);
      const held = heldCount(scratch);
      const notices = () => rows().filter((r) => r.type !== 'assistant' && JSON.stringify(r).includes(`The human commented on ${ids.console}`)).length;
      const heard = notices();
      await row(page, ids.console).click();
      await field(page, ids.console).fill(TYPED.comment);
      const request = page.waitForRequest(isAct);
      const response = page.waitForResponse((r) => isAct(r.request()));
      await press(page, ids.console, BOARD_WORDS.comment).click();
      const sentBytes = (await request).postData()!;
      const again = join(scratch.root, 'again.txt');
      writeFileSync(again, sentBytes);
      const second = curl([...P, ...A, ...O, '-X', 'POST', '-H', 'Content-Type: text/plain', '--data-binary', `@${again}`, `${origin}/api/tasks/act`], true);
      await soon('both acts held at the barrier', 15_000, () => heldCount(scratch) === held + 2);
      await picture(page, '6a-held');
      writeFileSync(scratch.barrier, '');
      const first = (await (await response).json()) as { ok: boolean; verdicts?: { verdict: string; key: string }[] };
      const repeated = JSON.parse(await second) as typeof first;
      expect(first, 'the page’s act applied').toMatchObject({ ok: true, verdicts: [{ verdict: 'applied' }] });
      expect(repeated, 'the same bytes again: the same verdict').toEqual(first);
      const comments = (taskOf(scratch, ids.console).outcomes ?? []).filter((o) => o.kind === 'comment' && o.text === TYPED.comment);
      expect(comments, 'one comment').toHaveLength(1);
      // the asker runs, so it hears of the comment at once: one turn, waited out before the next step speaks
      await until('the running asker told of the comment', TURN_MS, () => notices() > heard, () => t.pane(pane));
      await idle(scratch, sid);
      await picture(page, '6b-applied');
      return { line: sentBytes, verdicts: first.verdicts, show: boardSminos(scratch, ['task', 'show', ids.console]).stdout };
    }, { model: true });

    // ---- 7. a stale Done, nothing raced: held while the agent's revise runs behind the run's signal (B.f) --------
    await step(7, 'stale', async () => {
      rmSync(scratch.barrier);
      for (const f of [scratch.signal, `${scratch.signal}.waiting`]) rmSync(f, { force: true });
      const held = heldCount(scratch);
      const revision = taskOf(scratch, ids.rotate).revision;
      await t.say(pane, ONE_CALL(`./after-signal ${scratch.signal} task revise ${ids.rotate} --body-file rotate.md`, 'the word done'));
      await until('the agent’s command waiting on the signal', TURN_MS, () => existsSync(`${scratch.signal}.waiting`), () => t.pane(pane));
      await row(page, ids.rotate).click();
      await field(page, ids.rotate).fill(TYPED.stale);
      const request = page.waitForRequest(isAct);
      const response = page.waitForResponse((r) => isAct(r.request()));
      await press(page, ids.rotate, BOARD_WORDS.done).click();
      const line = JSON.parse((await request).postData()!.trim()) as { act: string; revision: number };
      expect(line, 'the line names the revision the card shows').toMatchObject({ act: 'done', revision });
      await soon('the Done held at the barrier', 10_000, () => heldCount(scratch) === held + 1);
      writeFileSync(scratch.signal, '');
      await until('the next revision in the store', 20_000, () => taskOf(scratch, ids.rotate).revision === revision + 1);
      writeFileSync(scratch.barrier, '');
      const answer = (await (await response).json()) as { ok: boolean; verdicts?: { verdict: string }[] };
      expect(answer).toMatchObject({ ok: true, verdicts: [{ verdict: 'stale' }] });
      await expect(card(page, ids.rotate).locator('[data-task-stale]')).toHaveText(BOARD_WORDS.stale.done, { timeout: 15_000 });
      await expect(card(page, ids.rotate)).toContainText(ROTATED, { timeout: 15_000 });
      await expect(field(page, ids.rotate)).toHaveValue(TYPED.stale);
      expect(taskOf(scratch, ids.rotate).state, 'still open').toBe('open');
      await idle(scratch, sid);
      await picture(page, '7-stale');
      keepPane('7-stale');
      return { line, answer };
    }, { model: true });

    // ---- 8. the terminal closed: stopped within five seconds, the store not written; a wake declined (B.g, B.h) ---
    let who = '';
    await step(8, 'stopped', async () => {
      await row(page, ids.console).click();
      const bytes = storeBytes(scratch);
      t.close(pane);
      await soon('the session’s engine gone', 30_000, () => presences(scratch).every((p) => p.sid !== sid));
      const exited = Date.now(); // the process's exit, as its presence record shows it, within this wait's 50 ms
      const left = () => Math.max(1, 5_000 - (Date.now() - exited));
      const task = listed()[ids.console]!;
      who = whoOf(task);
      await expect(row(page, ids.console).locator('[data-task-who]')).toHaveText(new RegExp(` · ${BOARD_WORDS.states.stopped}$`), { timeout: left() });
      await expect(card(page, ids.console).getByRole('checkbox', { name: BOARD_WORDS.wake(who) })).toBeChecked({ timeout: left() });
      const stoppedMs = Date.now() - exited;
      await expect(card(page, ids.console).locator('[data-task-sentence]')).toHaveText(BOARD_WORDS.stoppedWoken(who));
      expect(storeBytes(scratch), 'the store as it was before the terminal closed').toBe(bytes);
      await picture(page, '8a-stopped');
      await row(page, ids.invoice).click();
      const box = card(page, ids.invoice).getByRole('checkbox', { name: BOARD_WORDS.wake(who) });
      await expect(box).toBeChecked();
      await box.click();
      await expect(box).not.toBeChecked();
      await field(page, ids.invoice).fill(TYPED.decline);
      const request = page.waitForRequest(isAct);
      const response = page.waitForResponse((r) => isAct(r.request()));
      await press(page, ids.invoice, BOARD_WORDS.decline).click();
      expect(JSON.parse((await request).postData()!.trim()), 'the line carries the box as it stood').toMatchObject({ act: 'decline', task: ids.invoice, wake: false });
      const answer = (await (await response).json()) as { verdicts?: { verdict: string; told?: string }[] };
      expect(answer.verdicts?.[0], 'applied, told at its next start').toMatchObject({ verdict: 'applied', told: 'next-start' });
      const waiting = sminosJson<{ waiting: { task: string; wake: boolean | null; send: unknown }[] }>(scratch, ['task', 'waiting', '--json']).waiting.filter((w) => w.task === ids.invoice);
      expect(waiting, 'stored as declined, with no wake').toMatchObject([{ wake: false, send: null }]);
      await picture(page, '8b-declined');
      await page.waitForTimeout(15_000);
      expect(wokenPid(), 'no process holds the session').toBeNull();
      return { stoppedMs, who, answer, waiting };
    });

    // ---- 9. D restarted inside a session's variable; Done wakes the asker in the background, inside the scratch (B.c, B.j)
    await step(9, 'woken', async () => {
      await row(page, ids.console).click();
      await expect(card(page, ids.console)).toBeVisible();
      const reads = await holdReads(page);
      await d.stop();
      await d.start(daemonEnv(scratch, { CLAUDE_CODE_SESSION_ID: STAND_IN }));
      await expect(card(page, ids.console).locator('[data-task-not-current]'), 'no act until the card is read on the new connection').toBeVisible({ timeout: 60_000 });
      for (const name of [BOARD_WORDS.decline, BOARD_WORDS.comment, BOARD_WORDS.done]) await expect(press(page, ids.console, name)).toBeDisabled();
      await reads.release();
      const box = card(page, ids.console).getByRole('checkbox', { name: BOARD_WORDS.wake(who) });
      await expect(box).toBeChecked({ timeout: 30_000 });
      const baseline = chatSince(scratch, started);
      expect(baseline.filter((e) => isNoticeTo(e, sid)), 'the baseline: step 6’s comment’s notice, and none for step 8’s decline').toHaveLength(1);
      const rowsBefore = rows().length;
      // the teardown of the session the door wakes, registered before Done: ended only once shown to be the run's
      let ended = false;
      const endWoken = async () => {
        if (ended) return;
        ended = true;
        const pid = wokenPid();
        const line = pid === null ? null : psLine(pid);
        if (pid === null || line === null) return; // it never started, or has exited
        const problems = provenRun(line, scratch, config.modelEnv);
        if (problems.length > 0) return void teardownFaults.push(`the woken session ${pid} was left running: it cannot be shown to be the run’s (${problems.join('; ')})`);
        const signal = (name: NodeJS.Signals) => {
          try {
            process.kill(pid, name);
          } catch {
            // exited meanwhile
          }
        };
        signal('SIGTERM');
        try {
          await until('the woken session exited', 20_000, () => psLine(pid) === null);
        } catch {
          signal('SIGKILL');
          await until('the woken session killed', 10_000, () => psLine(pid) === null);
        }
      };
      own('the woken session', endWoken);
      await field(page, ids.console).fill(TYPED.done);
      const request = page.waitForRequest(isAct);
      const response = page.waitForResponse((r) => isAct(r.request()));
      await press(page, ids.console, BOARD_WORDS.done).click();
      const line = JSON.parse((await request).postData()!.trim()) as Record<string, unknown>;
      expect(line, 'the box untouched: a wake').toMatchObject({ act: 'done', task: ids.console, text: TYPED.done, wake: true });
      const answer = (await (await response).json()) as { verdicts?: { verdict: string; told?: string }[] };
      expect(answer.verdicts?.[0], 'applied by the door, inside a session’s variable (B.j)').toMatchObject({ verdict: 'applied', told: 'wake' });
      await expect(card(page, ids.console).locator('[data-task-closing="done"] [data-task-sent]')).toHaveText(BOARD_WORDS.woken(who), { timeout: 15_000 });
      await picture(page, '9a-done');
      // the setup's check on the woken process, before anything of A4 counts
      const pid = await until('the woken session’s process', 120_000, wokenPid).catch(() => null);
      if (pid === null) throw new SetupFault('the Done’s wake started no process of the session inside the scratch within two minutes');
      const woken = { pid };
      const problems = provenRun(psLine(woken.pid), scratch, config.modelEnv);
      if (psLine(woken.pid)?.includes(`CLAUDE_CODE_SESSION_ID=${STAND_IN}`)) problems.push('it carries the daemon’s stand-in session id');
      if (problems.length > 0) throw new SetupFault(`the woken session did not run inside the scratch: ${problems.join('; ')}`);
      await until('the woken session’s transcript under the scratch configuration', 60_000, () => rows().length > rowsBefore);
      // A4's effects, each seen
      const listedRow = sminosJson<{ session: string; engine: unknown }[] | { session: string; engine: unknown }>(scratch, ['list', '--json']);
      const members = (Array.isArray(listedRow) ? listedRow : [listedRow]).filter((m) => m.session === sid);
      expect(members.map((m) => m.engine !== null), 'sminos lists the session running').toEqual([true]);
      const notice = `[tasks v1] The human marked ${ids.console} done, a task you assigned. Read it: sminos task show ${ids.console}`;
      const first = await until('the woken session’s first message', TURN_MS, () => firstMessageFrom(rows(), rowsBefore));
      expect(first.text, 'its first message is the notice').toContain(notice);
      const context = hookContextFrom(rows(), rowsBefore).map((c) => c.text).join('\n');
      expect(context, 'its start context names the act').toContain(`marked ${ids.console} done`);
      expect(context, 'and step 8’s decline').toContain(`declined ${ids.invoice}`);
      for (const title of [...Object.values(TITLES), REVISED]) expect(context, 'with no title').not.toContain(title);
      const showCall = await until('the woken session’s `task show`', TURN_MS, () => bashCallsFrom(rows(), rowsBefore).find((c) => new RegExp(`task show ${ids.console}\\b`).test(c.command) && c.result !== null));
      expect(showCall.result, 'the note, read in the session').toContain(TYPED.done);
      await idle(scratch, sid);
      const outcome = await until('the Done shown to the session', 60_000, () => (taskOf(scratch, ids.console).outcomes ?? []).find((o) => o.kind === 'done' && o.shown !== null));
      expect(outcome.send, 'sent as a notice, not for the live alone').toMatchObject({ state: 'sent', how: 'notice', liveOnly: false });
      expect(outcome.shown?.session).toBe(sid);
      const after = chatSince(scratch, started);
      const fresh = newEvents(baseline, after);
      expect(fresh.map((e) => isNoticeTo(e, sid)), 'exactly one new event: the Done’s notice to the asker').toEqual([true]);
      expect(after.filter((e) => textsOf(e).some((text) => text.includes(TYPED.done))), 'the note in no event of the log').toEqual([]);
      const byHand = boardSminos(scratch, ['task', 'done', ids.rotate, '--note', 'by hand'], { CLAUDE_CODE_SESSION_ID: STAND_IN });
      expect(byHand.status, 'the command inside a session refuses (exit 3)').toBe(3);
      writeFileSync(join(config.out, '9-transcript-tail.txt'), rows().slice(rowsBefore).map((r) => JSON.stringify({ type: r.type, content: r.message?.content ?? r.attachment?.content }).slice(0, 2_000)).join('\n'));
      await endWoken();
      return { line, answer, woken: { pid: woken.pid, proven: 'CLAUDE_CONFIG_DIR, SMINOS_HOME and the model’s variables are the run’s' }, notice: first.text.slice(0, 600), fresh: fresh as LogEvent[], byHand: byHand.status };
    }, { model: true });

    // ---- 10. last, since it ends the daemon: stopped, started, killed (B.k) ------------------------------------
    await step(10, 'stop-and-kill', async () => {
      const status = () => sminosJson<{ board: { url: string } | null }>(scratch, ['task', 'status', '--session', sid, '--json']).board;
      await d.stop();
      await until('both registrations removed', 10_000, () => registrations(scratch, 'tasks/surfaces').length === 0 && registrations(scratch, 'sheet/surfaces').length === 0);
      expect(status(), 'no board after a stop').toBeNull();
      await d.start(daemonEnv(scratch));
      await until('both registrations back', 30_000, () => registrations(scratch, 'tasks/surfaces').length === 1 && registrations(scratch, 'sheet/surfaces').length === 1);
      expect(status(), 'the address again').toEqual({ url: board });
      await d.kill();
      expect(registrations(scratch, 'tasks/surfaces'), 'the file stands after a death').toHaveLength(1);
      expect(status(), 'not alive at once: its pid is gone').toBeNull();
      writeFileSync(join(config.out, '10-after-kill.json'), JSON.stringify({ registration: registrations(scratch, 'tasks/surfaces')[0], board: status() }, null, 2));
      return { registration: registrations(scratch, 'tasks/surfaces')[0] };
    });

    // ---- 11. the board's pictures at 1280 px and 480 px, for the composite's writer -------------------------------
    await step(11, 'pictures', async () => {
      await d.start(daemonEnv(scratch));
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto(`${board}/${ids.rotate}`);
      await expect(card(page, ids.rotate)).toBeVisible({ timeout: 30_000 });
      await picture(page, '11a-1280-list-and-card');
      await page.getByRole('tab', { name: BOARD_WORDS.closed }).click();
      await expect(page.getByText(BOARD_WORDS.keptList)).toBeVisible({ timeout: 15_000 });
      await picture(page, '11b-1280-closed');
      await page.setViewportSize({ width: 480, height: 900 });
      await page.goto(board);
      await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 30_000 });
      await picture(page, '11c-480-list');
      await row(page, ids.rotate).click();
      await expect(card(page, ids.rotate)).toBeVisible({ timeout: 15_000 });
      await picture(page, '11d-480-task');
      await d.stop();
      return {};
    });
    expect(said.filter((text) => /error/i.test(text) && !/ERR_CONNECTION_REFUSED|WebSocket connection to .* failed|Failed to load resource/.test(text)), 'no console errors on the person’s tab beyond the daemon’s absences').toEqual([]);
  } catch (error) {
    failure = error;
  } finally {
    const failed: string[] = [];
    if (cfg && made.s) {
      try {
        const scratch = made.s;
        const sessions = Object.fromEntries(sessionsOf(scratch).map((id) => [id, modelCalls(rowsOf(scratch, id))]));
        const final = { ...spendOf(scratch), sessions };
        appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'spend', ...final })}\n`);
        console.log(`[board-live] spend: ${JSON.stringify(final)}`);
      } catch (error) {
        console.error('[board-live] spend', error);
      }
    }
    for (const { what, run } of releases.reverse()) {
      try {
        await run();
      } catch (error) {
        failed.push(`${what}: ${String(error)}`);
      }
    }
    failed.push(...teardownFaults);
    if (cfg) appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'teardown', ok: failed.length === 0, failed })}\n`);
    if (failure === null && failed.length > 0) failure = new Error(`the teardown failed: ${failed.join('; ')}`);
  }
  if (failure !== null) throw failure;
});
