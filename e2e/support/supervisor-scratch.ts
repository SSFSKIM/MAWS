// A detached supervisor's end-to-end scratch (E10 execution document, M4; moved here from e2e/supervisor.spec.ts for
// the two-build check, e2e/cross-build.spec.ts): a case's profile across its relaunches, its supervisors and the kept
// session's fixtures. Each case owns a scratch profile across its relaunches (`launchMaws({userData, keepConfigHome:
// true})`), and every supervisor it starts is killed and its files removed in the case's cleanup, whatever happened.
// A launch may run another checkout's built app on the same profile (`root`, launch.ts), so a case can keep a session on
// one build's supervisor and attach another build's app to it.
// P5 O2 M7 (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md): a launch runs on the daemon shape: main reaches the
// engine host through a private `mawsd` on the profile, whose lock and sockets are under `<profile>/mawsd/`; the engine
// host keeps the supervisor's files. `ready` waits for main to know the daemon too, and every `mawsd` the case saw is
// killed with the supervisors. P5 O15 M1 (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md): the daemon shape
// is the default whatever the runner's env says, the embedded shape no suite's to launch; a launch's `env` may still
// name another mode, as e2e/cross-build.spec.ts does for a peer build that predates the daemon shape.
// P5 O16 M2b (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md; D28, D31): a case that calls `useStub` runs its
// sessions on the stub engine, a real process each under a real session host, instead of the in-process replay:
// every launch of the app names the stub (MAWS_E2E_ENGINE_BIN), and `launchSession` (and so `startTurn`) launches live
// sessions that play their fixture on it. Every other case keeps the replay.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import { DAEMON_FILES, daemonPaths } from '@shared/daemon/files';
import type { HostStatus } from '@shared/ipc/schema/host';
import { invoke, launchReady, value } from './c7-replay';
import { launchMaws, onLaunched, REPO_ROOT, type MawsLaunch } from './launch';
import { killScratchProcesses } from './processes';
import { tmpSocketDirOf } from './supervisor-socket';
import { stubLaunchReady, stubResumeJournal, writeStubEngine, type StubEngine, type StubSceneOptions } from './stub-engine'; // P5 O16 M2b
import { createRedactor } from '../../test/live/support/public-evidence.mjs'; // P5 O16 M3c

// C3's permission round trip: a prompt, ~44 `in` rows, a Bash `can_use_tool` (seq 49) the replay holds at until it is
// answered, ~40 more rows to the turn's result (seq 93), then a hold at the next prompt. Unpaced, the turn stays open at
// the request for as long as nobody answers it, which is how the cases keep a session mid-turn.
export const PERMISSION = 'spikes/protocol-probe/fixtures/permission-roundtrip.jsonl';

export function firstPrompt(fixture: string): string {
  for (const line of readFileSync(join(REPO_ROOT, fixture), 'utf8').split('\n')) {
    if (!line) continue;
    const row = JSON.parse(line) as { direction: string; frame: { type: string; message?: { content: string } } };
    if (row.direction === 'out' && row.frame.type === 'user') return row.frame.message!.content;
  }
  throw new Error(`${fixture} records no prompt`);
}
export const PROMPT = firstPrompt(PERMISSION);

