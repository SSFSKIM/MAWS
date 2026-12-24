// E10's detachable supervisor end to end (E10 execution document, M4 Task 4.1 and Task 4.4; Acceptance G1 to G4), on the
// daemon shape (P5 O2 M7, docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md): the built product, main reaching the engine
// host through a private `mawsd` on the scratch profile, over C3's replay transport or the stub engine, no engine. Each
// case owns a scratch profile across its relaunches (`launchMaws({userData, keepConfigHome: true})`), and every
// supervisor and `mawsd` it starts is killed and its files removed in the case's cleanup, whatever happened:
//   (a) start: `mawsd` and the engine host each in a group of their own, their files and modes; after an unbusy quit
//       `mawsd` parks the engine host and exits once idle; a kill -9 of the app leaves both serving; a kill -9 of
//       `mawsd` leaves a stale lock the next start replaces, the engine host adopted;
//   (b) G2: a paced session kept across a quit streams on unobserved (a tool result denied because auto mode is
//       unavailable and the permission request land while the app is closed, and a second client of machine.sock reads
//       their items), the relaunch connects to the same pid through the same `mawsd`, the denial's Needs-you item
//       (derived only from the undelivered tail) and the request's show once each, `engine.budget` answers from the
//       kept supervisor, rows keep arriving, and the finished transcript equals a control run's without the quit;
//   (c) G3: kill -9 of the engine host mid-turn with a replay session nothing can adopt: the crash toast says it was
//       interrupted, Diagnostics shows the new pid and its crash line, the session is not live;
//   (d) G3: Settings' Stop all: the old supervisor exits, a fresh one starts under the same `mawsd` and launches;
//   (e) G3: the idle release (`idle`), then the engine host parked and `mawsd` gone once idle, after a keep-quit and
//       after a kill -9 of the app; and an app relaunched after an idle release reads the session as released while
//       idle (its status, its last event, the sidebar's mark);
//   (f) an update (another build id), the seams passed to a fresh `mawsd`: the banner, Restart now, a new pid; P5 O16
//       M3c: that is an older engine host's (one without `host.holder`); a capable one hands its live session over at
//       once to a successor that adopts it, with no banner, and a handover deferred by a tool call in flight ends with
//       no crash toast;
//   (g) an incompatible update (another wire major, P5 O1 M6): the banner, launches refused, Restart now, a new pid; P5
//       O16 M3c: an older engine host's again; a capable one hands over on the refused link's exit (D11);
//   (h) G4, inverted: the terminals belong to `mawsd`'s pty host and outlive the app;
//   (i) P3-A M5: a document a session (the test writer standing in for an agent, through `mawsd`'s relay) edits while
//       no window and no main exist; the next launch lists it at its new revision and opens it through main's relay
//       over the socket's document channel, an edit syncing back; a kill -9 of the supervisor during a relayed edit
//       loses nothing acknowledged once main has started a new one;
//   (j) P3-L M7: the library after a detached edit: a kept session's stand-in edits one artifact, creates another and
//       deletes a third while the app has quit; the next launch's library (main's derived index, reconciled by one
//       host read at the connection) lists them at the host's revisions, the session their last editor and their new
//       words searchable, and drops the deleted one;
//   (l) a kill -9 of `mawsd` mid-turn, which the app's transport replaces, the engine host and the turn going on;
//   (m) with the app open and a short idle time, a session with no tab is released and one in a tab, one marked Keep
//       running and one holding a durable cron (fresh and resumed; P5 Decision Logs 46 and 47) are not; O16 M5: with a
//       fake observer on the engine host's gate.sock, the release's `arm` arrives, the scene answers `armed` and the
//       session is released; a `turn` after the arm is answered `proceed` and the session stays live another period;
//       an observer gone silent holds its session past two periods.
//   (n) perf-under-load M14: with the app open, the session on screen stays live; idle in a background tab it is
//       released and marked, the first keystroke in its composer starts it and Send's reply arrives in its tab.
//   (n″) MAWS #974 (DL-19): a peer's `say` and a `sminos send` held for a released session each start it once, MAWS
//       sending nothing (sminos delivers what it held, once its inbox answers); the idle release stops nothing before
//       sminos's mark answers, and a refused mark keeps the engine running.
// The evidence (`relaunch.txt`, `crash.txt`, `idle.txt`, the screenshots in both themes) is written from what the cases
// observe, under MAWS_E10_SHOTS=1 only (E11 W-E: a gate run leaves the committed evidence alone; the both-themes token
// scans run either way). Run by `pnpm e2e:supervisor-daemon` (MAWS_SUPERVISOR_E2E=1), part of `pnpm verify`.
// P5 O15 M1 (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md): the embedded shape's runs are gone with that
// shape; the cases it alone had (the embedded halves of (a) and (h)) went with them, and every case here runs on the
// daemon shape, (c) and (e)'s relaunch reading among them (ported: shared behaviour).
// P5 O16 M2b (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M2; D28, D31): cases (a), (b), (e) and (m) run their
// sessions on the stub engine (e2e/support/stub-engine.ts), a real process playing the same fixtures under a real session
// host, rather than the in-process replay, which spawns nothing; (a) adds a live session whose engine, session host and
// roster entry it checks and sees end with the session. Every other case keeps the replay.
// P5 O16 M3c (the same document, M3; D9, D11, D57): the handover's scenes, on the stub engine under real session hosts:
//   (c′) a kill -9 of the engine host mid-turn: the successor adopts the session, live with the same pid, the rest of
//        the turn arrives once, and the crash toast says the session was re-adopted;
//   (o)  `mawsd restart --engine-host` mid-turn, with the stub's background child running and a permission pending: the
//        turn completes, the card shows once, no `user` frame reaches the engine twice (the stub's own count), the
//        child's pid is unchanged, and the adopted session's subagent listing still updates (#419: listings update only
//        for sessions some client holds open, which the successor hears again);
//   (f) and (g) branch on `host.holder` (above): the older host's form is kept with an engine host that stands in for
//        one before O16 (MAWS_E2E_HOST_WITHOUT_HOLDER, detached.ts).
// The question sheet's C5, M4 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md): the ring on the stub
// engine, whose recording withholds the ring's `started` (the comment at the cases says how):
//   (q)  a Stop that finds the ring unstarted withdraws it, draws no row of it (M5), puts nothing of it in the queue and holds nothing of it
//        but the hold; no ring follows while the table is unchanged, nor after a handover while the hold stands;
//   (q′) after a handover with the ring unstarted, the adopter writes no second ring beside it, and a Stop withdraws it.
import { addressed } from './support/address';
import { unfoldInfoGroup } from './support/session-info';
import { openSurface, settingsDialog, sideColumn, surface } from './support/shell';
import { createConnection } from 'node:net'; // P3-A M5
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { CONNECTORS_CLIENT_CAPABILITY, MACHINE_SPINE_CAPABILITY, SOCKET_PROTOCOL } from '@shared/host/socket-protocol'; // P3-A M5
import type { AttentionItem } from '@shared/graph/attention';
import { daemonPaths } from '@shared/daemon/files';
import type { HostStatus } from '@shared/ipc/schema/host';
import { reachMachine } from '../src/mawsd/machine-client';
import { DISCOVERY_WAKE_BOUND_MS } from '../src/mawsd/discovery-wake';
import { WIRE_MINOR } from '@shared/ipc/wire'; // P3-A M5; P5 O1 M6: the hello's minor
import { invoke, launchReady, replaySpec, toolCallJournal, turnsJournal, value } from './support/c7-replay';
import { menu, otherThemeColours } from './support/code-product';
import { ownTitles } from './support/library'; // P3-L M7
import { documents, seamReady } from './support/documents'; // P3-A M5
import { REPO_ROOT, type MawsLaunch } from './support/launch';
import { isAlive, ps } from './support/processes';
import { sidebarRow } from './support/sidebar';
import { newChatTab } from './support/prestart'; // perf-under-load M14
import { standInSminos } from './support/held-sminos'; // MAWS #974
import { FakeObserver } from '../src/engine-host/holder/fake-observer'; // O16 M5
// the case's scratch profile, its supervisors and the kept session's fixtures (moved there for e2e/cross-build.spec.ts)
import { adoptedOf, attentionOf, eventsOf, firstPrompt, isRequestRow, isTailItemRow, keptQuitLine, pendingPermissions, PERMISSION, PROMPT, startTurn, statusOf, suffix, TAIL_ITEM, TAIL_TOOL_USE, tailFixture, untilRequested, withScratch, type JournalRow, type Run, type Scratch } from './support/supervisor-scratch';
import { CLOCK } from './support/clock'; // L129
import { FULL_MAWS_TOOL_SET } from '@shared/maws/tool-set'; // the question sheet's C5, M4
import { SHEET_RING } from '@shared/maws/sheet-ring'; // the question sheet's C5, M4
// P5 O17 M8 start
import { connectorControl, writeCuaEngine, type ConnectorControl } from '../test/support/cua-engine';
import { answered, BEFORE_M7, ENGINE_HOST_BROWSER_WORK, startPages as startHeadlessPages } from './support/headless-browser';
// P5 O17 M8 end

test.skip(process.env.MAWS_SUPERVISOR_E2E !== '1', 'the supervisor e2e runs under pnpm e2e:supervisor-daemon (MAWS_SUPERVISOR_E2E=1)');

const EVIDENCE = process.env.MAWS_E10_SHOTS === '1' ? join(REPO_ROOT, 'docs/doperpowers/evidence/p1-e10') : null;
const ROW_MS = '250'; // (b): about 11 s from the prompt to the request, 10 s from the answer to the result

// ---- the session ------------------------------------------------------------------------------------------------------

// The launch's events in fixture order: each event's `seq` replaced by the rank of its journal row among the rows that
// produced events, with its index in that row and its kind. The journal also numbers the read traffic the app's own
// reads cause (get_settings, get_context_usage and the replay's `replay_unrecorded_read` rows, which produce no event)
// at moments that depend on the app's windows, so two runs' raw `seq` differ where their reads fell; the ranked list is
// equal exactly when both runs hold the same events in the same order, none twice, none missing.
function fixtureOrder(events: readonly SessionEvent[]): string[] {
  const ranks = new Map<string, number>();
  return events.map((e) => {
    const [seq, i] = suffix(e.id).split(':');
    if (!ranks.has(seq!)) ranks.set(seq!, ranks.size + 1);
    return `${ranks.get(seq!)}:${i} ${e.kind}`;
  });
}
// The session's sidebar row (its project expanded; a click landing while the tree re-renders at a connect can be lost,
// so the expansion is retried), clicked to show the session in the main region.
async function rowOf(page: Page, id: AppSessionId): Promise<Locator> {
  let row: Locator | null = null;
  await expect(async () => {
    row = await sidebarRow(page, { appSessionId: id });
    await expect(row).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  return row!;
}
async function showSession(page: Page, id: AppSessionId): Promise<Locator> {
  const row = await rowOf(page, id);
  await row.click();
  return row;
}
// perf-under-load M14: attention is the native window's focus, which main reads from the window (the M14 panel's
// scalpel-3#2), not the page's focus Playwright emulates; this group runs quiet, its windows shown and never key, so a
// case that needs a session attended brings the window to the front, as a person's click on it does, and checks it.
async function attend(maws: MawsLaunch): Promise<void> {
  const front = await maws.app.evaluate(async ({ app, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((candidate) => !candidate.isDestroyed());
    if (win === undefined) return false;
    win.show();
    app.focus({ steal: true });
    win.focus();
    for (let i = 0; i < 20 && !win.isFocused(); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    return win.isFocused();
  });
  expect(front, 'the window has the focus (macOS gave the app the front)').toBe(true);
}
const glyphOf = (row: Locator) => row.locator('[role="img"]').first();
const submitOf = (page: Page) => page.locator('[data-region="main"] [data-submit-state]');

// ---- evidence ---------------------------------------------------------------------------------------------------------

function evidence(name: string, lines: string[]): void {
  if (EVIDENCE === null) return;
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, name), `${lines.join('\n')}\n`);
}

// `target` in both themes (light last, the default), each checked for the other theme's colours first.
async function shots(maws: MawsLaunch, name: string, target: () => Locator | null): Promise<void> {
  const { page } = maws;
  if (EVIDENCE !== null) mkdirSync(EVIDENCE, { recursive: true });
  for (const theme of ['dark', 'light'] as const) {
    await menu(maws, `theme.${theme}`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    expect(await otherThemeColours(page, { paintedOnly: true }), `${theme}: ${name}`).toEqual([]); // xterm's hidden IME view keeps fixed colours
    if (EVIDENCE === null) continue;
    const path = join(EVIDENCE, `${name}-${theme}.png`);
    const element = target();
    if (element) await element.screenshot({ path });
    else await page.screenshot({ path });
  }
}

async function openDiagnostics(maws: MawsLaunch): Promise<Locator> {
  const strip = maws.page.getByRole('region', { name: 'Diagnostics' });
  await expect
    .poll(async () => {
      if (await strip.isVisible()) return true;
      await maws.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('diagnostics.open')?.click());
      return strip.isVisible();
    }, { timeout: 10_000, message: 'Help › Diagnostics opens the Diagnostics tab' })
    .toBe(true);
  return strip;
}

const banner = (page: Page, text: string) => page.locator('[data-banner-host]').getByRole('status').filter({ hasText: text });

// ---- the cases ---------------------------------------------------------------------------------------------------------

test.beforeEach(() => test.setTimeout(180_000));

// (a) the private `mawsd` in its own group with its files and modes, the engine host in another with
// the supervisor's; after an unbusy quit `mawsd` parks the engine host once idle and exits once idle; a killed app leaves
// both serving; a kill -9 of `mawsd` leaves a stale lock the next start replaces, the engine host's pid unchanged.
// P5 O3-D M5b fix round 5: Quit sends no stop-all on the daemon shape (Q1, the cutover's D12), so what parks the engine
// host is `mawsd`'s idle clock (no app and no interest for the idle time, D6), the idle time this scene's spine pushes
test('(a) mawsd and the engine host start in groups of their own with their files; after an unbusy quit mawsd parks the engine host and exits once idle; both outlive a killed app; a stale mawsd lock is replaced', async () => {
  const IDLE_MS = 4_000; // `mawsd`'s idle exit, each idle-reading launch's host.configure (its spine's, MAWS_E2E_SUPERVISOR_IDLE_MS)
  await withScratch('start', async (s) => {
    s.useStub(); // O16 M2b
    const first = await s.launch({ MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS) });
    const status = await s.ready(first.page);
    expect(status).toMatchObject({ transport: 'daemon', state: 'ready', matches: 'same', supervisor: { mode: 'detached' }, daemon: { kind: 'private' }, daemonUnavailable: null });
    const daemon = s.daemonLock()!;
    expect(daemon.pid).toBe(status.daemon!.pid);
    expect(isAlive(daemon.pid)).toBe(true);
    expect(Number(ps(daemon.pid, 'pgid')), 'mawsd leads its own process group').toBe(daemon.pid);
    expect(ps(daemon.pid, 'command')).toMatch(/^mawsd .*mawsd\.js run --private --dir /);
    expect(statSync(s.daemonDir).mode & 0o777).toBe(0o700);
    for (const name of ['mawsd.lock', 'mawsd.token']) expect(statSync(s.daemonFile(name)).mode & 0o777, name).toBe(0o600);
    for (const [name, path] of Object.entries(s.daemonSockets())) expect(statSync(path).mode & 0o777, `${name}.sock`).toBe(0o600);
    expect(existsSync(s.daemonFile('mawsd.log'))).toBe(true);
    // the engine host it started: its own group, the supervisor's files
    const engine = s.lock()!;
    expect(engine.pid).toBe(status.supervisor!.pid);
    expect(engine.pid).not.toBe(daemon.pid);
    expect(Number(ps(engine.pid, 'pgid')), 'the engine host leads a process group of its own').toBe(engine.pid);
    expect(ps(engine.pid, 'command')).toMatch(/^maws-supervisor .* --detached /);
    expect(statSync(s.dir).mode & 0o777).toBe(0o700);
    for (const name of ['host.lock', 'host.token', 'host.sock']) expect(statSync(s.file(name)).mode & 0o777, name).toBe(0o600);
    // O16 M2b: a live session runs under a session host; stopped, it ends with its host, and the quit below stays unbusy
    const hosted = await hostedSession(s, first.page);
    expect(value(await invoke(first.page, 'session.stop', { appSessionId: hosted.id, reason: 'stop' }))).toMatchObject({ exited: true });
    await expect.poll(() => [isAlive(hosted.engine), isAlive(hosted.host)], { timeout: 10_000, message: 'the engine and its session host end with the session' }).toEqual([false, false]);
    expect(existsSync(hosted.roster), 'the session host removed its roster entry').toBe(false);

    // an unbusy quit leaves the engine host to `mawsd`'s idle clock, which parks it; `mawsd` exits once idle
    await s.quit(first);
    await expect.poll(() => isAlive(engine.pid), { timeout: IDLE_MS + 6_000, message: 'the engine host is parked' }).toBe(false);
    expect(s.daemonLog()).toContain('no app and no interest for the idle time: asking the engine host to exit when idle');
    expect(existsSync(s.file('host.lock')), 'the engine host’s lock is unlinked').toBe(false);
    await expect.poll(() => isAlive(daemon.pid), { timeout: IDLE_MS + 15_000, message: 'mawsd exits once idle' }).toBe(false);
    expect(existsSync(s.daemonFile('mawsd.lock')), 'mawsd’s lock is unlinked').toBe(false);
    expect(s.daemonLog()).toContain('no client, both hosts parked and no hold for the idle time');

    // absent, both are started; a kill -9 of the app leaves both serving
    const second = await s.launch();
    const again = await s.ready(second.page);
    const [d2, e2] = [again.daemon!.pid, again.supervisor!.pid];
    expect(d2).not.toBe(daemon.pid);
    expect(e2).not.toBe(engine.pid);
    await s.killApp(second);
    await new Promise((r) => setTimeout(r, 1_500));
    expect(isAlive(d2), 'mawsd outlives a killed app').toBe(true);
    expect(isAlive(e2), 'the engine host outlives a killed app').toBe(true);
    expect(s.daemonLock()?.pid).toBe(d2);

    // a kill -9 of `mawsd` leaves a stale lock, which the next start replaces; the engine host serves on
    process.kill(d2, 'SIGKILL');
    await expect.poll(() => isAlive(d2)).toBe(false);
    expect(s.daemonLock()?.pid, 'the stale lock is still there').toBe(d2);
    expect(isAlive(e2), 'the engine host outlives mawsd').toBe(true);
    const third = await s.launch({ MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS) }); // the new `mawsd`'s spine pushes the idle time
    const replaced = await s.ready(third.page, (st) => st.daemon!.pid !== d2);
    expect(s.daemonLock()?.pid, 'the stale lock was replaced').toBe(replaced.daemon!.pid);
    expect(replaced.supervisor!.pid, 'the new mawsd adopted the running engine host').toBe(e2);
    expect(third.maws.consoleErrors()).toEqual([]);
    await s.quit(third);
    await expect.poll(() => isAlive(e2), { timeout: IDLE_MS + 6_000, message: 'after the unbusy quit the new mawsd parks the adopted engine host once idle' }).toBe(false);
  });
});

