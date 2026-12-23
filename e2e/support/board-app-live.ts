// The Task Board's MAWS-app live run's support (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, M5 and
// its Decisions): the scratch the app runs in, whose engine configuration has the sminos and `task` plugins installed
// at user scope from a doperpowers clone's own marketplace (test/support/board-live-run.ts, B2's run's), so every session
// MAWS launches or resumes loads them as the owner's do, with no --plugin-dir; the door MAWS calls, which records what
// it was handed; the engine MAWS launches, which runs only inside the scratch (test/support/board-app-live.ts); and the
// app's launch over that scratch, by the e2e launcher, on a profile of the scratch's own. What is decided without
// running anything is test/support's, held by its unit tests. Nothing here names a machine, an account or a home.
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { boardAppConfig, engineWrapper, SESSION_ALLOW, type BoardAppConfig, type EngineWant } from '../../test/support/board-app-live';
import { CAPTURE_SHELL, MARKETPLACE, pinnedCommit, scratchRefusal } from '../../test/support/board-live';
import { commandOf, processOps } from '../../test/support/board-live-lifecycle';
import { cloneDoperpowers, gitEnv, installPlugins, run, SetupFault, sminosEnv } from '../../test/support/board-live-run';
import { refuseOnceHalted } from '../../test/support/live-waits';
import { TELL_MOD } from '../../src/shared/maws/tell';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './launch';
import { ping, type Scratch } from './sheet-live';

/** The mode every session of the run runs in, with the steps' commands allowed: one that asks the person nothing. */
export const PERMISSION_MODE = 'dontAsk';
export const PROJECT = 'boardapp';
/** The machine's name as the app draws it: an invented one, so no picture names the runner. */
export const MACHINE_NAME = 'board-live';
const BARRIER = join(REPO_ROOT, 'test/support/sminos-board-barrier.sh');

/** The run's variables, read once (test/support/board-app-live.ts's BoardAppConfig says what each is). */
export function appConfig(env: NodeJS.ProcessEnv = process.env): BoardAppConfig {
  const real = (p: string): string => (existsSync(p) ? realpathSync(p) : join(real(dirname(p)), basename(p)));
  const onPath = (name: string) => (env.PATH ?? '').split(delimiter).map((dir) => (dir ? join(dir, name) : '')).find((file) => file !== '' && existsSync(file)) ?? null;
  return boardAppConfig(env, { root: REPO_ROOT, home: homedir(), tempRoots: [realpathSync('/tmp')], exists: existsSync, real, onPath });
}

/** The run's scratch: one root under /tmp holding every home, the profile, the project, the clone and the door. */
export interface AppScratch {
  root: string;
  home: string; // HOME, the app's and every engine's
  config: string; // CLAUDE_CONFIG_DIR, the app's and every engine's: the plugins are installed here
  sminosHome: string; // SMINOS_HOME, the app's door's and every session's
  work: string; // the project every session works in, a sminos project
  profile: string; // the app's profile (MAWS_USER_DATA)
  tmp: string; // TMPDIR
  bin: string; // first on PATH: `claude`, a link to the run's engine
  claude: string; // <bin>/claude
  engine: string; // the wrapper MAWS_E2E_ENGINE_BIN names (engineWrapper)
  engineReal: string; // the engine's real path, which the wrapper runs
  shell: string; // SHELL, whose capture is the process's own environment with no login profile (CAPTURE_SHELL)
  clone: string; // the doperpowers clone the marketplace was added from
  commit: string; // its checked-out commit
  sminos: string; // the installed sminos plugin's command
  task: string; // the installed `task` plugin's command
  sminosPlugin: string; // the sminos plugin's install path
  commandDirs: { sminos: string[]; task: string[] };
  door: string; // the command MAWS_SMINOS_CLI names: the barrier, copied into a plugin's layout whose types/ are the installed plugin's
  doorEnv: string; // where the door records the environment of its latest call (SMINOS_ENV_RECORD), owner-only
  doorActs: string; // where the door records each `task act` it was handed, one file a call (SMINOS_ACT_RECORD)
  relay: string; // the run's model stand-in, MAWS_RELAY_URL: the only base URL a session's launch may carry
  marks: string[]; // KEY=value pairs only the run's own processes carry (board-live-lifecycle.ts, marked)
}

