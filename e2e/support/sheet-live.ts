// The question sheet's live check (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md, M6 and S17): a real
// terminal session, a real model and the real `sminos`, set up as C2's own live check sets its sessions up
// (doperpowers' sminos/tests/mods/live-sheet-check.py): one scratch root whose HOME holds the engine's config directory,
// one scratch sminos home, a scratch project, C2's stand-in surface, and the terminal's `claude` in a tmux server of
// this run's own, loading the doperpowers checkout's plugin with function hooks and the sheet's setting on. The app the
// rig starts shares the config directory and the sminos home, so it sees the terminal's session and its record.
// Nothing here names a machine, an account or a home: every location comes from the run's environment (`liveConfig`).
import { execFile, execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { request } from 'node:http';
import { hostname, userInfo } from 'node:os';
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { remainingNames, scrubTranscript, type ScrubNames } from '../../test/support/transcript-scrub';
import { frameDrawn, frameReading } from './frame-drawn';
import { REPO_ROOT } from './launch';
import { startModelStub, type ModelRequest, type ModelStub, type ModelStubOptions, type StubPrice } from './model-stub';
import { endProfileProcesses } from './processes';

export const SHEET_TOOL = 'mcp__sminos__AskUserQuestion';

/** What the run is given: the doperpowers checkout, where its pictures and logs go, the terminal's engine and model. */
export interface LiveConfig {
  doperpowers: string; // SHEET_LIVE_DOPERPOWERS: a checkout at C2's merge (its sminos plugin, its command, its stand-in)
  out: string; // SHEET_LIVE_OUT: a directory outside the repository for the pictures, panes, records and the transcript
  claude: string; // SHEET_LIVE_CLAUDE, else `claude` on PATH: the terminal's engine
  model: string; // SHEET_LIVE_MODEL, else haiku (C2's live check's)
  gateway: Record<string, string>; // the model gateway's variables of the run's environment, for the terminal alone
  capUsd: number; // SHEET_LIVE_CAP_USD: what the real model may cost the run in all, held by the guard (liveGuard); required
  keep: boolean; // SHEET_LIVE_KEEP=1: the scratch root is left in place (the env file removed)
}

// C2's live check's GATEWAY_KEYS and BASE_KEYS (live-bridge-check.py): what of the caller's environment the terminal gets.
const GATEWAY_KEYS = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY'] as const;
const BASE_KEYS = ['PATH', 'LANG', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR'] as const;

export function liveConfig(env: NodeJS.ProcessEnv = process.env): LiveConfig {
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`the sheet's live check needs ${name} (the rig's header says what each variable names)`);
    return value;
  };
  const doperpowers = need('SHEET_LIVE_DOPERPOWERS');
  for (const part of ['sminos/bin/sminos', 'sminos/tests/sheet_surface.py', 'sminos/.claude-plugin']) {
    if (!existsSync(join(doperpowers, part))) throw new Error(`SHEET_LIVE_DOPERPOWERS has no ${part}: not a doperpowers checkout with the sheet`);
  }
  const claude = env.SHEET_LIVE_CLAUDE ?? onPath('claude', env.PATH ?? '');
  if (claude === null) throw new Error('no `claude` on PATH: name the terminal’s engine in SHEET_LIVE_CLAUDE');
  const gateway = Object.fromEntries(GATEWAY_KEYS.flatMap((key) => (env[key] ? [[key, env[key]!]] : [])));
  if (!/^http:\/\//.test(gateway.ANTHROPIC_BASE_URL ?? '')) throw new Error('the sheet’s live check needs ANTHROPIC_BASE_URL, the model gateway’s http address, which its guard forwards to');
  return { doperpowers, out: freshOutside(need('SHEET_LIVE_OUT'), REPO_ROOT), claude, model: env.SHEET_LIVE_MODEL ?? 'haiku', gateway, capUsd: capOf(env), keep: env.SHEET_LIVE_KEEP === '1' };
}

/** SHEET_LIVE_CAP_USD: the run's budget, given (a paid run's budget is never assumed), above 0 and at most 0.5. */
export function capOf(env: NodeJS.ProcessEnv): number {
  if (env.SHEET_LIVE_CAP_USD === undefined) throw new Error('SHEET_LIVE_CAP_USD is required: the run’s budget in US$, given for each run');
  const cap = Number(env.SHEET_LIVE_CAP_USD);
  if (!(cap > 0 && cap <= 0.5)) throw new Error(`SHEET_LIVE_CAP_USD is above 0 and at most 0.5, not ${env.SHEET_LIVE_CAP_USD}`);
  return cap;
}

// ---- the live run's guard (the question sheet's C9, M4: E16) ----------------------------------------------------------
/**
 * The real model the live runs reach, the smallest, as the gateway names it, and its price per million tokens (input,
 * output, a cache write of five minutes, a cache read; an hour's write is twice the input's, as `costOf` prices it).
 * `served`: the models an answer may name for that price to hold (with a date or the engine's context suffix).
 */
export const HAIKU: { model: string; price: StubPrice; served: RegExp } = {
  model: 'claude-haiku-5-5',
  price: { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
  served: /^claude-haiku-5-5(?![0-9])/,
};

/**
 * The guard every request of a live run that reaches the real model passes through (e2e/support/model-stub.ts's
 * forward): before each, what was spent, what is in flight and the most this request can cost (its prompt by the
 * gateway's own count) are added, and it goes on only within `capUsd`; an answer the price is not for stops it. Sent
 * on under HAIKU's model, whatever the engine asked for. `script` decides which requests go on (all, by default). The
 * guard preflights before its first forward by itself, from that first engine request (its headers and Claude Code's
 * system block, which the gateway serves its models to), and records what was served (`preflighted`); a 429 on it is a
 * run not run (GUARD_BOUND says why). A scene ends with the guard's `finish` (or `settle`), then guardClean.
 */
export function liveGuard(gateway: string, capUsd: number, script: ModelStubOptions['script'] = () => ({ forward: true })): Promise<ModelStub> {
  // every main-loop request must offer the sheet's tool before anything is paid for: a session whose plugin's tool did
  // not load (an engine older than the plugin's mods) fails its scene at its first request, at no cost
  return startModelStub('ok', { script, forward: { url: gateway, model: HAIKU.model, price: HAIKU.price, capUsd, count: true, served: HAIKU.served, inFlightCapUsd: IN_FLIGHT_CAP_USD, requireTool: SHEET_TOOL } });
}

/** The most the requests a live run has in flight may be reserved at together (the guard's in-flight cap). */
export const IN_FLIGHT_CAP_USD = 0.02;

/**
 * What the guard's cap bounds, for each run's record. Requests are reserved at HAIKU's price, the model the preflight
 * showed the gateway serves: reserving at the dearest model it might serve (Haiku 4.5's, ten times as dear) would leave
 * room for one request in flight under a share of a few cents, and the engine's side requests would be refused. What
 * that leaves open is a reroute after the preflight: the requests then in flight, reserved at most IN_FLIGHT_CAP_USD
 * together, could cost ten times their reservation before the first answer from the other model halts the run.
 */
export const GUARD_BOUND =
  'Before the first paid request a preflight confirms the gateway serves claude-haiku-5-5. Each request is reserved at that model’s price, from the gateway’s count of its prompt (plus the bytes of what the count does not take) and its max_tokens (4,096 for the main loop); the requests in flight together are reserved at most US$0.02, and the spent, the reserved and the next request stay within the cap. The first answer from another model, an answer that cannot be accounted, or a request still in flight at the end halts the run and fails the scene. So a scene spends at most its cap, unless the gateway reroutes to Haiku 4.5 (ten times the price) after the preflight: then the requests in flight can cost up to 9 × US$0.02 more, about US$0.18, so at most US$0.22 for a scene capped at US$0.04.';

/** The engine's own bound on a main-loop answer (CLAUDE_CODE_MAX_OUTPUT_TOKENS) in every live run behind the guard. */
export const LIVE_MAX_OUTPUT_TOKENS = 4_096;

/** How long a run's end waits for the guard's requests in flight to settle before booking them at their bound. */
export const SETTLE_MS = 60_000;

/**
 * The guard's verdict, checked while a scene waits and again before it is declared passed, after the guard's `finish`
 * or `settle` has booked what was in flight: a request it refused (of `requests`, the scene's), or a halt (an answer
 * served by a model the price is not for, one that could not be accounted, or one still in flight at the end), fails the
 * scene, naming it, a question already written or not.
 */
export function guardClean(guard: ModelStub, requests: readonly ModelRequest[] = guard.requests): void {
  const halted = guard.halted();
  if (halted !== null) throw new Error(`the guard halted the run: ${halted}`);
  const refused = requests.find((r) => r.answered === 'refused');
  if (refused) throw new Error(`the guard refused request ${refused.n}: ${refused.error}`);
}

/**
 * A body whose releases run however it ends: each handed to `own` as what it holds starts, all run in reverse whatever
 * any of them throws; the body's error first, else the releases' together.
 */
export async function releasing<T>(body: (own: (what: string, run: () => unknown) => void) => Promise<T>): Promise<T> {
  const releases: { what: string; run: () => unknown }[] = [];
  let failure: { error: unknown } | null = null;
  let result: T | undefined;
  try {
    result = await body((what, run) => releases.push({ what, run }));
  } catch (error) {
    failure = { error };
  }
  const failed: string[] = [];
  for (const { what, run } of releases.reverse()) {
    try {
      await run();
    } catch (error) {
      failed.push(`${what}: ${String(error)}`);
    }
  }
  if (failure !== null) {
    if (failed.length > 0) console.error(`[sheet-live] releases that failed after the body did: ${failed.join('; ')}`);
    throw failure.error;
  }
  if (failed.length > 0) throw new Error(`releases failed: ${failed.join('; ')}`);
  return result as T;
}

/**
 * The terminal's gateway variables with its base address the guard's: the gateway's model list is not the guard's to
 * serve, so the terminal is not told to ask for one; and its answers bounded by the engine's own setting
 * (LIVE_MAX_OUTPUT_TOKENS), which the guard's bound takes as each request's max_tokens.
 */
export function guarded(cfg: LiveConfig, guard: ModelStub): LiveConfig {
  const gateway: Record<string, string> = { ...cfg.gateway, ANTHROPIC_BASE_URL: guard.url, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(LIVE_MAX_OUTPUT_TOKENS) };
  delete gateway.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY;
  return { ...cfg, gateway };
}

/** A doperpowers checkout's commit, as the run's record names the plugin it loaded. */
export const commitOf = (checkout: string): string => spawnSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();

/**
 * SHEET_LIVE_OUT as an absolute path that does not exist yet and lies outside the checkout: a run never mixes its evidence
 * with an earlier run's, and never writes a transcript into the tree.
 */
export function freshOutside(out: string, checkout: string): string {
  const path = resolve(out);
  if (existsSync(path)) throw new Error(`SHEET_LIVE_OUT must name a directory that does not exist yet (${path} does): one run’s evidence each`);
  const real = (p: string): string => (existsSync(p) ? realpathSync(p) : join(real(dirname(p)), p.slice(dirname(p).length + 1)));
  const tree = realpathSync(checkout) + sep;
  if ((real(path) + sep).startsWith(tree)) throw new Error(`SHEET_LIVE_OUT must lie outside the checkout (${path} is inside ${tree})`);
  return path;
}

function onPath(name: string, path: string): string | null {
  for (const dir of path.split(delimiter)) if (dir && existsSync(join(dir, name))) return join(dir, name);
  return null;
}

/** The run's scratch: HOME (whose .claude is the config directory), the sminos home, the project, the terminal's env file. */
export interface Scratch {
  root: string;
  home: string;
  config: string;
  sminosHome: string;
  work: string;
  envFile: string;
  sminos: string; // the checkout's command, as the app's MAWS_SMINOS_CLI names it
  plugin: string; // the checkout's plugin directory, as the terminal's --plugin-dir names it
}

/** README.md of the scratch project: the file the agent's second question references. */
export const README = ['# Harbour timetable', '', 'Imports the ferry timetable and prints the week’s sailings.', '', 'The importer reads one CSV per route.', ''].join('\n');

/**
 * The run's scratch root: short, under /tmp, as C2's (a bridge's socket path under the sminos home must fit 103 bytes);
 * by its real path, the one the engine runs in (macOS's /tmp is a link) and so the one its trust and its transcript's
 * folder are keyed by. Made apart from its contents, so its removal is registered before anything is written in it.
 */
export function scratchRoot(): string {
  return realpathSync(mkdtempSync('/tmp/qsl.'));
}

export function writeScratch(cfg: LiveConfig, root: string): Scratch {
  const home = join(root, 'home');
  const config = join(home, '.claude');
  const sminosHome = join(root, 's');
  const work = join(root, 'work');
  const sminos = join(cfg.doperpowers, 'sminos/bin/sminos');
  mkdirSync(config, { recursive: true });
  mkdirSync(sminosHome, { mode: 0o700 });
  mkdirSync(work);
  writeFileSync(join(work, 'README.md'), README);
  writeFileSync(join(work, 'routes.csv'), 'route,from,to\nR1,North Quay,Isle Pier\n');
  const trusted = { hasTrustDialogAccepted: true };
  writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [work]: trusted } }));
  // the sheet's tool and the reads and listings a "keep working" turn makes run without a prompt, so nothing but the
  // sheet's questions waits on the person while the steps run
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ permissions: { allow: [SHEET_TOOL, 'Bash(ls:*)', 'Read', 'Glob', 'Grep', 'LS'] } }));
  execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', work]);
  const scratch: Scratch = { root, home, config, sminosHome, work, envFile: join(root, 'env'), sminos, plugin: join(cfg.doperpowers, 'sminos') };
  const env: Record<string, string> = {
    ...Object.fromEntries(BASE_KEYS.flatMap((key) => (process.env[key] ? [[key, process.env[key]!]] : []))),
    ...cfg.gateway,
    PATH: [dirname(cfg.claude), process.env.PATH ?? '/usr/bin:/bin'].join(delimiter),
    TERM: 'xterm-256color',
    HOME: home,
    CLAUDE_CONFIG_DIR: config,
    SMINOS_HOME: sminosHome,
    CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1',
    SMINOS_QUESTION_SHEET: '1',
    DISABLE_AUTOUPDATER: '1',
  };
  const fd = openSync(scratch.envFile, 'wx', 0o600);
  writeSync(fd, Object.entries(env).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `export ${k}=${quote(v)}\n`).join(''));
  closeSync(fd);
  const init = sminosRun(scratch, ['project', 'init', '--name', 'qslive'], { cwd: work });
  if (init.status !== 0) throw new Error(`sminos project init failed: ${init.stderr}`);
  return scratch;
}

