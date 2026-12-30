// A profile's `mawsd` with no app (P5 O3-D M6; docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, M6, acceptance 5):
// the daemon a launch's main would start for the profile (`mawsd run --private --dir <profile>/mawsd`, the built
// out/main/mawsd.js under this checkout's Electron as Node, argv0 `mawsd`), started here beside `launchMaws` for a scene
// that wants the machine without its app: e2e:machines' profile B. Its environment is the one launchMaws would give a
// private daemon (launchEnvironment's scratch over the profile: the e2e mark, the engine store `<profile>/claude-config`,
// the replay engine stub, the scratch shell and sminos homes; then the scene's own; then supervisorEnv's rewrite).
//
// - start: spawned, then ready once its log says ` serving; ` and its machine.sock answers a client (reachMachine, the
//   CLI's link) a first `session.list`, which loads the spine and, its engine host parked with no app, wakes the host
//   for its discovery pass and answers once that pass is in the index (P5 O3-D M6 fix round 1, the discovery wake,
//   src/mawsd/daemon.ts): what is on disk is listed with nobody waking the host first. `readyAt` is that answer's time:
//   what the app's window loading was for a scene that launched the profile's app, its services up.
// - request: one command over that client (a bare machine.sock client, as the CLI's), its value or a thrown error that
//   names the code and message.
// - stop: SIGTERM (the daemon's clean stop, its spine released and `spine.lock` given up), its exit's time, then every
//   process naming the profile ended (its hosts, which outlive it by design), as a launch's cleanup ends them.
// - log: `<profile>/mawsd/mawsd.log`, which a failure quotes.
// - cli: the daemon's own command line (`mawsd <args>`) under its environment, `input` on its stdin (P5 O7 M2's remote
//   scene enrolls B with it); `nodeArgs` go before the script, Node's own flags for the daemon alone (the scene's fake
//   tailnet preload; NODE_OPTIONS would not reach it, since supervisorEnv drops it).
// - buildRoot (UX wave U6f, docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §G): the
//   checkout whose build the daemon runs, its out/main/mawsd.js under its own Electron (another build the gate checked out
//   and built beside this one, as e2e:cross-build's peer); this checkout when absent, as before. Its environment is this
//   checkout's rig's, as above.
// - sminosHome (the question sheet's C6.2, docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, M4): the
//   scratch sminos home the daemon reads, made once for the daemon's life and removed at `stop`; `prepare` is handed it,
//   so a scene can seed records there before the daemon first starts.
// - restart (the same): the daemon ended by its clean stop (SIGTERM), as a machine's daemon restarts: its engine host and
//   the sessions it runs are left running, as they outlive a daemon by design, and the profile, the sminos home and the
//   config home are kept; `between` runs while no daemon runs; then the daemon is started again with the same options,
//   or with `env` laid over the options' own (each restart from the options, not from the restart before), and is ready
//   as `start` makes it ready. `stop` still ends everything.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { daemonPaths } from '@shared/daemon/files';
import { supervisorEnv } from '@shared/host/detached-transport';
import { reachMachine, type MachineLink } from '../../src/mawsd/machine-client';
import { writeReplayEngine } from '../../test/support/replay-engine';
import { writeScratchShellHome } from '../../test/support/shell-home';
import { own } from '../../test/support/rw/leftovers';
import { REPO_ROOT } from './launch';
import { endProfileProcesses } from './processes';
import { launchEnvironment } from './scratch-env';

const MAWSD_ARGV0 = 'mawsd'; // as main's daemonStart names it (src/main/hosts/daemon.ts)
// The daemon's own start (its log's ` serving; `): a bound of O2's start, which the launch's host wait also allows
const SERVE_WITHIN_MS = 30_000;
// The first spine command's answer, the spine's cold load and the discovery wake's pass included (D24's
// launch-to-spine-ready bound)
const SPINE_WITHIN_MS = 30_000;

