// E10's detachable supervisor end to end (E10 execution document, M4; Acceptance G1 to G4), on the daemon shape (P5 O2 M7,
// docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md): the built product, main reaching the engine host through a private
// `mawsd` on the scratch profile, over the stub engine (e2e/support/stub-engine.ts): a real process playing C3's fixtures
// under a real session host, no engine. Each case owns a scratch profile across its relaunches (`launchMaws({userData,
// keepConfigHome: true})`), and every supervisor and `mawsd` it starts is killed and its files removed in the case's
// cleanup, whatever happened. What a unit or integration test holds is not walked again here (src/shared/host's
// transport and supervisor, src/mawsd, src/engine-host with its holder); each case is a whole path across the processes:
//   (a) start and end: `mawsd` and the engine host each in a group of their own, a session's engine under its session
//       host; after an unbusy quit `mawsd` parks the engine host and exits once idle;
//   (b) G2, G4: a quit and what goes on without the app: a session streams on (a refusal and a permission request land
//       while the app is closed, which a second client of machine.sock reads), a terminal's shell prints, a document is
//       written to; the relaunch finds the same processes, shows each, and the turn completes with no event twice;
//   (c′) G3: a kill -9 of the engine host mid-turn, while a document is typed in: the successor adopts the session and no
//       acknowledged keystroke is lost, and it hears the app's interest again, so the session's subagent listing still
//       updates (#419); a kill -9 of `mawsd` next: the turn completes, nothing twice; then Settings'
//       Stop all: everything ends and a fresh supervisor launches;
//   (e) G3: the app killed, `mawsd` and the engine host serve on, an idle session is released, and the relaunched app
//       reads it as released while idle;
//   (f) an update (another build id) over the kept session and a `mawsd` that was killed: the engine host hands its
//       session over to a successor of the app's own build, with no banner;
//   (n) perf-under-load M14: with the app open, the session on screen stays live; idle in a background tab it is
//       released and marked, the first keystroke in its composer starts it and Send's reply arrives in its tab;
//   (n″) MAWS #974 (DL-19): a peer's message held for a released session starts it once, MAWS sending nothing (sminos
//       delivers what it held, once its inbox answers).
// Run by `pnpm e2e:supervisor-daemon` (MAWS_SUPERVISOR_E2E=1), part of `pnpm verify`.
import { createConnection } from 'node:net'; // P3-A M5
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { daemonPaths } from '@shared/daemon/files';
import { CONNECTORS_CLIENT_CAPABILITY, MACHINE_SPINE_CAPABILITY, SOCKET_PROTOCOL } from '@shared/host/socket-protocol'; // P3-A M5
import type { HostStatus } from '@shared/ipc/schema/host';
import { WIRE_MINOR } from '@shared/ipc/wire'; // P3-A M5; P5 O1 M6: the hello's minor
import { reachMachine } from '../src/mawsd/machine-client';
import { addressed } from './support/address';
import { invoke, turnsJournal, value } from './support/c7-replay';
import { menu } from './support/code-product';
import { documents, seamReady } from './support/documents'; // P3-A M5
import { standInSminos } from './support/held-sminos'; // MAWS #974
import { REPO_ROOT, type MawsLaunch } from './support/launch';
import { newChatTab } from './support/prestart'; // perf-under-load M14
import { isAlive, ps } from './support/processes';
import { openSurface, settingsDialog, surface } from './support/shell';
import { sidebarRow } from './support/sidebar';
// the case's scratch profile, its supervisors and the kept session's fixtures (moved there for e2e/cross-build.spec.ts)
import { adoptedOf, attentionOf, eventsOf, isRequestRow, isTailItemRow, keptQuitLine, pendingPermissions, PERMISSION, PROMPT, startTurn, statusOf, suffix, TAIL_ITEM, TAIL_TOOL_USE, tailFixture, untilRequested, withScratch, type Scratch } from './support/supervisor-scratch';

