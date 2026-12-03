// Acceptance 8's process-level half (P5 O3-D M5a; docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Acceptance 8,
// D46): with no app attached, the endpoint module reaches the machine through `mawsd`'s seam over a scratch profile with a
// replayed lane B session. `onEvent` delivers the session's events (owner `engine-host`), `dispatch('machine',
// 'session.list', …)` answers the spine's records, `onEvent` carries `attention.changed` with owner `machine` for the
// session's pending permission, and MAWS's projects answer `CheckoutSource.known`. The daemon runs in this process with
// the product's options since M5b (`permanentClient`, `spine.wakeOnEvents`, `claimSpine`); the engine host is the built bundle (`out/main/`), spawned by `mawsd` as its own process under
// MAWS_ENGINE_REPLAY=1, whose replay runs no engine; the spine is the services entry, loaded on demand as the seam loads
// it. The endpoint module is a stand-in that keeps the seam it is started with (the real one needs a hub; its use of the
// same seam is process-endpoint.test.ts's). Skipped without a build, as the bundle guard is; class 1a builds first.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { launchDefaults } from '@shared/composer/launch-defaults';
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { SHEET_RING } from '@shared/maws/sheet-ring';
import { readTellLine } from '@shared/task-board/lines';
import { endHostProcess } from '../../test/support/host-exit';
import { RawApp } from '../../test/support/mawsd-scene';
import { writeReplayEngine } from '../../test/support/replay-engine';
import { answerFromOutside, landSheetAnswers, seedMawsSession, seedSheetSession, SHEET_DOOR, SHEET_SESSION } from '../../test/support/sheet-session';
import { writeSpineFixture } from '../../test/support/spine-fixture';
import { heardCalls, installedStandIn, stageStep, TASK_BOARD_FIXTURES } from '../../test/support/task-board-records';
import { readLock } from '../engine-host/supervisor-files';
import { startDaemon, type RunningDaemon } from './daemon';
import type { DaemonServices, EndpointModule } from './endpoint-seam';

// The login shell, as the spine captures it at each load (the engine's environment, which a resume's trust and the
// sheet's home are read under): the scratch one, so no test reads this machine's home
let loginShell: Record<string, string> = {};
vi.mock('@shared/host/shell-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/host/shell-env')>();
  return { ...actual, captureShellEnvironment: async () => ({ ...loginShell }) };
});

const REPO_ROOT = resolve(__dirname, '../..');
const OUT = join(REPO_ROOT, 'out/main');
const MAWSD = join(OUT, 'mawsd.js');
const PERMISSION = join(REPO_ROOT, 'spikes/protocol-probe/fixtures/permission-roundtrip.jsonl');
const SESSION = 'app-process-spine' as AppSessionId;
vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

// The two host bundles the build emits beside main (`?modulePath`): the pty host's carries node-pty, the engine host's not.
function hostBundles(): { engineHost: string; ptyHost: string } {
  const files = readdirSync(OUT).filter((name) => /^index-[A-Za-z0-9_-]+\.js$/.test(name)).map((name) => join(OUT, name));
  const pty = files.filter((file) => readFileSync(file, 'utf8').includes('node-pty'));
  const engine = files.filter((file) => !pty.includes(file));
  if (pty.length !== 1 || engine.length !== 1) throw new Error(`expected one engine host and one pty host bundle in ${OUT}: ${files.join(', ')}`);
  return { engineHost: engine[0]!, ptyHost: pty[0]! };
}

// The fixture's first recorded human prompt, sent as recorded (the replay holds at it).
function firstPrompt(fixture: string): string {
  for (const line of readFileSync(fixture, 'utf8').split('\n')) {
    if (!line) continue;
    const row = JSON.parse(line) as { direction: string; frame: { type: string; message?: { content: string } } };
    if (row.direction === 'out' && row.frame.type === 'user') return row.frame.message!.content;
  }
  throw new Error(`${fixture} records no prompt`);
}