export interface ProfileDaemon {
  readonly welcome: {pid:number; build:string};
  userData: string;
  claudeConfigDir: string;
  sminosHome: string; // the question sheet's C6.2: the scratch sminos home it reads, kept across a restart
  readonly pid: number; // the daemon running now
  readonly readyAt: number; // when its spine first answered (Date.now()), at its latest start
  request<T>(name: string, input?: unknown): Promise<T>;
  cli(args: string[], input?: string): Promise<{ status: number | null; stdout: string; stderr: string }>;
  log(): string;
  /** The question sheet's C6.2: ended and started again in place (the header's `restart`). */
  /** `ended`: a session may have ended with it (RW10 G2), and is listed all the same (remote-scene.ts). */
  restart(opts?: { between?: () => void | Promise<void>; env?: Record<string, string>; ended?: true }): Promise<void>;
  stop(): Promise<{ exitedAt: number; code: number | null }>;
}

export interface ProfileDaemonOptions {
  userData: string;
  env?: Record<string, string>; // the scene's own (a machine name)
  keepConfigHome?: boolean; // a relaunch keeps `<profile>/claude-config`, as launchMaws's keepConfigHome does
  prepare?: (paths: { claudeConfigDir: string; sminosHome: string }) => void; // before the daemon starts: the scene's seeded transcripts (C6.2: and records)
  ipc?: (child: ChildProcess) => void; // inherited, daemon-only control for a private test preload
  nodeArgs?: string[]; // Node's flags for the daemon's process alone, before its script (a `--require` preload)
  buildRoot?: string; // UX wave U6f: the checkout whose build runs (its out/ and node_modules); this one when absent
}

// The Electron binary the daemon runs as Node (ELECTRON_RUN_AS_NODE, from supervisorEnv), as the build's own `electron`
// package names it
function electronBinary(root: string): string {
  return join(root, 'node_modules', 'electron', 'dist', readFileSync(join(root, 'node_modules', 'electron', 'path.txt'), 'utf8').trim());
}