// The kept-session fixture: the permission round trip with one tool result the engine denied because auto mode is
// unavailable (its `tool_result_meta` names `non_execution_kind: 'automode-unavailable'`, the row's shape as
// test/fixtures/transcript/denials.jsonl records it) inserted right before its request, so the span the app is closed
// for holds an event whose derived effect only main's `session.eventBatch` listeners produce: the attention service's
// "Auto mode unavailable" item (nothing else derives it, the resync folds only the digest, and the first app never saw
// the event). Every build of a cross-build pair derives it, build F (`f1852de3a`) included. UX wave U3a (decision 16):
// until O-34 the item was a failed background task's, which this build no longer raises.
// The session runs in auto mode up to the denial, as an engine that refuses a call this way does: the recording's
// initialize answer and its first turn's system/init say `auto` (they recorded `default`). A spine that restores the item
// from the index retires it at the first ready status it hears in another mode (the attention service's restore rule),
// and across a handover that status is the kept host's or the successor's, whichever the new spine hears first. The
// successor's re-initialize is answered by the stub's handshake prelude, which says `auto`, so a recording left in
// `default` kept the item only when the successor's status came first (the handover crossing's flake of 2026-11-29).
export const TAIL_TOOL_USE = 'toolu_e10tail01';
export const TAIL_ITEM = 'Auto mode unavailable: switch out of auto mode to continue'; // the item's summary, the same at build F
export function tailFixture(dir: string): string {
  const rows = readFileSync(join(REPO_ROOT, PERMISSION), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as JournalRow);
  const at = rows.findIndex(isRequestRow);
  for (const row of rows.slice(0, at)) inAutoMode(row);
  const before = rows[at - 1]!;
  const denied = {
    type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: TAIL_TOOL_USE, content: 'Auto mode is unavailable for this session.', is_error: true }] },
    parent_tool_use_id: null, uuid: 'e1000000-0000-4000-8000-000000000001', tool_use_result: 'Error: Auto mode is unavailable for this session.',
    tool_result_meta: [{ id: TAIL_TOOL_USE, non_execution_kind: 'automode-unavailable' }], session_id: before.frame.session_id,
  };
  rows.splice(at, 0, { seq: 0, direction: 'in', at: before.at, frame: denied });
  const path = join(dir, 'permission-tail-item.jsonl');
  writeFileSync(path, `${rows.map((row, k) => JSON.stringify({ ...row, seq: k + 1 })).join('\n')}\n`);
  return path;
}
// A row that states the session's permission mode (the initialize answer's `current_permission_mode`, a system/init's
// `permissionMode`), made to state `auto`.
function inAutoMode(row: JournalRow): void {
  if (row.direction !== 'in') return;
  const answer = (row.frame.response as { response?: Record<string, unknown> } | undefined)?.response;
  if (row.frame.type === 'control_response' && answer && typeof answer.current_permission_mode === 'string') answer.current_permission_mode = 'auto';
  if (row.frame.type === 'system' && row.frame.subtype === 'init' && typeof row.frame.permissionMode === 'string') row.frame.permissionMode = 'auto';
}

export interface Lock { pid: number; procStart: string; socketPath: string; buildId: string }

// The shape a launch runs on unless its `env` says otherwise (P5 O15 M1).
export const HOST_MODE = 'daemon';
// The quit guard's line for a quit that leaves one session running mid-turn (`parts`, the report's words): nothing is
// asked, the sessions outliving the app (P5 O3-D, Q1)
export const keptQuitLine = (parts = '1 mid-turn') => `quit-guard: ${parts}, not asked: they outlive the app`;
export interface JournalRow { seq: number; direction: string; at: string; frame: Record<string, unknown> }
export const isRequestRow = (r: JournalRow) => r.direction === 'in' && (r.frame.request as { subtype?: string } | undefined)?.subtype === 'can_use_tool';
// The row tailFixture inserts: the tool result denied because auto mode is unavailable.
export const isTailItemRow = (r: JournalRow) => r.direction === 'in' && r.frame.type === 'user' && ((r.frame.tool_result_meta as { non_execution_kind?: string }[] | undefined) ?? []).some((m) => m.non_execution_kind === 'automode-unavailable');

// ---- one case's scratch profile, its launches and its supervisors ------------------------------------------------------

export interface Run {
  maws: MawsLaunch;
  page: Page;
  child: ChildProcess;
  output(): string; // the app's stdout and stderr so far
  quitLines(): string[];
  exited: Promise<void>;
}

export interface ScratchOptions {
  shortRoot?: boolean;
}

