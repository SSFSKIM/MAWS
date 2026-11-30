// The Task Board's live run's support (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, M5 and its
// Decisions), on the sheet's live support (live.ts): its scratch, whose engine configuration has the sminos and `task`
// plugins installed at user scope from a doperpowers clone's own marketplace, so a session the door wakes in the
// background loads them as the first one does, with no --plugin-dir; the proof that a woken process ran inside that
// scratch; the reads of the store, the project's log and a session's transcript. What is decided without running
// anything is test/support/board-live.ts's, held by its unit tests. Nothing here names a machine, an account or a home.
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { chromium, type BrowserContext } from '@playwright/test';
import { boardLiveConfig, CAPTURE_SHELL, CREDENTIAL_KEYS, daemonEnvProblems, doorEnvProblems, envHas, redacted, type DoorEnvDeps, type DoorEnvWant, installPathOf, jsonLines, MARKETPLACE, parseEnv0, pinnedCommit, pluginDirs, pluginProblems, PLUGINS, scratchRefusal, spendBreach, spendOf, transcriptRows, within, type BoardLiveConfig, type LogEvent, type Row, type Spend } from '../../../test/support/board-live';
import { killMarked, processOps } from '../../../test/support/board-live-lifecycle';
import { BASE_KEYS, onPath, quote, refuseOnceHalted, ROOT, TEMP_ROOTS, type Scratch } from './live';

export const BOARD_BARRIER = join(ROOT, 'test/support/sminos-board-barrier.sh');
/** The mode every session of the run runs in: one that asks for nothing, so the door may wake it (sminos_wake's ASKING). */
export const PERMISSION_MODE = 'dontAsk';
export const PROJECT = 'boardlive';

/** The run's variables, read once (BoardLiveConfig says what each is). */
export function boardConfig(env: NodeJS.ProcessEnv = process.env): BoardLiveConfig {
  const real = (p: string): string => (existsSync(p) ? realpathSync(p) : join(real(dirname(p)), basename(p)));
  return boardLiveConfig(env, { root: ROOT, home: homedir(), tempRoots: TEMP_ROOTS, exists: existsSync, real, onPath: (name) => onPath(name, env.PATH ?? '') });
}

/** The scratch of live.ts, and what the board's run adds to it. */
export interface BoardScratch extends Scratch {
  clone: string; // the doperpowers clone the marketplace was added from
  commit: string; // its checked-out commit
  task: string; // the installed `task` plugin's command
  commandDirs: { sminos: string[]; task: string[] }; // where a session may run each from: the install path, or the plugin's source in the clone (pluginDirs)
  barrier: string; // the file the barrier waits on (the pids of the acts it holds beside it, `.held`)
  signal: string; // the file the agent's waiting command waits on (`.waiting` beside it once it waits)
  bin: string; // the one directory of the engine every session runs, first on each one's PATH: the terminal's and the wake's
  shell: string; // the daemon's SHELL, which MAWS's capture runs: CAPTURE_SHELL, no login profile
  doorEnv: string; // where the barrier records the environment of its latest call (SMINOS_ENV_RECORD), owner-only
  claude: string; // that engine, `<bin>/claude`, a link to the run's BOARD_LIVE_CLAUDE
  tmp: string; // the children's TMPDIR
  browser: string; // the browser's own HOME and profile
  marks: string[]; // KEY=value pairs only the run's own processes carry (board-live-lifecycle.ts, marked)
}

// The project's files: the first task's body (an https link, a mailto link and the sentence that says when it is
// done), the needed task's new body (step 7), and the command that waits for the run's signal before it runs its own
const CONSOLE = ['Sign in to [the console](https://console.harbour-office.example/login) with the shared account.', '', 'If it refuses you, write to [the office](mailto:office@harbour-office.example).', '', 'It is done when the console shows the harbour dashboard.', ''].join('\n');
export const ROTATED = 'Rotate the signing key before the auditors arrive, and keep the old one for a week.';
const AFTER_SIGNAL = [
  '#!/bin/sh',
  '# after-signal <file> <command…>: says it waits, waits until <file> exists, then runs the command; gives up after 300 s.',
  'signal="$1"; shift',
  ': >"$signal.waiting"',
  'end=$(($(date +%s) + 300))',
  'while [ ! -e "$signal" ]; do',
  '  if [ "$(date +%s)" -ge "$end" ]; then echo "after-signal: no signal in 300 s; nothing was run" >&2; exit 75; fi',
  '  sleep 0.1',
  'done',
  'exec "$@"',
  '',
].join('\n');