async function until<T>(check: () => T | null | undefined | false | Promise<T | null | undefined | false>, what: string, ms = 30_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

let scratch: string;
let profile: string;
let daemon: RunningDaemon | null;
let logs: string[];
let lines: string[]; // the spine's own lines (its console, in this process)
let keeper: RawApp | null; // a machine.sock client that keeps the daemon from its idle exit (keepDaemon)

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'maws-mps-'))); // the index keeps a project's real directory (/private/var on macOS)
  profile = join(scratch, 'profile');
  mkdirSync(join(scratch, 'home'));
  mkdirSync(join(scratch, 'claude-config'));
  daemon = null;
  keeper = null;
  logs = [];
  lines = [];
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${logs.join('\n')}\n--- the spine's lines\n${lines.join('\n')}\n`));
  for (const method of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' '))); // the spine's own lines, in this process
});

afterEach(async () => {
  try {
    keeper?.destroy();
    await daemon?.stop('test over');
    const pid = readLock(join(profile, 'supervisor'))?.pid; // the engine host mawsd woke outlives it, as it does in the product
    if (pid !== undefined) await endHostProcess(pid);
  } finally {
    vi.restoreAllMocks(); // the console back first, so a failure below is heard
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

// The machine as the product composes it with no app (src/mawsd/index.ts since M5b): mawsd in this process over the
// scratch profile, the built engine host spawned by it under the replay transport, and the endpoint stand-in, which keeps
// the seam it is started with and every event it hears.
async function startMawsd(extra: NodeJS.ProcessEnv = {}): Promise<{ seam: DaemonServices; heard: { owner: string; name: string; payload: unknown }[] }> {
  const env: NodeJS.ProcessEnv = {
    PATH: '/usr/bin:/bin',
    HOME: join(scratch, 'home'),
    ZDOTDIR: join(scratch, 'home'),
    SMINOS_HOME: join(scratch, 'home'),
    CLAUDE_CONFIG_DIR: join(scratch, 'claude-config'),
    MAWS_USER_DATA: profile,
    MAWS_ENGINE_REPLAY: '1', // the replay transport: no engine runs
    MAWS_E2E: '1',
    MAWS_E2E_ENGINE_BIN: writeReplayEngine(scratch), // a probe of the binary reads this stub's version, never an installed engine
    ...extra,
  };
  let services: DaemonServices | null = null;
  const heard: { owner: string; name: string; payload: unknown }[] = [];
  const endpoint: EndpointModule = {
    start: async (seam) => {
      services = seam;
      seam.onEvent((owner, message) => void heard.push({ owner, ...message }));
    },
    stop: async () => {},
    status: () => null,
    enrollment: () => null,
    cli: async () => ({ code: 0, out: '' }),
  };
  loginShell = Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined && (['PATH', 'HOME', 'SMINOS_HOME', 'CLAUDE_CONFIG_DIR'].includes(entry[0]) || entry[0].startsWith('FAKE_SMINOS_')))); // the board's stand-in reads its knobs from the shell MAWS runs it under
  const exits: number[] = [];
  daemon = await startDaemon({
    kind: 'private',
    dir: join(profile, 'mawsd'),
    profileDir: profile,
    modules: { self: MAWSD, ...hostBundles() },
    build: { version: '0.0.0-test', commit: 'process-spine', builtAt: '2026-10-29T00:00:00.000Z' },
    env,
    exit: (code) => void exits.push(code),
    openLog: () => (line) => void logs.push(line),
    endpoint,
    // the product's options since M5b (src/mawsd/index.ts): events flow to mawsd with no app, and the spine is the machine's
    permanentClient: true,
    spine: { load: () => import('../services/entry'), wakeOnEvents: true },
    claimSpine: true,
  });
  expect(daemon, `mawsd did not start (exits ${JSON.stringify(exits)})`).not.toBeNull();
  const seam = services as DaemonServices | null;
  if (seam === null) throw new Error('the endpoint was not started');
  return { seam, heard };
}

const ok = (answer: HostResponse) => {
  if (!answer.ok) throw new Error(`${answer.error.code}: ${answer.error.message}`);
  return answer.value;
};

describe.skipIf(!existsSync(MAWSD))('the endpoint reaches the machine with no app (acceptance 8, process level)', () => {
  it('lane B events on onEvent, the spine’s records from dispatch(machine), attention.changed with owner machine, and MAWS’s projects as known checkouts', async () => {
    const folders = join(scratch, 'projects');
    await writeSpineFixture({ profile, folders, counts: { sessions: 3, projects: 2, attention: 0, pending: 0, library: 0, drafts: 0, history: 1 } });
    const project = join(folders, 'project-00');
    const { seam, heard } = await startMawsd();

    // A replayed lane B session, launched through the seam with no app: the request wakes the parked engine host
    expect(ok(await seam.dispatch('engine-host', 'session.launch', { spec: { ...launchDefaults(SESSION, project), replay: PERMISSION } }))).toMatchObject({ status: 'launching' });
    await until(async () => {
      const answer = await seam.dispatch('engine-host', 'session.status', { appSessionId: SESSION });
      return answer.ok && (answer.value as { process?: string }).process === 'ready';
    }, 'the replayed session ready');
    // Its first prompt through the endpoint's machine route: the spine's conversation-act intercept (D44(3)) loads it
    ok(await seam.dispatch('machine', 'session.send', { appSessionId: SESSION, content: firstPrompt(PERMISSION) }));

    // (1) the session's events reach the endpoint with no app attached
    await until(() => heard.some((event) => event.owner === 'engine-host' && event.name === 'session.eventBatch' && (event.payload as { appSessionId?: string }).appSessionId === SESSION), 'a lane B batch on onEvent');
    // (3) its pending permission derives in the spine's attention, which the endpoint hears with owner machine
    await until(
      () => heard.some((event) => event.owner === 'machine' && event.name === 'attention.changed' && (event.payload as { appSessionId?: string; items?: { state?: string }[] }).appSessionId === SESSION && (event.payload as { items: { state?: string }[] }).items.some((item) => item.state === 'pending')),
      'attention.changed with owner machine',
    );
    // (2) the spine's records, through the endpoint's machine route
    const listed = ok(await seam.dispatch('machine', 'session.list', { includeArchived: true })) as { sessions: { appSessionId: string }[] };
    expect(listed.sessions.length).toBeGreaterThanOrEqual(3); // the fixture's
    // (4) MAWS's projects are checkouts the endpoint knows; another directory is not
    expect(daemon!.projects.known(project)).toBe(true);
    expect(daemon!.projects.known(join(scratch, 'elsewhere'))).toBe(false);

    const status = await daemon!.status();
    expect(status.clients.engineHost).toBe(false); // no app, all along
    expect(status.spine).toMatchObject({ state: 'loaded' });
    expect(logs).toContainEqual(expect.stringMatching(/^\[spine\] loaded in \d+ ms$/));
  });
});

// The question sheet's C5, M4 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md §W, "the wake"; regression
// rows A12 and B5): a session with no process, answered from outside while the spine holds no reason of its own to wake
// the engine host. The spine is loaded by another session's events alone (a replay launched raw through the endpoint's
// seam, as a session's events reach a cold daemon), so its load is not wanted. The session and its sheet are
// test/support/sheet-session.ts's: the answer appended through the stand-in door leaves it pending for the main
// conversation. The session service's replay seam (MAWS_E2E_REPLAY_FIXTURES) hands the resume a recording whose process
// shows sminos's tool in its `mcp_status` (M2's P8) and then plays W1's ring as the engine played it.
const W1 = join(REPO_ROOT, 'spikes/protocol-probe/fixtures/qsheet/qsheet-c5-m1-w1.jsonl');
const OTHER = 'app-process-spine-other' as AppSessionId;
const IDLE_MS = 1_500; // the park clock's idle time (MAWS_E2E_SUPERVISOR_IDLE_MS)
const START_BOUND_MS = 20_000; // from the answer's append to the session's ring, the sheet's poll and a resume included
const SHOWN = { mcpServers: [{ name: 'sminos', status: 'connected', source: 'plugin', tools: [{ name: 'AskUserQuestion', annotations: {} }] }] }; // M2's P8

type Row = { seq: number; direction: string; at?: string; frame: Record<string, unknown> };
const rowsOf = (file: string): Row[] => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Row);
const ringIndex = (rows: Row[]) => rows.findIndex((row) => row.direction === 'out' && row.frame.type === 'user' && (row.frame.message as { content: string }).content === SHEET_RING);