test.skip(process.env.MAWS_SUPERVISOR_E2E !== '1', 'the supervisor e2e runs under pnpm e2e:supervisor-daemon (MAWS_SUPERVISOR_E2E=1)');
test.beforeEach(() => test.setTimeout(180_000));

// ---- the session ------------------------------------------------------------------------------------------------------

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

const banner = (page: Page, text: string) => page.locator('[data-banner-host]').getByRole('status').filter({ hasText: text });
const exits = (s: Scratch, id: string) => s.journal(id).filter((r) => r.direction === 'meta' && r.frame.event === 'exit');

// ---- the cases ---------------------------------------------------------------------------------------------------------

// P5 O3-D M5b fix round 5: Quit sends no stop-all on the daemon shape (Q1, the cutover's D12), so what parks the engine
// host is `mawsd`'s idle clock (no app and no interest for the idle time, D6), the idle time this scene's spine pushes
test('(a) mawsd and the engine host start in groups of their own, a session’s engine under its session host; after an unbusy quit mawsd parks the engine host and exits once idle', async () => {
  const IDLE_MS = 4_000; // `mawsd`'s idle exit, each idle-reading launch's host.configure (its spine's, MAWS_E2E_SUPERVISOR_IDLE_MS)
  await withScratch('start', async (s) => {
    s.useStub();
    const run = await s.launch({ MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS) });
    const status = await s.ready(run.page);
    expect(status).toMatchObject({ transport: 'daemon', matches: 'same', supervisor: { mode: 'detached' }, daemon: { kind: 'private' }, daemonUnavailable: null });
    const [daemon, engineHost] = [s.daemonLock()!.pid, s.lock()!.pid];
    expect([daemon, engineHost], 'the locks name the processes main reports').toEqual([status.daemon!.pid, status.supervisor!.pid]);
    expect(Number(ps(daemon, 'pgid')), 'mawsd leads its own process group').toBe(daemon);
    expect(Number(ps(engineHost, 'pgid')), 'the engine host leads a process group of its own').toBe(engineHost);

    // O16 M2b: a live session runs under a session host in a group of its own; stopped, it ends with its host
    const id = `a-hosted-${Date.now()}` as AppSessionId;
    await s.launchSession(run.page, id, PERMISSION, { cwd: s.repo });
    const session = await statusOf(run.page, id);
    const [engine, host] = [session.pid!, session.holder!.pid];
    expect(Number(ps(engine, 'ppid')), 'the session host is the engine’s parent').toBe(host);
    expect(Number(ps(host, 'pgid')), 'the session host leads its own process group').toBe(host);
    expect(value(await invoke(run.page, 'session.stop', { appSessionId: id, reason: 'stop' }))).toMatchObject({ exited: true });
    await expect.poll(() => [isAlive(engine), isAlive(host)], { timeout: 10_000, message: 'the engine and its session host end with the session' }).toEqual([false, false]);
    expect(run.maws.consoleErrors()).toEqual([]);

    // an unbusy quit leaves the engine host to `mawsd`'s idle clock, which parks it; `mawsd` exits once idle
    await s.quit(run);
    await expect.poll(() => isAlive(engineHost), { timeout: IDLE_MS + 6_000, message: 'the engine host is parked' }).toBe(false);
    expect(existsSync(s.file('host.lock')), 'the engine host’s lock is unlinked').toBe(false);
    await expect.poll(() => isAlive(daemon), { timeout: IDLE_MS + 15_000, message: 'mawsd exits once idle' }).toBe(false);
    expect(existsSync(s.daemonFile('mawsd.lock')), 'mawsd’s lock is unlinked').toBe(false);
  });
});

// ---- (b): the quit and the relaunch -----------------------------------------------------------------------------------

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

// What a second client of machine.sock reads while no app runs: the attention items `mawsd`'s spine derived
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

// One request to the engine host while no app runs, standing in for a session's tool call: a client of `mawsd`'s
// engine-host relay (its token), as the app is, since the engine host has one client, `mawsd`, and a second would
// replace it. The hello, the request, its answer, the close.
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