export class Scratch {
  readonly root: string;
  readonly userData: string;
  readonly repo: string;
  readonly engineId = randomUUID();
  readonly supervisors = new Set<number>(); // every supervisor pid this case saw
  readonly daemons = new Set<number>(); // every `mawsd` pid this case saw (the daemon shape)
  stub: StubEngine | null = null; // P5 O16 M2b: the case's engine, once `useStub` wrote it
  private readonly runs: Run[] = [];
  private readonly sockets = new Set<string>();

  // P5 O17 M7 fix 1: `shortRoot`, a root under /tmp with a short prefix, for a case whose sockets live under the
  // profile: the daemon's cua sockets (`<profile>/mawsd/cua/<digest>.sock`, else a fallback under TMPDIR), the app's
  // (`<profile>/browser/cua/<id>.sock`, no fallback) and a connector's control socket in the repository fit 103 bytes
  // only there, as e2e/support/headless-browser.ts's scene makes its own
  constructor(name: string, opts: ScratchOptions = {}) {
    this.root = realpathSync(mkdtempSync(opts.shortRoot ? '/tmp/ms-' : join(tmpdir(), `maws-e10-${name}-`)));
    this.userData = join(this.root, 'ud');
    this.repo = join(this.root, 'repo');
    mkdirSync(this.repo, { recursive: true });
    // A session C4 files from a transcript in the engine store, so the replayed launch has a record (the sidebar, the
    // quit report and the panel read records); the store is kept across relaunches.
    const project = join(this.userData, 'claude-config', 'projects', this.repo.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(project, { recursive: true });
    const row = { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: 'supervisor e2e session' }, uuid: randomUUID(), timestamp: '2026-10-06T10:00:00.000Z', cwd: this.repo, sessionId: this.engineId, version: '2.1.283' };
    writeFileSync(join(project, `${this.engineId}.jsonl`), `${JSON.stringify(row)}\n`);
  }

  // MAWS #974: the journal a later resume of `engineSessionId` plays on the stub (stub-engine.ts `stubResumeJournal`)
  stubResume(engineSessionId: string, fixture: string): void {
    if (this.stub === null) throw new Error('stubResume: the case runs no stub engine');
    stubResumeJournal(this.stub, engineSessionId, fixture);
  }