// O16 M2b (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M2): a live session on the stub engine, ready: its engine
// runs under a session host, the engine's parent in a process group of its own, with its roster entry in the supervisor's
// `hosts/` (0700, the entry 0600); the spawn row names the stub as `bin` and the host as `holder`.
async function hostedSession(s: Scratch, page: Page): Promise<{ id: AppSessionId; engine: number; host: number; roster: string }> {
  const id = `a-hosted-${Date.now()}` as AppSessionId;
  await s.launchSession(page, id, PERMISSION, { cwd: s.repo });
  const status = await statusOf(page, id);
  const engine = status.pid!;
  const host = status.holder!.pid;
  expect(status.holder).toMatchObject({ adopted: false });
  expect(host).not.toBe(engine);
  expect(Number(ps(engine, 'ppid')), 'the session host is the engine’s parent').toBe(host);
  expect(Number(ps(host, 'pgid')), 'the session host leads its own process group').toBe(host);
  expect(ps(host, 'command')).toMatch(/maws-session-host /);
  const hosts = join(s.dir, 'hosts');
  expect(statSync(hosts).mode & 0o777).toBe(0o700);
  const roster = join(hosts, `${status.launchId}.json`);
  expect(statSync(roster).mode & 0o777).toBe(0o600);
  const spawn = s.journal(id).find((r) => r.direction === 'meta' && r.frame.event === 'spawn')!.frame;
  expect(spawn).toMatchObject({ bin: s.stub!.bin, holder: { pid: host, holderId: status.holder!.holderId } });
  return { id, engine, host, roster };
}

test('(b) G2: a kept session streams on while the app is closed; the relaunch reconnects, its undelivered tail reaches main, and it ends as a control run does', async () => {
  const pace = { MAWS_E2E_REPLAY_ROW_MS: ROW_MS };
  const dd = (scope: Locator, term: string) => scope.getByRole('term').filter({ hasText: new RegExp(`^${term}$`) }).locator('xpath=following-sibling::dd[1]');
  const transcriptRows = async (page: Page) => page.locator('[data-region="main"] [data-row-id]').evaluateAll((rows) => rows.map((r) => (r.getAttribute('data-row-id') ?? '').split(':')[0]!)); // the row's kind (its id's head; the rest names this run's turn)
  const settledRows = async (page: Page) => {
    let last = '';
    await expect.poll(async () => {
      const now = JSON.stringify(await transcriptRows(page));
      const same = now === last;
      last = now;
      return same;
    }, { intervals: [500], timeout: 15_000, message: 'the transcript settles' }).toBe(true);
    return JSON.parse(last) as string[];
  };
  const finished = async (page: Page, id: AppSessionId) =>
    expect.poll(async () => {
      const status = await statusOf(page, id);
      return status.turn === null && (await eventsOf(page, id)).some((e) => e.kind === 'turn.ended');
    }, { timeout: 60_000, message: 'the fixture has played its turn' }).toBe(true);

  // the control: the same fixture at the same pace, the app open throughout
  const control = { order: [] as string[], suffixes: [] as string[], rows: [] as string[], journal: 0 };
  await withScratch('control', async (s) => {
    s.useStub({ rowMs: Number(ROW_MS) }); // O16 M2b: the session on the stub engine under a session host
    const run = await s.launch(pace);
    await s.ready(run.page);
    const id = await s.record(run.page);
    await startTurn(run.page, s, id, tailFixture(s.root));
    // shown once the launch is live, as the relaunched window first shows it: a window attached to a live launch
    // hydrates the launch's events, and only one attached before it also holds the record's disk history
    await showSession(run.page, id);
    const requested = await untilRequested(run.page, id);
    value(await invoke(run.page, 'session.answer', { appSessionId: id, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }));
    await finished(run.page, id);
    // UX wave U3a (decision 16): the tail's item is the auto-mode denial's, which seeing its session does not retire (the
    // owner's ruling of 2026-10-30 retires a seen error; the unit suite holds it for a turn's error), so the control no
    // longer checks that ruling here
    const events = await eventsOf(run.page, id);
    control.order = fixtureOrder(events);
    control.suffixes = events.map((e) => suffix(e.id));
    control.journal = s.journal(id).length;
    control.rows = await settledRows(run.page);
    expect(run.maws.consoleErrors()).toEqual([]);
  });

  await withScratch('keep', async (s) => {
    s.useStub({ rowMs: Number(ROW_MS) }); // O16 M2b
    const log: string[] = ['E10 G2: a kept session across a quit and a relaunch (e2e/supervisor.spec.ts case (b))', `fixture ${PERMISSION} with one tool result denied as auto mode unavailable inserted before its request, MAWS_E2E_REPLAY_ROW_MS=${ROW_MS}`, ''];
    const first = await s.launch({ ...pace, MAWS_E2E_QUIT_ANSWER: 'keep' });
    const firstStatus = await s.ready(first.page);
    const pid = firstStatus.supervisor!.pid;
    const id = await s.record(first.page);
    await startTurn(first.page, s, id, tailFixture(s.root));
    await showSession(first.page, id);
    await expect.poll(async () => (await eventsOf(first.page, id)).length, { message: 'a few rows have streamed' }).toBeGreaterThan(5);
    const seenBeforeQuit = (await eventsOf(first.page, id)).length;
    await s.quit(first);
    expect(first.quitLines()).toEqual([keptQuitLine()]);
    expect(isAlive(pid), 'the supervisor outlives the app').toBe(true);
    // the precondition, read once the app has exited: neither the denial nor the request is journaled yet
    const atQuit = s.journal(id);
    const seqAtQuit = Math.max(...atQuit.map((r) => r.seq));
    expect(atQuit.filter((r) => isTailItemRow(r) || isRequestRow(r)), 'the denial and the request come after the app has exited').toEqual([]);
    log.push(`first run: supervisor pid ${pid}; ${seenBeforeQuit} events read just before ⌘Q`, keptQuitLine(), `after the app exited: pid ${pid} alive ${isAlive(pid)}; journal at seq ${seqAtQuit}, holding neither the auto-mode denial nor the permission request`);

    // unobserved: the replay streams on; the denial and the request land while no app is connected
    await expect.poll(() => s.journal(id).some(isRequestRow), { timeout: 30_000, message: 'the request reaches the journal while the app is closed' }).toBe(true);
    const closed = s.journal(id);
    log.push(`while closed: ${closed.length - atQuit.length} journal rows written, the auto-mode denial (seq ${closed.find(isTailItemRow)!.seq}) and the permission request (seq ${closed.find(isRequestRow)!.seq}) among them`);
    // P5 O3-D (acceptance 1): with no app, `mawsd`'s spine derives the session's items; a second client of machine.sock reads them
    await expect.poll(async () => (await attentionWithNoApp(s)).filter((i) => i.appSessionId === id).map((i) => i.kind), { timeout: 15_000, message: 'attention.list over machine.sock shows the denial and the request raised while away' }).toEqual(expect.arrayContaining(['auto_mode_unavailable', 'permission']));
    log.push('while closed: attention.list over machine.sock, a second client, shows the auto-mode denial’s item and the pending request');

    const second = await s.launch(pace);
    const status = await s.ready(second.page);
    expect(status.supervisor!.pid, 'the relaunch connects to the same supervisor').toBe(pid);
    // `mawsd` is the engine host's one permanent client (O3-D M3): the supervisor logs its one connect, and each app's
    // attachment is `mawsd`'s own engine-host.sock connect, logged with that app's pid
    expect(status.daemon!.pid, 'through the same mawsd').toBe(firstStatus.daemon!.pid);
    const connects = s.log().match(/client connected: appPid \d+ .*/g) ?? [];
    expect(connects, 'the supervisor logs mawsd’s one connect, across both apps').toHaveLength(1);
    expect(connects[0], 'which declares the attachment').toContain('host.attachment');
    const attached = [...s.daemonLog().matchAll(/engine-host\.sock: client connected: appPid (\d+)/g)].map((m) => Number(m[1]));
    expect([...new Set(attached)], 'mawsd logs each app’s attachment on engine-host.sock').toEqual([first.child.pid, second.child.pid]);
    expect(s.log().match(/ starting in /g), 'and started once').toHaveLength(1);
    await second.page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { __e10: string[] }).__e10 = seen;
      window.maws.on('session.eventBatch', (batch) => seen.push(...batch.events.map((e) => `${batch.appSessionId}|${e.id}`)));
    });
    const atRelaunch = await eventsOf(second.page, id);
    const seqOf = (e: SessionEvent) => Number(suffix(e.id).split(':')[0]);
    const afterExit = atRelaunch.filter((e) => seqOf(e) > seqAtQuit).length;
    expect(afterExit, 'events from rows journaled after the app had exited').toBeGreaterThan(0);
    const live = await statusOf(second.page, id);
    expect(live).toMatchObject({ process: 'ready', turn: expect.anything() });
    log.push('', `relaunch: the same supervisor pid ${status.supervisor!.pid}; ${atRelaunch.length} events in the launch at the connect; between ${afterExit} (from rows journaled after the app had exited) and ${atRelaunch.length - seenBeforeQuit} (all after the last read before ⌘Q) streamed while the app was closed`);

    // the undelivered tail reached main's `session.eventBatch` listeners: the denial's auto-mode item, which only the
    // attention service's derivation of the live tail raises (the first app never saw the event; the resync folds the
    // digest only), from the event journaled while the app was closed; one item (keyed by the denied call's id)
    const denial = atRelaunch.find((e) => e.kind === 'tool.result' && e.denial === 'automode-unavailable')!;
    expect(seqOf(denial), 'the denial event was journaled after the app had exited').toBeGreaterThan(seqAtQuit);
    await expect.poll(async () => (await attentionOf(second.page, id, 'auto_mode_unavailable')).map((i) => i.id), { message: 'the denial’s Needs-you item, derived from the tail' }).toEqual([`${id}:auto_mode_unavailable:${TAIL_TOOL_USE}`]);
    const [tailItem] = await attentionOf(second.page, id, 'auto_mode_unavailable');
    expect(tailItem!.summary).toBe(TAIL_ITEM);
    // the request's item comes from the burst's broker items (host-held state re-listed at the connect)
    await expect.poll(async () => (await pendingPermissions(second.page, id)).length, { message: 'the Needs-you item of the request raised while away' }).toBe(1);
    // The relaunch restores this session's tab. UX wave U3a (decision 16): the owner's ruling of 2026-10-30, that an error
    // seen once its session shows retires for good, is no longer checked here, since the tail's item is the auto-mode
    // denial's, which seeing does not retire (the unit suite holds the ruling for a turn's error). The glyph reads that
    // open item, which outranks the pending request, never an ended session
    const row = await rowOf(second.page, id);
    await expect(glyphOf(row), 'the glyph reads the tail’s open item, not an ended session').toHaveAttribute('aria-label', 'Needs you: auto mode unavailable');
    await row.click();
    // E11 W-E: the liveness G2's glyph showed before the error item outranked it, read from main's digest after the
    // resync: the turn open with the one request pending. The phase is `working` (the fold's `turn.started`), never
    // `waiting`: that reading needs an engine `requires_action` state (a `session.state` event or the status's
    // `engineState`), and both come only from `session_state_changed` frames, which permission-roundtrip.jsonl lacks
    const digestOf = async () => value(await invoke(second.page, 'session.digests', undefined)).digests.find((d) => d.appSessionId === id);
    await expect.poll(async () => (await digestOf())?.pendingRequests, { message: 'the digest counts the request raised while away' }).toBe(1);
    const digest = (await digestOf())!;
    expect(digest.phase, 'the digest reads the turn open after the resync').toBe('working');
    await expect(submitOf(second.page), 'the renderer reads the turn open').toHaveAttribute('data-submit-state', 'stop');
    await new Promise((r) => setTimeout(r, 1_000));
    const items = await pendingPermissions(second.page, id);
    expect(items.map((i) => i.state), 'one Needs-you item for the request').toEqual(['pending']);
    const requested = atRelaunch.find((e) => e.kind === 'permission.requested') as Extract<SessionEvent, { kind: 'permission.requested' }>;
    expect(items[0]!.request.requestId).toBe(requested.requestId);
    expect(await attentionOf(second.page, id, 'auto_mode_unavailable'), 'still one auto-mode item after a settle').toHaveLength(1);
    log.push(
      `the tail reached main's listeners: the auto-mode item "${tailItem!.summary}" (id …:auto_mode_unavailable:${TAIL_TOOL_USE}), from the denial event journaled at seq ${seqOf(denial)} after the app had exited, 1 item (${(await attentionOf(second.page, id, 'auto_mode_unavailable'))[0]?.state}); main's digest after the resync: phase ${digest.phase}, ${digest.pendingRequests} pending request`,
      `the request's Needs-you item (from the host's re-listed broker items): ${items.length} (${items[0]!.state})`,
    );

    // G4: the memory budget answers from the kept supervisor, counting its session, and the renderer's store holds it
    const budget = value(await invoke(second.page, 'engine.budget', undefined));
    expect(budget.blocked.length + budget.settling + budget.candidates, 'engine.budget counts the kept session').toBe(1);
    await openSurface(second.page, 'Session info');
    const budgetRow = dd(await unfoldInfoGroup(second.page.locator(`[data-session-info="${await addressed(second.page, id)}"]`), 'Engine'), 'Memory budget'); // the word cut: Engine starts folded
    await expect(budgetRow, 'Session info reads the budget the renderer holds').toHaveText(/ · 1 session · /);
    log.push(`engine.budget after the relaunch: ${JSON.stringify(budget)}; Session info's Memory budget "${await budgetRow.textContent()}"`);

    // answered, rows keep arriving
    value(await invoke(second.page, 'session.answer', { appSessionId: id, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }));
    await expect.poll(async () => (await pendingPermissions(second.page, id)).filter((i) => i.state === 'pending'), { message: 'the answer retires the request' }).toEqual([]);
    const arrived = () => second.page.evaluate((id) => (window as unknown as { __e10: string[] }).__e10.filter((k) => k.startsWith(`${id}|`)).length, id);
    await expect.poll(arrived, { message: 'rows arrive live after the relaunch' }).toBeGreaterThan(5);
    await finished(second.page, id);
    const received = await second.page.evaluate((id) => (window as unknown as { __e10: string[] }).__e10.filter((k) => k.startsWith(`${id}|`)), id);
    expect(new Set(received).size, 'no event reached the window twice in its live batches').toBe(received.length);

    // the finished stream equals the control's in fixture order (the host's own stream: the same whether or not a
    // client was connected), and the rendered rows equal the control's
    const events = await eventsOf(second.page, id);
    const suffixes = events.map((e) => suffix(e.id));
    expect(new Set(suffixes).size, 'no event id twice').toBe(suffixes.length);
    const seqs = suffixes.map((x) => Number(x.split(':')[0]));
    expect(seqs.every((seq, k) => k === 0 || seq >= seqs[k - 1]!), 'ids in journal order').toBe(true);
    const order = fixtureOrder(events);
    expect(order, 'the host’s stream equals the control run’s, in fixture order (no duplicate, no gap in the stream)').toEqual(control.order);
    const reads = (rows: JournalRow[]) => rows.filter((r) => r.direction === 'meta' && r.frame.event === 'replay_unrecorded_read').length;
    const rows = await settledRows(second.page);
    expect(rows, 'the rendered transcript equals the control run’s').toEqual(control.rows);
    expect(second.maws.consoleErrors()).toEqual([]);
    log.push(
      `rows received live by the window once its listener was installed (after the connect's burst): ${received.length}, none twice`,
      '',
      `finished: the host's stream for the launch holds ${events.length} events, equal in fixture order (journal row rank:i kind) to the control run's ${control.order.length}: ${JSON.stringify(order) === JSON.stringify(control.order)}`,
      `  raw seq:i equal: ${JSON.stringify(suffixes) === JSON.stringify(control.suffixes)} (journal rows ${s.journal(id).length} here, ${control.journal} in the control; the app's own reads are journaled where they fell, ${reads(s.journal(id))} unrecorded-read rows here)`,
      `  this run's seq:i: ${suffixes.join(' ')}`,
      `  control's seq:i:  ${control.suffixes.join(' ')}`,
      `rendered transcript rows: ${rows.length} [${rows.join(', ')}], equal to the control run's ${control.rows.length}: ${JSON.stringify(rows) === JSON.stringify(control.rows)}`,
      '',
      'What this proves: the session kept, the supervisor surviving the app, the same pid at the relaunch, its state re-listed',
      '(status, broker items, budget), the undelivered tail reaching main\'s session.eventBatch listeners (the auto-mode item only',
      'it raises), the host\'s stream equal to the control\'s, no event twice in the window\'s live batches. That no tail',
      'event reaches a listener twice rests on the delivered cursor\'s units (Task 2.1) and the live probe\'s Q6: derived',
      'items are keyed by their event\'s ids and rendered rows by row id, so neither would show a doubled event.',
      '',
      'host.log (the supervisor across both app runs):',
      ...s.log().split('\n').filter(Boolean).map((l) => `  ${l}`),
    );
    evidence('relaunch.txt', log);
  });
});

// P5 O15 M1 (the architect's ruling: shared behaviour, ported): a replay launch, which no session host holds, so
// nothing survives the kill and the successor `mawsd` starts has nothing to adopt; (c′) is the adopted form. `mawsd`
// started the engine host, so main reads no signal.
test('(c) G3: kill -9 of the engine host mid-turn with a session nothing can adopt: the crash toast says it was interrupted, Diagnostics shows the new pid, the session is not live', async () => {
  await withScratch('crash', async (s) => {
    const run = await s.launch();
    const before = await s.ready(run.page);
    const old = before.supervisor!.pid;
    const daemonPid = before.daemon!.pid;
    const id = await s.record(run.page);
    const row = await showSession(run.page, id);
    await startTurn(run.page, s, id);
    await untilRequested(run.page, id);
    await expect(submitOf(run.page)).toHaveAttribute('data-submit-state', 'stop');

    process.kill(old, 'SIGKILL');
    const killedAt = new Date().toISOString();
    // the word cut (W32): the toast says what became of the sessions, without the supervisor or the exit's cause, which
    // Diagnostics' row keeps (below)
    const toast = run.page.getByText(/^1 session was interrupted/);
    await expect(toast).toHaveText('1 session was interrupted. Open it to resume.', { timeout: 60_000 });
    await toast.hover(); // a hovered toast stays
    const restarted = await s.ready(run.page, (st) => st.supervisor!.pid !== old);
    const fresh = restarted.supervisor!.pid;
    expect(restarted.lastExit).toMatchObject({ code: null, signal: null, interrupted: 1 });
    expect(s.lock()?.pid).toBe(fresh);
    expect(restarted.daemon!.pid, 'mawsd serves on').toBe(daemonPid);

    // the renderer drops the dead host's statuses: the composer no longer offers Stop, the glyph is not live; P2-A: Send
    // offers to start the session again
    await expect(submitOf(run.page)).toHaveAttribute('data-submit-state', 'send');
    await expect(submitOf(run.page)).toHaveAttribute('aria-description', 'Starts this session');
    await expect(glyphOf(row)).not.toHaveAttribute('aria-label', /^(Running|Needs approval)$/);
    const composer = `"${await submitOf(run.page).textContent()}" (${await submitOf(run.page).getAttribute('title')})`;
    // the transcript closes the dead turn once the successor's table does not list the session: stopped, not Working
    await expect(run.page.locator('.transcript-error').getByText('Session process exited (crash)')).toBeVisible();
    await expect(run.page.getByRole('button', { name: /Stopped after .*\(engine process exited\)/ })).toBeVisible(); // the human turn's divider, in the engine's words (E11)
    await expect(run.page.getByText(/^Working/)).toHaveCount(0);
    await expect(toast).toBeVisible();
    await shots(run.maws, 'notice-crashed', () => null);
    const sessions = value(await invoke(run.page, 'engine.sessions', undefined));
    expect(sessions.filter((st) => st.appSessionId === id && st.process !== 'exited'), 'the new engine host holds no live row of it').toEqual([]);

    const strip = await openDiagnostics(run.maws);
    const supervisorRow = strip.getByRole('status', { name: 'supervisor' });
    await expect(supervisorRow).toContainText(`pid ${fresh}`);
    await expect(supervisorRow).toContainText(new RegExp(`last unexpected exit ${CLOCK} · 1 interrupted`));
    await expect(strip.getByRole('status', { name: 'mawsd' }), 'Diagnostics’ daemon row keeps mawsd’s pid').toContainText(`mawsd · private · pid ${daemonPid} · `);
    const rowText = (await supervisorRow.textContent())!;
    await shots(run.maws, 'diagnostics-supervisor', () => strip);
    expect(run.maws.consoleErrors()).toEqual([]);
    evidence('crash.txt', [
      'E10 G3: kill -9 of the engine host mid-turn, on the daemon shape (e2e/supervisor.spec.ts case (c))',
      `engine host pid ${old} killed with SIGKILL at ${killedAt}, the session mid-turn at its permission request; mawsd pid ${daemonPid}`,
      `toast: ${await toast.textContent().catch(() => '(gone)')}`,
      `host.status after the restart: state ${restarted.state}, pid ${fresh}, lastExit ${JSON.stringify(restarted.lastExit)}`,
      `Diagnostics: ${rowText}`,
      `the composer reads ${composer}; engine.sessions lists no live row of the session`,
      `the lock names pid ${s.lock()?.pid}`,
      '',
      'host.log (the killed engine host, then its successor):',
      ...s.log().split('\n').filter(Boolean).map((l) => `  ${l}`),
    ]);
  });
});