/** The environment the run's own `sminos` calls get: the scratch homes over the runner's PATH. */
export function sminosEnv(s: Scratch): Record<string, string> {
  return { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.home, CLAUDE_CONFIG_DIR: s.config, SMINOS_HOME: s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8' };
}

function sminosRun(s: Scratch, args: string[], opts: { cwd?: string; input?: string } = {}) {
  return spawnSync(s.sminos, args, { cwd: opts.cwd ?? s.work, env: sminosEnv(s), input: opts.input, encoding: 'utf8', timeout: 60_000 });
}

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

// ---- the stand-in surface (C2's sminos/tests/sheet_surface.py) --------------------------------------------------------
/** C2's stand-in surface, heartbeating every 2 s under the scratch sminos home, as C2's live check runs it; not yet registered. */
export function spawnSurface(cfg: LiveConfig, s: Scratch): ChildProcess {
  const surface = spawn('python3', ['-B', join(cfg.doperpowers, 'sminos/tests/sheet_surface.py'), '--every', '2'], { env: sminosEnv(s), stdio: 'ignore' });
  // a spawn that fails (no python3) is an `error` event, which unhandled ends the runner; here the registration's wait says it
  surface.on('error', (error) => console.error('[sheet-live] the stand-in surface did not start', error));
  return surface;
}

/** The stand-in's registration written. */
export async function surfaceRegistered(s: Scratch): Promise<void> {
  await until('the stand-in surface’s registration', 10_000, () => existsSync(join(s.sminosHome, 'sheet', 'surfaces', 'standin.json')));
}

/** The stand-in stopped: SIGTERM (it removes its registration), and SIGKILL past 10 s; a child that never started is done. */
export async function stopSurface(surface: ChildProcess): Promise<void> {
  const done = () => surface.pid === undefined || surface.exitCode !== null || surface.signalCode !== null;
  if (done()) return;
  surface.kill('SIGTERM'); // through its handle: Node signals no process once its own child is reaped
  try {
    await until('the stand-in’s exit', 10_000, done);
  } catch {
    surface.kill('SIGKILL');
    await until('the stand-in killed', 5_000, done);
  }
}

// ---- the terminal ----------------------------------------------------------------------------------------------------
/** The terminal sessions of this run, in a tmux server of its own, each started from the env file alone (`env -i`). */
export class Terminals {
  private readonly tmux: string[];
  // every engine process a pane ran, by its pid and what `ps` said of it then, so the teardown waits for each to end and
  // signals a pid only while it is still that process (a pid freed on this machine can be another job's)
  private readonly engines = new Map<number, string>();
  constructor(private readonly cfg: LiveConfig, private readonly s: Scratch) {
    this.tmux = ['-L', `qsl-${process.pid}`, '-f', '/dev/null'];
  }

  /** A pane running `claude` in the project with the checkout's plugin; its session id once its bridge answers. */
  async open(name: string, args: string[] = []): Promise<{ sid: string; pid: number }> {
    const known = new Set(presences(this.s).map((p) => p.pid));
    const inner = `set -e; . ${quote(this.s.envFile)}; cd ${quote(this.s.work)}; exec ${quote(this.cfg.claude)} --plugin-dir ${quote(this.s.plugin)} --model ${quote(this.cfg.model)} --permission-mode default ${args.map(quote).join(' ')}`;
    this.run(['new-session', '-d', '-s', name, '-x', '200', '-y', '50', `env -i /bin/bash --noprofile --norc -c ${quote(inner)}`]);
    const { pid, sid } = await until(`${name}'s session`, 90_000, () => presences(this.s).find((p) => !known.has(p.pid)) ?? null, () => this.pane(name));
    const identity = processIdentity(pid);
    if (identity !== null) this.engines.set(pid, identity);
    await until(`${name}'s bridge`, 60_000, () => ping(this.s, sid), () => this.pane(name));
    return { sid, pid };
  }

  /** Text typed into the pane and sent, as a person types a prompt. */
  async say(name: string, text: string): Promise<void> {
    this.run(['send-keys', '-t', name, '-l', text]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    this.run(['send-keys', '-t', name, 'Enter']);
  }

  pane(name: string): string {
    return spawnSync('tmux', [...this.tmux, 'capture-pane', '-p', '-t', name], { encoding: 'utf8' }).stdout ?? '';
  }

  close(name: string): void {
    spawnSync('tmux', [...this.tmux, 'kill-session', '-t', name]);
  }

  /**
   * Every pane and the server itself, and the socket file a killed server leaves behind; returns once every engine a
   * pane ran has ended (an engine writes under its config directory as it exits, so the scratch is removed after it).
   */
  async closeAll(): Promise<void> {
    spawnSync('tmux', [...this.tmux, 'kill-server']);
    rmSync(join(process.env.TMUX_TMPDIR ?? '/tmp', `tmux-${process.getuid!()}`, this.tmux[1]!), { force: true });
    const running = () => {
      for (const [pid, identity] of this.engines) if (processIdentity(pid) !== identity) this.engines.delete(pid); // ended, or no longer ours
      return this.engines.size;
    };
    try {
      await until('the terminals’ engines ended', 20_000, () => running() === 0);
    } catch {
      for (const [pid, identity] of this.engines) if (processIdentity(pid) === identity) process.kill(pid, 'SIGKILL');
      await until('the terminals’ engines killed', 5_000, () => running() === 0);
    }
  }

  private run(args: string[]): void {
    execFileSync('tmux', [...this.tmux, ...args]);
  }
}

/** (pid, session id) of each live process's presence record in the config directory, as the engine writes it. */
export function presences(s: Scratch): { pid: number; sid: string }[] {
  const dir = join(s.config, 'sessions');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    try {
      const rec = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { pid?: number; sessionId?: string };
      return rec.pid && rec.sessionId && alive(rec.pid) ? [{ pid: rec.pid, sid: rec.sessionId }] : [];
    } catch {
      return [];
    }
  });
}