  // The repository trusted in the engine's store, as a person's first start there leaves it: a resume runs only in a
  // trusted directory, and the scenes' sessions are launched through the stub's seam, which records no trust
  trustRepo(): void {
    const path = join(this.userData, 'claude-config', '.claude.json');
    const stored = (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}) as { projects?: Record<string, Record<string, unknown>> };
    const projects = { ...stored.projects, [this.repo]: { ...stored.projects?.[this.repo], hasTrustDialogAccepted: true } };
    mkdirSync(join(this.userData, 'claude-config'), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ ...stored, projects }, null, 2)}\n`);
  }

  get dir(): string {
    return join(this.userData, 'supervisor');
  }
  file(name: string): string {
    return join(this.dir, name);
  }
  lock(): Lock | null {
    try {
      const lock = JSON.parse(readFileSync(this.file('host.lock'), 'utf8')) as Lock;
      this.supervisors.add(lock.pid);
      this.sockets.add(lock.socketPath);
      return lock;
    } catch {
      return null;
    }
  }
  log(): string {
    return existsSync(this.file('host.log')) ? readFileSync(this.file('host.log'), 'utf8') : '';
  }

  // The daemon shape's `mawsd`: its directory, files, lock and log.
  get daemonDir(): string {
    return join(this.userData, DAEMON_FILES.dir);
  }
  daemonFile(name: string): string {
    return join(this.daemonDir, name);
  }
  daemonSockets(): Record<'engine-host' | 'pty-host' | 'machine', string> {
    return daemonPaths(this.userData).sockets;
  }
  daemonLock(): Lock | null {
    try {
      const lock = JSON.parse(readFileSync(this.daemonFile(DAEMON_FILES.lock), 'utf8')) as Lock;
      this.daemons.add(lock.pid);
      return lock;
    } catch {
      return null;
    }
  }
  daemonLog(): string {
    return existsSync(this.daemonFile(DAEMON_FILES.log)) ? readFileSync(this.daemonFile(DAEMON_FILES.log), 'utf8') : '';
  }

  // P5 O16 M3c: a failed stub case's engine-host and `mawsd` logs, every generation, redacted and each cut to its last
  // 256 KiB, into the test's output (a relaunch's own evidence excludes a profile's earlier logs, and a stub case's
  // story spans its relaunches); the stub is the test's own engine, so nothing in them is the runner's
  keepLogs(outputDir: string): void {
    const redact = createRedactor(process.env);
    const sources: [string, string][] = [
      [this.file('host.log.1'), 'scratch-host.previous.log'], [this.file('host.log'), 'scratch-host.log'],
      [this.daemonFile(`${DAEMON_FILES.log}.1`), 'scratch-mawsd.previous.log'], [this.daemonFile(DAEMON_FILES.log), 'scratch-mawsd.log'],
    ];
    mkdirSync(outputDir, { recursive: true });
    for (const [from, name] of sources) {
      if (!existsSync(from)) continue;
      const text = readFileSync(from, 'utf8');
      writeFileSync(join(outputDir, name), redact(text.length > 256 * 1024 ? text.slice(text.indexOf('\n', text.length - 256 * 1024) + 1) : text));
    }
  }

  // P5 O16 M2b: the case's sessions on the stub engine from here on, `rowMs` the pace of its `in` rows (the value the
  // case gives MAWS_E2E_REPLAY_ROW_MS); call before the first launch that should name it
  useStub(opts: StubSceneOptions = {}): StubEngine {
    this.stub = writeStubEngine(this.root, opts);
    return this.stub;
  }

  // P5 O16 M3c: `fixture` as the seeded transcript's own session (its recorded session id replaced by this case's engine
  // id), for a resume of the record: the record, its transcript and its binding keep one engine session id
  asOwnSession(fixture: string): string {
    const text = readFileSync(join(REPO_ROOT, fixture), 'utf8');
    const recorded = text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as JournalRow).find((r) => r.direction === 'in' && typeof r.frame.session_id === 'string')!.frame.session_id as string;
    const path = join(this.root, `own-${randomUUID()}.jsonl`);
    writeFileSync(path, text.replaceAll(recorded, this.engineId));
    return path;
  }

  // P5 O16 M3c: a subagent transcript of the seeded session (`<sessionId>/subagents/agent-<id>.jsonl` beside the
  // transcript), as the engine writes one when the model starts an agent
  writeAgent(agentId: string): void {
    const dir = join(this.userData, 'claude-config', 'projects', this.repo.replace(/[^a-zA-Z0-9]/g, '-'), this.engineId, 'subagents');
    mkdirSync(dir, { recursive: true });
    const row = { parentUuid: null, isSidechain: true, type: 'user', message: { role: 'user', content: `agent ${agentId}'s task` }, uuid: randomUUID(), timestamp: new Date().toISOString(), cwd: this.repo, sessionId: this.engineId, agentId, version: '2.1.283' };
    writeFileSync(join(dir, `agent-${agentId}.jsonl`), `${JSON.stringify(row)}\n`);
  }

  // P5 O16 M3c: `mawsd <args> --profile <profile>`, the built CLI under this checkout's Electron as Node, as an owner
  // runs it against the profile's daemon (src/mawsd/cli.ts)
  mawsd(args: string[], timeoutMs = 150_000): Promise<{ status: number | null; stdout: string; stderr: string }> {
    const electron = join(REPO_ROOT, 'node_modules', 'electron', 'dist', readFileSync(join(REPO_ROOT, 'node_modules', 'electron', 'path.txt'), 'utf8').trim());
    const script = join(REPO_ROOT, 'out', 'main', 'mawsd.js');
    return new Promise((done, failed) => {
      const run = spawn(electron, ['--disable-sigusr1', script, ...args, '--profile', this.userData], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MAWS_E2E: '1' }, stdio: ['ignore', 'pipe', 'pipe'], argv0: 'mawsd' });
      let [stdout, stderr] = ['', ''];
      run.stdout!.on('data', (chunk: Buffer) => void (stdout += chunk.toString()));
      run.stderr!.on('data', (chunk: Buffer) => void (stderr += chunk.toString()));
      const timer = setTimeout(() => {
        run.kill('SIGKILL');
        failed(new Error(`mawsd ${args.join(' ')} did not end within ${timeoutMs} ms: ${stdout}${stderr}`));
      }, timeoutMs);
      run.once('exit', (status) => {
        clearTimeout(timer);
        done({ status, stdout, stderr });
      });
    });
  }

  // P5 O16 M3c: the session's journaled stderr lines, oldest first (the stub's directives print theirs there)
  stderrOf(id: string): string[] {
    return this.journal(id).filter((r) => r.direction === 'stderr').map((r) => String(r.frame.text ?? ''));
  }

  // A session of `fixture` launched and ready: live on the stub engine under `useStub`, else the in-process replay.
  async launchSession(page: Page, id: string, fixture: string, over: Partial<LaunchSpec> = {}): Promise<void> {
    if (this.stub !== null) await stubLaunchReady(page, this.stub, id, fixture, over);
    else await launchReady(page, id, fixture, over);
  }

  // `root`: another checkout whose built app runs on this profile instead of this one's (launch.ts). The app's output is
  // read from the moment the launch resolves (`onLaunched`), so main's lines from its start (its first connect) are kept.
  async launch(env: Record<string, string> = {}, root?: string): Promise<Run> {
    let text = '';
    const read = (app: ElectronApplication) => {
      app.process().stdout?.on('data', (chunk) => (text += String(chunk)));
      app.process().stderr?.on('data', (chunk) => (text += String(chunk)));
    };
    const maws = await onLaunched(read, () => launchMaws({ userData: this.userData, keepConfigHome: true, root, ...(this.stub && { syntheticEngineBin: this.stub.bin }) /* P5 O16 M3c: the stub is the test's own engine, so its logs are kept as a replay's are */, env: { MAWS_HARNESS: '0', MAWS_HOST_MODE: HOST_MODE, MAWS_ENGINE_REPLAY: '1', ...(this.stub && { MAWS_E2E_ENGINE_BIN: this.stub.bin }), ...env } }));
    const child = maws.app.process(); // Playwright drops app.process() once the app closes; the cleanup still needs it
    const exited = new Promise<void>((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : child.once('exit', () => resolve())));
    const run: Run = { maws, page: maws.page, child, output: () => text, quitLines: () => text.split('\n').filter((l) => l.startsWith('quit-guard:')), exited };
    this.runs.push(run);
    return run;
  }

  // The connected supervisor as main reports it, once main is ready with one (and, on the daemon shape, knows the daemon:
  // an app on another mode is a peer build's, e2e/cross-build.spec.ts).
  async ready(page: Page, match: (s: HostStatus) => boolean = () => true, timeout = 30_000): Promise<HostStatus> {
    let status: HostStatus | null = null;
    await expect
      .poll(async () => {
        const answer = await invoke(page, 'host.status', undefined);
        status = answer.ok ? answer.value : null;
        return status !== null && status.state === 'ready' && status.supervisor !== null && (status.transport !== 'daemon' || status.daemon !== null) && match(status);
      }, { timeout, message: 'main is connected to a supervisor' })
      .toBe(true);
    const s = status as unknown as HostStatus;
    this.supervisors.add(s.supervisor!.pid);
    if (s.daemon) this.daemons.add(s.daemon.pid);
    return s;
  }

  // The record C4 filed for the seeded transcript.
  async record(page: Page): Promise<AppSessionId> {
    let id = '';
    await expect
      .poll(async () => (id = value(await invoke(page, 'session.list', {})).sessions.find((s) => s.engineSessionId === this.engineId)?.appId ?? ''), { timeout: 20_000, message: 'the seeded session has a record' })
      .not.toBe('');
    return id as AppSessionId;
  }

  // Every journal row of the session's launches, oldest file first.
  journal(id: string): JournalRow[] {
    const dir = join(this.userData, 'engine-host', 'journal', id);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith('.jsonl'))
      .sort()
      .flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as JournalRow));
  }

  // The app killed with SIGKILL (no quit, no question): its supervisor is left with no client.
  async killApp(run: Run): Promise<void> {
    run.child.kill('SIGKILL');
    await run.exited;
  }

  // A quit ends in about 0.2 to 0.6 s on a hosted Mac (39 timed in run 42152465959). One that runs past the bound says
  // how far it got, in ms from the call (main's report and the guard's line), and leaves the process's stacks beside the
  // test's results. On a saturated Mac the exit can stall in Chromium's teardown, after the app's own shutdown: its
  // thread pool waits for a shutdown-blocking task on a background-QoS worker the kernel does not schedule (probe run
  // 42174440050, symbolicated against Electron 44.4.5's symbols; tracker, 2026-11-06).
  async quit(run: Run): Promise<void> {
    const started = Date.now();
    const at: Record<string, number> = {};
    const watch = () => {
      let tail = '';
      return (chunk: Buffer | string) => {
        const text = tail + String(chunk);
        tail = text.slice(text.lastIndexOf('\n') + 1);
        for (const [name, line] of [['report', /(^|\n)quit-report:/], ['guard', /(^|\n)quit-guard:/]] as const) {
          if (at[name] === undefined && line.test(text)) at[name] = Date.now() - started;
        }
      };
    };
    const stdout = watch();
    const stderr = watch();
    run.child.stdout?.on('data', stdout);
    run.child.stderr?.on('data', stderr);
    try {
      // Playwright's close is the same app.quit() followed by its inspector's detach, so main's end never waits on the
      // inspector: with it still attached, Node holds the exited main loop until Playwright reads that wait's stderr line
      // (run 41995538110's red ended on that line). The exit is still what the bound waits for.
      const closing = run.maws.app.close().catch(() => {});
      await bounded(run.exited, 20_000, () => {
        const phases = Object.entries(at).map(([name, ms]) => `${name} +${ms} ms`).join(', ') || 'no line';
        return `MAWS did not quit; the guard said ${JSON.stringify(run.quitLines())}; seen: ${phases}; stacks: ${sampleStuck(run.child.pid)}`;
      });
      await closing;
    } finally {
      run.child.stdout?.off('data', stdout);
      run.child.stderr?.off('data', stderr);
    }
  }

  // Every app this case launched is killed, then every supervisor it saw or that names its profile, then the profile.
  async cleanup(): Promise<void> {
    for (const run of this.runs) {
      if (run.child.exitCode === null && run.child.signalCode === null) run.child.kill('SIGKILL');
      await bounded(run.exited, 10_000, () => `app pid ${run.child.pid} did not exit after SIGKILL`).catch((error) => console.error(error));
      await run.maws.cleanup().catch(() => {}); // the app is gone; a given profile is left to this cleanup
    }
    this.lock();
    this.daemonLock();
    let leftover: unknown = null; // a survivor is reported, after the files are removed all the same
    await killScratchProcesses(this.root, [...this.supervisors, ...this.daemons]).catch((error: unknown) => (leftover = error));
    for (const socket of this.sockets) {
      const dir = tmpSocketDirOf(this.userData, socket); // a socket under root goes with it
      if (dir !== null) rmSync(dir, { recursive: true, force: true });
    }
    const { socketDir } = daemonPaths(this.userData); // `mawsd`'s sockets' $TMPDIR fallback, when they took it
    if (!socketDir.startsWith(this.root)) rmSync(socketDir, { recursive: true, force: true });
    rmSync(this.root, { recursive: true, force: true });
    if (leftover !== null) throw leftover;
  }
}