/** The sessions' settings: the run's model, and the commands the steps ask for run without a prompt, and nothing else does. */
const settings = (model: string) => ({ model, permissions: { defaultMode: PERMISSION_MODE, allow: ['Bash(task:*)', 'Bash(sminos:*)', 'Bash(command -v:*)', 'Bash(./after-signal:*)', 'Read', 'Glob', 'Grep'] } });

const gitEnv = (home: string) => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' });

/** What failed in the setup, step 0's: the run stops there and says this. */
export class SetupFault extends Error {}

function run(what: string, file: string, args: string[], options: { cwd?: string; env: Record<string, string>; timeout?: number }): string {
  const ran = spawnSync(file, args, { cwd: options.cwd, env: options.env, encoding: 'utf8', timeout: options.timeout ?? 120_000 });
  if (ran.status !== 0) throw new SetupFault(`${what} failed (${ran.error?.message ?? `exit ${ran.status}`}): ${(ran.stderr || ran.stdout || '').trim().slice(-1_500)}`);
  return ran.stdout;
}

/**
 * The run's scratch, made whole or not at all: HOME (whose .claude is the engine's configuration), the sminos home, the
 * project, the profile, a clone of doperpowers at the run's ref holding the pinned set's commit, its marketplace added
 * and the two plugins installed from it at user scope, the project made a sminos project. Refuses before it writes
 * anything of a configuration when a home it would use is a real one.
 */
export function writeBoardScratch(cfg: BoardLiveConfig): BoardScratch {
  // short, under /tmp, by its real path (a bridge's socket path under the sminos home must fit 103 bytes)
  const root = realpathSync(mkdtempSync('/tmp/b2l.'));
  try {
    return boardScratchIn(root, cfg);
  } catch (error) {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    throw error;
  }
}