/** A process's start time and command line as `ps` gives them, or null when no such process runs. */
export function processIdentity(pid: number): string | null {
  const ps = spawnSync('/bin/ps', ['-o', 'lstart=,command=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' } });
  const line = ps.status === 0 ? ps.stdout.trim() : '';
  return line === '' ? null : line;
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The bridge's ping (C2's live check's): its state, or null while no bridge answers for the session. */
export function ping(s: Scratch, sid: string): Promise<{ mainTurn: unknown } | null> {
  return new Promise((resolve) => {
    const body = JSON.stringify({ op: 'ping' });
    const req = request({ socketPath: join(s.sminosHome, 'bridge', `${sid}.sock`), method: 'POST', path: '/command?wait=8000', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }, timeout: 15_000 }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => {
        try {
          const answer = JSON.parse(text) as { ok?: boolean; result?: { state?: { mainTurn: unknown } } };
          resolve(res.statusCode === 200 && answer.ok && answer.result?.state ? answer.result.state : null);
        } catch {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => req.destroy());
    req.end(body);
  });
}

/** The session idle for two seconds running: no main turn, by its bridge. */
export async function idle(s: Scratch, sid: string, ms = 240_000): Promise<void> {
  let calm: number | null = null;
  await until('the session idle', ms, async () => {
    const state = await ping(s, sid);
    if (state === null || state.mainTurn !== null) {
      calm = null;
      return false;
    }
    calm ??= Date.now();
    return Date.now() - calm >= 2_000;
  });
}

// ---- the record (the session's sheet directory) -----------------------------------------------------------------------
export interface RecordState {
  questions: { id: string; revision: number; callId?: string; question: string; header?: string; options?: { label: string }[]; references?: { path: string }[] }[];
  pending: { key: string; id: string }[];
  closed: Record<string, { how: string; key?: string; receipt?: string; deliveredAt?: string }>;
  verdicts: Record<string, { verdict: string; how?: string; id?: string }>;
  inbox: { offset: number };
}
export const recordDir = (s: Scratch, sid: string) => join(s.sminosHome, 'sheet', sid);
export const hasRecord = (s: Scratch, sid: string) => existsSync(join(recordDir(s, sid), 'state.json'));
export const recordState = (s: Scratch, sid: string): RecordState => JSON.parse(readFileSync(join(recordDir(s, sid), 'state.json'), 'utf8')) as RecordState;
export function inboxLines(s: Scratch, sid: string): Record<string, unknown>[] {
  const file = join(recordDir(s, sid), 'inbox.jsonl');
  if (!existsSync(file)) return [];
  // below the committed offset the door may have padded a cut inbox: those bytes are never lines (C2 as built)
  return readFileSync(file, 'utf8').split('\n').flatMap((line) => {
    try {
      return line.trim() === '' ? [] : [JSON.parse(line) as Record<string, unknown>];
    } catch {
      return [];
    }
  });
}
/** `sminos sheet show --session <sid> --json`: the model, as the real command computes it. */
export function show(s: Scratch, sid: string): { open: { id: string }[]; pending: { key: string; id: string }[]; closed: Record<string, { how: string }>; sent: { key: string; state: string }[] } {
  const r = sminosRun(s, ['sheet', 'show', '--session', sid, '--json']);
  if (r.status !== 0) throw new Error(`sheet show exited ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout) as ReturnType<typeof show>;
}

/** The record as it stands, kept under `dir`: state.json, inbox.jsonl and `show --json`. */
export function keepRecord(s: Scratch, sid: string, dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const name of ['state.json', 'inbox.jsonl']) if (existsSync(join(recordDir(s, sid), name))) copyFileSync(join(recordDir(s, sid), name), join(dir, name));
  const r = sminosRun(s, ['sheet', 'show', '--session', sid, '--json']);
  writeFileSync(join(dir, 'show.json'), r.status === 0 ? r.stdout : `exit ${r.status}: ${r.stderr}`);
}

// ---- the transcript -------------------------------------------------------------------------------------------------
export type TranscriptRow = { type?: string; uuid?: string; parentUuid?: string | null; promptSource?: string; origin?: unknown; attachment?: { type?: string; hookName?: string; content?: unknown }; message?: { role?: string; content?: unknown } };

export function transcriptFile(s: Scratch, sid: string): string | null {
  const projects = join(s.config, 'projects');
  if (!existsSync(projects)) return null;
  for (const dir of readdirSync(projects)) if (existsSync(join(projects, dir, `${sid}.jsonl`))) return join(projects, dir, `${sid}.jsonl`);
  return null;
}

export function transcriptRows(s: Scratch, sid: string): TranscriptRow[] {
  const file = transcriptFile(s, sid);
  if (file === null) return [];
  return readFileSync(file, 'utf8').split('\n').flatMap((line) => {
    try {
      return line.trim() === '' ? [] : [JSON.parse(line) as TranscriptRow];
    } catch {
      return []; // a line the engine is still writing
    }
  });
}

const contentOf = (row: TranscriptRow): Record<string, unknown>[] => (Array.isArray(row.message?.content) ? (row.message.content as Record<string, unknown>[]) : []);
const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.flatMap((b: { type?: string; text?: string }) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n') : '';

/** The sheet tool's calls, in order: the call's id, its input and its result's text (null while it runs). */
export function sheetCalls(rows: TranscriptRow[]): { id: string; input: { ask?: Record<string, unknown>[]; withdraw?: string[] }; result: string | null }[] {
  const results = new Map<string, string>();
  const uses: { id: string; input: Record<string, unknown> }[] = [];
  for (const row of rows) {
    for (const block of contentOf(row)) {
      if (block.type === 'tool_use' && block.name === SHEET_TOOL) uses.push({ id: String(block.id), input: block.input as Record<string, unknown> });
      else if (block.type === 'tool_result') results.set(String(block.tool_use_id), textOf(block.content));
    }
  }
  return uses.map((use) => ({ ...use, result: results.get(use.id) ?? null }));
}

/** One `<sheet-delivery>` block of an envelope (C2's I7): its keys and the ids it answers and dismisses. */
export interface DeliveryBlock { keys: string[]; answered: { id: string; picks: number[]; text: string }[]; dismissed: string[] }
const BLOCK = /^<sheet-delivery>(.*)<\/sheet-delivery>$/;

/** The envelopes the transcript holds, as C2's live check reads them: a hook's added context, or the plugin's prompt. */
export function envelopes(rows: TranscriptRow[]): { index: number; parent: string | null; kind: string; text: string; blocks: DeliveryBlock[] }[] {
  return rows.flatMap((row, index) => {
    const texts: { kind: string; text: string }[] = [];
    if (row.type === 'attachment' && row.attachment?.type === 'hook_additional_context') {
      const content = row.attachment.content;
      for (const text of Array.isArray(content) ? content : [content]) if (typeof text === 'string') texts.push({ kind: row.attachment.hookName ?? 'hook', text });
    } else if (row.type === 'user' && JSON.stringify(row.origin) === JSON.stringify({ kind: 'plugin', name: 'sminos' })) {
      texts.push({ kind: 'plugin', text: textOf(row.message?.content) });
    }
    return texts.map(({ kind, text }) => ({ index, parent: row.parentUuid ?? null, kind, text, blocks: blocksOf(text) }));
  });
}

function blocksOf(text: string): DeliveryBlock[] {
  return text.split('\n').flatMap((line) => {
    const m = BLOCK.exec(line);
    if (!m) return [];
    try {
      const b = JSON.parse(m[1]!) as { keys?: string[]; answered?: { id: string; picks?: number[]; text?: string }[]; dismissed?: string[] };
      return [{ keys: b.keys ?? [], answered: (b.answered ?? []).map((a) => ({ id: a.id, picks: a.picks ?? [], text: a.text ?? '' })), dismissed: b.dismissed ?? [] }];
    } catch {
      return [];
    }
  });
}

/** Each assistant message after row `since`, its text blocks joined (the engine writes one row per content block). */
export function messagesAfter(rows: TranscriptRow[], since: number): string[] {
  const byMessage = new Map<string, string[]>();
  for (const row of rows.slice(since + 1)) {
    if (row.type !== 'assistant') continue;
    const id = String((row.message as { id?: string } | undefined)?.id ?? row.uuid);
    const text = textOf(row.message?.content);
    if (text !== '') byMessage.set(id, [...(byMessage.get(id) ?? []), text]);
  }
  return [...byMessage.values()].map((texts) => texts.join('\n'));
}

/**
 * The session's transcript kept under `dir`, scrubbed (test/support/transcript-scrub.ts): never the raw rows, so the
 * recording can be committed as it is. A name the scrub left in it fails the recording, naming it.
 */
export function recordTranscript(s: Scratch, sid: string, dir: string): void {
  const file = transcriptFile(s, sid);
  if (file === null) return;
  const names: ScrubNames = { project: s.work, scratch: s.root, home: userInfo().homedir, account: userInfo().username, host: hostname() };
  const rows = readFileSync(file, 'utf8').split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as Record<string, unknown>);
  const text = scrubTranscript(rows, names).map((row) => JSON.stringify(row)).join('\n') + '\n';
  const left = remainingNames(text, names);
  if (left.length > 0) throw new Error(`the recording still names ${left.length} of the account, the machine or the scratch after its scrub; not kept`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'session.jsonl'), text);
  if (existsSync(join(dirname(file), sid, 'subagents'))) writeFileSync(join(dir, 'SUBAGENTS'), 'the session ran subagents, whose rows are not recorded\n');
}

/** The scratch root removed, or, with `keep`, left with its env file (the gateway's variables) removed. */
export async function removeScratch(root: string, keep: boolean): Promise<void> {
  rmSync(join(root, 'env'), { force: true });
  if (keep) return;
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await new Promise((resolve) => setTimeout(resolve, 2_000)); // a late writer recreates what it writes under the root
  if (existsSync(root)) throw new Error(`the scratch root came back after its removal: ${readdirSync(root).join(', ')}`);
}

// ---- waiting ----------------------------------------------------------------------------------------------------------
/** `fn`'s first truthy answer, polled every 250 ms for `ms`; a timeout names `what` and, if given, what `context` reads. */
export async function until<T>(what: string, ms: number, fn: () => T | null | undefined | false | Promise<T | null | undefined | false>, context?: () => string): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(`timed out after ${ms / 1000} s waiting for ${what}${context ? `\n--- context ---\n${context()}` : ''}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

// ---- MAWS-run sessions (the question sheet's C5, M6) ------------------------------------------------------------------
// docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, M6: the app built from this checkout launches the
// pinned engine with the checkout's sminos, every engine under the run's scratch root in /tmp (F41). C3's readers above
// serve both drivers; what follows is the MAWS-run scene's own: its configuration, its scratch, the engine's wrapper,
// and the readers of the stand-in's requests and of MAWS's journal.

/** What the MAWS-run driver is given (its rig's header says what each variable names). */
export interface MawsLiveConfig {
  doperpowers: string; // SHEET_LIVE_DOPERPOWERS: doperpowers at the commit of `main` that holds M1
  doperpowersOld: string; // SHEET_LIVE_DOPERPOWERS_OLD: doperpowers before M1 (scene 16's plugin)
  out: string; // SHEET_LIVE_OUT
  engine: string; // SHEET_LIVE_ENGINE: the engine the owner runs (its mods' $ API is newer than TESTED_ENGINE_VERSION's)
  features: string | null; // SHEET_LIVE_FEATURES: a feature-gate cache for the scratch config, or none
  gateway: string; // SHEET_LIVE_GATEWAY: the real model's Messages API (scenes 12 and 13), else the relay's loopback address
  capUsd: number; // SHEET_LIVE_CAP_USD: what the real model may cost the run in all; required
  keep: boolean; // SHEET_LIVE_KEEP=1: the scratch root is left in place
}

export function mawsLiveConfig(env: NodeJS.ProcessEnv = process.env): MawsLiveConfig {
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`the MAWS-run live check needs ${name} (e2e/sheet-maws-live.rig.ts's header says what each variable names)`);
    return value;
  };
  // every path the run hands on is absolute from here (Concrete Steps names the checkouts relative to the one run from,
  // and the scratch runs a checkout's sminos with a /tmp project as its working directory)
  const doperpowers = resolve(need('SHEET_LIVE_DOPERPOWERS'));
  const doperpowersOld = resolve(need('SHEET_LIVE_DOPERPOWERS_OLD'));
  for (const [name, dir] of [['SHEET_LIVE_DOPERPOWERS', doperpowers], ['SHEET_LIVE_DOPERPOWERS_OLD', doperpowersOld]] as const) {
    for (const part of ['sminos/bin/sminos', 'sminos/.claude-plugin/plugin.json']) if (!existsSync(join(dir, part))) throw new Error(`${name} has no ${part}: not a doperpowers checkout`);
  }
  const engine = resolve(need('SHEET_LIVE_ENGINE'));
  if (!existsSync(engine)) throw new Error(`SHEET_LIVE_ENGINE names no file: ${engine}`);
  return {
    doperpowers, doperpowersOld, engine, capUsd: capOf(env),
    out: freshOutside(need('SHEET_LIVE_OUT'), REPO_ROOT),
    features: env.SHEET_LIVE_FEATURES ? resolve(env.SHEET_LIVE_FEATURES) : null,
    gateway: env.SHEET_LIVE_GATEWAY ?? 'http://127.0.0.1:8641',
    keep: env.SHEET_LIVE_KEEP === '1',
  };
}

/** The MAWS-run scene's scratch: one root under /tmp holding every directory an engine or the app is given. */
export interface MawsScratch {
  root: string;
  home: string; // the engines' HOME
  config: string; // CLAUDE_CONFIG_DIR, the app's and every engine's, the terminal's too
  sminosHome: string; // SMINOS_HOME, not the default's name
  userData: string; // the app's profile
  engine: string; // the wrapper MAWS_E2E_ENGINE_BIN names
  plugins: { main: string; old: string }; // copies of the two checkouts' sminos plugins under the root
  pluginFile: string; // which plugin the wrapper loads (scene 16 switches it)
  debug: string; // the engines' debug files, one per launch
  gates: string; // the files a scripted wait polls for
  projects: string[]; // the sessions' work folders, each trusted
}

const TMP_ROOT = /^\/(private\/)?tmp\//;

/**
 * Every path refused unless it is under /tmp, and never the invoking user's home or under it (F41): the driver's own
 * guard, run on the scratch before anything launches.
 */
export function refuseOutsideTmp(paths: Record<string, string>): void {
  const home = userInfo().homedir;
  for (const [name, path] of Object.entries(paths)) {
    const real = existsSync(path) ? realpathSync(path) : path;
    if (!TMP_ROOT.test(real) || real === home || real.startsWith(`${home}${sep}`)) throw new Error(`the live check refuses ${name} at ${real}: every engine's work folder, HOME, configuration directory and sminos home are under /tmp (F41)`);
  }
}

export const MAWS_PROJECTS = 24; // work folders p01..p24, one per session a scene starts

export function writeMawsScratch(cfg: MawsLiveConfig): MawsScratch {
  const root = realpathSync(mkdtempSync('/tmp/qsm.'));
  const s: MawsScratch = {
    root,
    home: join(root, 'home'),
    config: join(root, 'home', '.claude'),
    sminosHome: join(root, 's'),
    userData: join(root, 'u'),
    engine: join(root, 'bin', 'engine'),
    plugins: { main: join(root, 'plugins', 'sminos'), old: join(root, 'plugins', 'sminos-old') },
    pluginFile: join(root, 'bin', 'plugin'),
    debug: join(root, 'debug'),
    gates: join(root, 'gates'),
    projects: Array.from({ length: MAWS_PROJECTS }, (_, n) => join(root, `p${String(n + 1).padStart(2, '0')}`)),
  };
  for (const dir of [s.config, s.userData, dirname(s.engine), dirname(s.plugins.main), s.debug, s.gates, ...s.projects]) mkdirSync(dir, { recursive: true });
  mkdirSync(s.sminosHome, { mode: 0o700 });
  refuseOutsideTmp({ root, home: s.home, config: s.config, sminosHome: s.sminosHome, userData: s.userData, ...Object.fromEntries(s.projects.map((p, n) => [`project ${n + 1}`, p])) });
  // the plugins as copies under the root: every path an engine is given but its own binary is the run's
  execFileSync('/bin/cp', ['-R', join(cfg.doperpowers, 'sminos'), s.plugins.main]);
  execFileSync('/bin/cp', ['-R', join(cfg.doperpowersOld, 'sminos'), s.plugins.old]);
  writeFileSync(s.pluginFile, s.plugins.main);
  for (const [n, project] of s.projects.entries()) {
    writeFileSync(join(project, 'README.md'), `# Harbour timetable ${n + 1}\n\nImports the ferry timetable and prints the week’s sailings.\n`);
    execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', project]);
    // a sminos project, as C3's scratch has one: its .smns names the project both sminos's log and MAWS's org-project join
    // (the channel's project) take, which an unenrolled machine's checkout has no other way to derive
    execFileSync(join(cfg.doperpowers, 'sminos/bin/sminos'), ['project', 'init', '--name', basename(project)], { cwd: project, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.home, CLAUDE_CONFIG_DIR: s.config, SMINOS_HOME: s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8' }, stdio: 'ignore', timeout: 60_000 });
  }
  const features = cfg.features === null ? {} : (JSON.parse(readFileSync(cfg.features, 'utf8')) as Record<string, unknown>);
  const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  writeFileSync(join(s.config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: Object.fromEntries(s.projects.map((p) => [p, trusted])), ...features }));
  // nothing but the sheet's questions waits on the person: the tools the scenes' scripts call run without a prompt
  writeFileSync(join(s.config, 'settings.json'), JSON.stringify({ permissions: { allow: [SHEET_TOOL, 'Bash', 'Read', 'Glob', 'Grep', 'LS', 'Agent', 'Task'], defaultMode: 'default' } }));
  writeEngineWrapper(cfg, s);
  return s;
}

/**
 * The engine the app launches (MAWS_E2E_ENGINE_BIN), as e2e/support/headless-browser.ts wraps one: a session's launch
 * (on the stream-json wire) runs the pinned binary with the plugin the pointer file names, function hooks on, the
 * scratch HOME and a debug file of its own (the mod's lines that say whether a ring was filled or dropped), by `exec`, so
 * the engine's parent is still the host (SMNS_MEMBER's check). It refuses a launch whose work folder is not under /tmp.
 * Any other run of the binary (a version probe, a CLI read) is the binary as it is.
 */
function writeEngineWrapper(cfg: MawsLiveConfig, s: MawsScratch): void {
  const q = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
  const script = `#!/bin/sh
engine=${q(cfg.engine)}
case " $* " in
  *" --input-format "*) ;;
  *) exec "$engine" "$@" ;;
esac
case "$PWD/" in
  /tmp/*|/private/tmp/*) ;;
  *) echo "the live check's engine refuses a work folder outside /tmp: $PWD" >&2; exit 64 ;;
esac
id=$$
prev=
for arg in "$@"; do
  case "$prev" in --session-id|--resume) id=$arg ;; esac
  prev=$arg
done
export HOME=${q(s.home)} CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1 CLAUDE_CODE_MAX_OUTPUT_TOKENS=${LIVE_MAX_OUTPUT_TOKENS}
exec "$engine" --plugin-dir "$(cat ${q(s.pluginFile)})" --debug-file ${q(s.debug)}/"$id-$$.log" "$@"
`;
  writeFileSync(s.engine, script, { mode: 0o755 });
}

/** The mod's lines about rings in the engines' debug files of a session (its engine ids), oldest first by file. */
export function ringLines(s: MawsScratch, engineSessionIds: string | readonly string[]): string[] {
  if (!existsSync(s.debug)) return [];
  const ids = typeof engineSessionIds === 'string' ? [engineSessionIds] : engineSessionIds; // a /clear keeps the process: its file is the first id's
  return readdirSync(s.debug)
    .filter((name) => ids.some((id) => name.startsWith(`${id}-`)))
    .sort((a, b) => statSync(join(s.debug, a)).mtimeMs - statSync(join(s.debug, b)).mtimeMs)
    .flatMap((name) => readFileSync(join(s.debug, name), 'utf8').split('\n').filter((line) => line.includes('sheet: a ring is')))
    .map((line) => line.replace(/^.*?(sheet: a ring is)/, '$1'));
}

// ---- MAWS's journal ---------------------------------------------------------------------------------------------------
export type JournalRow = { seq?: number; direction: string; at?: string; frame: Record<string, unknown> };

/** Every row of a session's journals under the engine host (its launches, oldest file first). */
export function mawsJournal(userData: string, appSessionId: string): JournalRow[] {
  const dir = join(userData, 'engine-host', 'journal', appSessionId);
  if (!existsSync(dir)) return [];
  // one file per launch, named by its launch id (no order): the launches in the order their first rows were written
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.jsonl'))
    .map((file) => readFileSync(join(dir, file), 'utf8').split('\n').flatMap((line) => {
      try {
        return line.trim() === '' ? [] : [JSON.parse(line) as JournalRow];
      } catch {
        return []; // a line still being written
      }
    }));
  return files.filter((rows) => rows.length > 0).sort((a, b) => Date.parse(a[0]!.at ?? '') - Date.parse(b[0]!.at ?? '')).flat();
}
export const metaRows = (rows: JournalRow[], event: string) => rows.filter((r) => r.direction === 'meta' && r.frame.event === event);
export const spawnRows = (rows: JournalRow[]) => metaRows(rows, 'spawn').map((r) => r.frame as { launchId?: string; args?: string[]; envKeys?: string[]; mawsTools?: unknown; pid?: number });
export const ringRows = (rows: JournalRow[]) => metaRows(rows, 'sheet_ring').map((r) => String(r.frame.messageUuid));
/** The user frames MAWS wrote to the engine, with their text (a string, or the text blocks joined). */
export const outUsers = (rows: JournalRow[]) =>
  rows.filter((r) => r.direction === 'out' && r.frame.type === 'user').map((r) => ({ uuid: String(r.frame.uuid), text: textOf((r.frame.message as { content?: unknown } | undefined)?.content), at: r.at }));
/** The `--settings` JSON of a spawn row's arguments. */
export function settingsOfSpawn(spawn: { args?: string[] }): Record<string, unknown> | null {
  const args = spawn.args ?? [];
  const at = args.indexOf('--settings');
  if (at < 0) return null;
  try {
    return JSON.parse(args[at + 1]!) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// ---- the stand-in's requests ------------------------------------------------------------------------------------------
type Message = { role: string; content: unknown };
/** A request's messages. */
export const messagesOf = (body: Record<string, unknown>): Message[] => (Array.isArray(body.messages) ? (body.messages as Message[]) : []);
/** Every text a message carries (a string, its text blocks, and the text of its tool results). */
export function textsOf(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.flatMap((block: { type?: string; text?: unknown; content?: unknown }) => (block?.type === 'text' && typeof block.text === 'string' ? [block.text] : block?.type === 'tool_result' ? textsOf(block.content) : []));
}
/** Every delivery block a request's history holds, each with the index of the message that carries it. */
export function deliveriesIn(body: Record<string, unknown>): (DeliveryBlock & { message: number })[] {
  return messagesOf(body).flatMap((m, message) => textsOf(m.content).flatMap((text) => blocksOf(text).map((block) => ({ ...block, message }))));
}
/** The text of a request's last user message, whole. */
export const lastUserText = (body: Record<string, unknown>): string => {
  const users = messagesOf(body).filter((m) => m.role === 'user');
  return users.length === 0 ? '' : textsOf(users.at(-1)!.content).join('\n');
};

// ---- the question sheet's C9, Track H's live scene (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M4, E16) ---
// One question both rigs' `[c9-html]` scenes ask, a terminal session's and a MAWS-run one's: two options whose previews
// are small HTML documents, each with a script that writes a word, a third whose preview is Markdown holding a block of
// HTML, and a context holding one. The prompt gives every text whole and says what each preview is, never how the tool
// marks one, so the marker is the model's own reading of the tool. The two blocks each stand on a line of their own, a
// blank line either side, as a standalone block of HTML in Markdown does (not inline after prose); the prompt is one line
// (a terminal sends a line break), so it writes each line break as `\n` and says so. The question is read in the app and
// then on a page paired to the same scratch machine, by the same steps.

/** What the scene's question holds: its options' labels, the words their scripts write, and the blocks drawn as text. */
export const LIVE_HTML = (() => {
  const doc = (body: string, word: string) =>
    `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:13px/1.4 system-ui;color:var(--fg)}.row{display:flex;gap:8px}.cell{flex:1;padding:8px;border:1px solid var(--border);border-radius:6px}</style></head><body>${body}<p>Shown: <b id="word"></b></p><script>document.getElementById("word").textContent = "${word}"</script></body></html>`;
  const words = { Columns: 'harbour', Cards: 'lighthouse' } as const;
  const previews = {
    Columns: doc('<div class="row"><div class="cell">North Quay 08:10</div><div class="cell">Isle Pier 08:40</div></div>', words.Columns),
    Cards: doc('<div class="cell">North Quay 08:10</div><div class="cell">Isle Pier 08:40</div>', words.Cards),
  };
  const contextBlock = '<div id="live-context">a block in the context</div>';
  const markdownBlock = '<div id="live-md">a block in the Markdown preview</div>';
  const context = `Two layouts for the timetable page.\n\n${contextBlock}\n\nPick one.`;
  const markdown = `The page as it is today, one sailing a line.\n\n${markdownBlock}\n\nNothing else changes.`;
  const typed = (text: string) => text.replace(/\n/g, '\\n'); // the prompt's one line: each line break as the two characters \n
  const prompt = (tool: string) =>
    `Use the tool ${tool} exactly once, to ask me one single-select question: header "Layout", question "Which layout should the timetable page take?", context exactly this Markdown, in which each \\n stands for a line break (write a real line break there, not the two characters): ${typed(context)} And three options in this order, each with the preview given here, copied exactly. Option "Columns": its preview is this HTML document, to be shown as a rendered HTML page (it runs from <!doctype html> to </html>): ${previews.Columns} Option "Cards": its preview is this HTML document, also to be shown as a rendered HTML page: ${previews.Cards} Option "Plain": its preview is this Markdown, to be shown as Markdown, each \\n again a line break: ${typed(markdown)} Then reply with only the first line of the tool's result.`;
  return { words, previews, contextBlock, markdownBlock, prompt, labels: ['Columns', 'Cards', 'Plain'] as const };
})();

/**
 * Whether `text` holds `block` as a raw block of its own: on a line of its own (a real line break before and after it,
 * or the text's ends), indented less than a code block's four spaces, and outside any fenced code block.
 */
export function onItsOwnLine(text: string | undefined, block: string): boolean {
  let fence: string | null = null;
  for (const line of (text ?? '').split('\n')) {
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence !== null) {
      if (open && open[1]![0] === fence[0] && open[1]!.length >= fence.length && line.trim() === open[1]) fence = null;
      continue;
    }
    if (open) {
      fence = open[1]!;
      continue;
    }
    if (/^ {0,3}\S/.test(line) && line.trim() === block) return true;
  }
  return false;
}

type LiveQuestion = { id: string; context?: string; options?: { label: string; preview?: string; previewFormat?: string }[] };
/** The record's question as the scene asked it: the three options in order, the two HTML ones marked, each whole. */
export function liveHtmlShape(question: LiveQuestion): { ok: boolean; shape: unknown } {
  const options = question.options ?? [];
  const shape = {
    labels: options.map((o) => o.label),
    formats: options.map((o) => o.previewFormat ?? null),
    previews: options.map((o) => o.preview?.length ?? 0),
    // each block on a line of its own, as asked: a standalone block, not one inline after prose
    context: onItsOwnLine(question.context, LIVE_HTML.contextBlock),
    markdown: onItsOwnLine(options[2]?.preview, LIVE_HTML.markdownBlock),
  };
  // an HTML preview whole, from its doctype to its end, with its script's line as given
  const whole = (option: (typeof options)[number] | undefined, label: 'Columns' | 'Cards') => {
    const text = (option?.preview ?? '').trim();
    return option?.previewFormat === 'html' && text.toLowerCase().startsWith('<!doctype html>') && text.endsWith('</html>') && text.includes(`textContent = "${LIVE_HTML.words[label]}"`);
  };
  const ok =
    JSON.stringify(shape.labels) === JSON.stringify(LIVE_HTML.labels) &&
    whole(options[0], 'Columns') && whole(options[1], 'Cards') &&
    options[2]?.previewFormat !== 'html' && shape.markdown &&
    shape.context;
  return { ok, shape: { ...shape, copiedExactly: options[0]?.preview === LIVE_HTML.previews.Columns && options[1]?.preview === LIVE_HTML.previews.Cards } };
}

/**
 * Acceptance 21's sentences on a preview, read on one surface (`root` the app's side sheet or the page's body): each HTML
 * option picked in turn shows its preview in a sealed frame in the surface's colors, as tall as its content, its script's
 * word written; the Markdown option's preview and the context draw their blocks as text, and no element of either is
 * made. What it read is returned, for the run's record.
 */
export async function previewsRead(page: Page, root: Locator, id: string, surface: 'app' | 'page'): Promise<Record<string, unknown>> {
  const card = root.locator(`article[data-sheet-question="${id}"]`);
  const preview = card.locator('[data-sheet-preview]');
  await expect(card, `${id}’s card`).toBeVisible({ timeout: 20_000 });
  const fg = await page.evaluate(() => {
    const probe = document.createElement('span');
    document.body.append(probe);
    probe.style.color = 'var(--fg)';
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  const address = surface === 'app' ? /^maws-artifact:\/\/[0-9a-f]{32}\/frame\.html$/ : /^http:\/\/sealed-frame\.localhost:\d+\/[A-Za-z0-9_-]{43}$/;
  const read: Record<string, unknown> = { surface };
  for (const label of ['Columns', 'Cards'] as const) {
    await card.getByRole('radio', { name: new RegExp(`^${label}`) }).click();
    await expect(preview, `${label}’s preview shown`).toHaveAttribute('data-sheet-preview', label);
    const frame = preview.locator('iframe');
    await expect(frame, `${label}’s preview in a frame`).toHaveCount(1, { timeout: 20_000 });
    await expect(frame).toHaveAttribute('src', address);
    await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    await expect(frame.contentFrame().locator('#word'), `${label}’s script wrote its word`).toHaveText(LIVE_HTML.words[label], { timeout: 20_000 });
    const height = () => frame.evaluate((element) => Math.round(element.getBoundingClientRect().height));
    const content = () => frame.contentFrame().locator('html').evaluate(() => Math.ceil(document.documentElement.getBoundingClientRect().height));
    await expect.poll(async () => (await height()) === (await content()), { timeout: 10_000, message: `${label}’s frame as tall as its content` }).toBe(true);
    const drawn = { height: await height(), color: await frame.contentFrame().locator('body').evaluate((body) => getComputedStyle(body).color) };
    expect(drawn.height, `${label}’s frame grown past its first 16 px`).toBeGreaterThan(16);
    expect(drawn.color, `${label}’s text in the surface’s --fg`).toBe(fg);
    read[label] = { ...drawn, word: LIVE_HTML.words[label], src: surface === 'app' ? 'maws-artifact token' : 'sealed-frame ticket', whole: await frameDrawn(frame, label, { whole: true }) };
  }
  await card.getByRole('radio', { name: /^Plain/ }).click();
  await expect(preview).toHaveAttribute('data-sheet-preview', 'Plain');
  await expect(preview, 'the Markdown preview’s block as its text').toContainText(LIVE_HTML.markdownBlock);
  await expect(preview.locator('iframe')).toHaveCount(0);
  await expect(card, 'the context’s block as its text').toContainText(LIVE_HTML.contextBlock);
  expect(await page.locator('#live-md, #live-context').count(), 'no element of either block').toBe(0);
  read.text = { markdown: true, context: true };
  return read;
}

/**
 * The scenes' picture of a surface: Columns picked again, as the owner would come back to it, and drawn whole before the
 * picture (`frameDrawn`, whole: scrolled wholly into view, its window at its place's height, its last line painted); what was read the moment its
 * script had written its word, and once drawn, is returned for the run's record.
 */
export async function columnsPictured(page: Page, card: Locator, path: string): Promise<Record<string, unknown>> {
  await card.getByRole('radio', { name: /^Columns/ }).click();
  const frame = card.locator('[data-sheet-preview] iframe');
  await expect(frame.contentFrame().locator('#word')).toHaveText(LIVE_HTML.words.Columns, { timeout: 20_000 });
  const atOnce = await frameReading(frame);
  const drawn = await frameDrawn(frame, 'Columns picked again', { whole: true }); // the press scrolls its option into view, not the frame under it
  await page.screenshot({ path, animations: 'disabled', caret: 'hide' });
  return { atOnce, drawn };
}

/**
 * The page the scenes read their question on: a private `mawsd` of the run's own, its sheet page on a port the system
 * picks, over the scratch's configuration and sminos homes, with a profile of its own under the scratch root, so it is
 * paired to the same scratch machine the app reads. No engine runs under it (MAWS_ENGINE_REPLAY), and its door is the
 * checkout's `sminos`. Its end is handed to `own` the moment it is spawned, before anything of it can fail: the daemon
 * asked to stop, then every process naming its profile (the engine host it detached among them) ended and waited for by
 * processes.ts's `endProfileProcesses`, which throws naming any that outlive it.
 */
export interface PageDaemon {
  url: string; // http://sheet.localhost:<port>
  open(page: Page, session: string): Promise<void>; // the session's sheet, the browser paired first
}

export async function pageDaemon(s: { root: string; home: string; config: string; sminosHome: string; sminos: string }, own: (what: string, run: () => unknown) => void): Promise<PageDaemon> {
  const mawsd = join(REPO_ROOT, 'out/main/mawsd.js');
  if (!existsSync(mawsd) || !existsSync(join(REPO_ROOT, 'out/sheet-page/index.html'))) throw new Error('the page needs out/main/mawsd.js and out/sheet-page/ built (scripts/e2e-build.sh plain; pnpm --filter sheet-page build)');
  const profile = join(s.root, 'page-profile');
  mkdirSync(profile, { recursive: true });
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    LANG: process.env.LANG ?? 'en_US.UTF-8',
    HOME: s.home,
    SHELL: '/bin/sh', // the login shell the daemon captures: the scratch's, never the runner's
    MAWS_USER_DATA: profile,
    CLAUDE_CONFIG_DIR: s.config,
    SMINOS_HOME: s.sminosHome,
    MAWS_SHEET_PAGE: '1',
    MAWS_SHEET_PORT: '0',
    MAWS_E2E: '1',
    MAWS_ENGINE_REPLAY: '1',
    MAWS_SMINOS_CLI: s.sminos,
  };
  const cli = (...args: string[]) =>
    new Promise<{ code: number; out: string }>((done) => execFile(process.execPath, [mawsd, ...args], { env, timeout: 30_000 }, (error, out) => done({ code: error ? Number((error as { code?: unknown }).code ?? 1) : 0, out })));
  let output = '';
  const child = spawn(process.execPath, ['--disable-sigusr1', mawsd, 'run', '--private', '--dir', join(profile, 'mawsd')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout!.on('data', (chunk: Buffer) => void (output += chunk.toString()));
  child.stderr!.on('data', (chunk: Buffer) => void (output += chunk.toString()));
  own('the page’s mawsd', async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((done) => child.once('exit', () => done()));
      child.kill('SIGTERM');
      const late = setTimeout(() => child.kill('SIGKILL'), 10_000);
      await exited;
      clearTimeout(late);
    }
    await endProfileProcesses(profile);
  });
  const url = await until('the page to listen', 60_000, async () => {
    if (child.exitCode !== null) throw new Error(`the page's mawsd exited ${child.exitCode}: ${output.slice(-2_000)}`);
    const { code, out } = await cli('status', '--json');
    if (code !== 0) return null;
    const page = (JSON.parse(out) as { sheetPage?: { state?: string; url?: string | null } }).sheetPage;
    return page?.state === 'listening' && page.url ? page.url : null;
  });
  return {
    url,
    async open(page, session) {
      await page.goto(`${url}/s/${session}`);
      const { code, out } = await cli('sheet', 'pair');
      if (code !== 0) throw new Error(`mawsd sheet pair exited ${code}`);
      await page.getByLabel('Then type the code it prints:').fill(out.split('\n')[0]!);
      await page.getByRole('button', { name: 'Pair', exact: true }).click();
      await page.getByRole('banner').waitFor();
    },
  };
}