// A process that would not exit: two seconds of its threads' stacks (macOS's `sample`) in the test's output directory,
// answered as that file's path, or why there is none.
function sampleStuck(pid: number | undefined): string {
  if (pid === undefined) return 'no pid';
  const file = test.info().outputPath(`quit-stuck-${pid}.sample.txt`);
  try {
    execFileSync('/usr/bin/sample', [String(pid), '2', '-mayDie', '-file', file], { stdio: 'ignore', timeout: 30_000 });
    return file;
  } catch (error) {
    return `sample failed: ${String(error).slice(0, 200)}`;
  }
}

export async function bounded<T>(promise: Promise<T>, ms: number, message: () => string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(message())), ms)));
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function withScratch(name: string, body: (s: Scratch) => Promise<void>, opts: ScratchOptions = {}): Promise<void> {
  const s = new Scratch(name, opts);
  let failed = false;
  try {
    await body(s);
  } catch (error) {
    failed = true;
    if (s.stub !== null) s.keepLogs(test.info().outputPath('scratch')); // P5 O16 M3c
    throw error;
  } finally {
    // a cleanup failure is the case's failure only when the body passed; otherwise it is logged and the body's error stands
    await s.cleanup().catch((error: unknown) => {
      if (!failed) throw error;
      console.error(error);
    });
  }
}