function boardScratchIn(root: string, cfg: BoardLiveConfig): BoardScratch {
  const home = join(root, 'home');
  const config = join(home, '.claude');
  const s = { root, home, config, sminosHome: join(root, 's'), work: join(root, 'work'), profile: join(root, 'p'), envFile: join(root, 'env'), clone: join(root, 'dp'), barrier: join(root, 'barrier'), signal: join(root, 'signal'), bin: join(root, 'bin'), tmp: join(root, 'tmp'), browser: join(root, 'browser'), shell: join(root, 'shell'), doorEnv: join(root, 'door-env') };
  const realHomes = [homedir(), join(homedir(), '.claude'), join(homedir(), '.sminos'), join(homedir(), 'Library/Application Support/MAWS'), ...['CLAUDE_CONFIG_DIR', 'SMINOS_HOME', 'MAWS_USER_DATA'].flatMap((k) => (process.env[k] ? [resolve(process.env[k]!)] : []))];
  const refusal = scratchRefusal(root, { home, config, 'sminos home': s.sminosHome, profile: s.profile, project: s.work, 'browser profile': s.browser, 'temporary directory': s.tmp }, realHomes);
  if (refusal !== null) throw new SetupFault(`refused before anything was written: ${refusal}`);
  mkdirSync(config, { recursive: true });
  mkdirSync(s.sminosHome, { mode: 0o700 });
  mkdirSync(s.work);
  mkdirSync(s.profile);
  mkdirSync(s.tmp);
  mkdirSync(s.browser, { mode: 0o700 });
  const tmp = s.tmp;
  // the one engine of the run: the terminal runs this path and the door's wake finds it first on PATH, so both are the same file
  mkdirSync(s.bin);
  const claude = join(s.bin, 'claude');
  symlinkSync(realpathSync(cfg.claude), claude);
  writeFileSync(s.shell, CAPTURE_SHELL, { mode: 0o755 });

  // the clone, at the run's ref, holding the commit the set is pinned at
  run('cloning doperpowers', 'git', ['clone', '-q', '--filter=blob:none', cfg.doperpowers, s.clone], { env: gitEnv(home), timeout: 300_000 });
  run(`checking out ${cfg.ref}`, 'git', ['-C', s.clone, 'checkout', '-q', '--detach', cfg.ref], { env: gitEnv(home) });
  const commit = run('reading the clone’s commit', 'git', ['-C', s.clone, 'rev-parse', 'HEAD'], { env: gitEnv(home) }).trim();
  const pin = pinnedCommit(readFileSync(join(ROOT, 'test/fixtures/task-board/PROVENANCE.md'), 'utf8'));
  if (spawnSync('git', ['-C', s.clone, 'merge-base', '--is-ancestor', pin, commit], { env: gitEnv(home) }).status !== 0) throw new SetupFault(`the clone at ${cfg.ref} (${commit}) does not hold the pinned set’s commit ${pin}`);

  // the engine's configuration: onboarded, the project trusted, the steps' commands allowed, a supplied key approved
  const claudeJson: Record<string, unknown> = { hasCompletedOnboarding: true, projects: { [s.work]: { hasTrustDialogAccepted: true } } };
  const key = cfg.modelEnv.ANTHROPIC_API_KEY;
  if (key) claudeJson.customApiKeyResponses = { approved: [key.slice(-20)], rejected: [] }; // the engine's own record of a key the person approved
  writeFileSync(join(config, '.claude.json'), JSON.stringify(claudeJson), { mode: 0o600 });
  writeFileSync(join(config, 'settings.json'), JSON.stringify(settings(cfg.model)));
  const engineEnv = { PATH: [s.bin, process.env.PATH ?? '/usr/bin:/bin'].join(delimiter), HOME: home, CLAUDE_CONFIG_DIR: config, TMPDIR: tmp, DISABLE_AUTOUPDATER: '1', LANG: process.env.LANG ?? 'en_US.UTF-8' };
  run('adding the clone’s marketplace', claude, ['plugin', 'marketplace', 'add', s.clone], { env: engineEnv });
  for (const id of PLUGINS) run(`installing ${id}`, claude, ['plugin', 'install', id, '--scope', 'user'], { env: engineEnv });
  const listing = JSON.parse(run('listing the plugins', claude, ['plugin', 'list', '--json'], { env: engineEnv })) as unknown;
  const problems = pluginProblems(listing);
  if (problems.length > 0) throw new SetupFault(`the scratch configuration’s plugins: ${problems.join('; ')}`);
  const sminosBin = join(installPathOf(listing, `sminos@${MARKETPLACE}`), 'bin/sminos');
  const taskBin = join(installPathOf(listing, `task@${MARKETPLACE}`), 'bin/task');
  // each under the configuration as installed, and inside the scratch by its real path, every link resolved
  for (const bin of [sminosBin, taskBin]) if (!existsSync(bin) || !within(bin, config, false) || !within(realpathSync(bin), realpathSync(s.root), false)) throw new SetupFault(`the installed command ${bin} is missing, not under the scratch configuration, or a link out of the scratch`);
  const marketplace = JSON.parse(readFileSync(join(s.clone, '.claude-plugin', 'marketplace.json'), 'utf8')) as unknown;
  const commandDirs = { sminos: pluginDirs(listing, marketplace, s.clone, `sminos@${MARKETPLACE}`), task: pluginDirs(listing, marketplace, s.clone, `task@${MARKETPLACE}`) };

  // the project, its files and the terminal's environment
  writeFileSync(join(s.work, 'console.md'), CONSOLE);
  writeFileSync(join(s.work, 'rotate.md'), `${ROTATED}\n`);
  writeFileSync(join(s.work, 'after-signal'), AFTER_SIGNAL);
  chmodSync(join(s.work, 'after-signal'), 0o755);
  execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', s.work], { env: gitEnv(home) });
  const env: Record<string, string> = {
    ...Object.fromEntries(BASE_KEYS.flatMap((key) => (process.env[key] ? [[key, process.env[key]!]] : []))),
    ...cfg.modelEnv,
    TMPDIR: tmp,
    PATH: engineEnv.PATH,
    SHELL: '/bin/bash',
    TERM: 'xterm-256color',
    HOME: home,
    CLAUDE_CONFIG_DIR: config,
    SMINOS_HOME: s.sminosHome,
    CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1',
    DISABLE_AUTOUPDATER: '1',
  };
  const fd = openSync(s.envFile, 'wx', 0o600);
  writeSync(fd, Object.entries(env).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `export ${k}=${quote(v)}\n`).join(''));
  closeSync(fd);
  const scratch: BoardScratch = { ...s, claude, sminos: sminosBin, plugin: null, commit, task: taskBin, commandDirs, marks: [`CLAUDE_CONFIG_DIR=${config}`, `SMINOS_HOME=${s.sminosHome}`, `MAWS_USER_DATA=${s.profile}`, `HOME=${home}`, `HOME=${s.browser}`] };
  const init = spawnSync(scratch.sminos, ['project', 'init', '--name', PROJECT], { cwd: scratch.work, env: sminosEnv(scratch), encoding: 'utf8', timeout: 60_000 });
  if (init.status !== 0) throw new SetupFault(`sminos project init failed: ${init.stderr}`);
  return scratch;
}