// The resume's replay: the process's servers, then W1's ring and its turn as the engine played them (the recording's
// session id made the indexed one's). No exit row: the process stays up, idle, after the ring's turn.
function writeRingReplay(): string {
  const w1 = rowsOf(W1);
  const recorded = w1.find((row) => row.direction === 'in' && row.frame.type === 'system' && row.frame.subtype === 'init')!.frame.session_id as string;
  const ring = ringIndex(w1);
  const turn = w1.slice(ring, w1.findIndex((row, i) => i > ring && row.direction === 'in' && row.frame.type === 'system' && row.frame.subtype === 'session_state_changed' && row.frame.state === 'idle') + 1);
  const rows: Row[] = [
    { seq: 1, direction: 'out', at: '2026-11-28T00:00:00.000Z', frame: { type: 'control_request', request_id: 'mcp-1', request: { subtype: 'mcp_status' } } },
    { seq: 2, direction: 'in', at: '2026-11-28T00:00:00.001Z', frame: { type: 'control_response', response: { subtype: 'success', request_id: 'mcp-1', response: SHOWN } } },
    ...turn.map((row, n) => ({ ...row, seq: n + 3 })),
  ];
  const fixture = join(scratch, 'ring-replay.jsonl');
  writeFileSync(fixture, `${rows.map((row) => JSON.stringify(row).replaceAll(recorded, SHEET_SESSION)).join('\n')}\n`);
  return fixture;
}