// ---- the session ------------------------------------------------------------------------------------------------------

export const statusOf = async (page: Page, id: AppSessionId) => value(await invoke(page, 'session.status', { appSessionId: id }));
// P5 O16 M3c fix wave 3: whether a successor adopted `id`; a session it has not adopted yet is unknown to it, which a poll
// reads as not yet (hosted run o16m3cfw3-2: the status was asked once the successor served, before its adoption)
export async function adoptedOf(page: Page, id: AppSessionId): Promise<boolean | undefined> {
  const status = await invoke(page, 'session.status', { appSessionId: id });
  if (!status.ok && status.error.message.includes('unknown session')) return undefined;
  return value(status).holder?.adopted;
}
export const eventsOf = async (page: Page, id: AppSessionId) => value(await invoke(page, 'session.events', { appSessionId: id, afterSeq: null, limit: null })).events;
export const suffix = (eventId: string) => eventId.split(':').slice(-2).join(':'); // `seq:i`: ids embed the session and launch
export const attentionOf = async (page: Page, id: AppSessionId, kind: AttentionItem['kind']): Promise<AttentionItem[]> =>
  value(await invoke(page, 'attention.list', undefined)).filter((i) => i.appSessionId === id && i.kind === kind);
export const pendingPermissions = (page: Page, id: AppSessionId) => attentionOf(page, id, 'permission');

// A launch of the record (replayed, or on the stub under `useStub`) and its prompt, written once the launch is ready.
export async function startTurn(page: Page, s: Scratch, id: AppSessionId, fixture = PERMISSION, prompt = PROMPT): Promise<void> {
  await s.launchSession(page, id, fixture, { cwd: s.repo });
  value(await invoke(page, 'session.send', { appSessionId: id, content: prompt }));
  await expect.poll(async () => (await statusOf(page, id)).turn !== null, { message: 'the turn is open' }).toBe(true);
}

// The fixture's request, pending (the unpaced replay holds there for as long as nobody answers).
export async function untilRequested(page: Page, id: AppSessionId): Promise<Extract<SessionEvent, { kind: 'permission.requested' }>> {
  let requested: SessionEvent | undefined;
  await expect.poll(async () => (requested = (await eventsOf(page, id)).find((e) => e.kind === 'permission.requested')) !== undefined, { timeout: 30_000 }).toBe(true);
  return requested as Extract<SessionEvent, { kind: 'permission.requested' }>;
}