// ---- P5 O16 M3c: the handover's scenes --------------------------------------------------------------------------------

// The session's own checks after an adoption, then its turn played out: live with the same engine pid and adopted, its
// request's card once (one request event, one pending item), the answer written once and the turn ended, the prompt
// written once and no event twice. `requestId`: the request raised before the engine host changed.
// The successor tells nothing its fold read (D24); the launch's events before the adoption are answered from its
// journal: the engine asked once (one `in` row), and the launch holds one request event.
async function adoptedThenCompleted(s: Scratch, page: Page, id: AppSessionId, engine: number, requestId: string): Promise<void> {
  await expect.poll(() => adoptedOf(page, id), { timeout: 30_000, message: 'the session adopted' }).toBe(true);
  // its re-initialize first (`starting`, then ready), the turn restored with it
  await expect.poll(async () => (await statusOf(page, id)).process, { timeout: 30_000, message: 'the adopted session re-initialized' }).toBe('ready');
  expect(await statusOf(page, id), 'the session live mid-turn, the same engine process').toMatchObject({ process: 'ready', pid: engine, turn: expect.anything() });
  await new Promise((r) => setTimeout(r, 1_000)); // a duplicate would have landed by now
  await expect.poll(async () => (await pendingPermissions(page, id)).map((i) => i.request.requestId), { message: 'the card shows once' }).toEqual([requestId]);
  const asked = s.journal(id).filter((r) => r.direction === 'in' && r.frame.type === 'control_request' && JSON.stringify(r.frame).includes('"can_use_tool"'));
  expect(asked, 'the engine asked once').toHaveLength(1);
  expect((await eventsOf(page, id)).filter((e) => e.kind === 'permission.requested'), 'one request event across the adoption').toHaveLength(1);
  value(await invoke(page, 'session.answer', { appSessionId: id, requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }));
  await expect.poll(async () => (await statusOf(page, id)).turn === null && (await eventsOf(page, id)).some((e) => e.kind === 'turn.ended'), { timeout: 60_000, message: 'the turn completes' }).toBe(true);
  const out = s.journal(id).filter((r) => r.direction === 'out');
  expect(out.filter((r) => r.frame.type === 'user'), 'the prompt was written once').toHaveLength(1);
  expect(out.filter((r) => r.frame.type === 'control_response' && JSON.stringify(r.frame).includes('"behavior"')), 'the answer was written once').toHaveLength(1);
  const events = await eventsOf(page, id);
  expect(new Set(events.map((e) => e.id)).size, 'no event twice').toBe(events.length);
  expect(events.filter((e) => e.kind === 'turn.ended'), 'the turn ended once').toHaveLength(1);
  expect(s.journal(id).filter((r) => r.direction === 'meta' && r.frame.event === 'reconnect' && r.frame.trigger === 'host_restart' && r.frame.phase === 'attempting'), 'one adoption: the reconnect row of the host’s restart').toHaveLength(1);
}