// The terminal's command prints that it started, then holds the terminal until the case releases it after the quit, so
// its last line is printed while no app runs; the shell computes each marker, so the echoed command line never matches.
test('(b) G2, G4: across a quit and a relaunch a session streams on, a terminal’s shell prints on and a document is written to; the relaunch meets the same processes, shows what came while the app was closed, and the turn completes with no event twice', async () => {
  await withScratch('keep', async (s) => {
    s.useStub({ rowMs: 250 }); // about 11 s from the prompt to the request, 10 s from the answer to the result
    const [release, ended] = [join(s.root, 'm7-release'), join(s.root, 'm7-closed.done')];
    const first = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep' });
    const before = await s.ready(first.page);
    const id = await s.record(first.page);
    await showSession(first.page, id);

    // a document, an edit of it acknowledged through main's relay
    await seamReady(first.page);
    const { artifact } = value(await invoke(first.page, 'artifacts.create', { kind: 'document', title: 'Kept document' }));
    const one = documents(first.page);
    const opened = await one.open(artifact.id);
    await one.insertText(opened, 0, 'human;');
    await expect.poll(async () => (await one.state(opened)).unsaved, { message: 'the relayed edit is acknowledged' }).toBe(0);

    // a terminal beside the session, its shell held by a command
    await openSurface(first.page, 'Terminal');
    const alive = async (page: Page) => value(await invoke(page, 'pty.list', undefined)).ptys.filter((p) => p.appSessionId === id && p.alive);
    let shell: Awaited<ReturnType<typeof alive>>[number] | undefined;
    await expect.poll(async () => (shell = (await alive(first.page))[0]) !== undefined, { timeout: 15_000, message: 'a shell for the session' }).toBe(true);
    const { label, ptyId, pid: shellPid } = shell!;
    await expect.poll(async () => {
      const space = value(await invoke(first.page, 'layout.get', { key: `space.${await addressed(first.page, id)}` })).value as { side: { tabs: { id: string }[] } } | null;
      return space?.side.tabs.map((t) => t.id) ?? [];
    }, { message: 'the tab reaches layout.json' }).toContain(label);
    value(await invoke(first.page, 'pty.write', { ptyId, data: `echo m7-started-$((40+2)); sh -c 'until [ -e "$1" ]; do sleep 0.1; done' release ${shellQuoted(release)}; echo m7-closed-$((40+2)); : > ${shellQuoted(ended)}\n` }));
    await expect.poll(() => ringText(first.page, ptyId), { timeout: 15_000, message: 'the shell started its command' }).toContain('m7-started-42');

    // the session, mid-turn at the quit, which asks nothing
    await startTurn(first.page, s, id, tailFixture(s.root));
    await expect.poll(async () => (await eventsOf(first.page, id)).length, { message: 'a few rows have streamed' }).toBeGreaterThan(5);
    await s.quit(first);
    expect(first.quitLines()).toEqual([expect.stringMatching(/^quit-guard: 1 mid-turn, .*not asked: they outlive the app$/)]);
    expect([before.supervisor!.pid, before.daemon!.pid, shellPid].map((pid) => isAlive(pid)), 'the engine host, mawsd and the shell outlive the app').toEqual([true, true, true]);
    // the precondition, read once the app has exited: neither the denial nor the request is journaled yet
    const atQuit = s.journal(id);
    const seqAtQuit = Math.max(...atQuit.map((r) => r.seq));
    expect(atQuit.filter((r) => isTailItemRow(r) || isRequestRow(r)), 'the denial and the request come after the app has exited').toEqual([]);

    // no app: the command runs to its end, the denial and the request land, and a session writes to the document
    writeFileSync(release, '');
    await expect.poll(() => existsSync(ended), { timeout: 30_000, message: 'the command ended while no app runs' }).toBe(true);
    await expect.poll(() => s.journal(id).some(isRequestRow), { timeout: 30_000, message: 'the request reaches the journal while the app is closed' }).toBe(true);
    // P5 O3-D (acceptance 1): with no app, `mawsd`'s spine derives the session's items; a second client of machine.sock reads them
    await expect.poll(async () => (await attentionWithNoApp(s)).filter((i) => i.appSessionId === id).map((i) => i.kind), { timeout: 15_000, message: 'attention.list over machine.sock shows the denial and the request raised while away' }).toEqual(expect.arrayContaining(['auto_mode_unavailable', 'permission']));
    const written = (await askWithNoApp(s, 'artifacts.testWrite', { artifactId: artifact.id, opId: 'm5-absent', appSessionId: 'app-e2e-session', ops: [{ op: 'insertText', index: 0, text: 'agent;' }] })) as { revision: number };

    const second = await s.launch();
    const { page } = second;
    const status = await s.ready(page);
    expect([status.supervisor!.pid, status.daemon!.pid], 'the relaunch meets the same engine host, through the same mawsd').toEqual([before.supervisor!.pid, before.daemon!.pid]);
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { __e10: string[] }).__e10 = seen;
      window.maws.on('session.eventBatch', (batch) => seen.push(...batch.events.map((e) => `${batch.appSessionId}|${e.id}`)));
    });
    const atRelaunch = await eventsOf(page, id);
    expect(await statusOf(page, id)).toMatchObject({ process: 'ready', turn: expect.anything() });

    // the undelivered tail's items: the denial's, which only the attention service's derivation of the tail raises, from the
    // event journaled while the app was closed, one item keyed by the denied call's id; and the request's, re-listed
    const denial = atRelaunch.find((e) => e.kind === 'tool.result' && e.denial === 'automode-unavailable')!;
    expect(Number(suffix(denial.id).split(':')[0]), 'the denial event was journaled after the app had exited').toBeGreaterThan(seqAtQuit);
    await expect.poll(async () => (await attentionOf(page, id, 'auto_mode_unavailable')).map((i) => [i.id, i.summary]), { message: 'the denial’s Needs-you item, derived from the tail' }).toEqual([[`${id}:auto_mode_unavailable:${TAIL_TOOL_USE}`, TAIL_ITEM]]);
    const requested = atRelaunch.find((e) => e.kind === 'permission.requested') as Extract<SessionEvent, { kind: 'permission.requested' }>;
    await expect.poll(async () => (await pendingPermissions(page, id)).map((i) => i.request.requestId), { message: 'the Needs-you item of the request raised while away, once' }).toEqual([requested.requestId]);
    const row = await rowOf(page, id);
    await expect(glyphOf(row), 'the sidebar reads the tail’s open item, not an ended session').toHaveAttribute('aria-label', 'Needs you: auto mode unavailable');
    await row.click();
    await expect(submitOf(page), 'the renderer reads the turn open').toHaveAttribute('data-submit-state', 'stop');

    // the restored terminal is the same shell and shows what it printed: its emulator's buffer, read through the page's
    // terminals seam (it draws on a canvas)
    expect((await alive(page)).find((p) => p.ptyId === ptyId)?.pid, 'the restored terminal’s shell is the same process').toBe(shellPid);
    await openSurface(page, 'Terminal');
    const restored = surface(page, 'terminal').locator('[data-terminal-id]:visible');
    await expect(restored).toHaveCount(1, { timeout: 15_000 });
    const terminalId = (await restored.getAttribute('data-terminal-id'))!;
    await expect.poll(() => page.evaluate((tid) => (window as unknown as { __maws_terminals: { lines(id: string): string[] | null } }).__maws_terminals.lines(tid), terminalId), { timeout: 15_000, message: 'the restored terminal shows what the shell printed while the app was closed' }).toContain('m7-closed-42');

    // the document at its new revision, an edit syncing back
    expect(value(await invoke(page, 'artifacts.list', {})).artifacts.find((a) => a.id === artifact.id)?.revision).toBe(written.revision);
    await seamReady(page);
    const two = documents(page);
    const replica = await two.open(artifact.id);
    expect((await two.json(replica)).text).toBe('agent;human;');
    await two.insertText(replica, 'agent;human;'.length, 'back;');
    await expect.poll(async () => (await two.state(replica)).unsaved, { message: 'the edit syncs back' }).toBe(0);

    // answered, the rest of the turn arrives and is drawn, no event twice
    value(await invoke(page, 'session.answer', { appSessionId: id, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }));
    await expect.poll(async () => (await pendingPermissions(page, id)).filter((i) => i.state === 'pending'), { message: 'the answer retires the request' }).toEqual([]);
    await expect.poll(async () => (await statusOf(page, id)).turn === null && (await eventsOf(page, id)).some((e) => e.kind === 'turn.ended'), { timeout: 60_000, message: 'the turn completes' }).toBe(true);
    await expect(page.locator('[data-region="main"]').getByText('DONE', { exact: true }), 'the reply is drawn, once').toHaveCount(1);
    const received = await page.evaluate((id) => (window as unknown as { __e10: string[] }).__e10.filter((k) => k.startsWith(`${id}|`)), id);
    expect(received.length, 'rows arrive live after the relaunch').toBeGreaterThan(5);
    expect(new Set(received).size, 'no event reached the window twice in its live batches').toBe(received.length);
    const seqs = (await eventsOf(page, id)).map((e) => suffix(e.id));
    expect(new Set(seqs).size, 'no event id twice').toBe(seqs.length);
    expect(second.maws.consoleErrors()).toEqual([]);
  });
});