// The engine host's journal rows for a session, every launch's. The journal is live: its last line may still be being
// written ("Unterminated string in JSON" on 12-02), so only the lines up to the last newline are read.
function journalOf(appSessionId: AppSessionId): Row[] {
  const dir = join(profile, 'engine-host', 'journal', appSessionId);
  if (!existsSync(dir)) return [];
  const whole = (text: string) => text.slice(0, text.lastIndexOf('\n') + 1);
  return readdirSync(dir)
    .filter((name) => name.endsWith('.jsonl'))
    .flatMap((name) => whole(readFileSync(join(dir, name), 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as Row));
}
const ringsOf = (rows: Row[]) => rows.filter((row) => row.direction === 'out' && row.frame.type === 'user' && (row.frame.message as { content?: unknown }).content === SHEET_RING);
const tellerLines = () => lines.filter((line) => line.startsWith('[sheet teller]'));
const WANTS = /^\[spine\] the sheet wants the engine host, which is /;

// Another session's replay, launched raw through the seam: W1's first turn, which the replay plays as the engine's own
// with no prompt written (a person's prompt goes through the spine, and loads it as a command), so its events load the
// spine with no command among them. No exit row: the session stays up, idle.
async function loadSpineByEvents(seam: DaemonServices): Promise<void> {
  const project = join(scratch, 'other');
  mkdirSync(project, { recursive: true });
  const w1 = rowsOf(W1);
  const replay = join(scratch, 'other-replay.jsonl');
  writeFileSync(replay, w1.slice(0, ringIndex(w1)).filter((row) => row.direction === 'in' && row.frame.type !== 'control_response').map((row) => JSON.stringify(row)).join('\n') + '\n');
  ok(await seam.dispatch('engine-host', 'session.launch', { spec: { ...launchDefaults(OTHER, project), replay } }));
  await until(async () => {
    const answer = await seam.dispatch('engine-host', 'session.status', { appSessionId: OTHER });
    return answer.ok && (answer.value as { process?: string }).process === 'ready';
  }, 'the other session ready');
  await until(() => logs.some((line) => /^\[spine\] loaded in \d+ ms$/.test(line)), 'the spine loaded by the events');
  expect(logs.filter((line) => line.startsWith('[spine] loading'))).toEqual(['[spine] loading (event)']);
}

// A client that stays on machine.sock, as a CLI or a bridge would: a private daemon with none exits once both hosts are
// parked, and the parked host is the scene. It is no app (engine-host.sock), so the park clock runs as with none.
async function keepDaemon(): Promise<void> {
  keeper = await RawApp.connect(daemon!.paths.sockets.machine, readFileSync(join(daemon!.paths.dir, 'mawsd.token'), 'utf8').trim(), { capabilities: [] });
  expect(keeper.welcomed()).toBe(true);
}

describe.skipIf(!existsSync(MAWSD))('a session with no process, answered from outside, on a spine loaded by events alone (§W; A12, B5)', () => {
  // The scene up to the answer: mawsd over the seeded session, kept from its idle exit, its spine loaded by the other
  // session's events alone; with `park`, that session stopped and the engine host parked
  async function scene(lastWriter: string, park: boolean) {
    const { appSessionId, home } = seedSheetSession({ scratch, profile, config: join(scratch, 'claude-config') }, lastWriter);
    const { seam, heard } = await startMawsd({
      SMINOS_HOME: home,
      MAWS_SMINOS_CLI: SHEET_DOOR,
      MAWS_E2E_REPLAY_FIXTURES: writeRingReplay(),
      MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS),
      MAWS_SPINE_QUIET_MS: '600000', // the spine stays loaded through the test
    });
    await keepDaemon();
    await loadSpineByEvents(seam);
    const pid = readLock(join(profile, 'supervisor'))!.pid;
    if (park) {
      ok(await seam.dispatch('engine-host', 'session.stop', { appSessionId: OTHER, reason: 'stop' }));
      await until(() => daemon!.hosts.parked('engine-host'), 'the engine host parked', IDLE_MS + 30_000);
    }
    return { appSessionId, home, heard, pid };
  }
  const spawned = () => logs.filter((line) => line.startsWith('[hosts] spawned a supervisor')).length;
  const welcomed = () => logs.filter((line) => line.startsWith('[hosts] connected to supervisor')).length;
  const loads = () => logs.filter((line) => line.startsWith('[spine] loading'));

  it('A12, MAWS ran it last: the load becomes wanted, the parked host is started and welcomed, the table told, the session acquired and rung once', async () => {
    const { appSessionId, home, pid } = await scene(OWN_ENTRYPOINT, true);
    const answered = Date.now();
    answerFromOutside(home, 'page-c5m4spine01');
    await until(() => ringsOf(journalOf(appSessionId)).length > 0, 'the ring', START_BOUND_MS);
    landSheetAnswers(home);
    expect(Date.now() - answered).toBeLessThan(START_BOUND_MS);
    // the load was marked wanted and woke a new engine host, welcomed; the start went on past the capability and the
    // table (a ring is written only for keys the host's table holds) to the acquisition
    expect(logs.filter((line) => WANTS.test(line))).toEqual(['[spine] the sheet wants the engine host, which is restarting']);
    expect([spawned(), welcomed()]).toEqual([2, 2]);
    expect(readLock(join(profile, 'supervisor'))!.pid).not.toBe(pid);
    expect(daemon!.hosts.snapshot('engine-host').state).toBe('ready');
    expect(lines).toContain(`[sessions] acquire ${appSessionId} (resume)`);
    // the teller logs its start once the acquisition's answer reaches the spine, which can be after the host has
    // journalled the ring (owed.ts: `log` follows `acquire`), so its line is waited for
    await until(() => tellerLines().length > 0, 'the teller’s start line', 5_000);
    expect(tellerLines()).toEqual([`[sheet teller] ${appSessionId}: started for its sheet`]);
    // one ring, the host's own frame after its sheet_ring row, and no second once the answer has landed
    await until(() => journalOf(appSessionId).some((row) => row.direction === 'in' && row.frame.type === 'system' && row.frame.subtype === 'session_state_changed' && row.frame.state === 'idle'), 'the ring’s turn ended');
    await new Promise((done) => setTimeout(done, 4_000)); // past the ringer's first deadline (RING_STILL_MS[0])
    const journal = journalOf(appSessionId);
    const rings = ringsOf(journal);
    expect(rings).toHaveLength(1);
    expect(journal[journal.indexOf(rings[0]!) - 1]!.frame).toEqual({ event: 'sheet_ring', messageUuid: rings[0]!.frame.uuid });
    expect(loads()).toEqual(['[spine] loading (event)']); // the one load, the events'
  });

  it('A12, a terminal ran it last: the host stays parked and receives nothing', async () => {
    const { appSessionId, home, heard } = await scene('cli', true);
    const changes = () => heard.filter((event) => event.owner === 'machine' && event.name === 'sheet.changed' && (event.payload as { session?: string }).session === SHEET_SESSION).length;
    const before = changes();
    answerFromOutside(home, 'page-c5m4spine01');
    await until(() => changes() > before, 'the sheet service’s word of the answer', START_BOUND_MS);
    await new Promise((done) => setTimeout(done, 3_000)); // the teller's pass, and any start it could make
    expect(daemon!.hosts.parked('engine-host')).toBe(true);
    expect([spawned(), welcomed()]).toEqual([1, 1]); // the first host's alone, before the park
    expect(logs.filter((line) => WANTS.test(line))).toEqual([]);
    expect(lines).not.toContain(`[sessions] acquire ${appSessionId} (resume)`);
    expect(tellerLines()).toEqual([]);
    expect(journalOf(appSessionId)).toEqual([]);
  });

  it('B5: with the host streaming for another session, the start is made without a second welcome, within the bound', async () => {
    const { appSessionId, home, pid } = await scene(OWN_ENTRYPOINT, false);
    const answered = Date.now();
    answerFromOutside(home, 'page-c5m4spine01');
    await until(() => ringsOf(journalOf(appSessionId)).length > 0, 'the ring', START_BOUND_MS);
    landSheetAnswers(home);
    expect(Date.now() - answered).toBeLessThan(START_BOUND_MS);
    // the teller logs its start once the acquisition's answer reaches the spine, which can be after the host has
    // journalled the ring (owed.ts: `log` follows `acquire`), so its line is waited for
    await until(() => tellerLines().length > 0, 'the teller’s start line', 5_000);
    expect(tellerLines()).toEqual([`[sheet teller] ${appSessionId}: started for its sheet`]);
    // `want` resolved from the welcome already current: nothing asked of the daemon, the same host and the one link
    expect(logs.filter((line) => WANTS.test(line))).toEqual([]);
    expect([spawned(), welcomed()]).toEqual([1, 1]);
    expect(readLock(join(profile, 'supervisor'))!.pid).toBe(pid);
    expect(loads()).toEqual(['[spine] loading (event)']);
  });
});