/** The sessions' settings: the run's model, and the commands the steps ask for run without a prompt, and nothing else does. */
const settings = (model: string) => ({ model, permissions: { defaultMode: PERMISSION_MODE, allow: [...SESSION_ALLOW] } });

/** The first task's body (step 1): an https link and the sentence that says when it is done. */
export const CONSOLE = ['Sign in to [the console](https://console.harbour-office.example/login) with the shared account.', '', 'It is done when the console shows the harbour dashboard.', ''].join('\n');

/**
 * The run's scratch, made whole or not at all, its engine wrapper bound to `relay` (the run's model stand-in). Refuses
 * before it writes anything of a configuration when a home it would use is a real one.
 */
export function writeAppScratch(cfg: BoardAppConfig, relay: string): AppScratch {
  // short, under /tmp, by its real path (a bridge's socket path under the sminos home must fit 103 bytes)
  const root = realpathSync(mkdtempSync('/tmp/b3l.'));
  try {
    return appScratchIn(root, cfg, relay);
  } catch (error) {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    throw error;
  }
}

function appScratchIn(root: string, cfg: BoardAppConfig, relay: string): AppScratch {
  const home = join(root, 'home');
  const config = join(home, '.claude');
  // the project's folder is named as its sminos project: MAWS names a project by its folder and the sidebar's row by the
  // sminos project's name, and a step finds the row (newChatIn) by the project's
  const s = { root, home, config, sminosHome: join(root, 's'), work: join(root, PROJECT), profile: join(root, 'p'), tmp: join(root, 'tmp'), bin: join(root, 'bin'), shell: join(root, 'shell'), engine: join(root, 'engine'), clone: join(root, 'dp'), doorDir: join(root, 'door'), doorEnv: join(root, 'door-env'), doorActs: join(root, 'door-acts') };
  const realHomes = [homedir(), join(homedir(), '.claude'), join(homedir(), '.sminos'), join(homedir(), 'Library/Application Support/MAWS'), ...['CLAUDE_CONFIG_DIR', 'SMINOS_HOME', 'MAWS_USER_DATA'].flatMap((k) => (process.env[k] ? [resolve(process.env[k]!)] : []))];
  const refusal = scratchRefusal(root, { home, config, 'sminos home': s.sminosHome, profile: s.profile, project: s.work, 'temporary directory': s.tmp }, realHomes);
  if (refusal !== null) throw new SetupFault(`refused before anything was written: ${refusal}`);
  mkdirSync(config, { recursive: true });
  mkdirSync(s.sminosHome, { mode: 0o700 });
  mkdirSync(s.work);
  mkdirSync(s.profile);
  mkdirSync(s.tmp);
  mkdirSync(s.bin);
  const engineReal = realpathSync(cfg.claude);
  // the engine MAWS launches and the scratch's `claude` alike: the wrapper, the one engine any process of the run finds
  // (the app's MAWS_E2E_ENGINE_BIN, and first on the PATH of the app, its sessions, the door and the daemon)
  const want = engineWantOf({ engineReal, root, home, config, sminosHome: s.sminosHome, relay, shell: s.shell, bin: s.bin }, cfg.model);
  writeFileSync(s.engine, engineWrapper(want), { mode: 0o755 });
  const claude = join(s.bin, 'claude');
  symlinkSync(s.engine, claude);
  writeFileSync(s.shell, CAPTURE_SHELL, { mode: 0o755 });

  // the clone, at the run's ref, holding the commit the set is pinned at
  const pin = pinnedCommit(readFileSync(join(REPO_ROOT, 'test/fixtures/task-board/PROVENANCE.md'), 'utf8'));
  const commit = cloneDoperpowers({ source: cfg.doperpowers, ref: cfg.ref, clone: s.clone, home, pin });

  // the engine's configuration: onboarded, the project trusted, the steps' commands allowed, the model the run's
  const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [s.work]: trusted } }), { mode: 0o600 });
  writeFileSync(join(config, 'settings.json'), JSON.stringify(settings(cfg.model)));
  const installed = installPlugins({ clone: s.clone, root, config, claude, engineEnv: engineEnv(s) });

  // the door MAWS calls: the barrier in a plugin's layout, so the app's probe of the installed command (two directories
  // up from the launcher's real path, types/tasks/MANIFEST.json) reads the installed plugin's own manifest through a link
  mkdirSync(join(s.doorDir, 'bin'), { recursive: true });
  const door = join(s.doorDir, 'bin', 'sminos');
  copyFileSync(BARRIER, door);
  chmodSync(door, 0o755);
  symlinkSync(join(installed.sminosPlugin, 'types'), join(s.doorDir, 'types'));
  if (!existsSync(join(s.doorDir, 'types', 'tasks', 'MANIFEST.json'))) throw new SetupFault('the installed sminos plugin ships no types/tasks/MANIFEST.json beside its command: the app could not learn that it knows `tell`');

  // the project
  writeFileSync(join(s.work, 'README.md'), '# Harbour office\n\nThe office’s errands, which the agent hands the human.\n');
  writeFileSync(join(s.work, 'console.md'), CONSOLE);
  execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', s.work], { env: gitEnv(home) });
  const scratch: AppScratch = { root, home, config, sminosHome: s.sminosHome, work: s.work, profile: s.profile, tmp: s.tmp, bin: s.bin, claude, engine: s.engine, engineReal, shell: s.shell, clone: s.clone, commit, ...installed, door, doorEnv: s.doorEnv, doorActs: s.doorActs, relay, marks: [`CLAUDE_CONFIG_DIR=${config}`, `SMINOS_HOME=${s.sminosHome}`, `MAWS_USER_DATA=${s.profile}`, `HOME=${home}`] };
  run('sminos project init', scratch.sminos, ['project', 'init', '--name', PROJECT], { cwd: scratch.work, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, CLAUDE_CONFIG_DIR: config, SMINOS_HOME: s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8' }, timeout: 60_000 });
  return scratch;
}

/** The environment the run's own engine commands get (the plugin installs, enabling and disabling one): the scratch's. */
const engineEnv = (s: { bin: string; home: string; config: string; tmp: string }) => ({ PATH: [s.bin, process.env.PATH ?? '/usr/bin:/bin'].join(delimiter), HOME: s.home, CLAUDE_CONFIG_DIR: s.config, TMPDIR: s.tmp, DISABLE_AUTOUPDATER: '1', LANG: process.env.LANG ?? 'en_US.UTF-8' });

/** The sminos plugin of the scratch configuration enabled or disabled at user scope (step 7), by the scratch's engine. */
export function setSminosPlugin(s: AppScratch, enabled: boolean): void {
  run(`${enabled ? 'enabling' : 'disabling'} the sminos plugin`, s.claude, ['plugin', enabled ? 'enable' : 'disable', `sminos@${MARKETPLACE}`, '--scope', 'user'], { env: engineEnv(s) });
}

/**
 * MAWS's built-in tell mod, as the engine host of the app built from this checkout names it (launch.ts's tellModDir:
 * `<checkout>/mods/maws-tell`), by its path and its real path: the one --plugin-dir a session's launch may carry.
 */
function tellMods(): string[] {
  const dir = join(REPO_ROOT, 'mods', TELL_MOD);
  return [...new Set([dir, existsSync(dir) ? realpathSync(dir) : dir])];
}

const engineWantOf = (s: Pick<AppScratch, 'engineReal' | 'root' | 'home' | 'config' | 'sminosHome' | 'relay' | 'shell' | 'bin'>, model: string): EngineWant => ({ engine: s.engineReal, root: s.root, home: s.home, config: s.config, sminosHome: s.sminosHome, model, relay: s.relay, tellMods: tellMods(), shell: s.shell, bin: s.bin });

/** The engine a session's launch must be, and a check of a started process wants: the run's, inside the scratch, on the run's stand-in. */
export const engineWant = (s: AppScratch, model: string): EngineWant => engineWantOf(s, model);

/** The session's bridge under the scratch sminos home, by C2's ping (sheet-live.ts): its state, or null while none answers. */
export const bridgeOf = (s: AppScratch, sid: string) => ping({ sminosHome: s.sminosHome } as Scratch, sid);

/**
 * The engine process of a session MAWS launched, from the account's processes: the run's engine by its real path, its
 * argv or environment naming the session; null when none runs, undefined when the scan failed (never "none").
 */
export function engineProcessOf(s: AppScratch, sid: string): { pid: number; line: string } | null | undefined {
  const all = processOps.scan();
  if (all === null) return undefined;
  return all.find((p) => commandOf(p.line) === s.engineReal && p.line.includes(` --input-format `) && p.line.includes(sid)) ?? null;
}

// ---- the app -----------------------------------------------------------------------------------------------------------
/**
 * The app's environment over the launcher's (launchEnvironment's: the runner's without its CLAUDE* and ANTHROPIC*
 * variables, the e2e mark, the profile): every home the scratch's, SHELL the scratch's capture with no login profile, so
 * mawsd's door and the engine host's sessions run with this environment and not the machine's profile; the scratch's
 * engine first on PATH; the engine MAWS launches the run's wrapper; the model reached through the scratch's `relay` (the
 * run's model stand-in: scripted in a dry run, forwarding to ClaudeUsage's relay under the run's cap in a paid one); the
 * door the barrier in front of the installed
 * sminos; the board on, and the wake switch as `wake` says; the sheet's page off; an invented machine name; the spine
 * kept loaded through the run, as an owner's is while the app is open.
 */
export function appEnv(s: AppScratch, wake: '1' | '0'): Record<string, string> {
  return {
    HOME: s.home,
    CLAUDE_CONFIG_DIR: s.config,
    SMINOS_HOME: s.sminosHome,
    SHELL: s.shell,
    TMPDIR: s.tmp,
    PATH: [s.bin, process.env.PATH ?? '/usr/bin:/bin'].join(delimiter),
    CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1',
    DISABLE_AUTOUPDATER: '1',
    MAWS_E2E_ENGINE_BIN: s.engine,
    MAWS_RELAY_URL: s.relay,
    MAWS_SMINOS_CLI: s.door,
    SMINOS_REAL: s.sminos,
    SMINOS_ENV_RECORD: s.doorEnv,
    SMINOS_ACT_RECORD: s.doorActs,
    SMINOS_BARRIER: '', // B2's run's hold on the door's acts, which this run never sets: a runner's would hold every act (the barrier reads it only when non-empty)
    MAWS_E2E_QUIET: '1', // the window transparent to the desktop's pointer, as the gate runs every e2e group (hover.ts), whatever the runner exports
    MAWS_E2E_FOREGROUND: '0', // which window-show.ts lets override quiet: a runner's '1' would show the window in front
    MAWS_TASK_BOARD: '1',
    MAWS_TASK_BOARD_WAKE: wake,
    MAWS_SHEET_PAGE: '0',
    MAWS_MACHINE_NAME: MACHINE_NAME,
    MAWS_SPINE_QUIET_MS: String(3 * 60 * 60_000),
  };
}

/**
 * The app launched over the scratch's profile, which its cleanup keeps (the scratch is the run's to remove). `extra`
 * (the Task Board's B7 steps): variables over appEnv's, and a main hook loaded before the app's own entry.
 */
export function launchApp(s: AppScratch, wake: '1' | '0', extra: { env?: Record<string, string>; requireFirst?: string } = {}): Promise<MawsLaunch> {
  refuseOnceHalted('the app');
  return launchMaws({ userData: s.profile, keepConfigHome: true, defaultRoute: 'gateway', env: { ...appEnv(s, wake), ...extra.env }, ...(extra.requireFirst && { requireFirst: extra.requireFirst }) });
}

/**
 * A door as the scratch's is (the barrier in a plugin's layout), whose types/ are another sminos's (the Task Board's B7,
 * M8's step 10: the sminos released before B7, run by path; B9's step 8: the sminos before B9), each door in a directory
 * of the scratch's of its own (`name`): the app's probe reads that command's set as the one the door speaks. Answers the
 * command for MAWS_SMINOS_CLI.
 */
export function doorBefore(s: AppScratch, sminos: string, name = 'door-older'): string {
  const dir = join(s.root, name);
  mkdirSync(join(dir, 'bin'), { recursive: true });
  const door = join(dir, 'bin', 'sminos');
  copyFileSync(BARRIER, door);
  chmodSync(door, 0o755);
  symlinkSync(join(dirname(dirname(sminos)), 'types'), join(dir, 'types'));
  return door;
}

// doorSwitch's script: its files are the ones beside it
const DOOR_SWITCH = [
  '#!/bin/sh',
  'here=$(dirname "$0")',
  'printf \'%s\\n\' "$*" >> "$here/calls.log"',
  'while [ -e "$here/hold" ]; do sleep 0.1; done',
  'exec "$(cat "$here/target")" "$@"',
  '',
].join('\n');

/**
 * A door whose sminos is switched while the app runs (B9's step 8: a card kept across its daemon's restart onto an older
 * sminos): the barrier in a plugin's layout, as `doorBefore`'s, handed `real` as its `SMINOS_REAL`, a script that finds
 * its files beside itself (no path is written into its source): it writes each call's arguments as a line of `calls`
 * before it runs, waits while `hold` is on, then runs the command its `target` file names. `point` names another
 * command, and links the door's `types` to that command's plugin's, both taken by the next call and the next probe.
 */
export function doorSwitch(s: AppScratch, sminos: string, name = 'door-switch'): { door: string; real: string; calls: string; point(sminos: string): void; hold(on: boolean): void } {
  const dir = join(s.root, name);
  mkdirSync(join(dir, 'bin'), { recursive: true });
  const door = join(dir, 'bin', 'sminos');
  copyFileSync(BARRIER, door);
  chmodSync(door, 0o755);
  const target = join(dir, 'target');
  const calls = join(dir, 'calls.log');
  const held = join(dir, 'hold');
  const real = join(dir, 'real');
  writeFileSync(real, DOOR_SWITCH, { mode: 0o755 });
  const point = (to: string) => {
    writeFileSync(`${target}.next`, to);
    renameSync(`${target}.next`, target);
    const types = join(dir, 'types');
    rmSync(`${types}.next`, { force: true });
    symlinkSync(join(dirname(dirname(to)), 'types'), `${types}.next`);
    renameSync(`${types}.next`, types); // a link replaced whole: rename never follows it
  };
  const hold = (on: boolean) => (on ? writeFileSync(held, '') : rmSync(held, { force: true }));
  point(sminos);
  writeFileSync(calls, '');
  return { door, real, calls, point, hold };
}

// ---- what the door was handed ------------------------------------------------------------------------------------------
/**
 * Each `task act` call the door was handed, in the order the calls were recorded (by the files' times, then names): the
 * lines it was handed, and what it answered once it exited (null while it runs).
 */
export function doorCalls(s: AppScratch): { lines: string; answer: string | null; at: number; answeredAt: number | null }[] {
  const dirOf = dirname(s.doorActs);
  const prefix = `${basename(s.doorActs)}.`;
  if (!existsSync(dirOf)) return [];
  return readdirSync(dirOf)
    .filter((name) => name.startsWith(prefix) && /^[0-9]+\.[0-9]+$/.test(name.slice(prefix.length)))
    .map((name) => ({ name, at: statSync(join(dirOf, name)).mtimeMs }))
    .sort((a, b) => a.at - b.at || a.name.localeCompare(b.name))
    .map(({ name, at }) => {
      const answer = join(dirOf, `${name}.answer`);
      const answered = existsSync(answer);
      return { lines: readFileSync(join(dirOf, name), 'utf8'), answer: answered ? readFileSync(answer, 'utf8') : null, at, answeredAt: answered ? statSync(answer).mtimeMs : null };
    });
}

/**
 * The scratch's own sminos daemon, as every machine the board serves runs one: the installed plugin's `sminos daemon run`
 * under the scratch's environment (its homes, the scratch's engine directory first on PATH), derivation off, its output
 * to a file of the scratch. It delivers what a call left owed (an event its writer's head holds back, a push that
 * answered nothing), nudged by a file under the scratch's sminos home. Its pid: the run proves it the scratch's
 * (scratchDaemonProblems) and ends it by its held identity.
 */
export function startScratchDaemon(s: AppScratch): ChildProcess {
  const out = openSync(join(s.root, 'sminos-daemon.out'), 'a');
  const child = spawn(s.sminos, ['daemon', 'run', '--interval', '5'], { cwd: s.work, env: sminosEnv(s, { PATH: [s.bin, process.env.PATH ?? '/usr/bin:/bin'].join(delimiter), SMINOS_DERIVE_EVERY: '0' }), stdio: ['ignore', out, out] });
  closeSync(out);
  child.on('error', () => undefined); // a spawn that fails shows as no process, which the run's proof says
  if (child.pid === undefined) throw new SetupFault('the scratch’s sminos daemon did not start');
  return child;
}

/**
 * What sminos keeps of its deliveries to `session` under the scratch's sminos home (sminos_holder_deliveries.py): each
 * receipt's creation, attempt, hand-off and admission (its id left out: its token is not to be derivable from a log),
 * and each process mode chosen for the session. A receipt is removed once its admission settles it.
 */
export function holderDeliveries(s: AppScratch, session: string): { receipts: Record<string, unknown>[]; modes: Record<string, unknown>[] } {
  const base = join(s.sminosHome, 'holder-deliveries');
  const read = (path: string): Record<string, unknown> | null => {
    try {
      return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    } catch {
      return null; // gone or half-written between the listing and the read
    }
  };
  const all = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => read(join(dir, name))).filter((r): r is Record<string, unknown> => r !== null) : []);
  const receipts = all(base).filter((r) => (r.key as { session?: unknown } | undefined)?.session === session).map((r) => ({ created: r.created ?? null, attempt: r.attempt ?? null, handed: r.handed ?? null, admitted: r.admitted ?? null }));
  const modes = all(join(base, 'launches')).filter((m) => m.session === session).map((m) => ({ pid: m.pid ?? null, mode: m.mode ?? null, by: m.by ?? null, since: m.since ?? null }));
  return { receipts, modes };
}

/** The scratch's sminos daemon's words: its log ($SMINOS_HOME/daemon.log, each line stamped) and its own output. */
export function scratchDaemonWords(s: AppScratch): { log: string[]; out: string[] } {
  const lines = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter((line) => line.trim() !== '') : []);
  return { log: lines(join(s.sminosHome, 'daemon.log')), out: lines(join(s.root, 'sminos-daemon.out')) };
}

/** The scratch's daemon run lock as it reads now, or null. */
export const scratchDaemonLock = (s: AppScratch): string | null => {
  const path = join(s.sminosHome, 'daemon', 'run.lock');
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
};

/** The door's records, which hold the run's notes: removed at the teardown, kept scratch or not. */
export function removeDoorRecords(s: AppScratch): void {
  const dirOf = dirname(s.doorEnv);
  for (const entry of existsSync(dirOf) ? readdirSync(dirOf) : []) {
    if ([basename(s.doorEnv), basename(s.doorActs)].some((name) => entry === name || entry.startsWith(`${name}.`))) rmSync(join(dirOf, entry), { force: true });
  }
}
