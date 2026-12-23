// The question sheet's live rigs, what they share (MAWS issue 1124 split them by rig): C3's terminal session read in the
// app (e2e/sheet-live.rig.ts; its own part is e2e/support/sheet-live-terminal.ts), C5's MAWS-run sessions
// (e2e/sheet-maws-live.rig.ts; e2e/support/sheet-live-maws.ts), and C9's scenes in both, whose readers of a surface are
// e2e/support/sheet-live-c9-surfaces.ts and whose decisions without one are e2e/support/sheet-live-c9.ts. Here: the
// run's budget and its evidence directory, the guard every request to the real model passes through, the scratch's
// shape and its removal, C2's stand-in surface, the terminal sessions, the readers of a session's record and
// transcript, and the wait. Nothing here names a machine, an account or a home: every location comes from the run's
// environment.
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, join, resolve, sep } from 'node:path';
import { startModelStub, type ModelRequest, type ModelStub, type ModelStubOptions, type StubPrice } from './model-stub';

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

/** The environment the run's own `sminos` calls get: the scratch homes over the runner's PATH. */
export function sminosEnv(s: Scratch): Record<string, string> {
  return { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.home, CLAUDE_CONFIG_DIR: s.config, SMINOS_HOME: s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8' };
}

/** A value as one word of a POSIX shell. */
export const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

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

// ---- the record (the session's sheet directory) -----------------------------------------------------------------------
export interface RecordState {
  questions: { id: string; revision: number; callId?: string; question: string; header?: string; options?: { label: string }[]; references?: { path: string }[] }[];
  pending: { key: string; id: string }[];
  closed: Record<string, { how: string; key?: string; receipt?: string; deliveredAt?: string }>;
  verdicts: Record<string, { verdict: string; how?: string; id?: string }>;
  inbox: { offset: number };
}
export const recordDir = (s: Scratch, sid: string) => join(s.sminosHome, 'sheet', sid);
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
/** A message content's text: a string, or its text blocks joined. */
export const textOf = (content: unknown): string =>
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

/** The delivery blocks of a text, one a line. */
export function blocksOf(text: string): DeliveryBlock[] {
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