test('(c′) P5 O16 M3: kill -9 of the engine host mid-turn: the successor adopts the session, live with the same pid; the rest of the turn arrives once; the toast says it was re-adopted', async () => {
  await withScratch('crash-adopted', async (s) => {
    s.useStub();
    const run = await s.launch();
    const before = await s.ready(run.page);
    const old = before.supervisor!.pid;
    const id = await s.record(run.page);
    await showSession(run.page, id);
    await startTurn(run.page, s, id);
    const requested = await untilRequested(run.page, id);
    await expect.poll(async () => (await pendingPermissions(run.page, id)).length, { message: 'the request’s card' }).toBe(1);
    const engine = (await statusOf(run.page, id)).pid!;

    process.kill(old, 'SIGKILL');
    // `mawsd` started the engine host, so main reads no signal; the toast waits for the successor's adoptions (main holds
    // the exit until they end) and counts the session re-adopted
    const toast = run.page.getByText(/^The process that runs sessions stopped unexpectedly/); // the word cut (W32): "kept running" for re-adopted
    await expect(toast).toHaveText('The process that runs sessions stopped unexpectedly; its 1 session kept running.', { timeout: 60_000 });
    await toast.hover(); // a hovered toast stays
    const restarted = await s.ready(run.page, (st) => st.supervisor!.pid !== old);
    expect(restarted.lastExit).toMatchObject({ code: null, signal: null, interrupted: 0, adopted: 1 });
    expect(s.lock()?.pid).toBe(restarted.supervisor!.pid);
    expect(restarted.daemon!.pid, 'mawsd serves on').toBe(before.daemon!.pid);
    await expect(submitOf(run.page), 'the composer reads the turn open').toHaveAttribute('data-submit-state', 'stop');
    await expect(run.page.getByText('Session process exited (crash)'), 'no crash row: the session never ended').toHaveCount(0);
    await adoptedThenCompleted(s, run.page, id, engine, requested.requestId);
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

test('(d) G3: Settings’ Stop all stops the sessions and the supervisor; a fresh one starts and launches', async () => {
  await withScratch('stopall', async (s) => {
    const run = await s.launch();
    const before = await s.ready(run.page);
    const old = before.supervisor!.pid;
    const id = await s.record(run.page);
    await startTurn(run.page, s, id);
    await untilRequested(run.page, id);

    await menu(run.maws, 'settings.open');
    // UX wave U7b: Settings is a dialog over the window, not a main tab
    const group = settingsDialog(run.page).getByRole('group', { name: 'Background supervisor' });
    // the word cut (docs/doperpowers/specs/2026-11-16-word-cut-design.md, M1; G129, G136): the status reads its state and
    // its sessions, the start, the pid and the exit rule its tooltip and description (then the machine daemon's line);
    // Stop all is its one button
    const status = group.getByRole('status');
    await expect(status).toHaveText('Running · 1 session');
    await expect(status).toHaveAccessibleDescription(new RegExp(`^Since ${CLOCK} · pid ${old} · exits 15 min after the last session ends(; |$)`));
    await shots(run.maws, 'settings-supervisor', () => group);

    await group.getByRole('button', { name: 'Stop all sessions…', exact: true }).click();
    await expect(group).toContainText('Stop 1 session and the supervisor?');
    await group.getByRole('button', { name: 'Stop all', exact: true }).click();
    await expect.poll(() => isAlive(old), { timeout: 15_000 }).toBe(false);
    const after = await s.ready(run.page, (st) => st.supervisor!.pid !== old);
    const fresh = after.supervisor!.pid;
    expect(after.daemon!.pid, 'mawsd parked the old engine host and started the new one').toBe(before.daemon!.pid);
    const log = s.log();
    expect(log).toContain('stop all asked');
    expect(log).toContain('exiting (stopAll)');
    expect(s.lock()?.pid).toBe(fresh);
    await expect(status).toHaveAccessibleDescription(new RegExp(` · pid ${fresh} · `));
    await expect(status).toHaveText('Running · no sessions');
    expect(value(await invoke(run.page, 'engine.sessions', undefined)).filter((st) => st.process !== 'exited')).toEqual([]);

    // the fresh supervisor admits a launch (a stopped one never could: the shutdown latch)
    await launchReady(run.page, `e10-after-stop-${Date.now()}`, PERMISSION);
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

// P5 O2 M7: an idle release is followed by the engine host, parked by `mawsd` once no app and no
// interest have held it for the idle time, then by the private `mawsd` itself once idle. A failed reading carries the
// logs (O16 M2b: they tell a lock left behind from a successor's).
const logsOf = (s: Scratch) => `\nhost.lock: ${JSON.stringify(s.lock())}\nhost.log:\n${s.log().split('\n').slice(-60).join('\n')}\nmawsd.log:\n${s.daemonLog().split('\n').slice(-60).join('\n')}`;
async function parkedThenGone(s: Scratch, idleMs: number, enginePid: number, daemonPid: number): Promise<void> {
  await expect.poll(() => isAlive(enginePid), { timeout: idleMs + 15_000, message: 'mawsd parks the engine host' }).toBe(false);
  expect(existsSync(s.file('host.lock')), `the engine host’s lock is unlinked${existsSync(s.file('host.lock')) ? logsOf(s) : ''}`).toBe(false);
  expect(s.daemonLog()).toContain('no app and no interest for the idle time: asking the engine host to exit when idle');
  await expect.poll(() => isAlive(daemonPid), { timeout: idleMs + 15_000, message: 'the private mawsd exits once idle' }).toBe(false);
  expect(existsSync(s.daemonFile('mawsd.lock')), 'mawsd’s lock is unlinked').toBe(false);
  expect(s.daemonLog()).toContain('no client, both hosts parked and no hold for the idle time');
}

test('(e) G3: an idle kept session is released as idle, then the engine host is parked and mawsd exits once idle, after a keep-quit and after a kill -9 of the app', async () => {
  const IDLE_MS = 10_000;
  const env = { MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS), MAWS_E2E_REPLAY_ROW_MS: '1500' };
  const lines: string[] = ['E10 G3: the idle release and the idle exit (e2e/supervisor.spec.ts case (e))', `MAWS_E2E_SUPERVISOR_IDLE_MS=${IDLE_MS}, MAWS_E2E_REPLAY_ROW_MS=1500, a replay of one human turn`];
  const t0 = Date.now();
  const at = () => `+${((Date.now() - t0) / 1000).toFixed(1)} s`;
  const released = (s: Scratch, id: string) => s.journal(id).find((r) => r.direction === 'meta' && r.frame.event === 'exit');
  const completion = (s: Scratch, id: string) => s.journal(id).findIndex((r) => r.direction === 'in' && r.frame.type === 'command_lifecycle' && r.frame.state === 'completed');
  const ended = (s: Scratch, id: string) => completion(s, id) >= 0;
  await withScratch('idle-keep', async (s) => {
    const fixture = turnsJournal(s.root, 'idle', 1);
    s.useStub({ rowMs: 1500 }); // O16 M2b
    const first = await s.launch({ ...env, MAWS_E2E_QUIT_ANSWER: 'keep' });
    const status = await s.ready(first.page);
    const id = await s.record(first.page);
    await startTurn(first.page, s, id, fixture, 'turn 1');
    await s.quit(first);
    expect(first.quitLines()).toContain(keptQuitLine());
    await expect.poll(() => ended(s, id), { timeout: 30_000, message: 'the turn ends while the app is closed' }).toBe(true);
    await expect.poll(() => released(s, id)?.frame.reason, { timeout: IDLE_MS + 15_000, message: 'the idle row is released' }).toBe('idle');
    lines.push('', 'keep-quit:', `  ${at()} the row was released: journal ${JSON.stringify(released(s, id)!.frame)}`);
    await parkedThenGone(s, IDLE_MS, status.supervisor!.pid, status.daemon!.pid);
    lines.push(`  ${at()} the engine host parked and mawsd exited by itself`, '  mawsd.log:', ...s.daemonLog().split('\n').filter(Boolean).map((l) => `    ${l}`));
  });
  await withScratch('idle-kill', async (s) => {
    const fixture = turnsJournal(s.root, 'idle', 1);
    s.useStub({ rowMs: 1500 }); // O16 M2b
    const run = await s.launch(env);
    const status = await s.ready(run.page);
    const id = await s.record(run.page);
    await startTurn(run.page, s, id, fixture, 'turn 1');
    await s.killApp(run);
    expect(ended(s, id), 'the kill landed mid-turn').toBe(false);
    await expect.poll(() => ended(s, id), { timeout: 30_000, message: 'the turn goes on and ends with no app' }).toBe(true);
    await expect.poll(() => released(s, id)?.frame.reason, { timeout: IDLE_MS + 15_000 }).toBe('idle');
    lines.push('', 'kill -9 of the app mid-turn:', `  ${at()} the row was released: journal ${JSON.stringify(released(s, id)!.frame)}`);
    await parkedThenGone(s, IDLE_MS, status.supervisor!.pid, status.daemon!.pid);
    lines.push(`  ${at()} the engine host parked and mawsd exited by itself`);
  });
  evidence('idle.txt', lines);
});

// P5 O15 M1 (the architect's ruling: shared behaviour, ported): the relaunched app reads a session released as idle
// while it was closed. A second session held mid-turn at its request keeps the engine host (and so its table, where the
// release is recorded) from `mawsd`'s park, whose exit when idle waits for every session to be idle; the idle release
// leaves an open turn alone.
test('(e) G3: an app relaunched after an idle release reads the session as released while idle: its status, its last event and the sidebar’s mark', async () => {
  const IDLE_MS = 10_000;
  const env = { MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS), MAWS_E2E_REPLAY_ROW_MS: '1500' };
  const released = (s: Scratch, id: string) => s.journal(id).find((r) => r.direction === 'meta' && r.frame.event === 'exit');
  const ended = (s: Scratch, id: string) => s.journal(id).some((r) => r.direction === 'in' && r.frame.type === 'command_lifecycle' && r.frame.state === 'completed');
  await withScratch('idle-relaunch', async (s) => {
    const fixture = turnsJournal(s.root, 'idle', 1);
    s.useStub({ rowMs: 1500 });
    const first = await s.launch(env);
    const status = await s.ready(first.page);
    const pid = status.supervisor!.pid;
    const daemon = status.daemon!.pid;
    const held = `e10-idle-held-${Date.now()}` as AppSessionId;
    await startTurn(first.page, s, held); // the permission round trip: its turn stays open, held at its request
    const id = await s.record(first.page);
    await startTurn(first.page, s, id, fixture, 'turn 1');
    await s.quit(first);
    expect(first.quitLines(), 'nothing is asked: both sessions outlive the app').toEqual([expect.stringMatching(/not asked: they outlive the app$/)]);
    await expect.poll(() => ended(s, id), { timeout: 30_000, message: 'the turn ends while the app is closed' }).toBe(true);
    await expect.poll(() => released(s, id)?.frame.reason, { timeout: IDLE_MS + 15_000, message: 'the idle row is released' }).toBe('idle');
    expect(released(s, held), 'the held session, mid-turn, is not released').toBeUndefined();
    expect([isAlive(pid), isAlive(daemon)], 'the engine host and mawsd serve the held session').toEqual([true, true]);

    // relaunched: the same engine host; the session reads released, as idle
    const second = await s.launch(env);
    const again = await s.ready(second.page);
    expect([again.supervisor!.pid, again.daemon!.pid], 'the same engine host, through the same mawsd').toEqual([pid, daemon]);
    expect(await statusOf(second.page, id)).toMatchObject({ process: 'exited', exit: { reason: 'idle' } });
    const exits = (await eventsOf(second.page, id)).filter((e) => e.kind === 'process.exited');
    expect(exits.map((e) => (e as Extract<SessionEvent, { kind: 'process.exited' }>).reason), 'session.events ends the launch with process.exited, reason idle').toEqual(['idle']);
    const row = await rowOf(second.page, id);
    await expect(row.locator('[data-released-mark]')).toHaveAttribute('title', /while idle/);
    expect(second.maws.consoleErrors()).toEqual([]);
  });
});

// A kept session mid-turn at its request, and the app quit with keep; returns the supervisor's pid. The e2e seams are
// `mawsd`'s (its environment, from the app that starts it), so the `mawsd` that kept the session is killed with -9
// and the next launch starts a fresh one carrying that launch's seams; the engine host serves on.
// P5 O16 M3c: `env` for the keeping launch (and so its engine host), `fixture` and `prompt` its turn's, `midTurn` what
// the turn waits for before the quit (the request, by default); `engine`, the session's engine pid (null on a replay)
// and `requestId`, its request's, when it waited for one.
interface Kept { pid: number; id: AppSessionId; engine: number | null; requestId: string | null }
async function keptMidTurn(s: Scratch, o: { env?: Record<string, string>; fixture?: string; prompt?: string; midTurn?: (page: Page, id: AppSessionId) => Promise<void> } = {}): Promise<Kept> {
  const first = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep', ...o.env });
  const status = await s.ready(first.page);
  const pid = status.supervisor!.pid;
  const id = await s.record(first.page);
  await startTurn(first.page, s, id, o.fixture, o.prompt);
  const requestId = o.midTurn ? (await o.midTurn(first.page, id), null) : (await untilRequested(first.page, id)).requestId;
  const engine = (await statusOf(first.page, id)).pid;
  await s.quit(first);
  expect(first.quitLines()).toContain(keptQuitLine());
  expect(isAlive(pid)).toBe(true);
  const daemon = status.daemon!.pid;
  expect(isAlive(daemon), 'mawsd serves the kept session').toBe(true);
  process.kill(daemon, 'SIGKILL');
  await expect.poll(() => isAlive(daemon)).toBe(false);
  expect(isAlive(pid), 'the engine host outlives mawsd').toBe(true);
  return { pid, id, engine, requestId };
}

// P5 O16 M3c: the kept engine host stands in for one from before O16, whose welcome lists no `host.holder` (detached.ts)
const OLDER_HOST = { MAWS_E2E_HOST_WITHOUT_HOLDER: '1' };

// After an update (`MAWS_E2E_BUILD_ID: 'stale'`), the successor of `pid` once host.status reads it as the app's own build.
// `matches` compares the successor's status with `mawsd`'s, two reports that reach main apart, and `mawsd`'s engine-host
// build reads as the seam's until it has started a host of its own, so for a status or two after the pid moves it can
// still read 'build'. The case waits for the reading it asserts, which a successor of another build never reaches.
async function successorOfOwnBuild(s: Scratch, page: Page, pid: number): Promise<HostStatus> {
  await s.ready(page, (st) => st.supervisor!.pid !== pid, 60_000);
  let moved: HostStatus | null = null;
  await expect.poll(async () => (moved = await s.ready(page, (st) => st.supervisor!.pid !== pid)).matches, { timeout: 30_000, message: 'the successor reads as the app’s own build' }).toBe('same');
  return moved!;
}

test('(f) an update that changed no wire shape, met by an engine host without host.holder: the banner names the kept session; Restart now moves to a new supervisor', async () => {
  await withScratch('updated', async (s) => {
    const { pid } = await keptMidTurn(s, { env: OLDER_HOST });
    const run = await s.launch({ MAWS_E2E_BUILD_ID: 'stale' });
    // served, with its exit armed for when its sessions go idle (§Design 6)
    expect(await s.ready(run.page, (st) => st.supervisor!.exitWhenIdle)).toMatchObject({ matches: 'build', supervisor: { pid, liveSessions: 1, exitWhenIdle: true } });
    const notice = banner(run.page, 'Updated. Finishes when');
    await expect(notice).toContainText('Updated. Finishes when 1 session goes idle.'); // the word cut (W27)
    await shots(run.maws, 'notice-updated', () => null);
    await notice.getByRole('button', { name: 'Restart now' }).click();
    const fresh = (await s.ready(run.page, (st) => st.supervisor!.pid !== pid)).supervisor!.pid;
    expect(fresh).not.toBe(pid);
    await expect.poll(() => isAlive(pid), { timeout: 10_000 }).toBe(false);
    await expect(notice).toHaveCount(0);
    await successorOfOwnBuild(s, run.page, pid);
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

// P5 O16 M3c (D9, D40): an engine host that lists `host.holder`, met by an app (or a `mawsd`) of another build with a
// session live, is asked to hand over at its first status (fix wave 2, D63: its first quiet report; nothing is in
// flight): it drains at once, detaches its session and exits, and the successor of the new build adopts it; it is never
// asked to exit when idle, so no banner. `mawsd`'s host supervisor asks.
test('(f) P5 O16 M3: an update with a session live: the engine host hands it over at once, the successor adopts it, no banner', async () => {
  await withScratch('updated-handover', async (s) => {
    s.useStub();
    const { pid, id, engine, requestId } = await keptMidTurn(s);
    const run = await s.launch({ MAWS_E2E_BUILD_ID: 'stale' });
    const moved = await successorOfOwnBuild(s, run.page, pid);
    expect(moved, 'a supervisor of the app’s own build, nothing armed').toMatchObject({ matches: 'same', supervisor: { exitWhenIdle: false } });
    await expect.poll(() => isAlive(pid), { timeout: 10_000, message: 'the old engine host is gone' }).toBe(false);
    expect(s.log(), 'host.log: the old host drained at once').toContain('handover armed: 1 hosted rows frozen, 0 calls in flight');
    expect(s.log(), 'host.log: and left by the handover').toContain('exiting (handover)');
    await adoptedThenCompleted(s, run.page, id, engine!, requestId!);
    await expect(banner(run.page, 'Updated. Finishes when'), 'no update banner: the old host hands over, it never waits for idle').toHaveCount(0);
    expect((await s.ready(run.page)).lastExit, 'no unexpected exit').toBeNull();
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

// The tool-choice plan's M2 (board ticket 420): MAWS's blocking ask waiting across an update. The handover does not
// wait for it (an ask waits on a person and is carried across by its re-raise); the successor raises it again from its
// journaled call, read as the predecessor admitted it, so it waits there too, and the person's answer settles the
// engine's own call, once, and the turn ends.
// The question sheet's C7, the flip: neither app runs the e2e seam (MAWS_E2E_SERVE_ASK), so the successor's spine serves
// `ask` to no new session. The launch that asks is the host's own (`session.launch`, no set), whose spawn row holds
// the full set, as a launch the spine built before the flip does; an adoption reads its set there, so the adopted launch
// keeps `ask` and the successor raises it again.
test('(f) board ticket 420: an update with a blocking ask waiting: the successor raises it again, and its answer settles the engine’s call', async () => {
  await withScratch('updated-ask', async (s) => {
    s.useStub();
    const question = { id: 'q1', question: 'Ship the release notes today?', modality: 'choice', options: [{ label: 'Yes' }, { label: 'Not yet' }] };
    const fixture = toolCallJournal(s.root, 'ask-call', 'ask', { blocking: true, questions: [question] });
    const asksOf = async (page: Page, at: AppSessionId) => value(await invoke(page, 'maws.asks.list', { appSessionId: at })).asks;
    const asked = async (page: Page, at: AppSessionId) => void (await expect.poll(async () => (await asksOf(page, at)).map((ask) => ask.blocking), { timeout: 30_000, message: 'the ask waits on the first host' }).toEqual([true]));
    const { pid, id, engine } = await keptMidTurn(s, { fixture, prompt: 'turn 1', midTurn: asked });
    expect(s.journal(id).find((r) => r.direction === 'meta' && r.frame.event === 'spawn')?.frame.mawsTools, 'the launch that asks: MAWS’s ask in the spawn row an adoption reads').toEqual(FULL_MAWS_TOOL_SET);
    const run = await s.launch({ MAWS_E2E_BUILD_ID: 'stale' });
    await successorOfOwnBuild(s, run.page, pid);
    await expect.poll(() => isAlive(pid), { timeout: 10_000, message: 'the old engine host is gone' }).toBe(false);
    expect(s.log(), 'host.log: the old host drained at once, the ask not counted').toContain('handover armed: 1 hosted rows frozen, 0 calls in flight');
    await expect.poll(() => adoptedOf(run.page, id), { timeout: 30_000, message: 'the session adopted' }).toBe(true);
    expect((await statusOf(run.page, id)).pid, 'the same engine process').toBe(engine);
    let pending: Awaited<ReturnType<typeof asksOf>> = [];
    await expect.poll(async () => (pending = await asksOf(run.page, id)).map((ask) => [ask.blocking, ask.questions.map((q) => q.id)]), { timeout: 30_000, message: 'the successor raised the ask again, still waiting' }).toEqual([[true, ['q1']]]);
    expect(s.journal(id).filter(isToolAnswer), 'nothing answered the call yet').toHaveLength(0);
    const answers = [{ id: 'q1', question: question.question, status: 'answered' as const, value: ['Yes'] }];
    expect(value(await invoke(run.page, 'maws.ask.answer', { appSessionId: id, askId: pending[0]!.askId, answers })).outcome).toBe('delivered');
    await expect.poll(async () => (await statusOf(run.page, id)).turn === null && (await eventsOf(run.page, id)).some((e) => e.kind === 'turn.ended'), { timeout: 60_000, message: 'the answer settles the call and the turn ends' }).toBe(true);
    const answered = s.journal(id).filter(isToolAnswer);
    expect(answered, 'the call answered once, by the successor').toHaveLength(1);
    const result = (answered[0]!.frame as { response: { response: { mcp_response: { result: { content: { text: string }[] } } } } }).response.response.mcp_response.result;
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ status: 'answered', askId: pending[0]!.askId, answers });
    await noCrashTold(s, run);
  });
});

// P5 O16 M3c: a `maws` tool call's rows in a journal: the engine's call (`in`) and the host's answer (`out`)
const isToolCall = (r: JournalRow) => r.direction === 'in' && r.frame.type === 'control_request' && JSON.stringify(r.frame).includes('"tools/call"');
const isToolAnswer = (r: JournalRow) => r.direction === 'out' && r.frame.type === 'control_response' && JSON.stringify(r.frame).includes('"mcp_response"');
const WAITING_FOR_LIST = 'Updating after 1 running call'; // ENGINE_HOST_UPDATE.waiting(1): the word cut (W30) names no tool and no engine host

// Every form of the crash toast (SUPERVISOR_NOTICES.crashed): since the word cut (W32) an interrupted-only toast no
// longer says "stopped unexpectedly", so its absence is read on all of them
const CRASH_TOAST = /stopped unexpectedly|(was|were) interrupted/;

// After a deferred or waited handover: the successor adopted `id` with the same engine process, the held call was
// answered once by the old host before it detached, the turn played on to its end, and nothing was told as a crash.
async function heldCallAdopted(s: Scratch, run: Run, id: AppSessionId, engine: number | null): Promise<void> {
  const rows = s.journal(id);
  const answered = rows.findIndex(isToolAnswer);
  const detached = rows.findIndex((r) => r.direction === 'meta' && r.frame.event === 'host_detach');
  expect(answered, 'the old host answered the call').toBeGreaterThanOrEqual(0);
  expect(detached, 'before it detached the session').toBeGreaterThan(answered);
  await expect.poll(() => adoptedOf(run.page, id), { timeout: 30_000, message: 'the session adopted' }).toBe(true);
  expect((await statusOf(run.page, id)).pid, 'the same engine process').toBe(engine);
  await expect.poll(async () => (await statusOf(run.page, id)).turn === null && (await eventsOf(run.page, id)).some((e) => e.kind === 'turn.ended'), { timeout: 60_000, message: 'the turn plays on and ends' }).toBe(true);
  expect(s.journal(id).filter(isToolAnswer), 'the call answered once').toHaveLength(1);
}

async function noCrashTold(s: Scratch, run: Run): Promise<void> {
  await new Promise((r) => setTimeout(r, 2_000)); // a crash notice would have been told by now
  await expect(run.page.locator('[data-toast-viewport]').getByText(CRASH_TOAST), 'no crash toast: the handover’s exit was deliberate').toHaveCount(0);
  expect((await s.ready(run.page)).lastExit, 'no unexpected exit').toBeNull();
  expect(run.maws.consoleErrors()).toEqual([]);
}

// P5 O16 M3c fix wave 2 (D63): an update waits for quiet. Session A's `maws` tool call is held (the e2e's tool hold,
// src/engine-host/tool-server/e2e-hold.ts) when an app (or a `mawsd`) of another build meets the kept engine host: the
// old build serves on, so session B's turn is answered meanwhile, and the update says what it waits for. Once the call
// finishes, the host's next status is quiet: the handover is asked, drains at once, and the successor adopts both.
test('(f) P5 O16 M3c: an update waits for a running tool call: the old build serves meanwhile and says so, then hands over; both sessions adopted, no toast', async () => {
  await withScratch('updated-waits', async (s) => {
    s.useStub();
    const hold = join(s.root, 'tool-hold');
    writeFileSync(hold, '');
    const first = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep', MAWS_E2E_TOOL_HOLD: hold });
    const status = await s.ready(first.page);
    const pid = status.supervisor!.pid;
    const a = await s.record(first.page);
    await startTurn(first.page, s, a, toolCallJournal(s.root, 'tool-call', 'artifact_list'), 'turn 1');
    await expect.poll(() => s.journal(a).some(isToolCall), { timeout: 30_000, message: 'A’s engine called the tool, held' }).toBe(true);
    const b = await s.record(first.page);
    await s.launchSession(first.page, b, turnsJournal(s.root, 'b', 2), { cwd: s.repo }); // unpaced: its turn may end before a poll sees it open
    value(await invoke(first.page, 'session.send', { appSessionId: b, content: 'turn 1' }));
    await expect.poll(async () => (await eventsOf(first.page, b)).filter((e) => e.kind === 'turn.ended').length, { timeout: 30_000, message: 'B’s first turn ends' }).toBe(1);
    const engines = { a: (await statusOf(first.page, a)).pid, b: (await statusOf(first.page, b)).pid };
    await s.quit(first);
    expect(first.quitLines()).toContain(keptQuitLine()); // A mid-turn, B idle
    process.kill(status.daemon!.pid, 'SIGKILL'); // the next launch starts a `mawsd` of its own build (the update's)
    await expect.poll(() => isAlive(status.daemon!.pid)).toBe(false);

    const run = await s.launch({ MAWS_E2E_BUILD_ID: 'stale' });
    const waiting = await s.ready(run.page, (st) => st.supervisor!.pid === pid && st.handover !== undefined, 60_000);
    expect(waiting, 'served by the old build, nothing armed, what it waits for said').toMatchObject({ matches: 'build', supervisor: { exitWhenIdle: false }, handover: { inFlight: 1, tool: 'artifact_list' } });
    await expect(banner(run.page, WAITING_FOR_LIST), 'the waiting copy').toHaveCount(1);
    await expect(banner(run.page, 'Updated. Finishes when'), 'not E10’s wait for idle').toHaveCount(0);
    value(await invoke(run.page, 'session.send', { appSessionId: b, content: 'turn 2' }));
    await expect.poll(async () => (await eventsOf(run.page, b)).filter((e) => e.kind === 'turn.ended').length, { timeout: 30_000, message: 'B’s turn is answered by the old build' }).toBe(2);
    expect(isAlive(pid), 'the old engine host serves on').toBe(true);
    expect(s.log(), 'host.log: nothing frozen while the call runs').not.toContain('handover armed');

    rmSync(hold); // the call finishes; the host's next status is quiet, and the handover follows
    const moved = await successorOfOwnBuild(s, run.page, pid);
    expect(moved.handover, 'nothing waited for any more').toBeUndefined();
    await expect.poll(() => isAlive(pid), { timeout: 10_000, message: 'the old engine host is gone' }).toBe(false);
    expect(s.log(), 'host.log: drained at once').toContain('handover armed: 2 hosted rows frozen, 0 calls in flight');
    await heldCallAdopted(s, run, a, engines.a);
    await expect.poll(() => adoptedOf(run.page, b), { timeout: 30_000, message: 'B adopted' }).toBe(true);
    expect((await statusOf(run.page, b)).pid, 'B’s engine process kept').toBe(engines.b);
    await expect(banner(run.page, WAITING_FOR_LIST)).toHaveCount(0);
    await noCrashTold(s, run);
  });
});

// P5 O16 M3c (D9, D40; D63 (3)): the owner's `mawsd restart --engine-host` keeps freeze-then-drain: asked while a tool
// call runs (held), the host freezes and defers, the call finishes on the old host, whose answer reaches the engine
// before it detaches; its exit raises no crash toast, and the successor adopts the session, whose turn plays on. The app
// stays attached throughout: its hello is held meanwhile, which `mawsd`'s handover report keeps from failing.
test('(f) P5 O16 M3: mawsd restart --engine-host while a tool call runs: it defers, the call finishes on the old host, the successor adopts; no crash toast', async () => {
  await withScratch('restart-deferred', async (s) => {
    s.useStub();
    const hold = join(s.root, 'tool-hold');
    writeFileSync(hold, '');
    const run = await s.launch({ MAWS_E2E_TOOL_HOLD: hold });
    const pid = (await s.ready(run.page)).supervisor!.pid;
    const id = await s.record(run.page);
    await startTurn(run.page, s, id, toolCallJournal(s.root, 'tool-call', 'artifact_list'), 'turn 1');
    await expect.poll(() => s.journal(id).some(isToolCall), { timeout: 30_000, message: 'the engine called the tool, held' }).toBe(true);
    const engine = (await statusOf(run.page, id)).pid;
    const asked = await s.mawsd(['restart', '--engine-host']);
    expect(asked.stdout, `the CLI's answer: ${asked.stdout}${asked.stderr}`).toContain('the engine host defers its handover: 1 calls in flight');
    expect(isAlive(pid), 'the old engine host serves its drain').toBe(true);
    expect(s.journal(id).some(isToolAnswer), 'the call is still running').toBe(false);
    rmSync(hold); // the call finishes on the old host; its drain settles and it leaves
    expect(await s.ready(run.page, (st) => st.supervisor!.pid !== pid, 60_000)).toMatchObject({ matches: 'same' });
    await expect.poll(() => isAlive(pid), { timeout: 10_000, message: 'the old engine host is gone' }).toBe(false);
    await heldCallAdopted(s, run, id, engine);
    await noCrashTold(s, run);
  });
});

// P5 O16 M3c fix wave 2 (D63 (5); M3c's concern 1): the short deferral an update can still meet. The kept host is quiet
// when the update's `mawsd` meets it (A's turn open, its tool call sent and held back by the e2e race's gate,
// src/engine-host/e2e-handover-race.ts, so not yet in flight), so the handover is asked at once; the ask opens the gate
// and holds its freeze until the call is in flight and held there (the tool hold) about 25 s, past the app's 15 s welcome bound.
// Meanwhile `mawsd`'s relay holds the app's hello, and its `daemon.engineHandover` report keeps the app from stopping it
// or failing `held_lock`; the waiting copy shows. Once the call finishes, the successor adopts; no crash, no toast.
test('(f) P5 O16 M3c: an update’s short deferral: a call that starts at the freeze holds the handover past the app’s welcome bound; the app waits, says why, and the successor adopts', async () => {
  await withScratch('updated-short-deferral', async (s) => {
    const hold = join(s.root, 'tool-hold');
    writeFileSync(hold, '');
    s.useStub();
    const fixture = toolCallJournal(s.root, 'tool-call', 'artifact_list');
    const sent = async (_page: Page, at: AppSessionId) => void (await expect.poll(() => s.journal(at).some(isToolCall), { timeout: 30_000, message: 'the engine sent the call, gated (not yet in flight)' }).toBe(true));
    const { pid, id, engine } = await keptMidTurn(s, { env: { MAWS_E2E_TOOL_HOLD: hold, MAWS_E2E_HANDOVER_RACE: '1' }, fixture, prompt: 'turn 1', midTurn: sent });

    const run = await s.launch({ MAWS_E2E_BUILD_ID: 'stale' });
    await expect.poll(() => s.log().includes('e2e: the handover waits for a call to start before its freeze'), { timeout: 60_000, message: 'host.log: the update asked at the quiet report' }).toBe(true);
    // the ask opened the race's gate: the call starts between the quiet report and the freeze
    await expect.poll(() => s.log().includes('handover armed: 1 hosted rows frozen, 1 calls in flight'), { timeout: 30_000, message: 'host.log: frozen with the call in flight' }).toBe(true);
    const frozenAt = Date.now();
    const daemon = s.daemonLock()!.pid; // the update's mawsd, holding the app's hello
    await expect.poll(() => s.log().includes('the handover defers: 1 calls in flight'), { timeout: 30_000, message: 'host.log: the handover defers' }).toBe(true);
    await expect(banner(run.page, WAITING_FOR_LIST), 'the waiting copy, from mawsd’s report').toHaveCount(1, { timeout: 15_000 });
    while (Date.now() - frozenAt < 25_000) await new Promise((r) => setTimeout(r, 1_000)); // past the app's 15 s welcome bound
    expect(isAlive(daemon), 'the app never stopped the mawsd it waits on').toBe(true);
    const meanwhile = value(await invoke(run.page, 'host.status', undefined));
    expect(meanwhile.state, 'not crashed: waiting').not.toBe('crashed');
    expect(meanwhile.reason).toBeNull();

    rmSync(hold); // the call finishes on the old host; its drain settles and it leaves
    await successorOfOwnBuild(s, run.page, pid);
    await expect.poll(() => isAlive(pid), { timeout: 10_000, message: 'the old engine host is gone' }).toBe(false);
    expect(isAlive(daemon), 'the same mawsd serves the successor').toBe(true);
    await heldCallAdopted(s, run, id, engine);
    await expect(banner(run.page, WAITING_FOR_LIST)).toHaveCount(0);
    await noCrashTold(s, run);
  });
});

test('(g) an incompatible update, met by an engine host without host.holder: the banner, launches answer host_unavailable, Restart now moves to a new supervisor', async () => {
  await withScratch('incompatible', async (s) => {
    const { pid } = await keptMidTurn(s, { env: OLDER_HOST });
    const run = await s.launch({ MAWS_E2E_WIRE_MAJOR: '4' }); // P5 O1 M6: another wire major (OX1), which no hello of this one's crosses
    await expect
      .poll(async () => {
        const answer = await invoke(run.page, 'host.status', undefined);
        return answer.ok ? { state: answer.value.state, reason: answer.value.reason, waiting: answer.value.waitingLiveSessions } : null;
      }, { timeout: 30_000 })
      .toEqual({ state: 'crashed', reason: 'incompatible', waiting: 1 });
    const notice = banner(run.page, 'Updated. New sessions start once');
    await expect(notice).toContainText('Updated. New sessions start once the running one goes idle.'); // the word cut (W28)
    const refused = await invoke(run.page, 'session.launch', { spec: replaySpec(`e10-refused-${Date.now()}`, PERMISSION) });
    expect(refused.ok ? 'ok' : refused.error.code).toBe('host_unavailable');
    expect(isAlive(pid)).toBe(true);
    await notice.getByRole('button', { name: 'Restart now' }).click();
    const fresh = (await s.ready(run.page, (st) => st.supervisor!.pid !== pid)).supervisor!.pid;
    expect(fresh).not.toBe(pid);
    await expect.poll(() => isAlive(pid), { timeout: 10_000 }).toBe(false);
    await expect(notice).toHaveCount(0);
  });
});

// P5 O16 M3c (D11): across a wire major no command crosses, so the app (or `mawsd`) writes `exit {when: 'idle'}` on the
// refused link; an engine host that lists `host.holder`, asked so by a client whose hello listed it, hands over (the
// drain, the detach, the exit), and the client's next retry starts a host of its own build, which adopts the session.
test('(g) P5 O16 M3: an incompatible update with a session live: the engine host hands it over on the refused link’s exit, the successor adopts it', async () => {
  await withScratch('incompatible-handover', async (s) => {
    s.useStub();
    const { pid, id, engine, requestId } = await keptMidTurn(s);
    const run = await s.launch({ MAWS_E2E_WIRE_MAJOR: '4' });
    const moved = await s.ready(run.page, (st) => st.supervisor!.pid !== pid, 60_000);
    expect(moved).toMatchObject({ matches: 'same' });
    await expect.poll(() => isAlive(pid), { timeout: 10_000, message: 'the old engine host is gone' }).toBe(false);
    expect(s.log(), 'host.log: the refused client’s exit, read as a handover').toContain('a refused client that adopts asked the exit when idle: handing over');
    expect(s.log()).toContain('exiting (handover)');
    await adoptedThenCompleted(s, run.page, id, engine!, requestId!);
    await expect(banner(run.page, 'Updated. New sessions start once'), 'the incompatible banner is gone with the old host').toHaveCount(0);
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

// The bytes a pty's ring holds now, read as text without taking its output credit from the window that holds it.
async function ringText(page: Page, ptyId: string): Promise<string> {
  return page.evaluate(async (id) => {
    const answer = await window.maws.invoke('pty.attach', { ptyId: id as never, credit: false });
    if (!answer.ok) throw new Error(`pty.attach: ${answer.error.code}`);
    return new TextDecoder().decode((answer.value as { replay: Uint8Array }).replay);
  }, ptyId);
}

// A path as one literal /bin/sh word: a scratch root is a tmpdir path, never expanded by the shell that reads it.
const shellQuoted = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

// (h) G4, inverted (acceptance 2): the terminals belong to `mawsd`'s pty host, not the app. After a
// keep-quit the restored tab is alive, the same shell pid, and its ring holds what the shell printed while the app was
// closed; a second terminal that wrote more than the ring and the watermark (about 2 MiB) with the app closed has
// reached its end marker. The markers are computed by the shell, so the echoed command line never matches them.
// The quit's report names both shells busy only if both run their command when the guard probes them, and C9's probe
// (`pty.foreground`, the one the guard asks) reads a shell busy while node-pty's helper execs it and while a startup
// file runs a child, then idle until the shell reads the command it was given: a busy reading counts only once the
// shell has printed the command's start. So each command prints that, then holds the terminal (one job, never the
// shell itself between steps) until the case releases it after the quit, and the case quits once the guard's own report
// counts both; the output lands while no app runs.
test('(h) G4, inverted: after a keep-quit the restored terminal is the same live shell and holds what it printed while the app was closed; one that wrote past its ring reached its end', async () => {
  const WRITTEN = 3_000_000;
  await withScratch('terminal', async (s) => {
    const release = join(s.root, 'm7-release');
    const ended = [join(s.root, 'm7-closed.done'), join(s.root, 'm7-writer.done')];
    const held = `echo m7-started-$((40+2)); sh -c 'until [ -e "$1" ]; do sleep 0.1; done' release ${shellQuoted(release)}`;
    const first = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep' });
    const daemonPid = (await s.ready(first.page)).daemon!.pid;
    const id = await s.record(first.page);
    await startTurn(first.page, s, id);
    await untilRequested(first.page, id);
    await showSession(first.page, id);
    await openSurface(first.page, 'Terminal');
    const alive = async (page: Page) => value(await invoke(page, 'pty.list', undefined)).ptys.filter((p) => p.appSessionId === id && p.alive);
    let shell: Awaited<ReturnType<typeof alive>>[number] | undefined;
    await expect.poll(async () => (shell = (await alive(first.page))[0]) !== undefined, { timeout: 15_000, message: 'a shell for the session' }).toBe(true);
    const { label, ptyId, pid: shellPid } = shell!;
    await expect.poll(async () => {
      const space = value(await invoke(first.page, 'layout.get', { key: `space.${await addressed(first.page, id)}` })).value as { side: { tabs: { id: string }[] } } | null;
      return space?.side.tabs.map((t) => t.id) ?? [];
    }, { message: 'the tab reaches layout.json' }).toContain(label);
    value(await invoke(first.page, 'pty.write', { ptyId, data: `${held}; echo m7-closed-$((40+2)); : > ${shellQuoted(ended[0])}\n` }));
    const writer = value(await invoke(first.page, 'pty.spawn', { appSessionId: id, label: 'm7-writer', cwd: s.repo, cols: 80, rows: 24, shell: '/bin/sh', args: [], command: `${held}; head -c ${WRITTEN} /dev/zero | tr '\\0' x; echo; echo m7-end-$((40+2)); : > ${shellQuoted(ended[1])}` }));
    await expect.poll(async () => (await Promise.all([ptyId, writer.ptyId].map((p) => ringText(first.page, p)))).every((text) => text.includes('m7-started-42')), { timeout: 15_000, message: 'both shells started their command' }).toBe(true);
    const report = () => first.maws.app.evaluate(() => (globalThis as unknown as { __maws_quit: { report(): Promise<{ busyTerminals: number; terminalsUnknown: boolean }> } }).__maws_quit.report());
    // what the quit's line is held to below, read as the guard reads it
    await expect.poll(async () => { const r = await report(); return r.terminalsUnknown ? 'terminals unknown' : `${r.busyTerminals} busy`; }, { timeout: 15_000, message: 'the quit guard’s own report counts both shells busy' }).toMatch(/^(2 busy|terminals unknown)$/);
    await s.quit(first);
    // the two shells run a command, so the log names them; on the daemon shape they keep running and nothing is asked (P5 O3-D, Q1)
    expect(first.quitLines()).toContainEqual(expect.stringMatching(/^quit-guard: 1 mid-turn, (2 busy terminals|terminals unknown), not asked: they outlive the app$/));
    expect(isAlive(shellPid), 'the shell outlives the app').toBe(true);
    expect(isAlive(daemonPid), 'mawsd serves the terminals').toBe(true);
    writeFileSync(release, ''); // both commands run to their end with no app
    await expect.poll(() => ended.every((path) => existsSync(path)), { timeout: 60_000, message: 'both commands ended while no app runs' }).toBe(true);

    const second = await s.launch();
    expect((await s.ready(second.page)).daemon!.pid, 'the same mawsd').toBe(daemonPid);
    const ptys = await alive(second.page);
    expect(ptys.find((p) => p.ptyId === ptyId)?.pid, 'the restored terminal’s shell is the same process').toBe(shellPid);
    const written = ptys.find((p) => p.ptyId === writer.ptyId);
    expect(written?.pid, 'the writer’s shell is alive').toBe(writer.pid);
    expect(written!.offset, 'it wrote more than the ring and the watermark while the app was closed').toBeGreaterThan(WRITTEN);
    expect(await ringText(second.page, writer.ptyId), 'and reached its end marker').toContain('m7-end-42');
    expect(await ringText(second.page, ptyId), 'what the shell printed while the app was closed').toContain('m7-closed-42');
    await showSession(second.page, id);
    await openSurface(second.page, 'Terminal');
    const region = surface(second.page, 'terminal');
    // UX wave U8b: a terminal is a tab of the side column's strip (no strip of the tool's own); the body is the tab in view
    await expect(sideColumn(second.page).locator(`[data-side-strip] [data-tab-id="${label}"]`)).toBeVisible({ timeout: 15_000 });
    const restored = region.locator('[data-terminal-id]:visible');
    await expect(restored).toHaveCount(1, { timeout: 15_000 });
    // the restored terminal shows it: its emulator's buffer, read through the page's terminals seam (it draws on a canvas)
    const terminalId = (await restored.getAttribute('data-terminal-id'))!;
    await expect.poll(() => second.page.evaluate((tid) => (window as unknown as { __maws_terminals: { lines(id: string): string[] | null } }).__maws_terminals.lines(tid), terminalId), { timeout: 15_000, message: 'the restored terminal renders what the shell printed while the app was closed' }).toContain('m7-closed-42');
    await expect(region.getByRole('status', { name: 'previous shell' }), 'no lost-shell line: the shell is the same').toHaveCount(0);
    expect(second.maws.consoleErrors()).toEqual([]);
  });
});

// ---- P3-A M5: the detached document channel ------------------------------------------------------------------------

// One request to the supervisor as a client of its own, while no app runs: the hello (the token from the profile, this
// build's wire), the request, its answer, the close. It stands in for a session's tool call, which reaches the store
// in the supervisor with no main at all.
// The stand-in is a client of `mawsd`'s engine-host relay (its token), as the app is: the engine host
// has one client, `mawsd`, and a second would replace it.
async function attentionWithNoApp(s: Scratch): Promise<AttentionItem[]> {
  const reached = await reachMachine(daemonPaths(s.userData), { build: 'e2e-second-client' });
  if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
  try {
    const answer = await reached.link.request('attention.list', undefined);
    if (!answer.ok) throw new Error(`attention.list: ${answer.error.code} ${answer.error.message}`);
    return answer.value as AttentionItem[];
  } finally {
    reached.link.close();
  }
}

async function askWithNoApp(s: Scratch, name: string, input: unknown): Promise<unknown> {
  const socketPath = s.daemonSockets()['engine-host'];
  const token = readFileSync(s.daemonFile('mawsd.token'), 'utf8').trim();
  const socket = createConnection(socketPath);
  try {
    await new Promise<void>((resolve, reject) => socket.once('connect', resolve).once('error', reject));
    const lines: { t: string; id?: string; ok?: boolean; value?: unknown; error?: unknown }[] = [];
    let buffered = '';
    socket.on('data', (chunk) => {
      buffered += String(chunk);
      for (let at = buffered.indexOf('\n'); at >= 0; at = buffered.indexOf('\n')) {
        lines.push(JSON.parse(buffered.slice(0, at)));
        buffered = buffered.slice(at + 1);
      }
    });
    // P5 O3-D: the stand-in runs no spine of its own, so its hello says so (`mawsd` refuses one that does not);
    // P5 O4 M2: nor connectors of its own (D11: `mawsd` refuses an app's hello that lists machine.spine without machine.connectors)
    const capabilities = [MACHINE_SPINE_CAPABILITY, CONNECTORS_CLIENT_CAPABILITY];
    socket.write(`${JSON.stringify({ t: 'hello', protocol: SOCKET_PROTOCOL, token, minor: WIRE_MINOR, build: 'e2e-session-stand-in', capabilities, appPid: process.pid })}\n`);
    await expect.poll(() => lines[0]?.t, { message: 'the supervisor welcomes a client with no app running' }).toBe('welcome');
    socket.write(`${JSON.stringify({ t: 'req', id: 'm5', name, input })}\n`);
    await expect.poll(() => lines.some((line) => line.t === 'res' && line.id === 'm5'), { message: `${name} is answered` }).toBe(true);
    const answer = lines.find((line) => line.t === 'res' && line.id === 'm5')!;
    if (!answer.ok) throw new Error(`${name} failed: ${JSON.stringify(answer.error)}`);
    return answer.value;
  } finally {
    socket.end();
  }
}

test('(i) P3-A M5: a document edited while no app runs reads at its new revision through main’s relay, syncs back, and survives a kill -9 of the supervisor mid-edit', async () => {
  await withScratch('documents', async (s) => {
    const first = await s.launch();
    const pid = (await s.ready(first.page)).supervisor!.pid;
    await seamReady(first.page);
    const { artifact } = value(await invoke(first.page, 'artifacts.create', { kind: 'document', title: 'Kept document' }));
    const one = documents(first.page);
    const opened = await one.open(artifact.id); // through main's relay over the socket's document channel
    await one.insertText(opened, 0, 'human;');
    await expect.poll(async () => (await one.state(opened)).unsaved, { message: 'the relayed edit is acknowledged' }).toBe(0);

    // Every window and main itself go; the supervisor serves on, and a session writes to the document.
    await s.killApp(first);
    expect(isAlive(pid), 'the supervisor outlives the app').toBe(true);
    const written = (await askWithNoApp(s, 'artifacts.testWrite', { artifactId: artifact.id, opId: 'm5-absent', appSessionId: 'app-e2e-session', ops: [{ op: 'insertText', index: 0, text: 'agent;' }] })) as { revision: number };

    // The next launch reaches the same supervisor: the list shows the new revision, a relayed replica the content.
    const second = await s.launch();
    expect((await s.ready(second.page)).supervisor!.pid, 'the same supervisor').toBe(pid);
    const row = value(await invoke(second.page, 'artifacts.list', {})).artifacts.find((a) => a.id === artifact.id);
    expect(row?.revision).toBe(written.revision);
    await seamReady(second.page);
    const two = documents(second.page);
    const replica = await two.open(artifact.id);
    expect((await two.json(replica)).text).toBe('agent;human;');
    await two.insertText(replica, 'agent;human;'.length, 'back;');
    await expect.poll(async () => (await two.state(replica)).unsaved, { message: 'the edit syncs back' }).toBe(0);
    const reader = await two.open(artifact.id);
    expect((await two.json(reader)).text).toBe('agent;human;back;');
    await two.close(reader);

    // A kill -9 of the supervisor while the window types through the relay: main starts a new one, and every edit the
    // window was told is durable is there. The typer is closed at once, so nothing it re-sends could hide a loss.
    const start = (await two.state(replica)).revision;
    await two.startTyping(replica, 'k', 5);
    await expect.poll(async () => (await two.state(replica)).revision, { message: 'the typing is being acknowledged' }).toBeGreaterThan(start + 20);
    process.kill(pid, 'SIGKILL');
    const { typed, acked } = await two.stopTyping(replica);
    await two.close(replica);
    expect(acked).toBeGreaterThan(0);
    expect(typed).toBeGreaterThanOrEqual(acked);
    const next = (await s.ready(second.page, (status) => status.supervisor!.pid !== pid)).supervisor!.pid;
    expect(next).not.toBe(pid);
    const after = await two.open(artifact.id);
    const text = (await two.json(after)).text;
    expect(text.startsWith('agent;human;back;')).toBe(true);
    const lost = Array.from({ length: acked }, (_, i) => `k${i};`).filter((token) => !text.includes(token));
    expect(lost, 'every acknowledged keystroke survived the kill').toEqual([]);
    expect(second.maws.consoleErrors()).toEqual([]);
  });
});

// ---- P3-L M7: the library after a detached edit ---------------------------------------------------------------------

// Main's library row of an artifact (its derived index) and the host's own row, to compare revisions.
const libraryRow = async (page: Page, artifactId: string) => value(await invoke(page, 'library.get', { artifactId })).row;
const hostRow = async (page: Page, artifactId: string) => value(await invoke(page, 'artifacts.get', { artifactId })).artifact;
const searched = async (page: Page, query: string) => value(await invoke(page, 'library.list', { filter: { query } })).rows.map((row) => row.title);

test('(j) P3-L M7: the library is right after a detached edit: what a kept session wrote while the app had quit is listed and searchable at the next launch', async () => {
  await withScratch('library', async (s) => {
    // the first run: a session kept mid-turn, and the library indexing what the owner and that session made
    const first = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep' });
    const pid = (await s.ready(first.page)).supervisor!.pid;
    const id = await s.record(first.page);
    await startTurn(first.page, s, id);
    await untilRequested(first.page, id);
    const { artifact: notes } = value(await invoke(first.page, 'artifacts.create', { kind: 'document', title: 'Field notes' }));
    const { artifact: doomed } = value(await invoke(first.page, 'artifacts.create', { kind: 'document', title: 'Doomed draft' }));
    value(await invoke(first.page, 'artifacts.testWrite', { artifactId: notes.id, opId: 'lib-before', appSessionId: id, ops: [{ op: 'insertText', index: 0, text: 'The heron counts start at dawn.' }] }));
    await expect.poll(() => searched(first.page, 'heron'), { timeout: 15_000, message: 'the first run indexed the notes’ text' }).toEqual(['Field notes']);
    const before = (await libraryRow(first.page, notes.id))!;
    expect((await libraryRow(first.page, doomed.id))?.title).toBe('Doomed draft');
    await s.quit(first);
    expect(first.quitLines()).toContain(keptQuitLine());
    expect(isAlive(pid), 'the supervisor outlives the app').toBe(true);

    // while no window and no main exist, the session's stand-in edits the notes, makes a report and deletes the draft
    const edited = (await askWithNoApp(s, 'artifacts.testWrite', { artifactId: notes.id, opId: 'lib-away-1', appSessionId: id, ops: [{ op: 'insertText', index: 0, text: 'An okapi crossed the trail. ' }] })) as { revision: number };
    expect(edited.revision).toBeGreaterThan(before.revision);
    const { artifact: report } = (await askWithNoApp(s, 'artifacts.create', { kind: 'document', title: 'Away report' })) as { artifact: { id: string } };
    const reported = (await askWithNoApp(s, 'artifacts.testWrite', { artifactId: report.id, opId: 'lib-away-2', appSessionId: id, ops: [{ op: 'insertText', index: 0, text: 'A narwhal tally, written while MAWS was closed.' }] })) as { revision: number };
    await askWithNoApp(s, 'artifacts.delete', { artifactId: doomed.id });

    // the next launch reaches the same supervisor; main's index, reconciled at the connection, holds the host's state
    const second = await s.launch();
    expect((await s.ready(second.page)).supervisor!.pid, 'the same supervisor').toBe(pid);
    const { page } = second;
    await expect.poll(async () => (await libraryRow(page, notes.id))?.revision, { timeout: 15_000, message: 'the notes at the revision written while away' }).toBe(edited.revision);
    expect((await hostRow(page, notes.id))?.revision).toBe(edited.revision);
    await expect.poll(async () => (await libraryRow(page, report.id))?.revision, { message: 'the report made while away' }).toBe(reported.revision);
    expect(await libraryRow(page, doomed.id), 'the draft deleted while away is gone from the library').toBeNull();
    // the session is each one's last editor (the test writer links no session: a link comes from a session's own create
    // or tool write, which no IPC stand-in can make)
    for (const artifactId of [notes.id, report.id]) expect((await libraryRow(page, artifactId))?.lastEditor).toEqual({ kind: 'session', appSessionId: id });

    // the Artifacts tab shows it: the rows, the words written while away found, the deleted draft absent
    await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
    const library = page.locator('[data-library]');
    const titles = () => ownTitles(page, library); // without the seeded design systems (P3-D)
    await expect.poll(titles, { timeout: 15_000 }).toEqual(['Away report', 'Field notes']);
    const search = library.getByRole('searchbox', { name: 'Search artifacts' });
    await search.fill('okapi');
    await expect.poll(titles, { timeout: 15_000, message: 'the words written while away are searchable' }).toEqual(['Field notes']);
    await search.fill('narwhal');
    await expect.poll(titles, { timeout: 15_000 }).toEqual(['Away report']);
    await search.fill('heron');
    await expect.poll(titles).toEqual(['Field notes']);
    await search.fill('Doomed');
    await expect(library.getByText('No artifacts match “Doomed”.')).toBeVisible();
    expect(second.maws.consoleErrors()).toEqual([]);
  });
});

// ---- P5 O2 M7: the daemon shape's own cases --------------------------------------------------------------------------

test('(l) P5 O2 M7: a kill -9 of mawsd mid-turn: the app’s transport starts a new one; the engine host and the turn go on, the permission card once, no input twice', async () => {
  await withScratch('mawsd-kill', async (s) => {
    const run = await s.launch();
    const { page } = run;
    const before = await s.ready(page);
    const [daemonPid, enginePid] = [before.daemon!.pid, before.supervisor!.pid];
    const id = await s.record(page);
    await showSession(page, id);
    await startTurn(page, s, id);
    const requested = await untilRequested(page, id);
    await expect.poll(async () => (await pendingPermissions(page, id)).length, { message: 'the request’s card' }).toBe(1);

    process.kill(daemonPid, 'SIGKILL');
    await expect.poll(() => isAlive(daemonPid)).toBe(false);
    const after = await s.ready(page, (st) => st.daemon!.pid !== daemonPid);
    expect(after.supervisor!.pid, 'the engine host is the same process').toBe(enginePid);
    expect(s.daemonLock()?.pid, 'the new mawsd holds the lock').toBe(after.daemon!.pid);
    expect(await statusOf(page, id), 'the session is live, mid-turn').toMatchObject({ process: 'ready', turn: expect.anything() });
    await new Promise((r) => setTimeout(r, 1_000)); // a duplicate would have landed by now
    expect((await pendingPermissions(page, id)).map((i) => i.request.requestId), 'the card shows once').toEqual([requested.requestId]);
    expect((await eventsOf(page, id)).filter((e) => e.kind === 'permission.requested'), 'one request event').toHaveLength(1);

    value(await invoke(page, 'session.answer', { appSessionId: id, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }));
    await expect.poll(async () => (await statusOf(page, id)).turn === null && (await eventsOf(page, id)).some((e) => e.kind === 'turn.ended'), { timeout: 60_000, message: 'the turn completes' }).toBe(true);
    const out = s.journal(id).filter((r) => r.direction === 'out');
    expect(out.filter((r) => r.frame.type === 'user'), 'the prompt was written once').toHaveLength(1);
    expect(out.filter((r) => r.frame.type === 'control_response' && JSON.stringify(r.frame).includes('"behavior"')), 'the answer was written once').toHaveLength(1);
    const ids = (await eventsOf(page, id)).map((e) => e.id);
    expect(new Set(ids).size, 'no event twice').toBe(ids.length);
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

// P5 O16 M3c (M3; D9, D56; acceptance 1's engine-host case): `mawsd restart --engine-host` mid-turn, on the daemon shape
// alone. The session resumes the seeded record (its fixture carries the record's engine session id, so the record, its
// transcript and the engine host's binding name one session), shown in a tab so main's interest holds it, on the stub
// with its background child (`sleep`) and its stdin count. The CLI's restart hands the session over (a pending
// permission is no call in flight, so the drain settles at once); the successor adopts it: the engine host's pid
// changes, the session's and the child's do not, the card shows once, the turn completes, and at the stub's exit its
// own count says the prompt reached it once. #419: the adopted session's subagent listing still updates, since the
// successor hears main's interest again on its fresh link (mawsd's `sendInterest(true)`), an agent written before the
// restart and one after each told to the window as the listing changes.
test('(o) P5 O16 M3: mawsd restart --engine-host mid-turn: the turn completes, the card once, the prompt applied once, the child’s pid unchanged, the subagent listing still updates', async () => {
  await withScratch('restart-engine-host', async (s) => {
    s.useStub({ spawnChild: true, countStdin: true });
    const run = await s.launch();
    const { page } = run;
    const before = await s.ready(page);
    const [daemonPid, old] = [before.daemon!.pid, before.supervisor!.pid];
    const id = await s.record(page);
    await showSession(page, id);
    await page.evaluate((id) => {
      const seen: string[][] = [];
      (window as unknown as { __o16agents: string[][] }).__o16agents = seen;
      window.maws.on('fs.subagentsChanged', (payload) => {
        if (payload.appSessionId === id) seen.push(payload.agents.map((agent) => agent.agentId));
      });
    }, id);
    const listings = () => page.evaluate(() => (window as unknown as { __o16agents: string[][] }).__o16agents);
    await s.launchSession(page, id, s.asOwnSession(PERMISSION), { cwd: s.repo, resume: { sessionId: s.engineId as never, fork: false }, sessionId: null });
    value(await invoke(page, 'session.send', { appSessionId: id, content: PROMPT }));
    const requested = await untilRequested(page, id);
    await expect.poll(async () => (await pendingPermissions(page, id)).length, { message: 'the request’s card' }).toBe(1);
    const status = await statusOf(page, id);
    expect(status.engineSessionId, 'the record’s own engine session').toBe(s.engineId);
    const engine = status.pid!;
    let child = 0;
    await expect.poll(() => (child = Number(/^stub-engine child (\d+)$/.exec(s.stderrOf(id).find((l) => l.startsWith('stub-engine child ')) ?? '')?.[1] ?? 0)), { message: 'the stub’s background child' }).toBeGreaterThan(0);
    expect(Number(ps(child, 'ppid')), 'the child is the engine’s').toBe(engine);
    // #419's control: the listing updates on this host
    s.writeAgent('o16before');
    await expect.poll(async () => (await listings()).some((agents) => agents.includes('o16before')), { timeout: 30_000, message: 'the first agent reaches the window' }).toBe(true);

    // a link mawsd is recycling refuses the restart for that moment ("restarting; it cannot hand over"), so it is asked again
    let restarted = await s.mawsd(['restart', '--engine-host']);
    for (let tries = 1; tries < 3 && restarted.status !== 0 && restarted.stderr.includes('cannot hand over'); tries++) {
      await new Promise((r) => setTimeout(r, 2_000));
      restarted = await s.mawsd(['restart', '--engine-host']);
    }
    expect(restarted, 'mawsd restart --engine-host').toMatchObject({ status: 0 });
    const said = /^engine host restarted: pid (\d+), 1 sessions adopted$/m.exec(restarted.stdout);
    expect(said, `the CLI's answer: ${restarted.stdout}${restarted.stderr}`).not.toBeNull();
    const after = await s.ready(page, (st) => st.supervisor!.pid !== old);
    expect(after.supervisor!.pid, 'the engine host the CLI named').toBe(Number(said![1]));
    expect(after.daemon!.pid, 'the same mawsd').toBe(daemonPid);
    expect(isAlive(old), 'the old engine host is gone').toBe(false);
    expect(after.lastExit, 'no unexpected exit').toBeNull();
    expect(s.log()).toContain('exiting (handover)');
    expect(isAlive(child), 'the background child lives').toBe(true);
    expect(Number(ps(child, 'ppid')), 'still the same engine’s').toBe(engine);
    expect((await s.mawsd(['status'])).stdout, 'mawsd status: the session host, adopted').toContain('session hosts  1 (adopted 1, failed 0)');
    // #419: an agent written after the handover is told with the one before it
    s.writeAgent('o16after');
    await expect.poll(async () => (await listings()).some((agents) => agents.includes('o16before') && agents.includes('o16after')), { timeout: 45_000, message: 'the adopted session’s listing updates' }).toBe(true);

    await adoptedThenCompleted(s, page, id, engine, requested.requestId);
    // the stub's own count, at its exit: the frames it read on stdin, the prompt among them once
    expect(value(await invoke(page, 'session.stop', { appSessionId: id, reason: 'stop' }))).toMatchObject({ exited: true });
    await expect.poll(() => s.stderrOf(id).find((l) => l.startsWith('stub-engine stdin ')), { timeout: 15_000, message: 'the stub’s stdin count' }).toMatch(/^stub-engine stdin \d+ frames, 1 user$/);
    await expect.poll(() => isAlive(child), { timeout: 10_000, message: 'the child ends with the stub' }).toBe(false);
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

// Acceptance 3 (P5 §2's release rule, M2): with the app open the engine host releases an idle session no client holds
// interest in, and only that one. A session in a tab is held by main's interest (perf-under-load M14: on screen in the
// focused window, attention holds it; case (n) has one in a background tab released); one marked Keep running by its mark;
// one whose `<cwd>/.claude/scheduled_tasks.json` lists a durable job its lineage created (P5 Decision Logs 46 and 47;
// the probe's recordings, replayed, with the file their `durable_file` row recorded) by that job, freshly launched and
// resumed. The untabbed control shows the release ran in the window the others were watched through.
test('(m) P5 O2 M7: with the app open, an idle session with no tab is released; one in a tab, one kept running and one holding a durable cron (fresh and resumed) are not', async () => {
  const IDLE_MS = 5_000;
  const DURABLE = 'spikes/protocol-probe/fixtures/p5/p5-o2-stop-crons-durable.jsonl';
  const RESUMED = 'spikes/protocol-probe/fixtures/p5/p5-o2-stop-crons-durable-resume.jsonl';
  const rowsOf = (fixture: string) => readFileSync(join(REPO_ROOT, fixture), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as JournalRow);
  const recorded = rowsOf(DURABLE).find((r) => r.direction === 'meta' && r.frame.event === 'durable_file')!.frame.content;
  const engineSessionId = rowsOf(RESUMED).find((r) => r.direction === 'in' && typeof r.frame.session_id === 'string')!.frame.session_id as string;
  const released = (s: Scratch, id: string) => s.journal(id).find((r) => r.direction === 'meta' && r.frame.event === 'exit');
  await withScratch('interest', async (s) => {
    mkdirSync(join(s.repo, '.claude'), { recursive: true });
    writeFileSync(join(s.repo, '.claude', 'scheduled_tasks.json'), `${JSON.stringify(recorded, null, 2)}\n`);
    s.useStub(); // O16 M2b: every session of the case on the stub engine under a session host
    const run = await s.launch({ MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS) });
    const { page } = run;
    await s.ready(page);
    const fixture = turnsJournal(s.root, 'interest', 1);
    const stamp = Date.now();
    // a launch of the replay and its prompt, played to its turn's end (unpaced, a turn may open and end between reads)
    const played = async (id: AppSessionId, replay: string, prompt: string) => {
      await s.launchSession(page, id, replay, { cwd: s.repo });
      value(await invoke(page, 'session.send', { appSessionId: id, content: prompt }));
      await expect.poll(async () => (await eventsOf(page, id)).some((e) => e.kind === 'turn.ended'), { timeout: 30_000, message: `${id}'s turn ends` }).toBe(true);
    };
    const tabbed = await s.record(page);
    await showSession(page, tabbed);
    await attend(run.maws); // on screen in the focused window: attended
    await played(tabbed, fixture, 'turn 1');
    const untabbed = `m7-untabbed-${stamp}` as AppSessionId;
    await played(untabbed, fixture, 'turn 1');
    const kept = `m7-kept-${stamp}` as AppSessionId;
    await s.launchSession(page, kept, fixture, { cwd: s.repo });
    value(await invoke(page, 'session.setKeep', { appSessionId: kept, keep: true })); // before its turn can make it eligible
    value(await invoke(page, 'session.send', { appSessionId: kept, content: 'turn 1' }));
    const durable = `m7-durable-${stamp}` as AppSessionId;
    await played(durable, DURABLE, firstPrompt(DURABLE));
    const resumed = `m7-resumed-${stamp}` as AppSessionId;
    await s.launchSession(page, resumed, RESUMED, { cwd: s.repo, resume: { sessionId: engineSessionId as never, fork: false }, sessionId: null });
    const all = [tabbed, untabbed, kept, durable, resumed];
    await expect.poll(async () => (await Promise.all(all.map((id) => statusOf(page, id)))).every((st) => st.turn === null), { timeout: 30_000, message: 'every turn has ended' }).toBe(true);

    await expect.poll(() => released(s, untabbed)?.frame.reason, { timeout: IDLE_MS + 20_000, message: 'the untabbed session is released as idle' }).toBe('idle');
    await new Promise((r) => setTimeout(r, IDLE_MS + 2_000)); // past the idle time again: anything due has gone
    for (const [id, why] of [[tabbed, 'in a tab'], [kept, 'kept running'], [durable, 'holding a durable cron'], [resumed, 'resumed, holding a durable cron']] as const) {
      expect(released(s, id), `the session ${why} is not released`).toBeUndefined();
      expect((await statusOf(page, id)).process, `the session ${why} is live`).toBe('ready');
    }
    expect((await statusOf(page, kept)).kept, 'the mark').toBe(true);
    for (const id of [durable, resumed]) {
      const st = await statusOf(page, id);
      expect(st.work?.crons.map((c) => c.id), 'the durable job, read from the file').toEqual(['efd35f19']);
      expect(st.keepAlive).toContain('background_tasks');
    }

    // O16 M5 (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, acceptance 2): the release armed through the gate. Three
    // more sessions with no tab, each with a fake observer (the sminos bridge's stand-in) on the engine host's gate.sock,
    // held by the keep mark until the observer has said hello, then let go together.
    const gatePath = (await s.ready(page, (st) => typeof st.supervisor?.holder?.gate === 'string')).supervisor!.holder!.gate!;
    const observers: FakeObserver[] = [];
    try {
      const watched = async (name: string, beat: boolean) => {
        const id = `m7-${name}-${stamp}` as AppSessionId;
        await s.launchSession(page, id, fixture, { cwd: s.repo });
        value(await invoke(page, 'session.setKeep', { appSessionId: id, keep: true }));
        const observer = await FakeObserver.connect(gatePath);
        observers.push(observer);
        observer.hello((await statusOf(page, id)).engineSessionId!, { pid: null, childPid: null });
        await observer.next('welcome', 10_000);
        if (beat) observer.beat(5_000); // the bridge's heartbeat
        await expect.poll(async () => (await statusOf(page, id)).reap?.observer, { message: `${name}: the observer in the status` }).toBe('healthy');
        return { id, observer };
      };
      const armed = await watched('armed', true);
      const turned = await watched('turned', true);
      const silent = await watched('silent', false);
      const acknowledged = await watched('acknowledged', true); // kept until its own scene, below
      for (const { id } of [armed, turned, silent]) value(await invoke(page, 'session.setKeep', { appSessionId: id, keep: false }));
      // armed: the arm comes before any signal; the release follows the scene's armed
      const arm = await armed.observer.next('arm', IDLE_MS + 15_000);
      expect(arm).toMatchObject({ t: 'arm', leaseMs: 10_000 });
      expect(released(s, armed.id), 'no signal before armed').toBeUndefined();
      armed.observer.send({ t: 'armed', fence: arm.fence as number });
      await expect.poll(() => released(s, armed.id)?.frame.reason, { timeout: 20_000, message: 'the armed session is released as idle' }).toBe('idle');
      // turned: a turn after the arm is answered proceed; the session stays live for another period
      const turnArm = await turned.observer.next('arm', IDLE_MS + 15_000);
      turned.observer.send({ t: 'turn', fence: turnArm.fence as number, origin: 'query' });
      expect(await turned.observer.next('proceed', 5_000)).toEqual({ t: 'proceed', fence: turnArm.fence });
      await new Promise((r) => setTimeout(r, IDLE_MS));
      expect(released(s, turned.id), 'the session whose turn proceeded is not released').toBeUndefined();
      expect((await statusOf(page, turned.id)).process).toBe('ready');
      // silent: once its silence passes the window the session is held, past two periods
      await expect.poll(async () => (await statusOf(page, silent.id)).work?.unknown, { timeout: 30_000, message: 'the silent observer holds its session' }).toBe('observer_unhealthy');
      await new Promise((r) => setTimeout(r, 2 * IDLE_MS + 1_000));
      expect(released(s, silent.id), 'the session whose observer went silent is not released').toBeUndefined();
      expect((await statusOf(page, silent.id)).process).toBe('ready');
      // acknowledged: a turn after the observer's armed, before any signal, is answered proceed and the reap is
      // cancelled. A healthy observer's armed within the lease less its margin is signalled in the same step, so the
      // window the design makes real is the renewal (D53, the gate fixture's `armed-renewing-turn-proceed`). An armed
      // after the lease less its margin and before the lease ends is renewed with the same fence, and the turn lands
      // while the host awaits the renewal's armed. The renewal is what shows the host took the armed.
      value(await invoke(page, 'session.setKeep', { appSessionId: acknowledged.id, keep: false }));
      const ackArm = await acknowledged.observer.next('arm', IDLE_MS + 15_000);
      const armSeen = Date.now(); // the host's lease runs from its send, a little earlier
      const leaseMs = ackArm.leaseMs as number;
      // armed 600 ms before the lease ends: past the lease less reap.ts's LEASE_MARGIN_MS (1 s), 400 ms into the window
      await new Promise((r) => setTimeout(r, armSeen + leaseMs - 600 - Date.now()));
      expect(released(s, acknowledged.id), 'no signal before armed').toBeUndefined();
      acknowledged.observer.send({ t: 'armed', fence: ackArm.fence as number });
      expect(await acknowledged.observer.next('arm', 2_000), 'the late armed is taken and the arm renewed').toEqual({ t: 'arm', fence: ackArm.fence, leaseMs });
      acknowledged.observer.send({ t: 'turn', fence: ackArm.fence as number, origin: 'query' });
      expect(await acknowledged.observer.next('proceed', 5_000)).toEqual({ t: 'proceed', fence: ackArm.fence });
      expect(await acknowledged.observer.next('disarm', 5_000), 'the reap is cancelled').toEqual({ t: 'disarm', fence: ackArm.fence });
      await new Promise((r) => setTimeout(r, IDLE_MS));
      expect(released(s, acknowledged.id), 'the session whose turn proceeded after its armed is not released').toBeUndefined();
      expect((await statusOf(page, acknowledged.id)).process).toBe('ready');
    } finally {
      for (const observer of observers) if (!observer.isClosed) await observer.close();
    }
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

// turnsJournal's journal with bash-context-echoed's assistant message (seq 26) before each turn's result, re-addressed to
// the journal's session and turn: a reply the transcript draws.
function withReply(path: string): string {
  type Row = { seq: number; direction: 'in' | 'out' | 'meta'; at: string; frame: Record<string, unknown> };
  const rowsOf = (file: string) => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Row);
  const rows = rowsOf(path);
  const assistant = rowsOf(join(REPO_ROOT, 'spikes/protocol-probe/fixtures/pass2/bash-context-echoed.jsonl')).find((row) => row.seq === 26)!.frame;
  const out: Row[] = [];
  for (const row of rows) {
    if (row.frame.type === 'result') {
      const { session_id, user_message_uuid, user_message_uuids } = row.frame;
      out.push({ ...row, frame: { ...assistant, session_id, user_message_uuid, user_message_uuids, uuid: `60000000-0000-4000-8000-${String(out.length).padStart(12, '0')}` } });
    }
    out.push(row);
  }
  writeFileSync(path, out.map((row, k) => JSON.stringify({ ...row, seq: rows[0]!.seq + k })).join('\n') + '\n');
  return path;
}

// perf-under-load M14 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3, Acceptance 1): with the app
// open on a laptop, interest no longer holds a session; attention does. The session on screen in the focused window
// (`attend`: the native window's focus) stays live however long it is idle; once a New chat takes the front its tab is
// a background tab, and it is released after its idle time and the attention's grace (shortened here), its engine
// gone, and shows the mark; back in front, the first keystroke in its composer starts it before Send, and Send's reply
// shows in its tab. The journal's turn answers with bash-context-echoed's assistant text (seq 26), which each launch
// replays, so the resumed launch's reply is the transcript's second.
test('(n) perf-under-load M14: the session on screen stays live; idle in a background tab it is released and marked; the first keystroke starts it and Send answers', async () => {
  const IDLE_MS = 5_000;
  const exits = (s: Scratch, id: string) => s.journal(id).filter((r) => r.direction === 'meta' && r.frame.event === 'exit');
  await withScratch('attention', async (s) => {
    s.useStub();
    s.trustRepo(); // its resume, as any resume, runs only in a trusted directory
    const run = await s.launch({ MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS), MAWS_E2E_ATTENTION_GRACE_MS: '1000' });
    const { page } = run;
    await s.ready(page);
    const REPLY = 'MAWS_BASH_8823';
    const fixture = withReply(turnsJournal(s.root, 'attention', 1));
    const id = await s.record(page);
    await showSession(page, id);
    await attend(run.maws);
    await s.launchSession(page, id, fixture, { cwd: s.repo });
    value(await invoke(page, 'session.send', { appSessionId: id, content: 'turn 1' }));
    await expect.poll(async () => (await eventsOf(page, id)).some((e) => e.kind === 'turn.ended'), { timeout: 30_000, message: 'its turn ends' }).toBe(true);

    // attended: on screen in the focused window, past twice its idle time
    await new Promise((r) => setTimeout(r, 2 * IDLE_MS + 2_000));
    expect(exits(s, id), 'the session on screen is not released').toEqual([]);
    expect((await statusOf(page, id)).process).toBe('ready');
    const transcript = page.locator('[data-region="main"]');
    await expect(transcript.getByText(REPLY, { exact: true }), 'the reply shows in its tab').toHaveCount(1);
    const { pid } = await statusOf(page, id);
    expect(pid, 'a live engine has a pid').not.toBeNull();

    // a New chat in front: the session's tab is in its own space, not on screen, and it is released as idle
    await newChatTab(page, s.repo);
    await expect.poll(() => exits(s, id).at(-1)?.frame.reason, { timeout: IDLE_MS + 20_000, message: 'the session in a background tab is released as idle' }).toBe('idle');
    const row = await rowOf(page, id);
    await expect(row.locator('[data-released-mark]')).toHaveAttribute('title', /while idle/);
    await expect.poll(() => isAlive(pid!), { timeout: 10_000, message: 'the released engine is gone' }).toBe(false);
    const { launchId, engineSessionId } = await statusOf(page, id);
    s.stubResume(engineSessionId!, fixture); // the resume's journal, under the engine session the record holds

    // its tab in front again: the first keystroke starts it, before anything is sent
    await showSession(page, id);
    const message = transcript.getByRole('textbox', { name: 'Message' });
    await message.click();
    await page.keyboard.type('t');
    await expect.poll(async () => { const st = await statusOf(page, id); return st.launchId !== launchId && st.process !== 'exited'; }, { timeout: 30_000, message: 'the first keystroke starts the session' }).toBe(true);
    await expect.poll(async () => (await statusOf(page, id)).process, { timeout: 30_000, message: 'the resumed session is ready' }).toBe('ready');
    const resumed = (await statusOf(page, id)).launchId;
    const ofResumed = async () => (await eventsOf(page, id)).filter((e) => e.id.startsWith(`${id}:${resumed}:`)); // ids embed the launch (normalizer.ts)
    expect((await ofResumed()).some((e) => e.kind === 'user.message'), 'nothing is sent by the keystroke').toBe(false);
    await page.keyboard.type('urn 1');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await ofResumed()).some((e) => e.kind === 'turn.ended'), { timeout: 30_000, message: 'Send’s reply arrives' }).toBe(true);
    await expect(transcript.getByText(REPLY, { exact: true }), 'the resumed reply shows in the same tab').toHaveCount(2);
    expect(exits(s, id).filter((r) => r.frame.reason === 'idle'), 'released once').toHaveLength(1);
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

// MAWS #974 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-19 and DL-57): a message to a session
// MAWS released resumes it and is delivered once. sminos is a stand-in (support/held-sminos.ts) that keeps 1.81.0's
// contract: MAWS's idle release asks `release <id>` before the stop (checked), a message to the marked session is held
// and listed, and once a process of the session answers at its inbox (the stub engine's) the event is pushed there and
// taken off the listing. MAWS starts the session, once, and sends nothing; the receiving engine gets the event once.
// One case per source sminos holds for a stopped session: a peer's `say`, and a peer's `send` (what a `sminos` wake
// delivers to a stopped session). The board's waker has its own cases.
async function heldResumes(name: string, kind: 'say' | 'send'): Promise<void> {
  const IDLE_MS = 5_000;
  const exits = (s: Scratch, id: string) => s.journal(id).filter((r) => r.direction === 'meta' && r.frame.event === 'exit');
  await withScratch(name, async (s) => {
    const inbox = join(s.root, 'inbox');
    s.useStub({ inbox });
    s.trustRepo(); // the held reader's resume, as any resume, runs only in a trusted directory (it never answers a trust card)
    const sminos = standInSminos(s.root, inbox);
    try {
      const run = await s.launch({ MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS), MAWS_E2E_ATTENTION_GRACE_MS: '1000', MAWS_SMINOS_CLI: sminos.cli, SMINOS_HOME: sminos.home });
      const { page } = run;
      await s.ready(page);
      const id = await s.record(page);
      await showSession(page, id);
      const fixture = withReply(turnsJournal(s.root, name, 1));
      await s.launchSession(page, id, fixture, { cwd: s.repo });
      value(await invoke(page, 'session.send', { appSessionId: id, content: 'turn 1' }));
      await expect.poll(async () => (await eventsOf(page, id)).some((e) => e.kind === 'turn.ended'), { timeout: 30_000, message: 'its turn ends' }).toBe(true);
      const engineSessionId = (await statusOf(page, id)).engineSessionId!;
      s.stubResume(engineSessionId, fixture); // the held reader's resume plays it, under the engine session the record holds

      // released in a background tab, as M14's case (n), sminos told first
      await newChatTab(page, s.repo);
      await expect.poll(() => exits(s, id).at(-1)?.frame.reason, { timeout: IDLE_MS + 20_000, message: 'the session in a background tab is released as idle' }).toBe('idle');
      expect(sminos.releases(), 'MAWS asked sminos to hold for it before the stop').toEqual([`release ${engineSessionId}`]);
      const { launchId } = await statusOf(page, id);

      // a peer's message to it is held; MAWS starts it, and sminos delivers the event to its inbox
      const event = { session: engineSessionId, project: 'local-work', key: `peer-${kind}/7a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d:7`, kind, owed: new Date().toISOString() };
      sminos.hold(event);
      await expect.poll(async () => { const st = await statusOf(page, id); return st.launchId !== launchId && st.process === 'ready'; }, { timeout: 30_000, message: 'the held message starts the session' }).toBe(true);
      const resumed = (await statusOf(page, id)).launchId;
      const toIt = () => sminos.delivered().filter((d) => d.frame.key === event.key);
      await expect.poll(() => toIt().length, { timeout: 15_000, message: 'sminos delivers the held event to the started session' }).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 1_500)); // anything twice would land in this
      expect(toIt(), 'delivered once, to that session, as held').toEqual([{ session: engineSessionId, frame: { key: event.key, kind, project: 'local-work' } }]);
      expect(sminos.held(), 'nothing held any more').toEqual([]);
      const now = await statusOf(page, id);
      expect(now.launchId, 'started once').toBe(resumed);
      const ofResumed = (await eventsOf(page, id)).filter((e) => e.id.startsWith(`${id}:${resumed}:`)); // ids embed the launch (normalizer.ts)
      expect(ofResumed.some((e) => e.kind === 'user.message'), 'MAWS sends nothing').toBe(false);
      expect(exits(s, id).filter((r) => r.frame.reason === 'idle'), 'released once').toHaveLength(1);
      expect(run.maws.consoleErrors()).toEqual([]);
    } finally {
      sminos.stop();
    }
  }, { shortRoot: true }); // the stub engine's inbox socket lives under the root
}

test('(n″) MAWS #974: a peer’s say held for a released session starts it once, and is delivered once', () => heldResumes('held-say', 'say'));
test('(n″) MAWS #974: a peer’s send held for a released session starts it once, and is delivered once', () => heldResumes('held-send', 'send'));

// MAWS #974 (DL-19): the idle release's stop waits for sminos's mark. The stand-in holds its answer to `release <id>`
// while the scene sees the engine stay live past the idle time; answered 0, the engine stops as idle. Answered 1 (a
// refusal), nothing is stopped: the session stays live, unmarked, and is asked again at its next idle time.
async function markGatesStop(name: string, refused: boolean): Promise<void> {
  const IDLE_MS = 5_000;
  const exits = (s: Scratch, id: string) => s.journal(id).filter((r) => r.direction === 'meta' && r.frame.event === 'exit');
  await withScratch(name, async (s) => {
    const inbox = join(s.root, 'inbox');
    s.useStub({ inbox });
    const sminos = standInSminos(s.root, inbox, { answer: refused ? 1 : null });
    try {
      const run = await s.launch({ MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS), MAWS_E2E_ATTENTION_GRACE_MS: '1000', MAWS_SMINOS_CLI: sminos.cli, SMINOS_HOME: sminos.home });
      const { page } = run;
      await s.ready(page);
      const id = await s.record(page);
      await showSession(page, id);
      await s.launchSession(page, id, withReply(turnsJournal(s.root, name, 1)), { cwd: s.repo });
      value(await invoke(page, 'session.send', { appSessionId: id, content: 'turn 1' }));
      await expect.poll(async () => (await eventsOf(page, id)).some((e) => e.kind === 'turn.ended'), { timeout: 30_000, message: 'its turn ends' }).toBe(true);
      const { engineSessionId, pid } = await statusOf(page, id);
      await newChatTab(page, s.repo); // idle in a background tab
      await expect.poll(() => sminos.releases(), { timeout: IDLE_MS + 20_000, message: 'the idle release asks sminos to mark it' }).toContain(`release ${engineSessionId}`);
      await new Promise((resolve) => setTimeout(resolve, 3_000)); // the mark unanswered (refused: answered) this long
      expect(exits(s, id), refused ? 'a refused mark stops nothing' : 'nothing stops before sminos answers').toEqual([]);
      expect((await statusOf(page, id)).process).toBe('ready');
      expect(isAlive(pid!), 'the engine is live').toBe(true);
      if (refused) {
        expect(sminos.releases().filter((call) => call.endsWith('--end')), 'no mark to end').toEqual([]);
      } else {
        sminos.answer(0);
        await expect.poll(() => exits(s, id).at(-1)?.frame.reason, { timeout: 15_000, message: 'marked, it is released as idle' }).toBe('idle');
        await expect.poll(() => isAlive(pid!), { timeout: 10_000, message: 'the released engine is gone' }).toBe(false);
        expect(sminos.releases().filter((call) => call === `release ${engineSessionId}`), 'one mark').toHaveLength(1);
      }
      expect(run.maws.consoleErrors()).toEqual([]);
    } finally {
      sminos.answer(0); // a mark still waiting ends
      sminos.stop();
    }
  }, { shortRoot: true });
}

test('(n″) MAWS #974: the idle release stops nothing before sminos’s mark answers, and stops it once marked', () => markGatesStop('mark-held', false));
test('(n″) MAWS #974: a refused mark keeps the engine running', () => markGatesStop('mark-refused', true));

test('(e′) O16 M2b: the spine released just before an idle release: the release’s events load it again, and no engine host starts in place of the one that parks', async () => {
  // The race behind case (e)'s flake (hosted run 41217185059), run on purpose. Two clocks start at about the turn's end:
  // the row's idle release (the idle time) and mawsd's spine release (its quiet period, the idle time unless
  // MAWS_SPINE_QUIET_MS sets it). Here the spine's is 2 s shorter, so the spine is cold when the release's events reach
  // mawsd while the engine host, asked to exit when idle, exits. Those events load the spine again. Before #409 that
  // load's pushes (engine.configure, host.configure, fs.bind and the rest) were held by the link for the exiting host
  // and started a successor at its park. Since #409 a load the engine host's events alone caused sends a host that is
  // not ready nothing (spine-seam.ts `wanted`, spine-hosts.ts).
  const IDLE_MS = 10_000;
  const SPINE_QUIET_MS = IDLE_MS - 2_000;
  const released = (s: Scratch, id: string) => s.journal(id).find((r) => r.direction === 'meta' && r.frame.event === 'exit');
  const ended = (s: Scratch, id: string) => s.journal(id).some((r) => r.direction === 'in' && r.frame.type === 'command_lifecycle' && r.frame.state === 'completed');
  const spawns = (s: Scratch) => s.daemonLog().split('\n').filter((l) => l.includes('[hosts] spawned a supervisor'));
  const at = (line: string) => Date.parse(line.slice(0, line.indexOf(' ')));
  await withScratch('spine-race', async (s) => {
    const fixture = turnsJournal(s.root, 'spine-race', 1);
    s.useStub({ rowMs: 1500 });
    const run = await s.launch({ MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS), MAWS_SPINE_QUIET_MS: String(SPINE_QUIET_MS) });
    const status = await s.ready(run.page);
    const id = await s.record(run.page);
    await startTurn(run.page, s, id, fixture, 'turn 1');
    const hostsBefore = spawns(s); // both hosts up
    await s.killApp(run);
    expect(ended(s, id), 'the kill landed mid-turn').toBe(false);
    await expect.poll(() => ended(s, id), { timeout: 30_000, message: 'the turn goes on and ends with no app' }).toBe(true);
    await expect.poll(() => released(s, id)?.frame.reason, { timeout: IDLE_MS + 15_000, message: 'the idle row is released' }).toBe('idle');
    await parkedThenGone(s, IDLE_MS, status.supervisor!.pid, status.daemon!.pid);
    expect(spawns(s), `no host was started after the turn began${logsOf(s)}`).toEqual(hostsBefore);

    // the scene ran the race: the spine released before the row did, and the release's events loaded it again
    const release = s.log().split('\n').find((l) => l.includes('idle release of '));
    expect(release, 'host.log: the idle release').toBeDefined();
    const spine = s.daemonLog().split('\n').filter((l) => l.includes('[spine] '));
    const quiet = spine.findLast((l) => l.includes('[spine] releasing (quiet)') && at(l) < at(release!));
    expect(quiet, `the spine released on its quiet before the row's release${logsOf(s)}`).toBeDefined();
    expect(spine.some((l) => l.includes('[spine] loading (event)') && at(l) >= at(release!)), `the release's events loaded the cold spine${logsOf(s)}`).toBe(true);
  });
});

// (n) on the daemon shape (P5, a parked host's need): with the spine cold and the engine host parked, a machine.sock
// client's command that waits on the session service's boot (the boot waits for the host's first streaming) wakes the
// host and answers within the bound a discovery read keeps for the same callers (the tightest caller deadline, 10 s,
// less the answer's way back). The host it woke is asked to park by mawsd's idle clock only once the idle time has passed
// from the need, and mawsd exits once idle.
test('(n) P5: a command that waits on the engine host wakes it from its park with the spine cold, and the idle cycle still ends parked', async () => {
  const IDLE_MS = 4_000; // mawsd's idle time, the spine's host.configure (MAWS_E2E_SUPERVISOR_IDLE_MS)
  const QUIET_MS = 1_000; // the spine's quiet period (MAWS_SPINE_QUIET_MS): it releases well before the host parks
  // The need finds the host parked, or still settling its idle exit: between the close and the park the link says
  // `restarting` for one pid poll (200 ms), longer while the command's own load holds mawsd's event loop. Then the
  // supervisor holds the wake's ping and launches at the close instead of parking (the transport's `closed`, the
  // supervisor's `deliberate`). Both are the need's wake; the test cannot wait for the park without a status read,
  // which would wake the host itself.
  const NEED = /\[spine\] a command waits on the engine host, which is (?:parked|restarting): waking it/;
  const ASK = /no app and no interest for the idle time: asking the engine host to exit when idle/;
  // mawsd.log's timestamp of the last line matching `pattern`
  const loggedAt = (s: Scratch, pattern: RegExp) => {
    const line = s.daemonLog().split('\n').filter((l) => pattern.test(l)).at(-1);
    return line === undefined ? null : Date.parse(line.slice(0, line.indexOf(' ')));
  };
  await withScratch('parked-need', async (s) => {
    const run = await s.launch({ MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS), MAWS_SPINE_QUIET_MS: String(QUIET_MS) });
    const status = await s.ready(run.page);
    const [daemonPid, first] = [status.daemon!.pid, status.supervisor!.pid];
    await s.quit(run); // unbusy: no stop-all on the daemon shape, mawsd's clocks decide
    await expect.poll(() => s.daemonLog().includes('[spine] released'), { timeout: QUIET_MS + 10_000, message: 'the spine releases once quiet' }).toBe(true);
    // a CLI's link, held open: mawsd stays up while it is there, and the spine stays cold until a command
    const reached = await reachMachine(daemonPaths(s.userData), { build: 'e2e-cli' });
    if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
    let woken: number;
    try {
      await expect.poll(() => isAlive(first), { timeout: IDLE_MS + 10_000, message: 'mawsd parks the engine host' }).toBe(false);
      expect(s.daemonLog().split('\n').filter((l) => l.includes('[spine] loading')), 'the spine is cold: one load, the app’s').toHaveLength(1);
      const started = Date.now();
      const answer = await reached.link.request('session.intent.list', undefined, DISCOVERY_WAKE_BOUND_MS);
      expect(answer, 'session.intent.list answers').toMatchObject({ ok: true, value: { intents: expect.any(Array) } });
      expect(Date.now() - started, 'within the host’s launch and the boot').toBeLessThan(DISCOVERY_WAKE_BOUND_MS);
      expect(s.daemonLog()).toMatch(NEED);
      woken = s.lock()!.pid;
      expect(woken, 'a new engine host').not.toBe(first);
      expect(isAlive(woken)).toBe(true);
    } finally {
      reached.link.close();
    }
    // the idle cycle: the woken host parked by the clock once the idle time has passed from the need, then mawsd exits
    await expect.poll(() => isAlive(woken), { timeout: IDLE_MS + 10_000, message: 'mawsd parks the woken engine host' }).toBe(false);
    expect(loggedAt(s, ASK)! - loggedAt(s, NEED)!, 'asked to park the idle time after the need, not at once').toBeGreaterThanOrEqual(IDLE_MS - 250);
    await expect.poll(() => isAlive(daemonPid), { timeout: IDLE_MS + 15_000, message: 'the private mawsd exits once idle' }).toBe(false);
    expect(s.daemonLog()).toContain('no client, both hosts parked and no hold for the idle time');
  });
});

// P5 O17 M8 start (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, M8's scene 9; acceptance 4's idle close): on the
// daemon shape with the harness's short idle time, a live session on the cua engine stub that comes ready (its connector
// cua's host, driven over its control socket), started through the ordinary start path while the app runs; the app
// quits, and cua makes a headless tab. With no turn and no interest, at the idle time the engine host emits
// `host.browserIdle`, mawsd closes the tab, the hold clears and the session is released as idle at once; the render host
// ends after its quiet period, and the next message resumes the session from disk. A second session takes a turn before
// its idle time: nothing closes then. A bare machine.sock client stays connected throughout, so the private mawsd does
// not end with the app. Before O17 M7 no engine host emits `host.browserIdle` or selects the headless route (BEFORE_M7).
test('(o17) the idle close: a session holding a headless tab with no turn and no interest closes its tab and is released at its idle time; the render host ends; a message resumes it; a turn before the idle time closes nothing', async () => {
  test.skip(!ENGINE_HOST_BROWSER_WORK, BEFORE_M7);
  test.setTimeout(420_000);
  const IDLE_MS = 60_000; // the engine host's idle time (MAWS_E2E_SUPERVISOR_IDLE_MS): room for the tabs, then the busy session's turn at its half
  const QUIET_MS = 15_000; // the render host's quiet period
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const pages = await startHeadlessPages();
  try {
    // a short root: the private mawsd's cua socket for each session, and each connector's control socket, fit 103 bytes
    // only under one (a scratch under the runner's TMPDIR gives the launch no CUA_BROWSER_BACKENDS: the stub exits 64)
    await withScratch('o17-idle', async (s) => {
      const repos = [s.repo, join(s.root, 'repo2')];
      mkdirSync(repos[1]!, { recursive: true });
      const configDir = join(s.userData, 'claude-config');
      mkdirSync(configDir, { recursive: true });
      writeFileSync(join(configDir, '.claude.json'), `${JSON.stringify({ projects: Object.fromEntries(repos.map((repo) => [repo, { hasTrustDialogAccepted: true }])) })}\n`);
      writeFileSync(join(configDir, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' } })}\n`);
      const bin = writeCuaEngine(join(s.root, 'cua-engine'), { ready: true, retry: true, control: true, lifeMs: 600_000 });
      const run = await s.launch({ MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS), MAWS_RENDER_QUIET_MS: String(QUIET_MS), MAWS_E2E_ENGINE_BIN: bin });
      await s.ready(run.page);
      const reached = await reachMachine(daemonPaths(s.userData), { build: 'e2e-o17-idle-close' });
      if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
      const link = reached.link;
      try {
        const ask = async <T,>(name: string, input?: unknown): Promise<T> => {
          const answer = await link.request(name, input, 30_000);
          if (!answer.ok) throw new Error(`${name}: ${answer.error.code}: ${answer.error.message}`);
          return answer.value as T;
        };
        const status = (id: AppSessionId) => ask<{ process: string; pid: number | null; turn: unknown; work?: { holds?: { browser?: string }; descendants?: number | null } }>('session.status', { appSessionId: id });
        const render = async () => (await ask<{ render: { pid: number | null; starts: number; browserTabs?: number } }>('daemon.status')).render;
        const readyAfter = (id: AppSessionId, not: number | null = null) =>
          expect.poll(async () => { const st = await status(id).catch(() => null); return st !== null && st.process === 'ready' && st.turn === null && st.pid !== null && st.pid !== not; }, { timeout: 60_000, message: `${id}'s engine ready, its turn ended` }).toBe(true); // prettier-ignore
        const start = async (repo: string, prompt: string) => {
          const project = await ask<{ id: string }>('session.projects.add', { directory: repo });
          const { appSessionId } = await ask<{ appSessionId: AppSessionId }>('session.create', { projectId: project.id, location: { kind: 'directory', path: repo } });
          expect(await ask('session.start', { appSessionId, message: { content: prompt, display: prompt }, options: { gateway: 'direct' } })).toMatchObject({ status: 'starting' });
          await readyAfter(appSessionId);
          return appSessionId;
        };
        const cuaOf = async (repo: string) => {
          let control: ConnectorControl | null = null;
          await expect.poll(async () => (control = await connectorControl(repo).catch(() => null)) !== null, { timeout: 30_000 }).toBe(true);
          return control!;
        };
        const released = (id: string) => s.journal(id).find((r) => r.direction === 'meta' && r.frame.event === 'exit');

        const quiet = await start(repos[0]!, 'o17 idle session');
        const busy = await start(repos[1]!, 'o17 busy session');
        // O16's descendant veto (P5 O17 M7): each engine's one child, its connector, counts as work from the memory sample
        // that first sees it until the next, once the engine's mcp_status has named it; past two samples (10 s each) of the
        // later start both read none, so both idle clocks run from the quit
        await sleep(2 * 10_000 + 1_000);
        for (const id of [quiet, busy]) await expect.poll(async () => (await status(id)).work?.descendants, { timeout: 15_000, message: `${id}'s connector read as registered infrastructure` }).toBe(0);
        await s.quit(run);
        const quitAt = Date.now(); // no app and no interest from here: both sessions' idle clocks run
        const headlessTab = async (id: AppSessionId, repo: string) => {
          const cua = await cuaOf(repo);
          await expect.poll(async () => { const answer = await cua.call('tabs.query'); return answer.ok; }, { timeout: 20_000, message: 'cua on the broker with no app' }).toBe(true); // prettier-ignore
          await answered('cua’s creation sequence', cua.sequence(pages.url('/')));
          await expect.poll(async () => (await status(id)).work?.holds?.browser, { message: 'the engine host holds the session for its tab' }).toBe('held');
          return cua;
        };
        const a = await headlessTab(quiet, repos[0]!);
        const b = await headlessTab(busy, repos[1]!);
        expect((await render()).browserTabs).toBe(2);

        // The busy session's turn at half its idle time: its clock restarts no earlier than the turn's start, so between its
        // first deadline (quitAt + IDLE_MS) and the earliest reset one (turnAt + IDLE_MS) nothing of it may close
        let turnAt = 0;
        await test.step('a turn before the idle time', async () => {
          await sleep(Math.max(0, quitAt + IDLE_MS / 2 - Date.now()));
          turnAt = Date.now();
          if (turnAt >= quitAt + IDLE_MS - 10_000) throw new Error(`the tabs took until ${turnAt - quitAt} ms after the quit: no room for a turn before the idle time`);
          await ask('session.send', { appSessionId: busy, content: 'a turn before the idle time' });
          await readyAfter(busy);
        });

        await test.step('the quiet session at its idle time: the tab closes, the hold clears, the session is released as idle', async () => {
          await expect.poll(() => released(quiet)?.frame.reason ?? null, { timeout: Math.max(0, quitAt + IDLE_MS - Date.now()) + 30_000, message: 'released as idle' }).toBe('idle');
          await expect.poll(async () => (await render()).browserTabs ?? 0, { message: 'its headless tab closed' }).toBe(1);
          expect((await status(quiet)).work?.holds?.browser, 'its hold cleared').toBeUndefined();
          expect(s.daemonLog(), 'the engine host’s host.browserIdle dropped the tab').toContain(`[browser] ${quiet}: headless → cold (idle for the machine’s whole idle time)`);
        });

        await test.step('past the busy session’s first deadline and before its reset one, it still holds its tab', async () => {
          const checkAt = (quitAt + IDLE_MS + turnAt + IDLE_MS) / 2;
          if (Date.now() > checkAt) throw new Error(`the quiet session's release took until ${Date.now() - quitAt} ms after the quit, past the busy session's check at ${Math.round(checkAt - quitAt)} ms`);
          await sleep(checkAt - Date.now());
          expect(released(busy), 'not released').toBeUndefined();
          expect((await status(busy)).work?.holds?.browser).toBe('held');
          expect((await render()).browserTabs, 'its tab open').toBe(1);
          await answered('the busy session closes its tab', b.call('tabs.remove', { tabId: (await answered('tabs.query', b.call<{ id: number }[]>('tabs.query')))[0]!.id }));
          await expect.poll(async () => (await render()).browserTabs ?? 0).toBe(0);
        });

        await test.step('the render host ends after its quiet period; a message resumes the released session from disk', async () => {
          await expect.poll(() => s.daemonLog(), { timeout: QUIET_MS + 30_000, message: 'the render host ends' }).toContain(`[render] quiet for ${QUIET_MS / 1000} s: ending the render host`);
          const before = (await status(quiet)).pid;
          expect(await ask('session.start', { appSessionId: quiet, message: { content: 'resume', display: 'resume' }, options: { gateway: 'direct' } })).toMatchObject({ status: 'starting' });
          await readyAfter(quiet, before);
        });
        a.close();
        b.close();
      } finally {
        link.close();
      }
    }, { shortRoot: true });
  } finally {
    await pages.close();
  }
});
// P5 O17 M8 end

// The question sheet's C5, M4 start (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §V and M4's
// `e2e:supervisor-daemon` cases; regression rows A2 and B7a): the ring on the stub engine under a real session host. A
// sheet launch (its set's question tool the engine's, its settings naming a sminos home) whose stub answers every
// `mcp_status` with sminos's tool (M2's P8), told what is owed over machine.sock as the spine's teller tells it
// (`engine.sheetOwed`, a level; the spine's own table is empty, no record being seeded, so a case tells its table again
// across each wait, which also covers the teller's telling of that empty table at a successor's welcome). The engine
// admits an idle frame at once (B7a), so the recording withholds the ring's `started`: its rows after the ring are its
// `queued` and then the Stop's `cancel_async_message`, at which the replay waits until a Stop writes it, across a
// handover too, since the engine process lives on. Each case ends with a new answer, which the same recording takes as a
// second ring: the ringer that wrote nothing meanwhile could ring.
const SHEET_TOOL_SHOWN = { mcpServers: [{ name: 'sminos', status: 'connected', source: 'plugin', tools: [{ name: 'AskUserQuestion' }] }] };

function ringJournal(dir: string): string {
  const rows = readFileSync(join(REPO_ROOT, 'test/fixtures/engine/replay-handshake.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as JournalRow);
  let seq = rows.at(-1)!.seq;
  const push = (direction: 'in' | 'out', frame: Record<string, unknown>) => rows.push({ seq: ++seq, direction, at: '2026-11-28T12:00:00.000Z', frame });
  const sid = { session_id: '5e5e0000-0000-4000-8000-000000000001' };
  const id = (kind: number, k: number) => `5e5e${kind}000-0000-4000-8000-${String(k).padStart(12, '0')}`;
  let lifecycles = 0;
  const lifecycle = (uuid: string, state: string) => ({ type: 'command_lifecycle', command_uuid: uuid, state, uuid: id(1, ++lifecycles), ...sid });
  const ring = (uuid: string) => ({ type: 'user', uuid, message: { role: 'user', content: SHEET_RING }, parent_tool_use_id: null, origin: { kind: 'human' }, priority: 'next' });
  const [first, second, cancel, stop] = [id(2, 1), id(2, 2), id(3, 1), id(3, 2)];
  push('out', ring(first));
  push('in', lifecycle(first, 'queued'));
  push('out', { type: 'control_request', request_id: cancel, request: { subtype: 'cancel_async_message', message_uuid: first } });
  push('in', lifecycle(first, 'cancelled')); // the engine's order (uxwave/u4p2-stop-after-hold-1 seq 43 to 45)
  push('in', { type: 'control_response', response: { subtype: 'success', request_id: cancel, response: { cancelled: true } } });
  push('out', { type: 'control_request', request_id: stop, request: { subtype: 'interrupt', reason: 'user-cancel', cancel_queued: false } });
  push('in', { type: 'control_response', response: { subtype: 'success', request_id: stop, response: { still_queued: [] } } });
  push('out', ring(second));
  push('in', lifecycle(second, 'queued'));
  const path = join(dir, 'sheet-ring.jsonl');
  writeFileSync(path, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  return path;
}

const sheetLaunchOf = (s: Scratch) => ({ cwd: s.repo, mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' as const }, extraSettings: { env: { SMINOS_HOME: join(s.root, 'sminos') } } });
type OwedTable = { appSessionId: AppSessionId; main: string[]; rest: string[] }[];

// `engine.sheetOwed` as the teller dispatches it, from a client of machine.sock (which serves many at once; a second
// client of engine-host.sock would take the app's place); answers `held`
async function tellOwed(s: Scratch, sessions: OwedTable): Promise<AppSessionId[]> {
  const reached = await reachMachine(daemonPaths(s.userData), { build: 'e2e-sheet-teller' });
  if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
  try {
    const answer = await reached.link.request('engine.sheetOwed', { sessions });
    if (!answer.ok) throw new Error(`engine.sheetOwed: ${answer.error.code}: ${answer.error.message}`);
    return (answer.value as { held: AppSessionId[] }).held;
  } finally {
    reached.link.close();
  }
}

const ringsOf = (s: Scratch, id: AppSessionId) => s.journal(id).filter((r) => r.direction === 'out' && r.frame.type === 'user' && (r.frame.message as { content?: unknown }).content === SHEET_RING).map((r) => r.frame.uuid as string);
const metaOf = (s: Scratch, id: AppSessionId, event: string) => s.journal(id).filter((r) => r.direction === 'meta' && r.frame.event === event).map((r) => r.frame);
const sheetStateOf = (s: Scratch, id: AppSessionId) => JSON.parse(readFileSync(join(s.userData, 'engine-host', 'state', `${id}.json`), 'utf8')) as { sheetHold?: string[]; queue: { entries: unknown[]; steers?: unknown[] } };

// The `count`th ring written for `table` (told again as the poll waits), each after its `sheet_ring` row; answers its uuid
async function rung(s: Scratch, id: AppSessionId, table: OwedTable, count: number): Promise<string> {
  await expect.poll(async () => {
    await tellOwed(s, table);
    return ringsOf(s, id).length;
  }, { timeout: 30_000, message: `ring ${count} written` }).toBe(count);
  const rings = ringsOf(s, id);
  expect(metaOf(s, id, 'sheet_ring').map((f) => f.messageUuid), 'a sheet_ring row for each ring').toEqual(rings);
  return rings.at(-1)!;
}

// For `ms`, the table told again every second and a half, unchanged, each answered `held`: no ring meanwhile, past the
// first ring's wait and two of row 7's rechecks
async function noRingWhile(s: Scratch, id: AppSessionId, table: OwedTable, held: AppSessionId[], why: string, ms = 6_000): Promise<void> {
  const before = ringsOf(s, id).length;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    expect(await tellOwed(s, table), `${why}: held`).toEqual(held);
    await new Promise((r) => setTimeout(r, 1_500));
  }
  expect(ringsOf(s, id), `${why}: no ring`).toHaveLength(before);
  expect(metaOf(s, id, 'sheet_ring'), `${why}: no sheet_ring row`).toHaveLength(before);
}

// The plain Stop (the composer's), and its withdrawal of `ring` as the journal shows it: `cancel_async_message` between
// the pause and the interrupt, the engine's `cancelled`, the queue's `cancel` row, and no `hold` row (it is no person's
// steer to keep); answers the cancel's index among the journal's rows
async function stopWithdraws(s: Scratch, page: Page, id: AppSessionId, ring: string): Promise<number> {
  value(await invoke(page, 'session.interrupt', { appSessionId: id, cancelEngineQueued: false, holdEngineQueued: true }));
  await expect.poll(() => metaOf(s, id, 'queue').filter((f) => f.action === 'cancel').map((f) => f.messageUuid), { message: 'the queue journaled the withdrawal' }).toEqual([ring]);
  const rows = s.journal(id);
  const at = (match: (r: JournalRow) => boolean) => rows.findIndex(match);
  const asked = (subtype: string) => (r: JournalRow) => r.direction === 'out' && r.frame.type === 'control_request' && (r.frame.request as { subtype?: string }).subtype === subtype;
  expect(rows.filter(asked('cancel_async_message')).map((r) => (r.frame.request as { message_uuid?: string }).message_uuid), 'one cancel, of the ring').toEqual([ring]);
  const cancelAt = at(asked('cancel_async_message'));
  expect(at(asked('interrupt')), 'the interrupt after the withdrawal').toBeGreaterThan(cancelAt);
  expect(at((r) => r.direction === 'in' && r.frame.type === 'command_lifecycle' && r.frame.command_uuid === ring && r.frame.state === 'cancelled'), 'the engine’s cancelled').toBeGreaterThan(cancelAt);
  expect(metaOf(s, id, 'queue').filter((f) => f.action === 'hold' && f.messageUuid === ring), 'nothing held of it in the queue').toEqual([]);
  return cancelAt;
}

// `mawsd restart --engine-host` (case (o)'s form): the successor adopts the session, ready
async function handOver(s: Scratch, page: Page, old: number, id: AppSessionId): Promise<void> {
  let restarted = await s.mawsd(['restart', '--engine-host']);
  for (let tries = 1; tries < 3 && restarted.status !== 0 && restarted.stderr.includes('cannot hand over'); tries++) {
    await new Promise((r) => setTimeout(r, 2_000));
    restarted = await s.mawsd(['restart', '--engine-host']);
  }
  expect(restarted, 'mawsd restart --engine-host').toMatchObject({ status: 0 });
  expect(restarted.stdout, 'the CLI’s answer').toMatch(/^engine host restarted: pid \d+, 1 sessions adopted$/m);
  await s.ready(page, (st) => st.supervisor!.pid !== old);
  await expect.poll(() => adoptedOf(page, id), { timeout: 30_000, message: 'the session adopted' }).toBe(true);
  await expect.poll(async () => (await statusOf(page, id)).process, { timeout: 30_000, message: 'the adopted session ready' }).toBe('ready');
}

// A sheet launch on the stub, its table told, its first ring written and unstarted
async function ringing(s: Scratch, page: Page, table: OwedTable): Promise<{ id: AppSessionId; ring: string }> {
  const id = table[0]!.appSessionId;
  await s.launchSession(page, id, ringJournal(s.root), sheetLaunchOf(s));
  expect(metaOf(s, id, 'spawn')[0]!.envKeys, 'a sheet launch').toContain('MAWS_QUESTION_SHEET');
  expect(await tellOwed(s, table), 'nothing held yet').toEqual([]);
  return { id, ring: await rung(s, id, table, 1) };
}

test('(q) the question sheet’s C5, M4 (A2, B7a): a Stop that finds the ring unstarted withdraws it, queues and holds nothing of it, and no ring follows while the table is unchanged, nor after a handover while the hold stands', async () => {
  await withScratch('sheet-ring-stop', async (s) => {
    s.useStub({ mcpStatus: SHEET_TOOL_SHOWN });
    const run = await s.launch();
    const { page } = run;
    const old = (await s.ready(page)).supervisor!.pid;
    const table: OwedTable = [{ appSessionId: `a-sheet-stop-${Date.now()}` as AppSessionId, main: ['k-main-0001'], rest: ['k-rest-0001'] }];
    const { id, ring } = await ringing(s, page, table);
    await stopWithdraws(s, page, id, ring);
    // nothing of it published: no transcript row (M5, §Y: a ring is drawn at the engine's echo, which this recording never
    // plays), no queue entry, no steer in the published queue state
    const messages = (await eventsOf(page, id)).filter((e): e is Extract<SessionEvent, { kind: 'user.message' }> => e.kind === 'user.message');
    expect(messages.filter((e) => e.messageUuid === ring || JSON.stringify(e.content).includes(SHEET_RING)), 'no transcript row of the ring').toEqual([]);
    const queue = value(await invoke(page, 'session.queue.list', { appSessionId: id }));
    expect(queue.entries, 'no queue entry').toEqual([]);
    expect(queue.steers ?? [], 'no steer in the published queue state').toEqual([]);
    // nothing of it held but the hold: the table's keys in the state file, beside a queue that holds nothing
    await expect.poll(() => [...(sheetStateOf(s, id).sheetHold ?? [])].sort(), { message: 'the hold saved' }).toEqual(['k-main-0001', 'k-rest-0001']);
    expect(sheetStateOf(s, id).queue.entries, 'the saved queue holds no entry').toEqual([]);
    expect(sheetStateOf(s, id).queue.steers ?? [], 'nor a steer').toEqual([]);
    await noRingWhile(s, id, table, [id], 'the table unchanged after the Stop');

    // a handover with the hold standing: the successor reads it from the state file and rings nothing for it
    await handOver(s, page, old, id);
    expect(await tellOwed(s, table), 'the successor holds what the Stop held').toEqual([id]);
    await noRingWhile(s, id, table, [id], 'after the handover');
    // a new answer is not held: the adopter rings
    const answered: OwedTable = [{ ...table[0]!, main: ['k-main-0001', 'k-main-0002'] }];
    expect(await tellOwed(s, answered), 'the new answer is not held').toEqual([]);
    await rung(s, id, answered, 2);
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

test('(q′) the question sheet’s C5, M4: after a handover with the ring unstarted, the adopter writes no second ring beside it, and a Stop withdraws it', async () => {
  await withScratch('sheet-ring-adopted', async (s) => {
    s.useStub({ mcpStatus: SHEET_TOOL_SHOWN });
    const run = await s.launch();
    const { page } = run;
    const old = (await s.ready(page)).supervisor!.pid;
    const table: OwedTable = [{ appSessionId: `a-sheet-adopted-${Date.now()}` as AppSessionId, main: ['k-main-0001'], rest: [] }];
    const { id, ring } = await ringing(s, page, table);
    await handOver(s, page, old, id);
    await noRingWhile(s, id, table, [], 'the adopter, its ring unstarted');
    // the successor's Stop withdraws the ring the journal named, and the table was in force when it was accepted
    const cancelAt = await stopWithdraws(s, page, id, ring);
    const detachAt = s.journal(id).findIndex((r) => r.direction === 'meta' && r.frame.event === 'host_detach');
    expect(detachAt, 'the old host detached the session').toBeGreaterThanOrEqual(0);
    expect(cancelAt, 'the cancel is the successor’s').toBeGreaterThan(detachAt);
    expect(await tellOwed(s, table), 'the Stop held the table’s keys').toEqual([id]);
    const answered: OwedTable = [{ ...table[0]!, main: ['k-main-0001', 'k-main-0002'] }];
    expect(await tellOwed(s, answered), 'the new answer is not held').toEqual([]);
    await rung(s, id, answered, 2);
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});
// The question sheet's C5, M4 end
