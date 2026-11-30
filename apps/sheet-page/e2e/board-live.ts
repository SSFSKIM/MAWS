// The Task Board's live run's support (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, M5 and its
// Decisions), on the sheet's live support (live.ts): its scratch, whose engine configuration has the sminos and `task`
// plugins installed at user scope from a doperpowers clone's own marketplace, so a session the door wakes in the
// background loads them as the first one does, with no --plugin-dir; the proof that a woken process ran inside that
// scratch; the reads of the store, the project's log and a session's transcript. What is decided without running
// anything is test/support/board-live.ts's, held by its unit tests. Nothing here names a machine, an account or a home.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { boardLiveConfig, envHas, installPathOf, jsonLines, MARKETPLACE, pinnedCommit, pluginProblems, PLUGINS, scratchRefusal, type BoardLiveConfig, type LogEvent, type Row } from '../../../test/support/board-live';
import { BASE_KEYS, onPath, quote, ROOT, TEMP_ROOTS, type Scratch } from './live';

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
  barrier: string; // the file the barrier waits on (its count of held acts beside it, `.held`)
  signal: string; // the file the agent's waiting command waits on (`.waiting` beside it once it waits)
  marks: string[]; // KEY=value pairs only the run's own processes carry (live.ts, scratchProcesses)
}

// The project's files: the first task's body (an https link, a mailto link and the sentence that says when it is
// done), the needed task's new body (step 7), and the command that waits for the run's signal before it runs its own
const CONSOLE = ['Sign in to [the console](https://console.harbour-office.example/login) with the shared account.', '', 'If it refuses you, write to [the office](mailto:office@harbour-office.example).', '', 'It is done when the console shows the harbour dashboard.', ''].join('\n');
export const ROTATED = 'Rotate the signing key before the auditors arrive, and keep the old one for a week.';
const AFTER_SIGNAL = ['#!/bin/sh', '# after-signal <file> <command…>: says it waits, waits until <file> exists, then runs the command.', 'signal="$1"; shift', ': >"$signal.waiting"', 'while [ ! -e "$signal" ]; do sleep 0.1; done', 'exec "$@"', ''].join('\n');

/** The sessions' permissions: the commands the steps ask for run without a prompt, and nothing else does. */
const SETTINGS = { permissions: { defaultMode: PERMISSION_MODE, allow: ['Bash(task:*)', 'Bash(sminos:*)', 'Bash(command -v:*)', 'Bash(./after-signal:*)', 'Read', 'Glob', 'Grep'] } };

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
  const s = { root, home, config, sminosHome: join(root, 's'), work: join(root, 'work'), profile: join(root, 'p'), envFile: join(root, 'env'), clone: join(root, 'dp'), barrier: join(root, 'barrier'), signal: join(root, 'signal') };
  const realHomes = [homedir(), join(homedir(), '.claude'), join(homedir(), '.sminos'), join(homedir(), 'Library/Application Support/MAWS'), ...['CLAUDE_CONFIG_DIR', 'SMINOS_HOME', 'MAWS_USER_DATA'].flatMap((k) => (process.env[k] ? [resolve(process.env[k]!)] : []))];
  const refusal = scratchRefusal(root, { home, config, 'sminos home': s.sminosHome, profile: s.profile, project: s.work }, realHomes);
  if (refusal !== null) throw new SetupFault(`refused before anything was written: ${refusal}`);
  mkdirSync(config, { recursive: true });
  mkdirSync(s.sminosHome, { mode: 0o700 });
  mkdirSync(s.work);
  mkdirSync(s.profile);
  const tmp = join(root, 'tmp'); // the children's TMPDIR, under the run's scratch
  mkdirSync(tmp);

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
  writeFileSync(join(config, 'settings.json'), JSON.stringify(SETTINGS));
  const engineEnv = { PATH: [dirname(cfg.claude), process.env.PATH ?? '/usr/bin:/bin'].join(delimiter), HOME: home, CLAUDE_CONFIG_DIR: config, TMPDIR: tmp, DISABLE_AUTOUPDATER: '1', LANG: process.env.LANG ?? 'en_US.UTF-8' };
  run('adding the clone’s marketplace', cfg.claude, ['plugin', 'marketplace', 'add', s.clone], { env: engineEnv });
  for (const id of PLUGINS) run(`installing ${id}`, cfg.claude, ['plugin', 'install', id, '--scope', 'user'], { env: engineEnv });
  const listing = JSON.parse(run('listing the plugins', cfg.claude, ['plugin', 'list', '--json'], { env: engineEnv })) as unknown;
  const problems = pluginProblems(listing);
  if (problems.length > 0) throw new SetupFault(`the scratch configuration’s plugins: ${problems.join('; ')}`);
  const sminosBin = join(installPathOf(listing, `sminos@${MARKETPLACE}`), 'bin/sminos');
  const taskBin = join(installPathOf(listing, `task@${MARKETPLACE}`), 'bin/task');
  for (const bin of [sminosBin, taskBin]) if (!existsSync(bin) || !bin.startsWith(config)) throw new SetupFault(`the installed command ${bin} is missing or outside the scratch configuration`);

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
  const scratch: BoardScratch = { ...s, sminos: sminosBin, plugin: null, commit, task: taskBin, marks: [`CLAUDE_CONFIG_DIR=${config}`, `SMINOS_HOME=${s.sminosHome}`, `MAWS_USER_DATA=${s.profile}`, `HOME=${home}`] };
  const init = boardSminos(scratch, ['project', 'init', '--name', PROJECT]);
  if (init.status !== 0) throw new SetupFault(`sminos project init failed: ${init.stderr}`);
  return scratch;
}

/** The run's own `sminos` calls: the installed plugin's command over the scratch homes, `extra` over them. */
export function boardSminos(s: BoardScratch, args: string[], extra: Record<string, string> = {}) {
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.home, CLAUDE_CONFIG_DIR: s.config, SMINOS_HOME: s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8', ...extra };
  return spawnSync(s.sminos, args, { cwd: s.work, env, encoding: 'utf8', timeout: 60_000 });
}

/** A `sminos … --json` read that must answer: its parse. */
export function sminosJson<T>(s: BoardScratch, args: string[]): T {
  const r = boardSminos(s, args);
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
export const openTasks = (s: BoardScratch) => sminosJson<{ seq: number; tasks: StoreTask[] }>(s, ['task', 'list', '--json']).tasks;
export const taskOf = (s: BoardScratch, id: string) => sminosJson<{ task: StoreTask }>(s, ['task', 'show', id, '--json']).task;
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

/** The project's log from the run's start, read whole (`sminos chat --since … --json`): every event, the machine's own included. */
export function chatSince(s: BoardScratch, since: string): LogEvent[] {
  const r = boardSminos(s, ['chat', '--since', since, '--json']);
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
 * Whether a process is the run's (M5's Decisions: a wake counts only once shown to have run inside the scratch, and the
 * woken session is ended only when shown to be the run's): its own environment, as `ps -E` reads it, holds the scratch
 * configuration home, the scratch sminos home and each of the run's model variables. Answers which of those failed;
 * the values themselves are never put in the answer, since one of them may be a credential.
 */
export function provenRun(line: string | null, s: BoardScratch, modelEnv: Record<string, string>): string[] {
  if (line === null) return ['the process does not run, or its environment cannot be read'];
  const expected: [string, string][] = [['CLAUDE_CONFIG_DIR', s.config], ['SMINOS_HOME', s.sminosHome], ...Object.entries(modelEnv)];
  return expected.filter(([key, value]) => !envHas(line, key, value)).map(([key]) => `${key} is not the run’s`);
}