const sminosEnv = (s: BoardScratch, extra: Record<string, string> = {}) => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.home, CLAUDE_CONFIG_DIR: s.config, SMINOS_HOME: s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8', ...extra });

/**
 * The run's own `sminos` calls: the installed plugin's command over the scratch homes, `extra` over them, run without
 * blocking the event loop (the spend's watch goes on meanwhile), each within a minute. `status` null: it did not end.
 */
export function boardSminos(s: BoardScratch, args: string[], extra: Record<string, string> = {}): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((done) =>
    execFile(s.sminos, args, { cwd: s.work, env: sminosEnv(s, extra), encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = (error as { code?: unknown } | null)?.code;
      done({ status: error === null ? 0 : typeof code === 'number' ? code : null, stdout, stderr });
    }),
  );
}

/** A `sminos … --json` read that must answer: its parse. */
export async function sminosJson<T>(s: BoardScratch, args: string[]): Promise<T> {
  const r = await boardSminos(s, args);
  if (r.status !== 0) throw new Error(`sminos ${args.join(' ')} exited ${r.status}: ${r.stderr.slice(-1_000)}`);
  return JSON.parse(r.stdout) as T;
}

export interface StoreTask {
  id: string;
  title: string;
  class: string;
  state: string;
  revision: number;
  body?: string;
  due?: string | null;
  updated?: boolean;
  project_name?: string | null;
  askers: { session: string; alias: string | null }[];
  target: { session: string; state: string; wake: string | null; project_name?: string | null };
  outcomes?: { key: string; kind: string; text: string; wake: boolean | null; shown: { session: string } | null; send: Record<string, unknown> | null }[];
  history?: { kind?: string; by?: string; text?: string }[];
}
export const openTasks = async (s: BoardScratch) => (await sminosJson<{ seq: number; tasks: StoreTask[] }>(s, ['task', 'list', '--json'])).tasks;
export const taskOf = async (s: BoardScratch, id: string) => (await sminosJson<{ task: StoreTask }>(s, ['task', 'show', id, '--json'])).task;
export const storeFile = (s: BoardScratch) => join(s.sminosHome, 'tasks', 'state.json');
export const storeBytes = (s: BoardScratch) => (existsSync(storeFile(s)) ? readFileSync(storeFile(s), 'utf8') : '');
/** The store file's stamp, as `boardStamp` takes it: a `stat`, never a read. */
export function storeStamp(s: BoardScratch): string {
  try {
    const st = statSync(storeFile(s));
    return `${st.ino}:${st.size}:${st.mtimeMs}`;
  } catch {
    return '-';
  }
}
/** The registrations under a directory of the sminos home (`tasks/surfaces`, `sheet/surfaces`), each parsed. */
export function registrations(s: BoardScratch, dir: 'tasks/surfaces' | 'sheet/surfaces'): Record<string, unknown>[] {
  const path = join(s.sminosHome, dir);
  if (!existsSync(path)) return [];
  return readdirSync(path).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(join(path, name), 'utf8')) as Record<string, unknown>);
}

/** The rows of `sminos list --json` for the scratch project: each member, its engine's facts while one runs. */
export const membersOf = (s: BoardScratch) => sminosJson<{ session: string; alias: string | null; state: string; engine: { kind: string | null; status: string | null } | null }[]>(s, ['list', '--json']);

/** The project's log from the run's start, read whole (`sminos chat --since … --json`): every event, the machine's own included. */
export async function chatSince(s: BoardScratch, since: string): Promise<LogEvent[]> {
  const r = await boardSminos(s, ['chat', '--since', since, '--json']);
  if (r.status !== 0) throw new Error(`sminos chat exited ${r.status}: ${r.stderr.slice(-1_000)}`);
  return jsonLines<LogEvent>(r.stdout);
}

/** The session's transcript under the scratch configuration, row by row (a line still being written is left out). */
export function rowsOf(s: BoardScratch, sid: string): Row[] {
  const projects = join(s.config, 'projects');
  if (!existsSync(projects)) return [];
  return readdirSync(projects).flatMap((dir) => {
    const file = join(projects, dir, `${sid}.jsonl`);
    return existsSync(file) ? jsonLines<Row>(readFileSync(file, 'utf8')) : [];
  });
}