// ---- crashes and the handover -----------------------------------------------------------------------------------------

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

// `mawsd` started the engine host, so main reads no signal of its death; the toast waits for the successor's adoptions
// (main holds the exit until they end) and counts the session re-adopted. #419: an engine host reads a session's agents
// only while a client's interest names it, and the interest hasn't changed across the kill, so `mawsd` must send it again
// on the successor's link (`sendInterest(true)`); an agent written before the kill and one after are each told to the
// window. The session resumes the seeded record, so the record, its transcript and its agents name one engine session.
test('(c′) G3: a kill -9 of the engine host mid-turn: the successor adopts the session and its subagent listing still updates, no acknowledged keystroke of a document is lost; then of mawsd: the turn completes, nothing twice; then Settings’ Stop all ends everything and a fresh supervisor launches', async () => {
  await withScratch('crash-adopted', async (s) => {
    s.useStub();
    const run = await s.launch();
    const { page } = run;
    const before = await s.ready(page);
    const id = await s.record(page);
    await showSession(page, id);
    await page.evaluate((id) => {
      const seen: string[][] = [];
      (window as unknown as { __agents: string[][] }).__agents = seen;
      window.maws.on('fs.subagentsChanged', (payload) => {
        if (payload.appSessionId === id) seen.push(payload.agents.map((agent) => agent.agentId));
      });
    }, id);
    const listed = (agentId: string) => page.evaluate((agentId) => (window as unknown as { __agents: string[][] }).__agents.some((agents) => agents.includes(agentId)), agentId);
    await s.launchSession(page, id, s.asOwnSession(PERMISSION), { cwd: s.repo, resume: { sessionId: s.engineId as never, fork: false }, sessionId: null });
    value(await invoke(page, 'session.send', { appSessionId: id, content: PROMPT }));
    const requested = await untilRequested(page, id);
    await expect.poll(async () => (await pendingPermissions(page, id)).length, { message: 'the request’s card' }).toBe(1);
    const engine = (await statusOf(page, id)).pid!;
    s.writeAgent('beforekill');
    await expect.poll(() => listed('beforekill'), { timeout: 30_000, message: 'the first agent reaches the window' }).toBe(true);
    await seamReady(page);
    const { artifact } = value(await invoke(page, 'artifacts.create', { kind: 'document', title: 'Typed in at the kill' }));
    const doc = documents(page);
    const replica = await doc.open(artifact.id);
    const start = (await doc.state(replica)).revision;
    await doc.startTyping(replica, 'k', 5);
    await expect.poll(async () => (await doc.state(replica)).revision, { message: 'the typing is being acknowledged' }).toBeGreaterThan(start + 20);

    process.kill(before.supervisor!.pid, 'SIGKILL');
    // the typer is closed at once, so nothing it re-sends could hide a loss
    const { acked } = await doc.stopTyping(replica);
    await doc.close(replica);
    await expect(page.getByText(/^The process that runs sessions stopped unexpectedly/)).toContainText('1 session kept running', { timeout: 60_000 });
    const restarted = await s.ready(page, (st) => st.supervisor!.pid !== before.supervisor!.pid);
    const successor = restarted.supervisor!.pid;
    expect(restarted.lastExit).toMatchObject({ interrupted: 0, adopted: 1 });
    expect(restarted.daemon!.pid, 'mawsd serves on').toBe(before.daemon!.pid);
    await expect(submitOf(page), 'the composer reads the turn open').toHaveAttribute('data-submit-state', 'stop');
    await expect(page.getByText('Session process exited (crash)'), 'no crash row: the session never ended').toHaveCount(0);
    const reopened = await doc.open(artifact.id);
    const text = (await doc.json(reopened)).text;
    await doc.close(reopened);
    expect(acked).toBeGreaterThan(0);
    expect(Array.from({ length: acked }, (_, i) => `k${i};`).filter((token) => !text.includes(token)), 'every acknowledged keystroke survived the kill').toEqual([]);
    await expect.poll(async () => (await adoptedOf(page, id)) === true && (await statusOf(page, id)).process === 'ready', { timeout: 30_000, message: 'the session adopted and ready' }).toBe(true);
    s.writeAgent('afterkill');
    await expect.poll(() => listed('afterkill'), { timeout: 45_000, message: 'the adopted session’s listing updates' }).toBe(true);

    // the app's transport starts a new `mawsd`; the engine host and the turn go on
    process.kill(before.daemon!.pid, 'SIGKILL');
    const again = await s.ready(page, (st) => st.daemon!.pid !== before.daemon!.pid);
    expect(again.supervisor!.pid, 'the engine host is the same process').toBe(successor);
    expect(s.daemonLock()?.pid, 'the new mawsd holds the lock').toBe(again.daemon!.pid);
    await adoptedThenCompleted(s, page, id, engine, requested.requestId);

    // Settings' Stop all: the session and the supervisor end, and a fresh one starts and launches
    await menu(run.maws, 'settings.open');
    const group = settingsDialog(page).getByRole('group', { name: 'Background supervisor' });
    await group.getByRole('button', { name: 'Stop all sessions…', exact: true }).click();
    await group.getByRole('button', { name: 'Stop all', exact: true }).click();
    await expect.poll(() => [isAlive(engine), isAlive(successor)], { timeout: 20_000, message: 'the session’s engine and its engine host end' }).toEqual([false, false]);
    const fresh = await s.ready(page, (st) => st.supervisor!.pid !== successor);
    expect(fresh.daemon!.pid, 'mawsd parked the old engine host and started the new one').toBe(again.daemon!.pid);
    expect(value(await invoke(page, 'engine.sessions', undefined)).filter((st) => st.process !== 'exited')).toEqual([]);
    // the fresh supervisor admits a launch (a stopped one never could: the shutdown latch)
    await s.launchSession(page, `e10-after-stop-${Date.now()}`, PERMISSION, { cwd: s.repo });
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

// P5 O15 M1: the relaunched app reads a session released as idle while it was closed. A second session held mid-turn at
// its request keeps the engine host (and so its table, where the release is recorded) from `mawsd`'s park, whose exit
// when idle waits for every session to be idle; the idle release leaves an open turn alone.
test('(e) G3: the app killed, an idle session is released and one mid-turn is not; the relaunched app meets the same processes and reads the released one as released while idle', async () => {
  const IDLE_MS = 5_000;
  const env = { MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS) };
  await withScratch('idle-relaunch', async (s) => {
    s.useStub({ rowMs: 1500 });
    const first = await s.launch(env);
    const status = await s.ready(first.page);
    const pids = [status.supervisor!.pid, status.daemon!.pid];
    const held = `e10-idle-held-${Date.now()}` as AppSessionId;
    await startTurn(first.page, s, held); // the permission round trip: its turn stays open, held at its request
    const id = await s.record(first.page);
    await startTurn(first.page, s, id, turnsJournal(s.root, 'idle', 1), 'turn 1');
    await s.killApp(first);
    expect(exits(s, id), 'the kill landed before the release').toEqual([]);
    await expect.poll(() => exits(s, id)[0]?.frame.reason, { timeout: IDLE_MS + 40_000, message: 'its turn over, the idle session is released' }).toBe('idle');
    expect(exits(s, held), 'the held session, mid-turn, is not released').toEqual([]);

    // relaunched: the same processes, which served the held session with no app; the other reads released, as idle
    const second = await s.launch(env);
    const again = await s.ready(second.page);
    expect([again.supervisor!.pid, again.daemon!.pid], 'the same engine host, through the same mawsd').toEqual(pids);
    expect(await statusOf(second.page, id)).toMatchObject({ process: 'exited', exit: { reason: 'idle' } });
    const ends = (await eventsOf(second.page, id)).filter((e) => e.kind === 'process.exited');
    expect(ends.map((e) => (e as Extract<SessionEvent, { kind: 'process.exited' }>).reason), 'session.events ends the launch with process.exited, reason idle').toEqual(['idle']);
    await expect((await rowOf(second.page, id)).locator('[data-released-mark]')).toHaveAttribute('title', /while idle/);
    expect(second.maws.consoleErrors()).toEqual([]);
  });
});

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

// P5 O16 M3c (D9, D40): an engine host that lists `host.holder`, met by an app (or a `mawsd`) of another build with a
// session live, is asked to hand over at its first quiet status (D63): it drains, detaches its session and exits, and the
// successor of the new build adopts it; it is never asked to exit when idle, so no banner. The e2e seams are `mawsd`'s
// (its environment, from the app that starts it), so the `mawsd` that kept the session is killed with -9 and the next
// launch starts a fresh one, over the lock the killed one left, carrying that launch's seams; the engine host serves on.
test('(f) P5 O16 M3: an update with a session live: the engine host hands it over at once, the successor adopts it, no banner', async () => {
  await withScratch('updated-handover', async (s) => {
    s.useStub();
    const first = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep' });
    const status = await s.ready(first.page);
    const [pid, daemon] = [status.supervisor!.pid, status.daemon!.pid];
    const id = await s.record(first.page);
    await startTurn(first.page, s, id);
    const { requestId } = await untilRequested(first.page, id);
    const engine = (await statusOf(first.page, id)).pid!;
    await s.quit(first);
    expect(first.quitLines()).toContain(keptQuitLine());
    process.kill(daemon, 'SIGKILL');
    await expect.poll(() => isAlive(daemon)).toBe(false);
    expect(isAlive(pid), 'the engine host outlives mawsd').toBe(true);

    const run = await s.launch({ MAWS_E2E_BUILD_ID: 'stale' });
    const moved = await successorOfOwnBuild(s, run.page, pid);
    expect(moved, 'a supervisor of the app’s own build, nothing armed').toMatchObject({ matches: 'same', supervisor: { exitWhenIdle: false } });
    await expect.poll(() => isAlive(pid), { timeout: 10_000, message: 'the old engine host is gone' }).toBe(false);
    await adoptedThenCompleted(s, run.page, id, engine, requestId);
    await expect(banner(run.page, 'Updated. Finishes when'), 'no update banner: the old host hands over, it never waits for idle').toHaveCount(0);
    expect((await s.ready(run.page)).lastExit, 'no unexpected exit').toBeNull();
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

// ---- the release and what starts a released session -------------------------------------------------------------------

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
// shows in its tab. Give the resume its own answer: the stub writes no transcript to disk, so the resumed launch
// can't page back to the first launch's reply, nor should that old reply count as the new one.
test('(n) perf-under-load M14: the session on screen stays live; idle in a background tab it is released and marked; the first keystroke starts it and Send answers', async () => {
  const IDLE_MS = 5_000;
  await withScratch('attention', async (s) => {
    s.useStub();
    s.trustRepo(); // its resume, as any resume, runs only in a trusted directory
    const run = await s.launch({ MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS), MAWS_E2E_ATTENTION_GRACE_MS: '1000' });
    const { page } = run;
    await s.ready(page);
    const REPLY = 'MAWS_BASH_8823';
    const RESUMED = 'MAWS_RESUMED_8823';
    const fixture = withReply(turnsJournal(s.root, 'attention', 1));
    const id = await s.record(page);
    await showSession(page, id);
    await attend(run.maws);
    await s.launchSession(page, id, fixture, { cwd: s.repo });
    value(await invoke(page, 'session.send', { appSessionId: id, content: 'turn 1' }));
    await expect.poll(async () => (await eventsOf(page, id)).some((e) => e.kind === 'turn.ended'), { timeout: 30_000, message: 'its turn ends' }).toBe(true);

    // attended: on screen in the focused window, past its idle time
    await new Promise((r) => setTimeout(r, IDLE_MS + 3_000));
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
    writeFileSync(fixture, readFileSync(fixture, 'utf8').replaceAll(REPLY, RESUMED));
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
    await expect(transcript.getByText(RESUMED, { exact: true })).toHaveCount(0);
    await page.keyboard.type('urn 1');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await ofResumed()).some((e) => e.kind === 'turn.ended'), { timeout: 30_000, message: 'Send’s reply arrives' }).toBe(true);
    await expect(transcript.getByText(RESUMED, { exact: true }), 'the resumed reply shows in the same tab').toHaveCount(1);
    expect(exits(s, id).filter((r) => r.frame.reason === 'idle'), 'released once').toHaveLength(1);
    expect(run.maws.consoleErrors()).toEqual([]);
  });
});

// MAWS #974 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-19 and DL-57): a message to a session
// MAWS released resumes it and is delivered once. sminos is a stand-in (support/held-sminos.ts) that keeps 1.81.0's
// contract: MAWS's idle release asks `release <id>` before the stop (checked), a message to the marked session is held
// and listed, and once a process of the session answers at its inbox (the stub engine's) the event is pushed there and
// taken off the listing. MAWS starts the session, once, and sends nothing; the receiving engine gets the event once.
// A peer's `say` stands for every kind sminos holds: MAWS reads none of them apart.
test('(n″) MAWS #974: a peer’s say held for a released session starts it once, and is delivered once', async () => {
  const IDLE_MS = 5_000;
  await withScratch('held-say', async (s) => {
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
      const fixture = withReply(turnsJournal(s.root, 'held-say', 1));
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
      const event = { session: engineSessionId, project: 'local-work', key: 'peer-say/7a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d:7', kind: 'say' as const, owed: new Date().toISOString() };
      sminos.hold(event);
      await expect.poll(async () => { const st = await statusOf(page, id); return st.launchId !== launchId && st.process === 'ready'; }, { timeout: 30_000, message: 'the held message starts the session' }).toBe(true);
      const resumed = (await statusOf(page, id)).launchId;
      const toIt = () => sminos.delivered().filter((d) => d.frame.key === event.key);
      await expect.poll(() => toIt().length, { timeout: 15_000, message: 'sminos delivers the held event to the started session' }).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 1_500)); // anything twice would land in this
      expect(toIt(), 'delivered once, to that session, as held').toEqual([{ session: engineSessionId, frame: { key: event.key, kind: 'say', project: 'local-work' } }]);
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
});