// The Task Board's waker over the real seam (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md M4, "When MAWS
// starts a session"): the scene above with the board's stand-in installed as a sminos whose shipped set is version 5
// (test/support/task-board-records.ts, `installedStandIn`) in place of the sheet's door, and a session MAWS launched and
// wrote last with no process: the asker of the pin's `tell-sends-now`. Once the host is parked, the pin's store before
// that step is put in place, its outcome dated now (the waker's clock is the machine's, and an act older than three days
// is no longer owed), so the watch's stamp moves and the waker's pass finds the outcome owed and its target gone. The
// resume's replay is W1's first turn as the engine's own (no `out` row: the replay holds for nothing MAWS writes), under
// the indexed session's id; the door's step is staged so that the one `tell` it is handed is the pin's line.
const BOARD_SESSION = '5eed0000-0000-4000-8000-0000000000a3' as SessionId; // the pin's asker, and the indexed session's engine id
const BOARD_WANTS = /^\[spine\] the board wants the engine host, which is /;

describe.skipIf(!existsSync(MAWSD))('a session an act asked to wake, started by the board’s waker on a spine loaded by events alone (B3 M4)', () => {
  let home: string;
  let heard: string;
  beforeEach(() => {
    home = join(scratch, 'sminos');
    heard = join(scratch, 'heard.jsonl');
    mkdirSync(home, { recursive: true });
  });

  function writeBoardReplay(): string {
    const w1 = rowsOf(W1);
    const recorded = w1.find((row) => row.direction === 'in' && row.frame.type === 'system' && row.frame.subtype === 'init')!.frame.session_id as string;
    const rows = w1.slice(0, ringIndex(w1)).filter((row) => row.direction === 'in' && row.frame.type !== 'control_response');
    const fixture = join(scratch, 'board-replay.jsonl');
    writeFileSync(fixture, `${rows.map((row) => JSON.stringify(row).replaceAll(recorded, BOARD_SESSION)).join('\n')}\n`);
    return fixture;
  }

  // The pin's store before `tell-sends-now`, its one outcome dated now and with the `wake` given, put in place at once
  function seedOwed(wake: boolean): void {
    const state = JSON.parse(readFileSync(join(TASK_BOARD_FIXTURES, 'tell-sends-now', 'before', 'tasks', 'state.json'), 'utf8')) as { tasks: Record<string, { outcomes: { at: string; wake: boolean }[] }> };
    const outcome = state.tasks.t1!.outcomes[0]!;
    outcome.at = new Date().toISOString();
    outcome.wake = wake;
    mkdirSync(join(home, 'tasks'), { recursive: true });
    writeFileSync(join(home, 'tasks', 'state.json.next'), `${JSON.stringify(state, null, 1)}\n`);
    renameSync(join(home, 'tasks', 'state.json.next'), join(home, 'tasks', 'state.json'));
  }

  // mawsd over the seeded session with the switch as given, its spine loaded by the other session's events, that session
  // stopped and the host parked; then the store
  async function scene(lastWriter: string, over: { wake: boolean; switchOn: boolean }) {
    const appSessionId = seedMawsSession({ scratch, profile, config: join(scratch, 'claude-config') }, BOARD_SESSION, lastWriter, 'Log in to the console for me.');
    const targets = join(scratch, 'targets.json');
    writeFileSync(targets, JSON.stringify({ [BOARD_SESSION]: { state: 'gone', runner: 'maws' } }));
    stageStep(home, 'tell-sends-now');
    const { seam } = await startMawsd({
      SMINOS_HOME: home,
      MAWS_SMINOS_CLI: installedStandIn(join(scratch, 'plugin'), 5),
      MAWS_TASK_BOARD: '1',
      MAWS_TASK_BOARD_WAKE: over.switchOn ? '1' : '0',
      FAKE_SMINOS_BOARD_HEARD: heard,
      FAKE_SMINOS_TARGETS: targets,
      MAWS_E2E_REPLAY_FIXTURES: writeBoardReplay(),
      MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS),
      MAWS_SPINE_QUIET_MS: '600000', // the spine stays loaded through the test
    });
    await keepDaemon();
    await loadSpineByEvents(seam);
    ok(await seam.dispatch('engine-host', 'session.stop', { appSessionId: OTHER, reason: 'stop' }));
    await until(() => daemon!.hosts.parked('engine-host'), 'the engine host parked', IDLE_MS + 30_000);
    const reads = boardReads();
    seedOwed(over.wake);
    await until(() => boardReads() > reads, 'the watch’s read of the store');
    return appSessionId;
  }
  const calls = () => heardCalls(heard).map((call) => ({ ...call, verb: call.argv.join(' ') }));
  const boardReads = () => calls().filter((call) => call.verb === 'task list --json').length;
  const acts = () => calls().filter((call) => call.verb === 'task act');
  const wakerLines = () => lines.filter((line) => line.startsWith('[board waker]'));
  const userFrames = (appSessionId: AppSessionId) => journalOf(appSessionId).filter((row) => row.direction === 'out' && row.frame.type === 'user');

  it('an owed outcome whose MAWS-run asker has no process wakes the parked host through `want`, starts that session, and has the door handed one `tell` for it; MAWS writes no message into it', async () => {
    const appSessionId = await scene(OWN_ENTRYPOINT, { wake: true, switchOn: true });
    await until(() => acts().length > 0, 'the door’s `tell`', START_BOUND_MS);
    expect(logs.filter((line) => BOARD_WANTS.test(line))).toHaveLength(1);
    expect(daemon!.hosts.snapshot('engine-host').state).toBe('ready');
    expect(lines.filter((line) => line === `[sessions] acquire ${appSessionId} (resume)`)).toHaveLength(1);
    const [act] = acts();
    const line = readTellLine(act!.stdin.trimEnd());
    expect(line).toMatchObject({ act: 'tell', task: 't1', session: BOARD_SESSION, keys: ['t1.1'] });
    expect(act!.stdin).toBe(`${act!.stdin.trimEnd()}\n`); // one line
    expect(wakerLines()).toEqual([`[board waker] ${appSessionId}: started for t1.1`]);
    expect(journalOf(appSessionId).some((row) => row.direction === 'in' && row.frame.type === 'system' && row.frame.subtype === 'init')).toBe(true); // the session ran
    // the door applied the step, so the outcome reads retold: no second start and no second telling at the next reads
    await new Promise((done) => setTimeout(done, 3_000));
    expect(acts()).toHaveLength(1);
    expect(lines.filter((line) => line === `[sessions] acquire ${appSessionId} (resume)`)).toHaveLength(1);
    expect(userFrames(appSessionId)).toEqual([]);
    expect(calls().some((call) => call.verb.startsWith('task act') && call.stdin.includes('"act":"shown"'))).toBe(false);
  });

  it.each([
    ['an outcome with `wake: false`', OWN_ENTRYPOINT, { wake: false, switchOn: true }],
    ['the wake switch off', OWN_ENTRYPOINT, { wake: true, switchOn: false }],
    ['a session a terminal wrote last', 'cli', { wake: true, switchOn: true }],
  ] as const)('%s: nothing is started or told, and the host stays parked', async (_, lastWriter, over) => {
    const appSessionId = await scene(lastWriter, over);
    await new Promise((done) => setTimeout(done, 3_000)); // the waker's pass, and any start it could make
    expect(daemon!.hosts.parked('engine-host')).toBe(true);
    expect(logs.filter((line) => BOARD_WANTS.test(line))).toEqual([]);
    expect(lines).not.toContain(`[sessions] acquire ${appSessionId} (resume)`);
    expect(acts()).toEqual([]);
    expect(journalOf(appSessionId)).toEqual([]);
    if (!over.switchOn) expect(calls().filter((call) => call.verb === 'task waiting --json')).toEqual([]); // no waker: nothing reads what is owed
  });
});