/** The sessions whose transcripts lie under the scratch configuration, each by its id. */
export function sessionsOf(s: BoardScratch): string[] {
  const projects = join(s.config, 'projects');
  if (!existsSync(projects)) return [];
  return [...new Set(readdirSync(projects).flatMap((dir) => readdirSync(join(projects, dir)).filter((n) => n.endsWith('.jsonl')).map((n) => n.slice(0, -'.jsonl'.length))))];
}

/**
 * What is wrong with a woken session's process, as its `ps -E` line shows it: it carries the scratch configuration and
 * sminos home. That line is the spare worker's start-up environment, before the session's own arrives over the daemon's
 * socket, so the model's route and PATH are judged on the daemon (daemonVerdict), never here. Names keys, never values.
 */
export function wokenSessionProblems(line: string | null, s: BoardScratch): string[] {
  if (line === null) return ['the process does not run, or its environment cannot be read'];
  return ([['CLAUDE_CONFIG_DIR', s.config], ['SMINOS_HOME', s.sminosHome]] as const).filter(([key, value]) => !envHas(line, key, value)).map(([key]) => `${key} is not the run’s`);
}

/**
 * The environment the door ran with at the barrier's latest call, checked (doorEnvProblems): its problems, keys only,
 * or one saying no call was recorded.
 */
export function doorEnvVerdict(s: BoardScratch, modelEnv: Record<string, string>): { problems: string[] } {
  if (!existsSync(s.doorEnv)) return { problems: ['no door call recorded its environment'] };
  return { problems: doorEnvProblems(parseEnv0(readFileSync(s.doorEnv, 'utf8')), doorWant(s, modelEnv), checkDeps) };
}

const doorWant = (s: BoardScratch, modelEnv: Record<string, string>): DoorEnvWant => ({ home: s.home, config: s.config, sminosHome: s.sminosHome, bin: s.bin, claude: s.claude, modelEnv });
const checkDeps: DoorEnvDeps = { real: (path) => (existsSync(path) ? realpathSync(path) : path), exists: existsSync, firstOnPath: (name, path) => onPath(name, path) };

/** The scratch configuration's engine daemon (`claude daemon run`): its pid and `ps -E` line; null: none runs; undefined: the scan failed. */
export function engineDaemonProcess(s: BoardScratch): { pid: number; line: string } | null | undefined {
  const all = processOps.scan();
  if (all === null) return undefined;
  return all.find((p) => / daemon run( |$)/.test(p.line.split(' CLAUDE_CONFIG_DIR=')[0]!) && envHas(p.line, 'CLAUDE_CONFIG_DIR', s.config)) ?? null;
}

/**
 * The scratch configuration's engine daemon checked as the door's environment is (daemonEnvProblems): whether one runs,
 * and what is wrong with its environment, keys only. A scan that failed is a problem, never "none runs".
 */
export function daemonVerdict(s: BoardScratch, modelEnv: Record<string, string>): { running: boolean; problems: string[] } {
  const daemon = engineDaemonProcess(s);
  if (daemon === undefined) return { running: false, problems: ['the account’s processes could not be scanned for the engine daemon'] };
  if (daemon === null) return { running: false, problems: [] };
  return { running: true, problems: daemonEnvProblems(daemon.line, doorWant(s, modelEnv), checkDeps) };
}

/** The scratch's engine daemon asked to stop (`claude daemon stop --any`, under the scratch configuration alone), so it removes its own directory: its exit status, null when it did not end in time. */
export function stopEngineDaemon(s: BoardScratch): Promise<number | null> {
  const env = { PATH: [s.bin, process.env.PATH ?? '/usr/bin:/bin'].join(delimiter), HOME: s.home, CLAUDE_CONFIG_DIR: s.config, TMPDIR: s.tmp, DISABLE_AUTOUPDATER: '1', LANG: process.env.LANG ?? 'en_US.UTF-8' };
  return new Promise((done) => execFile(s.claude, ['daemon', 'stop', '--any'], { cwd: s.work, env, timeout: 30_000 }, (error) => {
    const code = (error as { code?: unknown } | null)?.code;
    done(error === null ? 0 : typeof code === 'number' ? code : null);
  }));
}

