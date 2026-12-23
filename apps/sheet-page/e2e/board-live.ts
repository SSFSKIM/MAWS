// The Task Board's live run's support (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, M5 and its
// Decisions), on the sheet's live support (live.ts): its scratch, whose engine configuration has the sminos and `task`
// plugins installed at user scope from a doperpowers clone's own marketplace, so a session the door wakes in the
// background loads them as the first one does, with no --plugin-dir; the proof that a woken process ran inside that
// scratch; the reads of the store, the project's log and a session's transcript. What is decided without running
// anything is test/support/board-live.ts's, held by its unit tests. Nothing here names a machine, an account or a home.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { chromium, type BrowserContext } from '@playwright/test';
import { boardLiveConfig, CAPTURE_SHELL, CREDENTIAL_KEYS, envHas, PROBE_NAME, redacted, pinnedCommit, scratchRefusal, type BoardLiveConfig } from '../../../test/support/board-live';
import { processOps } from '../../../test/support/board-live-lifecycle';
import { cloneDoperpowers, gitEnv, installPlugins, SetupFault } from '../../../test/support/board-live-run';
import { BASE_KEYS, onPath, quote, refuseOnceHalted, ROOT, TEMP_ROOTS, type Scratch } from './live';

// What both of the board's live runs do alike (the clone and the installs, the run's own `sminos` and its reads, the
// spend's watch, the engine daemon's directory) is test/support/board-live-run.ts's; this rig takes it from here.
export { agedSweep, allRows, boardSminos, chatSince, daemonVerdict, doorEnvVerdict, ENGINE_DAEMON_DIR, engineDaemonEntries, engineDaemonProcess, filesHeld, gitEnv, hookMember, hourlyDuty, logControl, logFileEvents, membersOf, nothingStarted, olderSminos, openTasks, readerSetOk, releasedSetOk, rowsOf, sessionsOf, SetupFault, sminosJson, SpendGuard, spendNow, startInbox, stoppedMemberProblem, storeDigest, taskOf, linkedPath, writeB9Files, type B9Files, type LinkRecord, type StandIn, type StoreTask } from '../../../test/support/board-live-run';

export { PROBE_NAME };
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
  const pin = pinnedCommit(readFileSync(join(ROOT, 'test/fixtures/task-board/PROVENANCE.md'), 'utf8'));
  const commit = cloneDoperpowers({ source: cfg.doperpowers, ref: cfg.ref, clone: s.clone, home, pin });

  // the engine's configuration: onboarded, the project trusted, the steps' commands allowed, a supplied key approved
  const claudeJson: Record<string, unknown> = { hasCompletedOnboarding: true, projects: { [s.work]: { hasTrustDialogAccepted: true } } };
  const key = cfg.modelEnv.ANTHROPIC_API_KEY;
  if (key) claudeJson.customApiKeyResponses = { approved: [key.slice(-20)], rejected: [] }; // the engine's own record of a key the person approved
  writeFileSync(join(config, '.claude.json'), JSON.stringify(claudeJson), { mode: 0o600 });
  writeFileSync(join(config, 'settings.json'), JSON.stringify(settings(cfg.model)));
  const engineEnv = { PATH: [s.bin, process.env.PATH ?? '/usr/bin:/bin'].join(delimiter), HOME: home, CLAUDE_CONFIG_DIR: config, TMPDIR: tmp, DISABLE_AUTOUPDATER: '1', LANG: process.env.LANG ?? 'en_US.UTF-8' };
  // each under the configuration as installed, and inside the scratch by its real path, every link resolved
  const { sminos: sminosBin, task: taskBin, commandDirs } = installPlugins({ clone: s.clone, root: s.root, config, claude, engineEnv });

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

/**
 * What is wrong with a woken session's process, as its `ps -E` line shows it: it carries the scratch configuration and
 * sminos home. That line is the spare worker's start-up environment, before the session's own arrives over the daemon's
 * socket, so the model's route and PATH are judged on the daemon (daemonVerdict), never here. Names keys, never values.
 */
export function wokenSessionProblems(line: string | null, s: BoardScratch): string[] {
  if (line === null) return ['the process does not run, or its environment cannot be read'];
  return ([['CLAUDE_CONFIG_DIR', s.config], ['SMINOS_HOME', s.sminosHome]] as const).filter(([key, value]) => !envHas(line, key, value)).map(([key]) => `${key} is not the run’s`);
}

/** The scratch configuration's daemon log, its credentials redacted, for the evidence; null when there is none. */
export function daemonLogOf(s: BoardScratch, modelEnv: Record<string, string>): string | null {
  const path = join(s.config, 'daemon.log');
  if (!existsSync(path)) return null;
  return redacted(readFileSync(path, 'utf8'), CREDENTIAL_KEYS.map((key) => modelEnv[key] ?? ''));
}

// ---- the processes and the browser ----------------------------------------------------------------------------------
export { processOps };

/** Why Playwright's own Chromium, the build this checkout's Playwright pins, cannot be launched, or null. */
export function chromiumMissing(): string | null {
  return existsSync(chromium.executablePath()) ? null : 'Playwright’s pinned Chromium is not installed where Playwright looks: run `pnpm --filter sheet-page exec playwright install chromium`';
}

/**
 * The person's browser: Playwright's own Chromium, where Playwright installed it, launched with its HOME, its temporary
 * directory and its profile under the scratch, and an environment that holds nothing else (no model variable). It maps
 * PROBE_NAME to 127.0.0.1 and accepts the certificate the rig's server makes for it (B7's step 4), which moves nothing
 * the board's own address reaches.
 */
export function launchBrowser(s: BoardScratch): Promise<BrowserContext> {
  refuseOnceHalted('the browser');
  return chromium.launchPersistentContext(join(s.browser, 'profile'), {
    headless: true,
    viewport: { width: 1280, height: 860 },
    args: [`--host-resolver-rules=MAP ${PROBE_NAME} 127.0.0.1`],
    ignoreHTTPSErrors: true,
    env: { HOME: s.browser, TMPDIR: s.tmp, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: process.env.LANG ?? 'en_US.UTF-8' },
  });
}