export async function startProfileDaemon(opts: ProfileDaemonOptions): Promise<ProfileDaemon> {
  const { userData } = opts;
  const root = opts.buildRoot ?? REPO_ROOT;
  const script = join(root, 'out', 'main', 'mawsd.js');
  expect(existsSync(script), `the build at ${root} has out/main/mawsd.js (scripts/e2e-build.sh plain)`).toBe(true);
  const electron = electronBinary(root);
  const sminosHome = own(mkdtempSync('/tmp/mws-')); // short, as launchMaws makes it, so a bridge's socket path fits 103 bytes
  const base: Record<string, string> = { ...launchEnvironment(process.env, userData, sminosHome) };
  const claudeConfigDir = base.CLAUDE_CONFIG_DIR!;
  if (!opts.keepConfigHome) rmSync(claudeConfigDir, { recursive: true, force: true });
  mkdirSync(claudeConfigDir, { recursive: true });
  const kept = opts.keepConfigHome && existsSync(join(userData, 'replay-engine')) ? join(userData, 'replay-engine') : null;
  base.MAWS_E2E_ENGINE_BIN = kept ?? writeReplayEngine(userData);
  Object.assign(base, writeScratchShellHome(join(userData, 'shell-home')).env, opts.env);
  opts.prepare?.({ claudeConfigDir, sminosHome });
  const envOf = (overlay: Record<string, string> = {}) => supervisorEnv({ ...base, ...overlay }, { userData, packaged: false });
  let env = envOf();

  const paths = daemonPaths(userData, env.TMPDIR);
  const logFile = join(paths.dir, 'mawsd.log');
  const log = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8') : '');
  const ended = async () => {
    await endProfileProcesses(userData);
    rmSync(sminosHome, { recursive: true, force: true });
  };

  // One run of the daemon: spawned, serving, its machine.sock answering, its spine loaded. A run that does not get there
  // is killed and the error thrown; the caller ends the rest.
  type Run = { child: ChildProcess; machine: MachineLink; exited: Promise<{ exitedAt: number; code: number | null }>; state: { exit: { exitedAt: number; code: number | null } | null }; readyAt: number };
  async function run(): Promise<Run> {
    const servedBefore = log().split('\n').filter((line) => line.includes(' serving; ')).length;
    const child: ChildProcess = spawn(electron, ['--disable-sigusr1', ...(opts.nodeArgs ?? []), script, 'run', '--private', '--dir', paths.dir], { env, stdio: opts.ipc ? ['ignore', 'ignore', 'ignore', 'ipc'] : 'ignore', argv0: MAWSD_ARGV0 });
    const state: Run['state'] = { exit: null };
    const exited = new Promise<{ exitedAt: number; code: number | null }>((resolve) => child.once('exit', (code) => resolve((state.exit = { exitedAt: Date.now(), code }))));
    let machine: MachineLink;
    try {
      await expect.poll(() => (state.exit === null ? log().split('\n').filter((line) => line.includes(' serving; ')).length : -1), { timeout: SERVE_WITHIN_MS, message: `mawsd serves:\n${log()}` }).toBeGreaterThan(servedBefore);
      const reached = await reachMachine(paths, { build: 'e2e-profile-daemon' });
      if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}\n${log()}`);
      machine = reached.link;
    } catch (error) {
      child.kill('SIGKILL');
      throw error;
    }
    try {
      opts.ipc?.(child);
      const answer = await machine.request('session.list', {}, SPINE_WITHIN_MS); // loads the spine, and wakes the parked engine host for its discovery pass
      if (!answer.ok) throw new Error(`session.list: ${answer.error.code}: ${answer.error.message}`);
    } catch (error) {
      machine.close();
      child.kill('SIGKILL');
      throw new Error(`${(error as Error).message}\n${log()}`, { cause: error });
    }
    return { child, machine, exited, state, readyAt: Date.now() };
  }
  // The daemon's clean stop: SIGTERM, then SIGKILL past the serve bound; its hosts are left as they are.
  async function end(daemon: Run): Promise<{ exitedAt: number; code: number | null }> {
    daemon.machine.close();
    if (daemon.state.exit === null) daemon.child.kill('SIGTERM');
    const done = await Promise.race([daemon.exited, new Promise<null>((resolve) => setTimeout(() => resolve(null), SERVE_WITHIN_MS))]);
    if (done === null) daemon.child.kill('SIGKILL');
    return done ?? (await daemon.exited);
  }

  let current: Run;
  try {
    current = await run();
  } catch (error) {
    await ended();
    throw error;
  }
  async function request<T>(name: string, input?: unknown, timeoutMs?: number): Promise<T> {
    const answer = await current.machine.request(name, input, timeoutMs);
    if (!answer.ok) throw new Error(`${name}: ${answer.error.code}: ${answer.error.message}`);
    return answer.value as T;
  }

  return {
    userData,
    claudeConfigDir,
    sminosHome,
    get welcome() { return current.machine.welcome; },
    get pid() {
      return current.child.pid!;
    },
    get readyAt() {
      return current.readyAt;
    },
    request: (name, input) => request(name, input),
    cli: (args, input = '') =>
      new Promise((done) => {
        const command = spawn(electron, ['--disable-sigusr1', script, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'], argv0: MAWSD_ARGV0 });
        let [stdout, stderr] = ['', ''];
        command.stdout!.on('data', (chunk: Buffer) => void (stdout += chunk.toString()));
        command.stderr!.on('data', (chunk: Buffer) => void (stderr += chunk.toString()));
        command.once('exit', (status) => done({ status, stdout, stderr }));
        command.stdin!.end(input);
      }),
    log,
    async restart(again = {}) {
      await end(current);
      await again.between?.();
      env = envOf(again.env);
      current = await run();
    },
    async stop() {
      const result = await end(current);
      await ended();
      return result;
    },
  };
}