/** The scratch configuration's daemon log, its credentials redacted, for the evidence; null when there is none. */
export function daemonLogOf(s: BoardScratch, modelEnv: Record<string, string>): string | null {
  const path = join(s.config, 'daemon.log');
  if (!existsSync(path)) return null;
  return redacted(readFileSync(path, 'utf8'), CREDENTIAL_KEYS.map((key) => modelEnv[key] ?? ''));
}

/** The engine daemon's directory for this account (engineDaemonEntry), outside the scratch: /tmp's, whatever TMPDIR says. */
export const ENGINE_DAEMON_DIR = `/tmp/cc-daemon-${process.getuid?.() ?? 0}`;

/** Its entries: none when it does not exist, null when it cannot be read (a listing that failed is never "none"). */
export function engineDaemonEntries(): string[] | null {
  try {
    return readdirSync(ENGINE_DAEMON_DIR);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null;
  }
}

// ---- the processes, the spend, the browser ------------------------------------------------------------------------
export { processOps };

/**
 * Every row of every transcript under the scratch configuration (the terminal's, the woken session's, their
 * subagents'), and how many of their lines do not parse. While sessions run (`live`), a file's last line that is still
 * being written is left out; any other line that does not parse is counted (transcriptRows).
 */
export function allRows(s: BoardScratch, live = false): { rows: Row[]; broken: number } {
  const rows: Row[] = [];
  let broken = 0;
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.jsonl')) {
        const read = transcriptRows(readFileSync(path, 'utf8'), live);
        rows.push(...read.rows);
        broken += read.broken;
      }
    }
  };
  walk(join(s.config, 'projects'));
  return { rows, broken };
}

/** The sessions' spend: live while they may still write, whole once nothing runs. */
export function spendNow(s: BoardScratch, live: boolean): Spend {
  const { rows, broken } = allRows(s, live);
  return spendOf(rows, broken);
}

/** The run's cap, watched while the sessions run: an unpriced call or the cap passed kills every process of the scratch at once. */
export class SpendGuard {
  tripped: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  constructor(
    private readonly s: BoardScratch,
    private readonly budget: number,
    private readonly onTrip: (why: string, killed: string[] | null) => void, // after the kill: the run's own stop
  ) {}

  spend(): Spend {
    return spendNow(this.s, true);
  }

  /** One look: the breach, acted on once, or null. A transcript that cannot be read is a breach too: the cap fails closed. */
  check(): string | null {
    let why: string | null;
    try {
      why = spendBreach(this.spend(), this.budget);
    } catch (error) {
      why = `the sessions' transcripts cannot be read to count their spend (${String(error).slice(0, 200)})`;
    }
    if (why !== null && this.tripped === null) {
      this.tripped = why;
      this.onTrip(why, killMarked(processOps, this.s.marks));
    }
    return why;
  }

  start(every = 2_000): void {
    this.timer = setInterval(() => void this.check(), every);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}

/** Every event of the project's log and its host store, every kind, read from their files: what `sminos chat`'s chat-kind window leaves out. */
export function logFileEvents(s: BoardScratch): LogEvent[] {
  const projects = join(s.sminosHome, 'projects');
  if (!existsSync(projects)) return [];
  return readdirSync(projects).flatMap((id) => ['log', 'host'].flatMap((store) => {
    const dir = join(projects, id, store);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((name) => name.endsWith('.jsonl')).flatMap((name) => jsonLines<LogEvent>(readFileSync(join(dir, name), 'utf8')));
  }));
}

/** Why Playwright's own Chromium, the build this checkout's Playwright pins, cannot be launched, or null. */
export function chromiumMissing(): string | null {
  return existsSync(chromium.executablePath()) ? null : 'Playwright’s pinned Chromium is not installed where Playwright looks: run `pnpm --filter sheet-page exec playwright install chromium`';
}

/**
 * The person's browser: Playwright's own Chromium, where Playwright installed it, launched with its HOME, its temporary
 * directory and its profile under the scratch, and an environment that holds nothing else (no model variable).
 */
export function launchBrowser(s: BoardScratch): Promise<BrowserContext> {
  refuseOnceHalted('the browser');
  return chromium.launchPersistentContext(join(s.browser, 'profile'), {
    headless: true,
    viewport: { width: 1280, height: 860 },
    env: { HOME: s.browser, TMPDIR: s.tmp, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: process.env.LANG ?? 'en_US.UTF-8' },
  });
}
